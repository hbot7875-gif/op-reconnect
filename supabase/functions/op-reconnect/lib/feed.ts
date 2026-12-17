// Live City Feed — see migrations/048_rc_feed_events.sql for the "why".
//
// Every call site logs an event with the SAME dedup_key already used for
// that moment's one-time XP/badge award elsewhere in the codebase (prefixed
// `feed:` to keep the namespace separate from rc_xp_ledger's own keys) — so
// Postgres's own ON CONFLICT DO NOTHING is what guarantees exactly one feed
// row per real completion, with no new latch state to track anywhere.
//
// Deliberately excludes anything js/share.js already treats as unleakable —
// district names, old-agent "Guardian" handles, memory text. Payloads only
// ever carry codename-safe, already-public data (ward names are already
// shown in the existing share card, so those are fine).

import { identityMap } from './social-identity.ts'
import { blockedSet } from './social-blocks.ts'
import { cachedJson } from './cache.ts'
import {
  NEWS_TYPES, PAGE_SIZE, HOME_BASE_WARD, buildNews, peopleIn, districtOfKey, teamSnapshot, encodeCursor, decodeCursor,
} from './city-news-rules.js'
import type { SupabaseDB, GameContent } from './config.ts'

export type FeedEventType =
  | 'district_restored' | 'ward_progress' | 'ward_completed'
  | 'level_up' | 'side_mission_daily' | 'side_mission_weekly' | 'bomb_fed'
  | 'streak_badge' | 'reconnect_completed' | 'era_lit' | 'item_dropped' | 'ticket_claimed'
  // City News only (city-news-rules.js); nothing else reads these.
  | 'reconnect_team' | 'streak_milestone' | 'backup_success' | 'ctag_star' | 'war_champion' | 'redzone_cleared'

export async function logFeedEvent(
  supabase: SupabaseDB,
  agentNo: string,
  eventType: FeedEventType,
  payload: Record<string, unknown>,
  dedupKey: string,
) {
  await supabase.from('rc_feed_events').upsert(
    { agent_no: agentNo, event_type: eventType, payload, dedup_key: `feed:${dedupKey}` },
    { onConflict: 'dedup_key', ignoreDuplicates: true },
  )
}

// How recently someone had to poll to still count as "here right now" — the
// live client polls every 90s (main.js), so anything comfortably past two
// polls means the tab is closed or backgrounded, not just between requests.
// Exported so reconnect-missions.ts's invite candidates can use the exact
// same cutoff a "N agents active now" claim uses elsewhere — one definition
// of "online," not two that could quietly drift apart.
export const ONLINE_WINDOW_MS = 3 * 60 * 1000

/** Marks this agent as currently online — called once per real poll
 *  (buildState, handlers.ts), never from the background sync job
 *  (sync-all.ts only ever calls ensureDailyRollups directly, not buildState).
 *  That distinction is what makes this a real presence signal instead of
 *  another activity proxy: unlike raw_streams, which the hourly cron writes
 *  for every agent whether or not they've opened anything, last_seen_at only
 *  ever moves from a live app request. Best-effort — a failed write here
 *  should never break the poll it's riding on. */
export async function markOnline(supabase: SupabaseDB, agentNo: string): Promise<void> {
  await supabase.from('rc_players').update({ last_seen_at: new Date().toISOString() }).eq('agent_no', agentNo)
}

export interface OnlineNow {
  count: number
  codenames: string[]
  agents: { codename: string; districtId: string | null; districtName: string | null; wardName: string | null }[]
  districtCounts: Record<string, number>
}

/** Who's genuinely here right now — count plus enough rows for the City
 *  sheet to name every normally-sized live group and show each one's active
 *  district. Ordered most-recent-first, capped defensively at 50. */
