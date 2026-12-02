// LOVE IS BLIND? — Phase 3: final results, owner approval, announcement,
// archive. Plain JS over the shared `store`.
//
//   adminResults  what the admin sees before approving: readiness checks
//                 (window over, rounds closed, a count after the window,
//                 no count errors, how long late plays have had) and the
//                 scores as they would be announced.
//   adminApprove  runs one last count, freezes the result + a recap row per
//                 agent, sets resultApprovedAt (stops the 5-minute counting
//                 and switches every screen to "final"). Needs confirm:
//                 'APPROVE'; refuses while the window or a round is open.
//   adminWithdraw marks the live result withdrawn (kept for the audit) and
//                 clears resultApprovedAt, in case of a mistake.
//   publicResult  the frozen result for players / the public page.
//
// Scores are computed by overallScores (streaming + debate − penalties, added up directly) from the
// same data the live screens use; nothing here changes plays, XP or goals.
import { libConfig, roundsAt, overallScores, debateRound, raplineSets } from './love-is-blind-rules.js'

const fail = (error, extra = {}) => ({ success: false, error, ...extra })
const LATE_SAFE_HOURS = 24

export function createLibResults(store, clock, live) {
  const config = async () => libConfig(await store.config())

  /** Everything the result is made of, right now. */
  async function compute(cfg, now) {
    const [sync, gda, rounds] = await Promise.all([store.sync(), store.gdaTeamCounts?.() || null, Promise.all(roundsAt(cfg, now).list.map(async (r) => ({ r, c: await store.roundCounts(r.n, r.closesAt) })))])
    const s = sync?.summary?.teams ? sync.summary : { teams: { love: { points: 0, lib: 0, rapline: 0, sets: 0, agents: 0 }, people: { points: 0, lib: 0, rapline: 0, sets: 0, agents: 0 } }, combined: { lib: 0, rapline: 0, sets: 0 }, byTrack: {} }
    // Forbidden-word penalties of every round that has opened.
    const penalties = { love: 0, people: 0 }
    for (const { r, c } of rounds) if (r.status !== 'upcoming' && c.penalties) { penalties.love += c.penalties.love; penalties.people += c.penalties.people }
    const o = overallScores({
      streamPoints: { love: s.teams.love.points, people: s.teams.people.points },
      rounds: rounds.map(({ r, c }) => (r.status === 'closed' ? { participants: c.participants, members: c.members } : null)),
      penalties,
      invites: s.invites,
      gda,
      closer: s.closer?.teams ? { love: s.closer.teams.love?.points, people: s.closer.teams.people?.points } : null,
    }, cfg)
    return {
      sync,
      winner: o.winner,
      // debate = earned − penalties (0..30); earned = the round points.
      scores: { total: o.total, streaming: { love: o.streaming.love, people: o.streaming.people }, debate: o.debate, earned: o.earned, penalties: o.penalties, invites: o.invites, gda: o.gda, closer: o.closer, leader: o.streaming.leader },
      rounds: rounds.map(({ r, c }) => {
        const d = debateRound({ participants: c.participants, members: c.members }, cfg)
        return { n: r.n, status: r.status, question: r.question, participants: d.participants, members: d.members, rates: d.rates, winner: r.status === 'closed' ? d.winner : null, points: r.status === 'closed' ? d.points : null, penalties: r.status === 'upcoming' ? { love: 0, people: 0 } : (c.penalties || { love: 0, people: 0 }), arguers: [...c.arguers] }
      }),
      streaming: { teams: s.teams, combined: s.combined, byTrack: s.byTrack, lastCountAt: sync?.last_ok_at || null, latestPlayAt: sync?.latest_play_at || null },
    }
  }

  function checksFor(cfg, now, c) {
    const end = Date.parse(cfg.trackingEndsAt)
    const lastOk = c.sync?.last_ok_at ? Date.parse(c.sync.last_ok_at) : 0
    const hoursSince = Math.max(0, (now - end) / 3600_000)
    const list = [
      { id: 'window', ok: now >= end, block: true, label: 'First-day tracking window is over', detail: new Date(end).toISOString() },
      { id: 'rounds', ok: c.rounds.every((r) => r.status === 'closed'), block: true, label: 'All three debate rounds are closed' },
      { id: 'count', ok: lastOk >= end, block: true, label: 'Plays were counted after the window closed', detail: c.sync?.last_ok_at || 'never' },
      { id: 'errors', ok: !c.sync?.error, block: false, label: 'Last count had no errors', detail: c.sync?.error || '' },
      { id: 'late', ok: hoursSince >= LATE_SAFE_HOURS, block: false, label: `Late plays have had ${LATE_SAFE_HOURS} h to arrive (Musicat can be a day late)`, detail: `${hoursSince.toFixed(1)} h since the window closed` },
    ]
    return { list, ready: list.every((x) => x.ok || !x.block) }
  }

  async function adminResults() {
    const now = clock()
    const cfg = await config()
    const [c, current] = await Promise.all([compute(cfg, now), store.liveResult()])
    const checks = checksFor(cfg, now, c)
    return { success: true, serverNow: new Date(now).toISOString(), checks: checks.list, ready: checks.ready, preview: { winner: c.winner, scores: c.scores, rounds: c.rounds.map(({ arguers, ...r }) => r), streaming: c.streaming }, approved: current || null }
  }

  async function adminApprove(params) {
    if (params?.confirm !== 'APPROVE') return fail('confirm_required')
    if (await store.liveResult()) return fail('already_approved')
    // One last count so the archive has every play that has arrived.
    await live.runTally({ force: true })
    const now = clock()
    const cfg = await config()
    const c = await compute(cfg, now)
    const checks = checksFor(cfg, now, c)
    if (!checks.ready) return fail('not_ready', { checks: checks.list })
    const result = await store.insertResult({
      approved_at: new Date(now).toISOString(), winner: c.winner, scores: c.scores,
      rounds: c.rounds.map(({ arguers, ...r }) => r), streaming: c.streaming,
      checks: Object.fromEntries(checks.list.map((x) => [x.id, { ok: x.ok, detail: x.detail || null }])),
    })
    // A recap per agent: everyone on a side, everyone with plays.
    const [teams, tally, invites] = await Promise.all([store.teamMap(), store.allTally(), store.allInvites()])
    const argued = new Map()
    for (const r of c.rounds) for (const a of r.arguers) argued.set(a, [...(argued.get(a) || []), r.n])
    const agents = new Set([...teams.keys(), ...tally.map((t) => t.agent_no)])
    const byAgent = new Map(tally.map((t) => [t.agent_no, t]))
    const recap = [...agents].map((a) => {
      const t = byAgent.get(a)
      const mine = invites.filter((i) => i.inviter === a && i.status === 'qualified')
      return {
        result_id: result.id, agent_no: a, team: teams.get(a) || null, lib: t?.lib || 0, rapline: t?.rapline || 0, rap_sets: raplineSets(t?.by_track), points: t?.points || 0,
        argued: argued.get(a) || [], invites: mine.length, invite_points: mine.filter((i) => i.status === 'qualified').length * cfg.invite.pointsEach,
      }
    })
    await store.saveRecap(recap)
    const saved = (await store.config()) || {}
    await store.saveConfig({ ...saved, resultApprovedAt: result.approved_at })
    await store.audit('admin', 'result_approved', { resultId: result.id, winner: c.winner, total: c.scores.total })
    return { success: true, result }
  }

  async function adminWithdraw(params) {
    if (params?.confirm !== 'WITHDRAW') return fail('confirm_required')
    const current = await store.liveResult()
    if (!current) return fail('nothing_to_withdraw')
    await store.withdrawResult(current.id, new Date(clock()).toISOString())
    const saved = (await store.config()) || {}
    delete saved.resultApprovedAt
    await store.saveConfig(saved)
    await store.audit('admin', 'result_withdrawn', { resultId: current.id })
    return { success: true }
  }

  /** The frozen result (+ this agent's recap) once approved, else null. */
  async function publicResult(agentNo) {
    const r = await store.liveResult()
    if (!r) return null
    const me = agentNo ? await store.recapOf(r.id, agentNo) : null
    return {
      approvedAt: r.approved_at, winner: r.winner, scores: r.scores, rounds: r.rounds, streaming: r.streaming,
      me: me ? { team: me.team, lib: me.lib, rapline: me.rapline, sets: me.rap_sets || 0, points: me.points, argued: me.argued || [], invites: me.invites, invitePoints: me.invite_points } : null,
    }
  }

  return { adminResults, adminApprove, adminWithdraw, publicResult }
}
