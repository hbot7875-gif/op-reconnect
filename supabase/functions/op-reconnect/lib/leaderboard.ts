// Ranking screen — codename, mode, XP and level for every joined agent.
// Codenames are public (handlers.ts); agent numbers never leave this file.

import type { SupabaseDB } from './config.ts'
import { loadContent } from './config.ts'
import { levelFor } from './leveling.ts'
import { resolveEquippedBadges } from './badge-profile.ts'
import { activeRankingRows } from './ranking-rules.js'
import { cachedJsonRev } from './cache.ts'
import { socialState, identityAll, socialField } from './social-identity.ts'
import { tagsFromRow, rankingPins } from './community-tags-rules.js'

// The board is the same for every agent and changes slowly (XP lands on
// polls, badges on awards), so it's computed once per 30s into rc_cache
// (lib/cache.ts) and every other request is a single row read. Measured
// ~1.0s per request before; the five round trips below only run on a miss.
const LEADERBOARD_CACHE_MS = 30_000
const LEADERBOARD_KEY = 'leaderboard_v4'

/** Drop the shared board so the next open is rebuilt (a Guide's symbol was
 *  just switched on or off). */
export async function dropLeaderboardCache(supabase: SupabaseDB) {
  await supabase.from('rc_cache').delete().eq('key', LEADERBOARD_KEY)
}

export async function getLeaderboard(supabase: SupabaseDB, _params: Record<string, unknown>) {
  // Usernames ride in the cached board; cachedJsonRev never serves one built
  // under an older username revision or another phase (social-identity.ts).
  const content = await loadContent(supabase)
  const live = (await socialState(supabase, content)).phase === 'live'
  const agents = await cachedJsonRev(supabase, LEADERBOARD_KEY, LEADERBOARD_CACHE_MS, live ? 'live' : 'off',
    () => computeLeaderboard(supabase, live))
  if (!Array.isArray(agents)) return { success: false, error: 'leaderboard_unavailable' }
  return { success: true, agents }
}

async function computeLeaderboard(supabase: SupabaseDB, live = false) {
  const content = await loadContent(supabase)
  const [{ data, error }, ids] = await Promise.all([
    supabase.rpc('rc_leaderboard'),
    live ? identityAll(supabase, true) : Promise.resolve(null),
  ])
  if (error) throw new Error(error.message)
  // Retirement is intentionally a soft delete, so rc_players and the XP
  // ledger remain as historical records. rc_leaderboard therefore still
  // returns them unless this public response explicitly gates against the
  // authoritative rc_agents.retired_at flag.
  // Districts owned = districts this agent restored themselves (their own
  // rc_player_districts row reached 'restored'). Not visits, contributions,
  // ReConnect help or placed collectibles. Display only: the order stays XP.
  const [{ data: activeAgents }, { data: profiles }, { data: restoredRows }, tagRes] = await Promise.all([
    supabase.from('rc_agents').select('agent_no').is('retired_at', null),
    supabase.from('rc_players').select('agent_no, equipped_badge_id, card_key, card_tags, guide_optin'),
    supabase.from('rc_player_districts').select('agent_no').eq('status', 'restored').range(0, 9999),
    // Community Tags: the summary the Agent Card reads (kept current by
    // triggers), once per board rebuild for every agent, never per row.
    supabase.from('rc_community_tags').select('agent_no, badge_n, playlist_n, connector_q, guide_n, ambassador_n').range(0, 9999),
  ])
  // A failed tag read shows no pins rather than failing the board.
  const tagRows = new Map<string, any>((tagRes.error ? [] : tagRes.data || []).map((r: any) => [r.agent_no, r]))
  const cardTags = new Map<string, any>((profiles || []).map((p: any) => [p.agent_no, p.card_tags ?? null]))
  const guidesOn = new Set<string>((profiles || []).filter((p: any) => p.guide_optin === true).map((p: any) => p.agent_no))
  const pinsFor = (agentNo: string) => rankingPins(tagsFromRow(tagRows.get(agentNo), agentNo, { guideOn: guidesOn.has(agentNo) }), cardTags.get(agentNo) ?? null)
  const owned = new Map<string, number>()
  for (const r of restoredRows || []) owned.set(r.agent_no, (owned.get(r.agent_no) || 0) + 1)
  const active = new Set((activeAgents || []).map((a: any) => String(a.agent_no)))
  const activeProfiles = (profiles || []).filter((p: any) => active.has(String(p.agent_no)))
  // Keyed by agent_no, not codename — codenames are only checked against the
  // owning agent's own agent number/handle (handlers.ts's validateCodename),
  // never against every OTHER agent's codename, so two agents landing on the
  // same one is a reachable state. agent_no is the real unique identity;
  // it's read here purely as an internal join key and dropped below —
  // never part of the `agents` shape this returns to the client.
  const icons = new Map(activeProfiles.map((p: any) => [p.agent_no, p.equipped_badge_id]))
  // The Agent Card key (never the agent number): tapping a row opens the card.
  const cardKeys = new Map(activeProfiles.map((p: any) => [p.agent_no, p.card_key || null]))
  // (13) One batched resolve for the whole board instead of N lookups —
  // real Badge Collection artwork where it applies, null (client falls back
  // to badges.js) for legacy ids.
  const artwork = await resolveEquippedBadges(
    supabase, activeProfiles.map((p: any) => ({ agentNo: p.agent_no, badgeId: p.equipped_badge_id || null })),
  )

  const agents = activeRankingRows(data || [], active).map((row: any) => ({
    codename: row.codename,
    mode: row.mode,
    xp: Number(row.xp) || 0,
    level: levelFor(content, Number(row.xp) || 0).level,
    districtsOwned: owned.get(row.agent_no) || 0,
    equippedBadgeId: icons.get(row.agent_no) || null,
    equippedBadgeArtwork: artwork.get(row.agent_no) || null,
    ...socialField(ids?.get(row.agent_no)),
    ...(cardKeys.get(row.agent_no) ? { cardKey: cardKeys.get(row.agent_no) } : {}),
    // Tag icons beside the codename: the agent's first two chosen tags as
    // [code, stars] (b, p, c); counts stay on the card.
    ...(pinsFor(row.agent_no) ? { pins: pinsFor(row.agent_no) } : {}),
  }))

  return agents
}
