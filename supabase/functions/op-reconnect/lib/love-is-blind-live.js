// LOVE IS BLIND? — Phase 2 server logic: the live debate room, debate
// participation, the streaming tally run, and their admin controls.
// Plain JS over the same `store` as love-is-blind-service.js.
//
// Debate room rules (atomic parts live in SQL, migration 20261126130000):
//   * one room per round, both sides together; open only between the
//     round's start and close (server clock), and only once the admin has
//     switched the live debate on (config debateEnabled);
//   * text passes the Event Hub chat filter (no links, @handles, agent
//     numbers, slurs, threats, BTS impersonation), 200 characters max;
//   * slow mode 4 s, 8 a minute, no repeats; 3 reports hide a message;
//   * an agent's first qualifying message per round is their argument
//     (isQualifyingArgument; copies of an argument already made don't count);
//   * forbidden words: suggested before the round (wordPick), revealed when
//     it opens; saying yours = SPLASH! 💦 and −1 for your team (max 3 per
//     agent per round, decided in SQL), the message stays.
import { checkChatText } from './battle-text-filter.js'
import {
  raplineSets,
  libConfig, roundsAt, eventPhase, isQualifyingArgument, argumentKey, debateRound, overallScores, REACTIONS,
  checkForbiddenWord, wordWindow, teamWord, saysWord, WORD_CHANGES, PENALTY_MAX_PER_AGENT,
} from './love-is-blind-rules.js'
import { tallyEvent, inviteUpdates, inviteTeamTotals } from './love-is-blind-tally.js'
import { tallyCloser, mergeTally, closerMission, closerVenue, closerStartMs, closerEndMs } from './love-is-blind-closer.js'
import { createLibParty } from './love-is-blind-party.js'

const fail = (error, extra = {}) => ({ success: false, error, ...extra })
const agentOf = (p) => String(p?.agentNo || '').trim().toUpperCase()
const idOf = (v) => (Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : null)
export const REPORT_REASONS = Object.freeze(['harassment', 'hate', 'sexual', 'personal_info', 'spam', 'other'])
export const FEED_LIMIT = 100
export const OVERLAP = 40
const LATE_HOURS = 48
const other = (t) => (t === 'love' ? 'people' : 'love')
const noPen = () => ({ love: 0, people: 0 })

