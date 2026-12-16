// City News — the pure part (no Deno/Supabase imports, so Node tests can
// run it). feed.ts reads the rows and the people; this turns them into the
// announcements a viewer may see.
//
// What a viewer gets back is only ever display data: a name (or null for an
// anonymous agent), a card key when the agent's card may be opened, and the
// facts of the moment. Agent numbers stay on the server: rows carry them in
// payload.team / payload.owner, and nothing here copies those out.

/** Feed rows City News reads. Everything else stays recorded for the
 *  features that use it (Dear Diary, Bomb health, rosters, admin) but is not
 *  news: Bomb charges, the daily Signal Sweep and Era lit-up were routine and
 *  filled the feed (about 2 in 3 rows). gda_ready never had a line.
 *  reconnect_completed is each member's own record (Dear Diary): a quest's
 *  one announcement is its reconnect_team row. Old quests whose team could
 *  not be confirmed have none, rather than a line that may name the wrong
 *  partner or only part of the team. */
export const NEWS_TYPES = [
  'reconnect_team', 'district_restored', 'ward_progress', 'ward_completed',
  'level_up', 'side_mission_weekly', 'streak_badge', 'streak_milestone', 'item_dropped',
  'ticket_claimed', 'backup_success', 'ctag_star', 'war_champion', 'redzone_cleared',
]

/** Owner of city-wide rows (Red Zone). Not an agent: never in a Diary, a
 *  roster or a cleanup, and never shown as a name. */
export const CITY_AGENT = 'CITY'

export const HOME_BASE_WARD = 'relay-zero'
export const DISTRICT_MILESTONES = [5, 10, 25, 50, 75, 100]
/** Streak lengths announced without a badge (the 7/30/100 badges keep
 *  their own streak_badge rows). */
export const NEWS_STREAKS = [50, 150, 200, 365]
export const PAGE_SIZE = 20

const COLLAPSE_WINDOW_MS = 2 * 3600 * 1000
const COLLAPSIBLE = new Set(['level', 'item', 'sweep'])

/** A quest's display title, or null for the generic ones ("🤝 Connect (3
 *  agents)") and any that name a district (district names stay out of the
 *  feed). Leading emoji and symbols are dropped. */
export function questTitle(label, districtNames = []) {
  const t = String(label || '').replace(/^[^\p{L}\p{N}]+/u, '').trim()
  if (!t) return null
  if (/^(reconnect quest|reconnect|connect)\b.*\(\d+ agents?\)$/i.test(t)) return null
  const low = t.toLowerCase()
  if (districtNames.some((n) => n && n.length > 2 && low.includes(String(n).toLowerCase()))) return null
  return t.slice(0, 80)
}

/** feed:district:AGENT:DISTRICT → DISTRICT. */
export function districtOfKey(key) {
  return String(key || '').match(/^feed:(?:district|ward):[^:]+:(.+)$/)?.[1] || null
}

export function encodeCursor(row) {
  return row ? `${row.created_at}|${row.id}` : null
}

/** "ISO|id" → { at, id }, or null for anything else. */
export function decodeCursor(raw) {
  const m = String(raw || '').match(/^(\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:?\d{2}))\|(\d{1,18})$/)
  if (!m || !Number.isFinite(Date.parse(m[1]))) return null
  return { at: m[1], id: m[2] }
}

/** Off the quest's district but still part of the team: they restored it,
 *  or (a helper) finished the district they joined from. */
const FINISHED_REASONS = new Set(['restored_here', 'finished'])

/** The joined team at completion, in the order they joined. Not the team:
 *  invited-never-joined, 'left' rows, and members whose attempt lapsed
 *  before the quest finished (refreshMission's _leftDistrict/_leftReason). */
export function teamSnapshot(participants) {
  return (participants || [])
    .filter((p) => p && p.status === 'joined' && !p._expired && p.agent_no
      && (!p._leftDistrict || FINISHED_REASONS.has(p._leftReason)))
    .sort((a, b) => String(a.joined_at || '').localeCompare(String(b.joined_at || '')) || String(a.agent_no).localeCompare(String(b.agent_no)))
    .map((p) => String(p.agent_no))
}

/**
 * rows: rc_feed_events rows, newest first ({ id, agent_no, event_type, payload, dedup_key, created_at }).
 * ctx:
 *   viewer      the agent asking
 *   person(no)  → { name, cardKey? } with privacy applied (name null = anonymous)
 *   blocked     Set of agent numbers blocked either way with the viewer
 *   guides      Map newcomer → [guide agent numbers] (Home Base rows)
 *   districts   content.districts, wards content.wards, goals content.goals
 */
