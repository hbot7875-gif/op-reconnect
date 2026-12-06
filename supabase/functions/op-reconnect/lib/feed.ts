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

import { cardField, identityMap, socialField } from './social-identity.ts'
import type { SupabaseDB, GameContent } from './config.ts'

export type FeedEventType =
  | 'district_restored' | 'ward_progress' | 'ward_completed'
  | 'level_up' | 'side_mission_daily' | 'side_mission_weekly' | 'bomb_fed'
  | 'streak_badge' | 'reconnect_completed' | 'era_lit' | 'item_dropped' | 'ticket_claimed'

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

// No agentNo: this list rides in every signed-in game state, and the agent
// number is the secret half of an agent's sign-in. Until the Agent Card it
// was sent (unused) with every entry; cardKey replaces it.
export interface FeedEntry {
  cardKey?: string
  codename: string
  social?: { ig?: string; x?: string }
  eventType: FeedEventType
  payload: Record<string, unknown>
  createdAt: string
}

/** Last N events network-wide, codenames resolved fresh at read time (not
 *  baked into the row at write time) so a later codename change never
 *  leaves a stale identity sitting in old feed entries. */
export async function getCityFeed(supabase: SupabaseDB, limit = 20, content: GameContent | null = null): Promise<FeedEntry[]> {
  const { data: rows } = await supabase.from('rc_feed_events')
    .select('agent_no, event_type, payload, created_at')
    .order('created_at', { ascending: false })
    .limit(limit)
  if (!rows || !rows.length) return []

  const agentNos = [...new Set(rows.map((r: any) => r.agent_no))]
  // Codename + the actor's chosen Instagram / X (signed-in game state only),
  // in the same single query (social-identity.ts).
  const ids = await identityMap(supabase, agentNos, { content })

  // The agent number is the secret half of an agent's identity (onboarding
  // warns never to reveal it) — never fall back to it here if a codename
  // lookup somehow comes up empty. "A signal" reads fine in-fiction and
  // leaks nothing.
  return rows
    .map((r: any) => ({
      ...cardField(ids.get(r.agent_no)),
      codename: ids.get(r.agent_no)?.codename || 'A signal',
      ...socialField(ids.get(r.agent_no)),
      eventType: r.event_type,
      payload: r.payload || {},
      createdAt: r.created_at,
    }))
}