export function createLibLive(store, clock = () => Date.now()) {
  const config = async () => libConfig(await store.config())
  const party = createLibParty(store, clock)

  function roundOf(cfg, n, now) {
    return roundsAt(cfg, now).list.find((r) => r.n === Number(n)) || null
  }

  // ── Forbidden words ──────────────────────────────────────────────────
  // Suggestions shut when the round opens and vetoes are refused from then
  // on, so a revealed pair can't change: cache it per round.
  const revealed = new Map()
  /** { love, people } = the word each side can't say (null = none), or
   *  null before the round opens / with the feature off. */
  async function wordsOf(cfg, r, now) {
    if (!cfg.forbiddenWords || now < Date.parse(r.opensAt)) return null
    const hit = revealed.get(r.n)
    if (hit && hit.opensAt === r.opensAt) return hit.words
    const rows = await store.wordTally(r.n)
    const by = (t) => rows.filter((x) => x.team === t)
    // Love's suggestions ban a word for People, and the other way round.
    const words = { love: teamWord(by('people')), people: teamWord(by('love')) }
    revealed.set(r.n, { opensAt: r.opensAt, words })
    return words
  }

  /** The suggestion card for an upcoming round. */
  async function pickState(cfg, r, now, agentNo, team) {
    if (!cfg.forbiddenWords || r.status !== 'upcoming') return null
    const w = wordWindow(cfg, r.n)
    const open = now >= Date.parse(w.from) && now < Date.parse(w.until)
    if (!open) return { open: false, from: w.from, until: w.until }
    const [mine, rows] = await Promise.all([store.wordPickOf(r.n, agentNo), team ? store.wordTally(r.n) : []])
    // Only your own side's suggestions, so the other side can't prepare.
    const top = rows.filter((x) => x.team === team).sort((a, b) => b.votes - a.votes || Date.parse(a.first_at) - Date.parse(b.first_at)).slice(0, 3)
    return {
      open: true, from: w.from, until: w.until, against: team ? other(team) : null,
      mine: mine ? { word: mine.word, changesLeft: Math.max(0, WORD_CHANGES - mine.changes) } : null,
      teamTop: top.map((x) => ({ word: x.word, votes: x.votes })),
    }
  }

  /** Participation for every round that has opened. Team size = agents on
   *  that side who had chosen by the round's close. */
  async function debateSummary(cfg, now, agentNo) {
    const rounds = []
    let argued = 0
    const me = agentNo ? await store.member(agentNo) : null
    for (const r of roundsAt(cfg, now).list) {
      if (r.status === 'upcoming') { rounds.push({ n: r.n, status: r.status, pick: await pickState(cfg, r, now, agentNo, me?.team || null) }); continue }
      const [c, words] = await Promise.all([store.roundCounts(r.n, r.closesAt), wordsOf(cfg, r, now)])
      const mine = c.arguers.has(agentNo)
      if (mine) argued++
      const res = debateRound({ participants: c.participants, members: c.members }, cfg)
      rounds.push({
        n: r.n, status: r.status, participants: res.participants, members: res.members, rates: res.rates,
        // Only a closed round has a result; a live one shows the race.
        winner: r.status === 'closed' ? res.winner : null, points: r.status === 'closed' ? res.points : null, mine,
        words, penalties: c.penalties || noPen(), myPenalties: c.penaltiesBy?.get(agentNo) || 0,
      })
    }
    return { rounds, argued }
  }

  /** Streaming + debate + provisional overall, for getEvent. */
  async function liveSummary(cfg, now, agentNo, team = null) {
    const phase = eventPhase(cfg, now)
    // Independent reads, all at once (the debate rounds don't need the others).
    const [sync, mine, room, gda, debate] = await Promise.all([store.sync(), store.tallyOf(agentNo), store.room(), store.gdaTeamCounts?.() || null, debateSummary(cfg, now, agentNo)])
    const s = sync?.summary?.teams ? sync.summary : null
    const closed = debate.rounds.map((r) => (r.status === 'closed' ? { participants: r.participants, members: r.members } : null))
    const penalties = noPen()
    for (const r of debate.rounds) if (r.penalties) { penalties.love += r.penalties.love; penalties.people += r.penalties.people }
    // Closer to You points count only once the mission has started (and the
    // summary never has any before then).
    const closerPts = s?.closer?.teams && now >= closerStartMs() ? { love: s.closer.teams.love?.points, people: s.closer.teams.people?.points } : null
    const overall = s ? overallScores({ streamPoints: { love: s.teams.love.points, people: s.teams.people.points }, rounds: closed, penalties, invites: s.invites, gda, closer: closerPts }, cfg) : null
    return {
      streaming: phase === 'pre' ? null : {
        teams: s?.teams || null,
        combined: s?.combined || null,
        byTrack: s?.byTrack || null,
        scores: s?.scores || null,
        lastSyncAt: sync?.last_ok_at || null,
        latestPlayAt: sync?.latest_play_at || null,
        me: mine ? { lib: mine.lib, rapline: mine.rapline, byTrack: mine.by_track, sets: raplineSets(mine.by_track), points: mine.points, libCounted: mine.lib_counted, rapCounted: mine.rap_counted } : { lib: 0, rapline: 0, byTrack: {}, sets: 0, points: 0, libCounted: 0, rapCounted: 0 },
      },
      debate: { ...debate, room: cfg.debateEnabled ? { topic: room?.topic || null, paused: !!room?.paused, closedRounds: room?.closed_rounds || [] } : null },
      overall: overall ? { total: overall.total, streaming: overall.streaming, debate: overall.debate, earned: overall.earned, penalties: overall.penalties, invites: overall.invites, gda: overall.gda, ...(closerPts ? { closer: overall.closer } : {}), leader: overall.winner, final: phase === 'final' } : null,
      // The pre-release mission: null before Dec 3 05:30 IST and for agents
      // without a side (the letter and its text are never sent before).
      closer: closerMission(now, { team, mine, summary: s }),
      // Both sides' mission totals for the venue / City card (every agent).
      closerAll: closerVenue(now, s),
    }
  }

  // ── Chat ─────────────────────────────────────────────────────────────

  async function shape(rows, agentNo) {
    const ids = [...new Set(rows.map((m) => m.agent_no))]
    const replyIds = [...new Set(rows.map((m) => m.reply_to).filter(Boolean))]
    const [profiles, replies, reacts] = await Promise.all([store.profiles(ids), store.messagesByIds(replyIds), store.reactions(rows.map((m) => m.id), agentNo)])
    const rp = await store.profiles(replies.map((m) => m.agent_no))
    const byId = new Map(replies.map((m) => [m.id, m]))
    return rows.map((m) => {
      const re = m.reply_to ? byId.get(m.reply_to) : null
      return {
        id: m.id, team: m.team, body: m.body, at: m.created_at, mine: m.agent_no === agentNo,
        codename: profiles.get(m.agent_no)?.name || 'Agent', avatar: profiles.get(m.agent_no)?.avatar || null,
        counts: m.agent_no === agentNo ? !!m.qualifies : undefined,
        splash: !!m.splash, penalty: !!m.penalty,
        reactions: reacts.counts.get(m.id) || {},
        myReactions: reacts.mine.get(m.id) || [],
        replyTo: re ? { id: re.id, team: re.team, codename: rp.get(re.agent_no)?.name || 'Agent', body: re.status === 'visible' ? String(re.body).slice(0, 80) : null } : null,
      }
    })
  }

  /** Newest messages of a round (or only those after `after`). */
  async function chatFeed(params) {
    const agentNo = agentOf(params)
    const now = clock()
    const cfg = await config()
    if (!cfg.debateEnabled) return fail('debate_off')
    const r = roundOf(cfg, params?.round, now)
    if (!r) return fail('bad_round')
    if (r.status === 'upcoming') return { success: true, round: r.n, status: 'upcoming', opensAt: r.opensAt, closesAt: r.closesAt, messages: [], hidden: [] }
    const after = idOf(params?.after)
    const [rows, hidden, room, me] = await Promise.all([
      // Overlap the last OVERLAP ids: under load a lower id can commit just
      // after a higher one was read; re-reading them means none is skipped
      // (the room de-duplicates by id).
      store.messages(r.n, after ? Math.max(0, after - OVERLAP) : null, FEED_LIMIT), store.hiddenIds(r.n), store.room(), store.member(agentNo),
    ])
    const closedByAdmin = (room?.closed_rounds || []).includes(r.n)
    const [words, counts] = await Promise.all([wordsOf(cfg, r, now), store.roundCounts(r.n, r.closesAt)])
    return {
      success: true,
      round: r.n,
      status: closedByAdmin && r.status === 'live' ? 'closed' : r.status,
      paused: !!room?.paused,
      opensAt: r.opensAt,
      closesAt: r.closesAt,
      question: r.question,
      serverNow: new Date(now).toISOString(),
      team: me?.team || null,
      mutedUntil: me?.chat_muted_until && Date.parse(me.chat_muted_until) > now ? me.chat_muted_until : null,
      // words.love = what ❤️ can't say; penalties = points lost this round.
      words, penalties: counts.penalties || noPen(), myPenalties: counts.penaltiesBy?.get(agentNo) || 0, penaltyMax: PENALTY_MAX_PER_AGENT,
      messages: await shape(rows, agentNo),
      // Reaction counts move on older messages too: send the recent ones.
      reactions: after ? Object.fromEntries((await store.reactions(await store.recentIds(r.n, 40), agentNo)).counts) : undefined,
      hidden,
      more: !after && rows.length === FEED_LIMIT,
    }
  }

  async function chatSend(params) {
    const agentNo = agentOf(params)
    const now = clock()
    const cfg = await config()
    if (!cfg.debateEnabled) return fail('debate_off')
    const r = roundOf(cfg, params?.round, now)
    if (!r || r.status !== 'live') return fail('room_closed')
    const text = checkChatText(params?.body)
    if (!text.ok) return fail('chat_text', { reason: text.reason })
    const q = isQualifyingArgument(text.value)
    // The word this agent's side can't say (SQL re-checks the side and
    // decides whether the penalty still applies).
    const [words, me] = await Promise.all([wordsOf(cfg, r, now), store.member(agentNo)])
    const word = words && me?.team ? words[me.team] : null
    const splash = !!word && saysWord(text.value, word)
    const res = await store.chatSend({
      agentNo, round: r.n, body: text.value, replyTo: idOf(params?.replyTo),
      qualifies: q, argKey: q ? argumentKey(text.value) : null, opensAt: r.opensAt, closesAt: r.closesAt, splash,
    })
    if (!res?.ok) return fail(res?.error || 'server_error', { ...(res?.wait ? { wait: Number(res.wait) } : {}), ...(res?.until ? { until: res.until } : {}) })
    return { success: true, id: res.id, counts: !!res.qualifies, splash: !!res.splash, penalty: !!res.penalty, penalties: Number(res.penalties) || 0, penaltyMax: PENALTY_MAX_PER_AGENT }
  }

  /** Suggest (or change) the word the other side can't say next round. */
  async function wordPick(params) {
    const agentNo = agentOf(params)
    const now = clock()
    const cfg = await config()
    if (!cfg.forbiddenWords) return fail('words_off')
    const r = roundOf(cfg, params?.round, now)
    if (!r) return fail('bad_round')
    const w = wordWindow(cfg, r.n)
    if (now < Date.parse(w.from) || now >= Date.parse(w.until)) return fail('picks_closed', { from: w.from, until: w.until })
    const v = checkForbiddenWord(params?.word)
    if (!v.ok) return fail('bad_word', { reason: v.reason })
    if (!await store.throttle(`lib-word:${agentNo}`, 12, 3600)) return fail('slow_down')
    const res = await store.wordPick({ agentNo, round: r.n, word: v.value, from: w.from, until: w.until })
    if (!res?.ok) return fail(res?.error || 'server_error', res?.word ? { word: res.word } : {})
    return { success: true, word: res.word, changesLeft: Number(res.changesLeft) }
  }

  /** Toggle one quick reaction on a message in an open round. */
  async function chatReact(params) {
    const agentNo = agentOf(params)
    const id = idOf(params?.messageId)
    if (!id || !REACTIONS.includes(params?.emoji)) return fail('bad_request')
    const cfg = await config()
    if (!cfg.debateEnabled) return fail('debate_off')
    const r = roundOf(cfg, params?.round, clock())
    if (!r || r.status !== 'live') return fail('room_closed')
    const res = await store.chatReact({ agentNo, messageId: id, emoji: params.emoji, opensAt: r.opensAt, closesAt: r.closesAt })
    return res?.ok ? { success: true, on: !!res.on } : fail(res?.error || 'server_error')
  }

  async function chatReport(params) {
    const agentNo = agentOf(params)
    const id = idOf(params?.messageId)
    if (!id || !REPORT_REASONS.includes(params?.reason)) return fail('bad_request')
    if (!await store.throttle(`lib-report:${agentNo}`, 20, 3600)) return fail('slow_down')
    const res = await store.chatReport(agentNo, id, params.reason)
    return res?.ok ? { success: true, hidden: !!res.hidden } : fail(res?.error || 'server_error')
  }

  // ── Streaming tally ─────────────────────────────────────────────────

  async function runTally({ force = false } = {}) {
    const now = clock()
    const cfg = await config()
    const start = Date.parse(cfg.releaseAt)
    const end = Date.parse(cfg.trackingEndsAt)
    // Counting starts with Closer to You (05:30 IST), before the release.
    const first = Math.min(start, closerStartMs())
    if (!force && (now < first || now > end + LATE_HOURS * 3600_000 || cfg.resultApprovedAt)) return { success: true, skipped: true }
    const startedAt = new Date(now).toISOString()
    try {
      const [rows, teams, invites] = await Promise.all([
        // One read from the mission's start to the end of tracking, with the
        // mission's songs added to the event songs; each tally keeps its own
        // window (they don't overlap).
        store.windowScrobbles(Math.floor(first / 1000), Math.floor(end / 1000), { closer: true }), store.teamMap(), store.allInvites(),
      ])
      const r = tallyEvent({ rows, teams, cfg, startSec: Math.floor(start / 1000), endSec: Math.floor(end / 1000) })
      const c = tallyCloser({ rows, teams, startSec: Math.floor(closerStartMs() / 1000), endSec: Math.floor(closerEndMs() / 1000) })
      await store.saveTally(mergeTally(r.agents, c.agents))
      // Sign-up details for the referral checks (server-only, never shown).
      const keys = invites.length ? await store.agentKeys([...new Set(invites.flatMap((i) => [i.invitee, i.inviter]))]) : new Map()
      const updates = inviteUpdates(invites, r.agents, cfg, startedAt, keys)
      if (updates.length) {
        // Invited friends who already have a pass get their join line (once).
        for (const i of invites) if ((i.status === 'pending' || i.status === 'qualified') && teams.has(i.invitee)) { try { await party.logInviteJoin(i.inviter, i.invitee) } catch { /* the feed never blocks a count */ } }
        // The team bonus line: newly qualified invites only
        // (status read before the update is saved).
        const before = new Map(invites.map((i) => [i.invitee, { inviter: i.inviter, status: i.status }]))
        await store.updateInvites(updates)
        for (const u of updates) {
          const was = before.get(u.invitee)
          if (u.status === 'qualified' && was && was.status !== 'qualified') {
            try { await party.logInvite(was.inviter, u.invitee) } catch { /* the feed never blocks a count */ }
          }
        }
        await store.audit('system', 'invites_updated', { changes: updates.map((u) => ({ invitee: u.invitee, status: u.status, points: u.points })) })
      }
      // Team invite points (+1 a qualified invite, to the inviter's side) go
      // into the same summary, so every screen reads one set of totals.
      const invitePts = inviteTeamTotals(invites, updates, teams, cfg)
      const latest = [r.summary.latestPlayAt, c.summary.latestPlayAt].filter(Boolean).sort().pop() || null
      await store.saveSync({ last_run_at: startedAt, last_ok_at: startedAt, latest_play_at: latest, summary: { ...r.summary, closer: c.summary, invites: invitePts, stats: r.stats, closerStats: c.stats }, error: null })
      return { success: true, stats: r.stats, summary: r.summary, closer: c.summary, inviteChanges: updates.length }
    } catch (e) {
      await store.saveSync({ last_run_at: startedAt, error: String(e?.message || e).slice(0, 300) })
      return fail('tally_failed', { message: String(e?.message || e) })
    }
  }

  // ── Admin ───────────────────────────────────────────────────────────

  async function adminChat(params) {
    const cfg = await config()
    const r = roundOf(cfg, params?.round || 1, clock())
    if (!r) return fail('bad_round')
    const [rows, reports, room, counts] = await Promise.all([
      store.adminMessages(r.n, 300), store.openReports(), store.room(), store.roundCounts(r.n, r.closesAt),
    ])
    const profiles = await store.profiles([...new Set(rows.map((m) => m.agent_no))])
    const muted = await store.mutedMembers()
    const reportsBy = new Map()
    for (const x of reports) { const l = reportsBy.get(x.message_id) || []; l.push(x.reason); reportsBy.set(x.message_id, l) }
    return {
      success: true,
      round: r.n, status: r.status, opensAt: r.opensAt, closesAt: r.closesAt,
      room: { paused: !!room?.paused, closedRounds: room?.closed_rounds || [] },
      participation: debateRound({ participants: counts.participants, members: counts.members }, cfg),
      words: await adminWordsOf(cfg, r, clock()),
      penalties: counts.penalties || noPen(),
      muted: muted.map((m) => ({ agentNo: m.agent_no, codename: null, until: m.chat_muted_until })),
      messages: rows.map((m) => ({
        id: m.id, agentNo: m.agent_no, codename: profiles.get(m.agent_no)?.name || 'Agent', team: m.team, body: m.body,
        status: m.status, at: m.created_at, qualifies: m.qualifies, splash: !!m.splash, penalty: !!m.penalty, reports: (reportsBy.get(m.id) || []).length, reasons: [...new Set(reportsBy.get(m.id) || [])],
      })),
    }
  }

  async function adminWordsOf(cfg, r, now) {
    const [rows, vetoes] = await Promise.all([store.wordTally(r.n), store.wordVetoes(r.n)])
    const by = (t) => rows.filter((x) => x.team === t).sort((a, b) => b.votes - a.votes || Date.parse(a.first_at) - Date.parse(b.first_at)).slice(0, 10)
    const w = wordWindow(cfg, r.n)
    return {
      enabled: cfg.forbiddenWords, from: w.from, until: w.until, locked: now >= Date.parse(r.opensAt),
      // suggestions BY each side (the word lands on the other side)
      suggested: { love: by('love'), people: by('people') },
      banned: { love: teamWord(by('people')), people: teamWord(by('love')) },
      vetoes,
    }
  }

  /** Veto a side's suggestion before the round opens (its next word wins). */
  async function adminVetoWord(params) {
    const cfg = await config()
    const now = clock()
    const r = roundOf(cfg, params?.round, now)
    const team = params?.team
    const word = String(params?.word || '').trim()
    if (!r || !['love', 'people'].includes(team) || !word) return fail('bad_request')
    if (now >= Date.parse(r.opensAt)) return fail('round_started')
    await store.wordVeto(r.n, team, word)
    await store.audit('admin', 'word_vetoed', { round: r.n, suggestedBy: team, word })
    return { success: true, words: await adminWordsOf(cfg, r, now) }
  }

  async function adminModerate(params) {
    const id = idOf(params?.messageId)
    const action = String(params?.op || '') // `op`, not `action`: params.action is the route name
    if (!id || !['remove', 'restore'].includes(action)) return fail('bad_request')
    const ok = await store.setMessageStatus(id, action === 'remove' ? 'removed' : 'visible')
    if (!ok) return fail('not_found')
    await store.resolveReports(id)
    await store.ping()
    await store.audit('admin', `message_${action}`, { messageId: id })
    return { success: true }
  }

  const MUTES = { 15: 15, 60: 60, 1440: 1440 }
  async function adminMute(params) {
    const agentNo = String(params?.agentNo || '').trim().toUpperCase()
    const m = String(params?.minutes)
    const cfg = await config()
    const until = m === '0' ? null : m === 'event' ? new Date(Date.parse(cfg.trackingEndsAt)).toISOString() : MUTES[m] ? new Date(clock() + MUTES[m] * 60_000).toISOString() : undefined
    if (!agentNo || until === undefined) return fail('bad_request')
    const row = await store.updateMember(agentNo, { chat_muted_until: until })
    if (!row) return fail('not_found')
    await store.audit('admin', until ? 'agent_muted' : 'agent_unmuted', { agentNo, until })
    return { success: true, until }
  }

  async function adminRoom(params) {
    const room = await store.room()
    const closed = new Set(room?.closed_rounds || [])
    const patch = {}
    if (typeof params?.paused === 'boolean') patch.paused = params.paused
    if (idOf(params?.closeRound) && idOf(params.closeRound) <= 3) closed.add(idOf(params.closeRound))
    if (idOf(params?.reopenRound)) closed.delete(idOf(params.reopenRound))
    patch.closed_rounds = [...closed].sort()
    await store.updateRoom(patch)
    await store.ping()
    await store.audit('admin', 'room_changed', patch)
    return { success: true, room: { paused: patch.paused ?? !!room?.paused, closedRounds: patch.closed_rounds } }
  }

  /** Health and matching check for the admin panel. */
  async function adminStreaming() {
    const [sync, top] = await Promise.all([store.sync(), store.topTally(30)])
    const names = await store.profiles(top.map((t) => t.agent_no))
    return {
      success: true,
      lastRunAt: sync?.last_run_at || null, lastOkAt: sync?.last_ok_at || null, latestPlayAt: sync?.latest_play_at || null,
      error: sync?.error || null, summary: sync?.summary || null,
      top: top.map((t) => ({ agentNo: t.agent_no, codename: names.get(t.agent_no)?.name || 'Agent', team: t.team, lib: t.lib, rapline: t.rapline, sets: raplineSets(t.by_track), points: t.points, byTrack: t.by_track })),
    }
  }

  return { liveSummary, chatFeed, chatSend, chatReact, chatReport, wordPick, runTally, adminChat, adminModerate, adminMute, adminRoom, adminStreaming, adminVetoWord }
}