export async function getOnlineNow(supabase: SupabaseDB, content: GameContent, sampleSize = 50): Promise<OnlineNow> {
  const since = new Date(Date.now() - ONLINE_WINDOW_MS).toISOString()
  const { data, count } = await supabase.from('rc_players')
    .select('agent_no, codename', { count: 'exact' })
    .eq('appear_offline', false)
    .gte('last_seen_at', since)
    .order('last_seen_at', { ascending: false })
    // Count/group the whole realistically-online set server-side, but only
    // return codenames for the newest sample below. A busy City must not make
    // a district's compact headcount silently under-report.
    .limit(1000)
  const agentNos = (data || []).map((r: any) => r.agent_no)
  const { data: districtRows } = agentNos.length
    ? await supabase.from('rc_player_districts')
      .select('agent_no, district_id').in('agent_no', agentNos).eq('status', 'active')
    : { data: [] }
  const districtByAgent = new Map((districtRows || []).map((r: any) => [r.agent_no, r.district_id]))
  const districtById = new Map(content.districts.map((d: any) => [d.id, d]))
  const wardById = new Map(content.wards.map((w: any) => [w.id, w]))
  const allAgents = (data || []).map((r: any) => {
    const districtId = districtByAgent.get(r.agent_no) as string | undefined
    const district = districtId ? districtById.get(districtId) as any : null
    return {
      codename: r.codename,
      districtId: districtId || null,
      districtName: district?.name || null,
      wardName: district?.ward_id ? (wardById.get(district.ward_id) as any)?.name || null : null,
    }
  })
  const districtCounts: Record<string, number> = {}
  for (const agent of allAgents) {
    if (agent.districtId) districtCounts[agent.districtId] = (districtCounts[agent.districtId] || 0) + 1
  }
  const agents = allAgents.slice(0, sampleSize)
  return { count: count || 0, codenames: agents.map((r) => r.codename), agents, districtCounts }
}

// ── City News ─────────────────────────────────────────────────────────
// What a viewer gets is built by city-news-rules.js from the rows below.
// No agent numbers leave the server: rows keep them (payload.team, .owner)
// and names come from a 45 s shared copy (City card) or are resolved at
// read time; Appear Offline, retirement and blocks are always read fresh.
// An anonymous agent has no name and no card key, so the client cannot
// link to them.

const NEWS_COLUMNS = 'id, agent_no, event_type, payload, dedup_key, created_at'
// The ticker rotates locally through up to 10 (js/city-news-lines.js
// tickerOrder); 30 rows in the same one cached read leaves room for the
// level-up cap and same-agent collapse to still fill it.
const HOME_POLL_ROWS = 30
const HOME_ITEMS = 10
// The City card's shared copy: fresh enough for a 90 s poll.
const HOME_SHARED_MS = 45_000

type Person = { name: string | null; cardKey?: string }

async function newsRows(supabase: SupabaseDB, limit: number, cursor: { at: string; id: string } | null) {
  let q = supabase.from('rc_feed_events').select(NEWS_COLUMNS).in('event_type', NEWS_TYPES)
  if (cursor) q = q.or(`created_at.lt."${cursor.at}",and(created_at.eq."${cursor.at}",id.lt.${cursor.id})`)
  const { data, error } = await q.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit)
  if (error) throw new Error(error.message)
  return data || []
}

/** Everyone a page of rows names (name + card key) and the Guides behind
 *  any Home Base restore. Not viewer-specific and holds no privacy state, so
 *  the City card can share one copy (cachedJson). Server-only: it holds
 *  agent numbers and never leaves this file. */
async function gatherPeople(supabase: SupabaseDB, content: GameContent | null, rows: any[]) {
  const districts = content?.districts || []
  const homeBaseIds = new Set(districts.filter((d: any) => d.ward_id === HOME_BASE_WARD).map((d: any) => d.id))
  const hbActors = [...new Set(rows
    .filter((r: any) => r.event_type === 'district_restored' && homeBaseIds.has(districtOfKey(r.dedup_key) || ''))
    .map((r: any) => r.agent_no))]
  const assistRows = hbActors.length
    ? await supabase.from('rc_guide_assists').select('guide, newcomer, helped_at')
      .in('newcomer', hbActors).is('removed_at', null).order('helped_at').then((r: any) => r.data || [])
    : []
  const guides: Record<string, string[]> = {}
  for (const a of assistRows as any[]) (guides[a.newcomer] ||= []).push(a.guide)

  const agentNos = [...new Set([...peopleIn(rows), ...(assistRows as any[]).map((a) => a.guide)])]
  const ids = agentNos.length ? await identityMap(supabase, agentNos, { content }) : new Map()
  const people: Record<string, { name: string; cardKey: string | null }> = {}
  for (const no of agentNos) {
    const id = (ids as Map<string, any>).get(no)
    if (id?.codename) people[no] = { name: id.codename, cardKey: id.cardKey || null }
  }
  return { rows, guides, people }
}

/** The page for one viewer. Appear Offline, retirement and blocks are read
 *  fresh on every call (never from the shared copy), so a change applies on
 *  the next poll. If the privacy read fails, everyone but the viewer is
 *  anonymous. */