export function buildNews(rows, ctx) {
  const districts = new Map((ctx.districts || []).map((d) => [d.id, d]))
  const districtNames = (ctx.districts || []).map((d) => d.name)
  const wards = [...(ctx.wards || [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
  const goals = new Map((ctx.goals || []).map((g) => [g.id, g]))
  const blocked = ctx.blocked || new Set()
  const person = (no) => ctx.person(no)

  // Ward progress was logged as its own row at the same moment as the
  // restore; it is folded into the restore line instead of being a second one.
  const wardOf = new Map()
  for (const r of rows) {
    if (r.event_type !== 'ward_progress') continue
    const d = districtOfKey(r.dedup_key)
    if (d) wardOf.set(`${r.agent_no}:${d}`, r.payload || {})
  }

  const out = []
  for (const r of rows) {
    const p = r.payload || {}
    const at = r.created_at
    const base = { id: String(r.id), at }
    const city = r.agent_no === CITY_AGENT
    if (!city && r.agent_no !== ctx.viewer && blocked.has(r.agent_no) && r.event_type !== 'reconnect_team') continue
    const actor = city ? { name: null } : person(r.agent_no)
    let item = null

    switch (r.event_type) {
      case 'reconnect_team': {
        const team = (Array.isArray(p.team) ? p.team : []).map(String)
        if (team.length < 2) break
        const goal = goals.get(p.goalId)
        item = { ...base, kind: 'team', actor, team: team.map(person),
          quest: questTitle(p.quest ?? goal?.label, districtNames) }
        break
      }
      case 'district_restored': {
        const dId = districtOfKey(r.dedup_key)
        const d = dId ? districts.get(dId) : null
        const homeBase = d?.ward_id === HOME_BASE_WARD
        const w = dId ? wardOf.get(`${r.agent_no}:${dId}`) : null
        const total = Number(p.restoredTotal) || 0
        item = { ...base, kind: homeBase ? 'homebase' : 'district', actor }
        if (homeBase) {
          const g = (ctx.guides?.get(r.agent_no) || []).filter((no) => no !== r.agent_no && !(blocked.has(no) && no !== ctx.viewer))
          if (g.length) { item.guides = g.slice(0, 2).map(person); item.guideCount = g.length }
        } else if (DISTRICT_MILESTONES.includes(total)) {
          item.milestone = total
        }
        if (!homeBase && w?.wardName && Number(w.totalCount) > 0) {
          item.ward = w.wardName; item.wardDone = Number(w.restoredCount) || 0; item.wardTotal = Number(w.totalCount)
        }
        break
      }
      case 'ward_completed': {
        if (!p.wardName) break
        const i = wards.findIndex((w) => w.name === p.wardName)
        item = { ...base, kind: 'ward', actor, ward: p.wardName, nextWard: i >= 0 ? wards[i + 1]?.name || null : null }
        break
      }
      case 'level_up':
        if (Number(p.level) > 0) item = { ...base, kind: 'level', actor, level: Number(p.level) }
        break
      case 'side_mission_weekly':
        item = { ...base, kind: 'sweep', actor }
        break
      case 'streak_badge':
      case 'streak_milestone':
        if (Number(p.days) > 0) item = { ...base, kind: 'streak', actor, days: Number(p.days) }
        break
      case 'item_dropped':
        item = { ...base, kind: 'item', actor, rarity: p.rarity ? String(p.rarity) : null }
        break
      case 'ticket_claimed':
        item = { ...base, kind: 'ticket', actor }
        break
      case 'backup_success': {
        const owner = p.owner ? String(p.owner) : null
        item = { ...base, kind: 'backup', actor, owner: owner ? person(owner) : { name: null } }
        break
      }
      case 'ctag_star':
        if (p.tag && Number(p.stars) > 0) item = { ...base, kind: 'tag', actor, tag: String(p.tag), stars: Number(p.stars) }
        break
      case 'war_champion':
        if (Number(p.wins) > 0) item = { ...base, kind: 'war', actor, wins: Number(p.wins) }
        break
      case 'redzone_cleared':
        item = { ...base, kind: 'redzone', actor: { name: null }, agents: Number(p.agents) || 0, title: p.title ? String(p.title).slice(0, 60) : null }
        break
      default:
        break
    }
    if (!item) continue

    // The same agent levelling twice in an hour, or a run of item finds, is
    // one line: the newest stands.
    if (COLLAPSIBLE.has(item.kind)) {
      const t = Date.parse(at)
      if (out.some((o) => o.kind === item.kind && o._agent === r.agent_no && Date.parse(o.at) - t < COLLAPSE_WINDOW_MS)) continue
    }
    item._agent = r.agent_no
    out.push(item)
  }
  for (const o of out) delete o._agent
  return out
}

/** Everyone a page of rows names, for one identity + privacy read. */
export function peopleIn(rows) {
  const out = new Set()
  for (const r of rows) {
    if (r.agent_no && r.agent_no !== CITY_AGENT) out.add(String(r.agent_no))
    const p = r.payload || {}
    if (Array.isArray(p.team)) for (const no of p.team) if (no) out.add(String(no))
    if (p.owner) out.add(String(p.owner))
  }
  return [...out]
}
