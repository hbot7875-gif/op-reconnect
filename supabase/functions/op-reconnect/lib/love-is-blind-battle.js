// IS LOVE BLIND? — the Streaming Battle screen's lists (read-only).
//
// * Rankings: agents ordered by their event streaming points, straight from
//   the existing per-agent tally (rc_lib_tally, written by the streaming
//   count). Nothing here counts, awards or changes points. Debate and invite
//   points never enter it. Locked until the song is out.
// * Team members: each side's roster by codename. An Instagram / X username
//   shows only for agents who switched "show my socials" on (socials_public,
//   off by default). Agent numbers and private account details never leave
//   the server.
import { eventPhase, LIB_TEAMS } from './love-is-blind-rules.js'

const fail = (error, extra = {}) => ({ success: false, error, ...extra })
const agentOf = (p) => String(p?.agentNo || '').trim().toUpperCase()
const TEAMS = LIB_TEAMS.map((t) => t.id)
export const RANK_LIMIT = 50
export const ROSTER_PAGE = 40
const IG_RE = /^[A-Za-z0-9._]{1,30}$/
const X_RE = /^[A-Za-z0-9_]{1,15}$/
const norm = (s) => String(s || '').normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/^@/, '').trim()

/** Public handles of one agent: Instagram (unless the account name came
 *  from X) and X, each only if it looks like a real username. */
export function socialsOf(row) {
  if (!row) return {}
  const out = {}
  const ig = String(row.handle || '').replace(/^@/, '').trim()
  if (row.handle_source !== 'x' && IG_RE.test(ig)) out.instagram = ig
  const x = String(row.x_handle || '').replace(/^@/, '').trim()
  if (X_RE.test(x)) out.x = x
  return out
}

/** Points first, then streams counted; equal points share a rank (1, 2, 2, 4). */
export function rankRows(rows) {
  const sorted = [...rows].sort((a, b) => (b.points - a.points) || (b.streams - a.streams) || String(a.agent_no).localeCompare(String(b.agent_no)))
  let rank = 0
  return sorted.map((r, i) => {
    if (i === 0 || r.points !== sorted[i - 1].points) rank = i + 1
    return { ...r, rank }
  })
}

export function createLibBattle(store, clock, config) {
  async function me(agentNo) {
    const m = await store.member(agentNo)
    return m?.team ? m : null
  }

  /** Rankings for All / one side, with the caller's own place. */
  async function ranks(params) {
    const agentNo = agentOf(params)
    const cfg = await config()
    if (!cfg.enabled) return fail('event_off')
    if (eventPhase(cfg, clock()) === 'pre') return fail('locked', { opensAt: cfg.releaseAt })
    const mine = await me(agentNo)
    if (!mine) return fail('team_required')
    if (!await store.throttle(`lib-ranks:${agentNo}`, 40, 60)) return fail('slow_down')
    const team = TEAMS.includes(params?.team) ? params.team : null
    const tally = (await store.allTally())
      .filter((t) => t.team && (!team || t.team === team))
      .map((t) => ({ agent_no: t.agent_no, team: t.team, points: Number(t.points) || 0, streams: (Number(t.lib_counted) || 0) + (Number(t.rap_counted) || 0) }))
      .filter((t) => t.points > 0 || t.agent_no === agentNo)
    const ranked = rankRows(tally)
    const top = ranked.slice(0, RANK_LIMIT)
    const self = ranked.find((r) => r.agent_no === agentNo) || null
    const names = await store.profiles([...top.map((r) => r.agent_no), agentNo])
    const shape = (r) => ({ rank: r.rank, codename: names.get(r.agent_no)?.name || 'Agent', avatar: names.get(r.agent_no)?.avatar || null, team: r.team, points: r.points, streams: r.streams, mine: r.agent_no === agentNo })
    return {
      success: true,
      team,
      total: ranked.length,
      items: top.map(shape),
      // Your own place, even outside the top list. Filtered to the other
      // side, you're not in it.
      me: team && team !== mine.team ? null : self ? shape(self) : { rank: null, codename: names.get(agentNo)?.name || 'Agent', team: mine.team, points: 0, streams: 0, mine: true },
    }
  }

  /** One side's members, by codename; socials only for those who opted in. */
  async function roster(params) {
    const agentNo = agentOf(params)
    const cfg = await config()
    if (!cfg.enabled) return fail('event_off')
    const mine = await me(agentNo)
    if (!mine) return fail('team_required')
    if (!await store.throttle(`lib-roster:${agentNo}`, 40, 60)) return fail('slow_down')
    const team = TEAMS.includes(params?.team) ? params.team : mine.team
    const q = norm(params?.q)
    const page = Math.max(0, Math.min(100, Number.isInteger(Number(params?.page)) ? Number(params.page) : 0))
    const rows = await store.teamRoster(team)
    const identity = !!await store.socialIdentityLive?.()
    const open = identity ? rows.map((r) => r.agent_no) : rows.filter((r) => r.socials_public).map((r) => r.agent_no)
    const [names, socials] = await Promise.all([store.profiles(rows.map((r) => r.agent_no)), identity ? store.identitySocials(open) : store.socials([...new Set([...open, agentNo])])])
    const all = rows.map((r) => {
      const s = identity || r.socials_public ? socialsOf(socials.get(r.agent_no)) : {}
      return { mine: r.agent_no === agentNo, codename: names.get(r.agent_no)?.name || 'Agent', avatar: names.get(r.agent_no)?.avatar || null, ...s }
    })
      .filter((x) => !q || norm(x.codename).includes(q) || norm(x.instagram).includes(q) || norm(x.x).includes(q))
      .sort((a, b) => (b.mine - a.mine) || a.codename.localeCompare(b.codename))
    const own = socialsOf(socials.get(agentNo))
    return {
      success: true,
      team,
      size: rows.length,
      total: all.length,
      page,
      more: all.length > (page + 1) * ROSTER_PAGE,
      items: all.slice(page * ROSTER_PAGE, (page + 1) * ROSTER_PAGE),
      // For the switch: is it on, and which usernames would it show?
      socials: identity ? { identity: true, on: true, has: {} } : { on: !!mine.socials_public, has: { instagram: !!own.instagram, x: !!own.x } },
    }
  }

  /** "Show my Instagram / X on the party list" — off unless switched on. */
  async function setSocials(params) {
    const agentNo = agentOf(params)
    const cfg = await config()
    if (!cfg.enabled) return fail('event_off')
    const mine = await me(agentNo)
    if (!mine) return fail('team_required')
    if (!await store.throttle(`lib-socials:${agentNo}`, 20, 3600)) return fail('slow_down')
    const on = params?.on === true
    const row = await store.updateMember(agentNo, { socials_public: on })
    if (!row) return fail('server_error')
    await store.audit(agentNo, 'socials_public', { on })
    return { success: true, on }
  }

  return { ranks, roster, setSocials }
}