async function forViewer(supabase: SupabaseDB, content: GameContent | null, viewer: string, g: Awaited<ReturnType<typeof gatherPeople>>) {
  if (!g.rows.length) return []
  const others = Object.keys(g.people).filter((no) => no !== viewer)
  const [blocked, visible] = await Promise.all([
    viewer ? blockedSet(supabase, viewer).catch(() => new Set<string>()) : Promise.resolve(new Set<string>()),
    others.length
      ? supabase.from('rc_players').select('agent_no, appear_offline, rc_agents(retired_at)').in('agent_no', others)
        .then(({ data, error }: any) => {
          const ok = new Set<string>()
          if (error) return ok
          for (const r of data || []) {
            const agent = Array.isArray(r.rc_agents) ? r.rc_agents[0] : r.rc_agents
            if (!r.appear_offline && !agent?.retired_at) ok.add(r.agent_no)
          }
          return ok
        }, () => new Set<string>())
      : Promise.resolve(new Set<string>()),
  ])
  const person = (no: string): Person => {
    const p = g.people[no]
    if (!p || (no !== viewer && (!visible.has(no) || blocked.has(no)))) return { name: null }
    return p.cardKey ? { name: p.name, cardKey: p.cardKey } : { name: p.name }
  }
  return buildNews(g.rows, {
    viewer, person, blocked, guides: new Map(Object.entries(g.guides)),
    districts: content?.districts || [], wards: content?.wards || [], goals: content?.goals || [],
  }).map(withLegacyFields)
}

/** Tabs still running the old ticker read codename/eventType/payload; they
 *  get the same privacy-checked name and only display-safe payload keys. */
const OLD_TYPE: Record<string, string> = {
  homebase: 'district_restored', district: 'district_restored', ward: 'ward_completed', level: 'level_up',
  sweep: 'side_mission_weekly', streak: 'streak_badge', item: 'item_dropped', ticket: 'ticket_claimed',
}
function withLegacyFields(item: any) {
  const payload: Record<string, unknown> = {}
  if (item.level) payload.level = item.level
  if (item.days) payload.days = item.days
  if (item.rarity) payload.rarity = item.rarity
  if (item.kind === 'ward') payload.wardName = item.ward
  return { ...item, ...(item.actor?.cardKey ? { cardKey: item.actor.cardKey } : {}), codename: item.actor?.name || 'An agent', eventType: OLD_TYPE[item.kind] || item.kind, payload, createdAt: item.at }
}

/** The City home card: the newest few announcements, riding the normal poll
 *  (no extra request). */
export async function getCityFeed(supabase: SupabaseDB, viewer: string, content: GameContent | null = null) {
  // One shared copy for every player's poll; only the blocks are per viewer.
  // Rides the game-state poll, so a failure is an empty card, never a
  // failed poll.
  try {
    const shared = await cachedJson(supabase, 'city_news_home_v3', HOME_SHARED_MS,
      async () => gatherPeople(supabase, content, await newsRows(supabase, HOME_POLL_ROWS, null)))
    return (await forViewer(supabase, content, viewer, shared)).slice(0, HOME_ITEMS)
  } catch {
    return []
  }
}

/** See all: one page, loaded only when City News is opened. `next` is null
 *  on the last page. */
export async function getCityNews(supabase: SupabaseDB, content: GameContent, params: any) {
  const viewer = String(params?.agentNo || '').trim().toUpperCase()
  const raw = params?.cursor
  const cursor = raw ? decodeCursor(raw) : null
  if (raw && !cursor) return { success: false, error: 'bad_cursor' }
  try {
    const rows = await newsRows(supabase, PAGE_SIZE, cursor)
    const items = await forViewer(supabase, content, viewer, await gatherPeople(supabase, content, rows))
    return { success: true, items, next: rows.length === PAGE_SIZE ? encodeCursor(rows[rows.length - 1]) : null }
  } catch {
    return { success: false, error: 'news_unavailable' }
  }
}

/** One announcement per completed quest, written where the quest settles
 *  (reconnect-missions.ts), with the team as it stood at that moment. */
export async function logQuestTeam(supabase: SupabaseDB, mission: any) {
  const team = teamSnapshot(mission?._participants)
  if (!mission?.id || team.length < 2) return
  // The quest's title as it was then (one read, once per completed quest).
  const { data: goal } = mission.goal_id
    ? await supabase.from('rc_goals').select('label').eq('id', mission.goal_id).maybeSingle()
    : { data: null }
  await logFeedEvent(supabase, team[0], 'reconnect_team',
    { missionId: mission.id, goalId: mission.goal_id || null, team, quest: goal?.label || null },
    `reconnect-team:${mission.id}`).catch(() => {})
}
