// Agent Card (Phase 1 of Agent Card · Friends · City Bulletin).
//
// Everything here runs only when an agent opens a card, saves their own,
// reports, blocks or an admin reviews. Nothing is added to the game poll
// except the agent's own card fields (read from the player row the poll
// already selects) and a card_live write when their streak or district %
// changes (handlers.ts).
//
// Privacy, checked here on the server:
//   • cards are looked up by card_key only; no response carries an agent
//     number, email, inventory, XP wallet, tickets or presence;
//   • a block in either direction hides the card ("not available"), and the
//     blocker sees only enough to unblock;
//   • a district shows only while the owner leaves "Show what I'm
//     restoring" on;
//   • bios pass agent-card-rules.js (length, links, contact details,
//     @usernames, blocked words) and can be hidden by reports or an admin.
import type { SupabaseDB, GameContent } from './config.ts'
import { levelFor } from './leveling.ts'
import { getLeaderboard } from './leaderboard.ts'
import { resolveEquippedBadges, parseBadgeId } from './badge-profile.ts'
import { inviteReconnectMission } from './reconnect-missions.ts'
import { validateCodename } from './handlers.ts'
import { cardSignals } from './friends.ts'
import {
  cleanCardKey, normalizeBio, bioProblem, isSkin, skinUnlocked, publicCardView, cardSerial, inviteAvailability,
  REPORT_REASONS, REPORT_HIDE_AT, REPORTS_PER_DAY, BLOCKS_MAX, CHAMPION_PRO_PREFIX, skinChoices,
} from './agent-card-rules.js'
import { isBadgeEditor } from './badge-admin.ts'
import { isPlaylistMaker } from './playlist-vault.ts'
import { displayDistrictName } from './playlist-maker-rules.js'
import {
  publicCreator, ownCreator, creatorHidden, playlistCount, mergePlaylists, isCreatorKind, WORKS_LIMIT, worksOffset, nextOffset,
} from './creator-tags-rules.js'
import { tagsFromRow, chosenTags, ownConnector, ownGuide, ownAmbassador } from './community-tags-rules.js'
import { tagRow } from './referrals.ts'

const CARD_COLS = 'agent_no, codename, mode, card_key, card_bio, card_fav_badge, card_skin, card_show_district, card_share_charge, card_bio_hidden_at, card_bio_locked_until, card_live, avatar_crop, card_tags, guide_optin'
const agentOf = (p: any) => String(p?.agentNo || '').trim().toUpperCase()
const fail = (error: string) => ({ success: false, error })

async function retired(supabase: SupabaseDB, agentNo: string) {
  const { data } = await supabase.from('rc_agents').select('retired_at').eq('agent_no', agentNo).maybeSingle()
  return !data || !!data.retired_at
}

/** The agent's place and row on the cached Rankings board (one rc_cache
 *  read on a hit; the board is rebuilt at most every 30 s for everyone). */
async function boardFor(supabase: SupabaseDB, cardKey: string) {
  const res: any = await getLeaderboard(supabase, {}).catch(() => null)
  const agents: any[] = res?.success ? res.agents : []
  const i = agents.findIndex((a) => a.cardKey === cardKey)
  return i < 0 ? { row: null, place: null } : { row: agents[i], place: i + 1 }
}

function districtOf(content: GameContent, districtId: string | null) {
  if (!districtId) return null
  const d: any = content.districts.find((x: any) => x.id === districtId)
  if (!d) return null
  return { id: d.id, name: d.name, wardName: content.wards.find((w: any) => w.id === d.ward_id)?.name || null }
}

/** The viewer's active district and only the team-quest part of its frozen
 *  goals (goals->reconnect), in the one row the card already reads. */
export async function activeQuest(supabase: SupabaseDB, agentNo: string): Promise<{ districtId: string, goal: any, closed?: boolean, spots?: number | null } | null> {
  const { data } = await supabase.from('rc_player_districts').select('district_id, reconnect:goals->reconnect')
    .eq('agent_no', agentNo).eq('status', 'active').limit(1).maybeSingle()
  if (!data?.district_id) return null
  const q = { districtId: data.district_id as string, goal: (data as any).reconnect || null }
  const v = q.goal?.variant
  if (v !== 'connect' && v !== 'invite') return q
  // Nothing to invite to once the caller's quest here is complete or their
  // team has every seat filled: Invite to Quest (card and Friends) is hidden.
  // The tap still runs every real rule; this only stops offering it.
  const seats = await questSeats(supabase, agentNo, q.districtId).catch(() => ({ closed: false, spots: null }))
  return { ...q, ...seats }
}

/** closed: the caller's team here is complete, or open with no free seat.
 *  spots: free seats on their open team (null before they have one). Two
 *  small indexed reads (their joined seats, then that team's joined count). */
async function questSeats(supabase: SupabaseDB, agentNo: string, districtId: string): Promise<{ closed: boolean, spots: number | null }> {
  const { data: rows } = await supabase.from('rc_reconnect_participants')
    .select('mission_id, mission:rc_reconnect_missions!inner(status, district_id, required_agents)')
    .eq('agent_no', agentNo).eq('status', 'joined').eq('mission.district_id', districtId)
    .in('mission.status', ['open', 'complete'])
  const mine = (rows || []) as any[]
  if (mine.some((r) => r.mission?.status === 'complete')) return { closed: true, spots: 0 }
  const open = mine.find((r) => r.mission?.status === 'open')
  if (!open) return { closed: false, spots: null }
  const need = Number(open.mission.required_agents) || 0
  if (!need) return { closed: false, spots: null }
  const { count } = await supabase.from('rc_reconnect_participants').select('agent_no', { count: 'exact', head: true })
    .eq('mission_id', open.mission_id).eq('status', 'joined')
  const spots = Math.max(0, need - (count || 0))
  return { closed: spots === 0, spots }
}

async function activeDistrictId(supabase: SupabaseDB, agentNo: string): Promise<string | null> {
  const { data } = await supabase.from('rc_player_districts').select('district_id')
    .eq('agent_no', agentNo).eq('status', 'active').limit(1).maybeSingle()
  return data?.district_id || null
}

const SAFE_NO = /^[A-Za-z0-9_-]{1,40}$/
async function blockRows(supabase: SupabaseDB, viewer: string, target: string) {
  // Server-side agent numbers; checked anyway because they go into a filter string.
  if (!SAFE_NO.test(viewer) || !SAFE_NO.test(target)) throw new Error('bad_agent')
  const { data, error } = await supabase.from('rc_social_blocks').select('agent_no, blocked_no')
    .or(`and(agent_no.eq.${viewer},blocked_no.eq.${target}),and(agent_no.eq.${target},blocked_no.eq.${viewer})`)
  if (error) throw new Error(error.message)
  const rows = data || []
  return { blockedByMe: rows.some((r: any) => r.agent_no === viewer), blockedMe: rows.some((r: any) => r.agent_no === target) }
}

/* ── Creator Tags (creator-tags-rules.js) ─────────────────────────────── */

const artUrl = (path: string | null) => (path ? `${Deno.env.get('SUPABASE_URL') || ''}/storage/v1/object/public/badge-art/${path}` : null)

/** What counts toward every tag, from the one summary row the database
 *  keeps current (rc_community_tags: triggers on badge photos, Vault and LIB
 *  playlists, templates and referrals). One primary-key read; a failed read
 *  counts as nothing rather than breaking the card. */
async function creatorCounts(supabase: SupabaseDB, agentNo: string): Promise<{ badge: number, playlist: number, row: any }> {
  if (creatorHidden(agentNo)) return { badge: 0, playlist: 0, row: null }
  const row = await tagRow(supabase, agentNo).catch(() => null)
  return { badge: Number(row?.badge_n) || 0, playlist: Number(row?.playlist_n) || 0, row }
}

/** Maker access, for the owner's private "add your first" nudge only. */
async function creatorAccess(supabase: SupabaseDB, agentNo: string) {
  if (creatorHidden(agentNo)) return {}
  const [badge, playlist] = await Promise.all([
    isBadgeEditor(supabase, agentNo).catch(() => false),
    isPlaylistMaker(supabase, agentNo).catch(() => false),
  ])
  return { badge, playlist }
}

async function unlocksFor(supabase: SupabaseDB, agentNo: string) {
  const [{ count: pro }, { count: restored }, tagSummary] = await Promise.all([
    supabase.from('rc_badges').select('badge_id', { count: 'exact', head: true })
      .eq('agent_no', agentNo).like('badge_id', `${CHAMPION_PRO_PREFIX}%`),
    supabase.from('rc_player_districts').select('district_id', { count: 'exact', head: true })
      .eq('agent_no', agentNo).eq('status', 'restored'),
    tagRow(supabase, agentNo).catch(() => null),
  ])
  return { championPro: (pro || 0) > 0, restored: restored || 0, connectorStars: ownConnector(tagSummary).stars }
}

/** What Invite to Quest says, from what this card already read (the
 *  viewer's active district + quest goal, the other agent's active
 *  district). No eligibility queries on open: those read, and can advance,
 *  quest state. The tap runs the real invite (inviteByCard), every rule
 *  unchanged, and explains a refusal. */
function inviteOption(content: GameContent, viewer: { districtId: string, goal: any } | null, targetDistrictId: string | null, showsDistrict: boolean) {
  const a: any = inviteAvailability(viewer, { districtId: targetDistrictId, showsDistrict })
  return a ? { state: a.state, districtName: districtOf(content, a.districtId)?.name || null } : null
}

/** One agent's card. params.cardKey, or params.self for the caller's own. */
export async function getAgentCard(supabase: SupabaseDB, content: GameContent, params: any) {
  const viewer = agentOf(params)
  const self = params.self === true
  const key = self ? null : cleanCardKey(params.cardKey)
  if (!self && !key) return fail('not_found')

  const playerQ = supabase.from('rc_players').select(CARD_COLS)
  const { data: player } = await (self ? playerQ.eq('agent_no', viewer) : playerQ.eq('card_key', key)).maybeSingle()
  if (!player) return fail('not_found')
  const target = player.agent_no as string
  const isSelf = target === viewer

  const [board, gone, blocks, viewerQuest] = await Promise.all([
    boardFor(supabase, player.card_key),
    isSelf ? Promise.resolve(false) : retired(supabase, target),
    isSelf ? Promise.resolve({ blockedByMe: false, blockedMe: false }) : blockRows(supabase, viewer, target).catch(() => null),
    isSelf ? Promise.resolve(null) : activeQuest(supabase, viewer),
  ])
  if (gone) return fail('not_found')
  // Unreadable block table: treat as blocked rather than risk showing a card.
  if (!blocks || blocks.blockedMe) return fail('not_available')
  if (blocks.blockedByMe) {
    return { success: true, card: { cardKey: player.card_key, serial: cardSerial(player.card_key), codename: player.codename, blocked: true } }
  }

  const [districtId, favMap, reportedReasons, unlocks, friend, signals, creatorN, access] = await Promise.all([
    activeDistrictId(supabase, target),
    player.card_fav_badge
      ? resolveEquippedBadges(supabase, [{ agentNo: target, badgeId: player.card_fav_badge }]).catch(() => new Map())
      : Promise.resolve(new Map()),
    isSelf ? Promise.resolve([] as string[])
      // A bio report counts as done only for the bio it was about: once the
      // bio changes, the viewer can report the new one.
      : supabase.from('rc_card_reports').select('reason, bio_snapshot').eq('target_no', target).eq('reporter', viewer).is('resolved_at', null)
        .limit(REPORT_REASONS.length).then((r: any) => (r.data || [])
          .filter((x: any) => x.reason !== 'bio' || x.bio_snapshot === player.card_bio)
          .map((x: any) => x.reason as string)),
    isSelf ? unlocksFor(supabase, target) : Promise.resolve(null),
    // Friends (Phase 2): one indexed call in the same wave, no extra round trip.
    isSelf ? Promise.resolve('none')
      : Promise.resolve(supabase.rpc('rc_friend_state', { p_me: viewer, p_other: target })).then((r: any) => (r?.error ? 'none' : String(r?.data || 'none'))).catch(() => 'none'),
    // Friend Signals that fit them now ([] unless friends), same wave.
    isSelf ? Promise.resolve([]) : cardSignals(supabase, content, viewer, player.card_key).catch(() => []),
    // Creator Tags: counts for everyone, maker access for the owner only.
    creatorCounts(supabase, target).catch(() => ({ badge: 0, playlist: 0, row: null })),
    isSelf ? creatorAccess(supabase, target) : Promise.resolve({}),
  ])
  const invite = isSelf ? null : inviteOption(content, viewerQuest, districtId, player.card_show_district !== false)

  const xp = Number(board.row?.xp) || 0
  const tags = tagsFromRow(creatorN.row, target, { guideOn: player.guide_optin === true })
  const card: any = (publicCardView as (o: any) => any)({
    player,
    board: board.row,
    place: board.place,
    levelName: board.row ? (levelFor(content, xp).name || '') : '',
    district: districtOf(content, districtId),
    favBadge: favMap.get(target) || null,
    relation: { reportedReasons, friend },
    invite,
    creator: publicCreator(creatorN),
    tags,
    shown: chosenTags(tags, player.card_tags ?? null),
  })
  if (!isSelf && friend === 'friends' && signals.length) card.signals = signals
  if (isSelf) {
    // Only the owner learns why their bio isn't showing, and what's unlocked.
    card.self = true
    card.own = {
      bio: player.card_bio || null,
      bioHidden: !!player.card_bio_hidden_at,
      bioLockedUntil: player.card_bio_locked_until && Date.parse(player.card_bio_locked_until) > Date.now() ? player.card_bio_locked_until : null,
      favBadgeId: player.card_fav_badge || null,
      showDistrict: player.card_show_district !== false,
      shareCharge: player.card_share_charge === true,
      unlocks,
      skins: skinChoices(unlocks || {}),
      // Progress to the next star and the "add your first" nudge: owner only.
      creator: ownCreator(creatorN, access),
      // ARMY Connector numbers and the saved tag choice (null = automatic).
      connector: ownConnector(creatorN.row),
      guide: ownGuide(creatorN.row),
      ambassador: ownAmbassador(creatorN.row),
      cardTags: player.card_tags ?? null,
    }
  }
  return { success: true, card }
}

/** The creations behind a Creator Tag, listed when the tag is tapped.
 *  params.kind 'badge' | 'playlist'; params.cardKey, or params.self. Same
 *  card rules as getAgentCard (card key only, retired / blocked → nothing);
 *  progress to the next star only for the owner. */
export async function getCreatorWorks(supabase: SupabaseDB, content: GameContent, params: any) {
  const viewer = agentOf(params)
  const kind = String(params?.kind || '')
  if (!isCreatorKind(kind)) return fail('bad_kind')
  const self = params.self === true
  const key = self ? null : cleanCardKey(params.cardKey)
  if (!self && !key) return fail('not_found')
  const playerQ = supabase.from('rc_players').select('agent_no, codename, card_key')
  const { data: player } = await (self ? playerQ.eq('agent_no', viewer) : playerQ.eq('card_key', key)).maybeSingle()
  if (!player) return fail('not_found')
  const target = player.agent_no as string
  const isSelf = target === viewer
  if (creatorHidden(target)) return fail('not_found')
  if (!isSelf) {
    const [gone, blocks] = await Promise.all([retired(supabase, target), blockRows(supabase, viewer, target).catch(() => null)])
    if (gone) return fail('not_found')
    if (!blocks || blocks.blockedMe || blocks.blockedByMe) return fail('not_available')
  }

  // "+N more": the next page of WORKS_LIMIT, from the same reads.
  const offset = worksOffset(params?.offset)
  let count = 0
  let works: any[] = []
  let badges: number | null = null
  if (kind === 'badge') {
    const { data, error } = await supabase.from('rc_badge_art')
      .select('id, template_id, storage_path, tpl:rc_badge_catalog!inner(name, active)')
      .eq('uploaded_by', target).eq('active', true).eq('tpl.active', true)
      .order('id', { ascending: false }).limit(1000)
    if (error) return fail('unavailable')
    const rows = data || []
    count = rows.length
    badges = new Set(rows.map((r: any) => r.template_id)).size
    works = rows.slice(offset, offset + WORKS_LIMIT).map((r: any) => ({ url: artUrl(r.storage_path), badge: String(r.tpl?.name || '') }))
  } else {
    const [vault, lib] = await Promise.all([
      supabase.from('generated_playlists').select('playlist_id, name, url, district_id, created_at')
        .eq('agent_no', target).eq('source', 'shared').eq('status', 'active').order('created_at', { ascending: false }).limit(1000),
      supabase.from('rc_lib_maker_playlists').select('platform, url, title, created_at')
        .eq('agent_no', target).order('id', { ascending: false }).limit(1000),
    ])
    if (vault.error || lib.error) return fail('unavailable')
    const vaultRows = vault.data || []
    const libRows = lib.data || []
    count = playlistCount(vaultRows, libRows)
    const district = (id: string | null) => {
      const d: any = id ? content.districts.find((x: any) => x.id === id) : null
      return d ? displayDistrictName(d) : null
    }
    const page = mergePlaylists(vaultRows.map((r: any) => ({ ...r, district: district(r.district_id) })), libRows, { offset })
    // Saves by other agents, for the Vault playlists on this page.
    const listedIds = page.map((p: any) => p.vaultId).filter(Boolean)
    const saves = new Map<string, number>()
    if (listedIds.length) {
      const { data: s } = await supabase.from('rc_playlist_saves').select('playlist_id, agent_no').in('playlist_id', listedIds)
      for (const r of (s || []) as any[]) if (r.agent_no !== target) saves.set(r.playlist_id, (saves.get(r.playlist_id) || 0) + 1)
    }
    works = page.map(({ at: _at, vaultId, ...p }: any) => ({ ...p, saves: vaultId ? (saves.get(vaultId) || 0) : 0 }))
  }
  const out: any = { success: true, kind, codename: player.codename, cardKey: player.card_key, count, badges, works, offset,
    next: nextOffset(offset, count), creator: publicCreator({ [kind]: count }) }
  if (isSelf) out.own = ownCreator({ [kind]: count }, await creatorAccess(supabase, target))?.[kind] || null
  return out
}

/** The caller's own Creator Tags, for the one-time announcement pop-up:
 *  the same counts and access as their card, without the rest of the card.
 *  null for agents who aren't makers and for the admin account. */
export async function getMyCreator(supabase: SupabaseDB, params: any) {
  const agentNo = agentOf(params)
  if (!agentNo || creatorHidden(agentNo)) return { success: true, own: null }
  const [counts, access] = await Promise.all([
    creatorCounts(supabase, agentNo).catch(() => ({ badge: 0, playlist: 0, row: null })),
    creatorAccess(supabase, agentNo),
  ])
  return { success: true, own: ownCreator(counts, access) }
}

/** Save the caller's own card: bio, favourite badge, style, district switch. */
export async function saveAgentCard(supabase: SupabaseDB, _content: GameContent, params: any) {
  const agentNo = agentOf(params)
  const { data: player } = await supabase.from('rc_players')
    .select('agent_no, card_bio, card_bio_locked_until').eq('agent_no', agentNo).maybeSingle()
  if (!player) return fail('not_joined')

  const patch: Record<string, unknown> = {}
  if ('bio' in params) {
    const bio = normalizeBio(params.bio)
    if (bio !== (player.card_bio || null)) {
      if (player.card_bio_locked_until && Date.parse(player.card_bio_locked_until) > Date.now()) return fail('locked')
      const problem = bioProblem(bio)
      if (problem) return fail(problem)
      patch.card_bio = bio
      // New words, fresh start: earlier reports stay on file for the admin
      // (with the old text), and three new ones hide it again.
      patch.card_bio_hidden_at = null
    }
  }
  if ('skin' in params) {
    const skin = String(params.skin || '')
    if (!isSkin(skin)) return fail('bad_skin')
    if (!skinUnlocked(skin, { championPro: false, restored: 0 })) {
      if (!skinUnlocked(skin, await unlocksFor(supabase, agentNo))) return fail('skin_locked')
    }
    patch.card_skin = skin
  }
  if ('favBadgeId' in params) {
    const badgeId = String(params.favBadgeId || '').trim()
    if (!badgeId) patch.card_fav_badge = null
    else {
      if (badgeId.length > 120) return fail('badge_locked')
      // Badge Collection only (the ones with art): the agent's own award row
      // for a catalog template — the same ownership rule as equipping.
      const { templateId } = parseBadgeId(badgeId)
      const [{ data: template }, { data: award }] = await Promise.all([
        supabase.from('rc_badge_catalog').select('id').eq('id', templateId).maybeSingle(),
        supabase.from('rc_badges').select('badge_id').eq('agent_no', agentNo).eq('badge_id', badgeId).maybeSingle(),
      ])
      if (!template || !award) return fail('badge_locked')
      patch.card_fav_badge = badgeId
    }
  }
  if ('showDistrict' in params) patch.card_show_district = params.showDistrict !== false
  // Friends Phase 1: friends (never anyone else) see Low / Dark, opt-in.
  if ('shareCharge' in params) patch.card_share_charge = params.shareCharge === true

  if (!Object.keys(patch).length) return { success: true, unchanged: true }
  const { error } = await supabase.from('rc_players').update(patch).eq('agent_no', agentNo)
  if (error) return fail('save_failed')
  return { success: true }
}

/** Invite to Quest from a card: the caller's own open quest, the real
 *  invite (inviteReconnectMission) with every eligibility, seat and
 *  full-team rule unchanged. The agent number is looked up here, so the
 *  client only ever handles the card key. */
export async function inviteByCard(supabase: SupabaseDB, content: GameContent, params: any) {
  const agentNo = agentOf(params)
  const target = await targetByKey(supabase, params)
  if (!target || target.agent_no === agentNo) return fail('not_found')
  const districtId = await activeDistrictId(supabase, agentNo)
  if (!districtId) return fail('not_eligible')
  // By card key, like the new lobby clients, so the legacy-agent-number log
  // counts only old open tabs (the signal for dropping agent numbers).
  const res: any = await inviteReconnectMission(supabase, content, {
    agentNo, inviteeCardKey: cleanCardKey(params.cardKey), districtId, message: params.message,
  })
  // Same answers the Find teammates drawer gets, minus any agent number.
  return res?.success ? { success: true, inviteeCodename: target.codename } : fail(res?.error || 'invite_failed')
}

async function targetByKey(supabase: SupabaseDB, params: any) {
  const key = cleanCardKey(params.cardKey)
  if (!key) return null
  const { data } = await supabase.from('rc_players').select('agent_no, codename, card_bio').eq('card_key', key).maybeSingle()
  return data || null
}

/** Report a card: one open report per agent, per card, per reason, so a
 *  repeat never counts twice. Only reports about the bio itself can hide it:
 *  three DIFFERENT agents with an open 'bio' report on the bio as it is now
 *  (an edited bio starts again from zero). Codename, photo, harassment and
 *  other reports wait for an admin. */
export async function reportAgentCard(supabase: SupabaseDB, params: any) {
  const reporter = agentOf(params)
  const target = await targetByKey(supabase, params)
  if (!target || target.agent_no === reporter) return fail('not_found')
  const reason = String(params.reason || '')
  if (!REPORT_REASONS.includes(reason)) return fail('bad_reason')
  if (reason === 'bio' && !target.card_bio) return fail('no_bio')
  const note = normalizeBio(params.note)?.slice(0, 200) || null

  const since = new Date(Date.now() - 86_400_000).toISOString()
  const { count } = await supabase.from('rc_card_reports').select('id', { count: 'exact', head: true })
    .eq('reporter', reporter).gt('created_at', since)
  if ((count || 0) >= REPORTS_PER_DAY) return fail('too_many_reports')

  const { error } = await supabase.from('rc_card_reports').insert({
    target_no: target.agent_no, reporter, reason, note, bio_snapshot: target.card_bio || null,
  })
  // 23505: this agent already has this report open (one open row per
  // reporter and reason). Reporting it again changes nothing, so a repeat
  // can never add to the count. The one exception: their open bio report was
  // about an EARLIER bio. It moves to the current bio, still one row, so
  // they count once toward hiding this bio.
  if (error?.code === '23505') {
    if (reason !== 'bio') return { success: true }
    const { data: moved } = await supabase.from('rc_card_reports').update({ bio_snapshot: target.card_bio, note })
      .eq('target_no', target.agent_no).eq('reporter', reporter).eq('reason', 'bio').is('resolved_at', null)
      .neq('bio_snapshot', target.card_bio).select('id')
    if (!(moved || []).length) return { success: true }
  } else if (error) return fail('report_failed')
  if (reason !== 'bio') return { success: true }

  // One row per reporter (the open-report unique index), so this counts
  // distinct agents.
  const { count: open } = await supabase.from('rc_card_reports').select('id', { count: 'exact', head: true })
    .eq('target_no', target.agent_no).eq('reason', 'bio').eq('bio_snapshot', target.card_bio).is('resolved_at', null)
  if ((open || 0) >= REPORT_HIDE_AT) {
    const { data: hidden } = await supabase.from('rc_players').update({ card_bio_hidden_at: new Date().toISOString() })
      .eq('agent_no', target.agent_no).eq('card_bio', target.card_bio).is('card_bio_hidden_at', null).select('agent_no')
    if ((hidden || []).length) {
      await supabase.from('rc_social_audit').insert({ actor: 'system', action: 'bio_auto_hidden', target_no: target.agent_no, detail: { bioReporters: open } })
    }
  }
  return { success: true }
}

export async function blockAgent(supabase: SupabaseDB, params: any) {
  const agentNo = agentOf(params)
  const target = await targetByKey(supabase, params)
  if (!target || target.agent_no === agentNo) return fail('not_found')
  const { count } = await supabase.from('rc_social_blocks').select('blocked_no', { count: 'exact', head: true }).eq('agent_no', agentNo)
  if ((count || 0) >= BLOCKS_MAX) return fail('too_many_blocks')
  const { error } = await supabase.from('rc_social_blocks')
    .upsert({ agent_no: agentNo, blocked_no: target.agent_no }, { onConflict: 'agent_no,blocked_no', ignoreDuplicates: true })
  return error ? fail('block_failed') : { success: true, codename: target.codename }
}

export async function unblockAgent(supabase: SupabaseDB, params: any) {
  const agentNo = agentOf(params)
  const target = await targetByKey(supabase, params)
  if (!target) return fail('not_found')
  const { error } = await supabase.from('rc_social_blocks').delete().eq('agent_no', agentNo).eq('blocked_no', target.agent_no)
  return error ? fail('unblock_failed') : { success: true }
}

/** Settings → Blocked agents. Codename + card key only. */
export async function listBlockedAgents(supabase: SupabaseDB, params: any) {
  const agentNo = agentOf(params)
  const { data: rows } = await supabase.from('rc_social_blocks').select('blocked_no, created_at')
    .eq('agent_no', agentNo).order('created_at', { ascending: false }).limit(BLOCKS_MAX)
  const nos = (rows || []).map((r: any) => r.blocked_no)
  if (!nos.length) return { success: true, blocked: [] }
  const { data: players } = await supabase.from('rc_players').select('agent_no, codename, card_key').in('agent_no', nos)
  const by = new Map<string, any>((players || []).map((p: any) => [p.agent_no, p]))
  return {
    success: true,
    blocked: (rows || []).map((r: any) => by.get(r.blocked_no)).filter(Boolean)
      .map((p: any) => ({ cardKey: p.card_key, codename: p.codename })),
  }
}

// ── Admin ────────────────────────────────────────────────────────────────

/** Open card reports, one entry per reported agent, newest first, with
 *  what each kind of report needs to judge it: the bio, the codename and
 *  the card photo (equipped badge art + framing). */
export async function adminCardReports(supabase: SupabaseDB, _params: any) {
  const { data: reports, error } = await supabase.from('rc_card_reports')
    .select('id, target_no, reporter, reason, note, bio_snapshot, created_at')
    .is('resolved_at', null).order('created_at', { ascending: false }).limit(300)
  if (error) return fail('reports_unavailable')
  const nos = [...new Set((reports || []).flatMap((r: any) => [r.target_no, r.reporter]))]
  const { data: players } = nos.length
    ? await supabase.from('rc_players').select('agent_no, codename, card_key, card_bio, card_bio_hidden_at, card_bio_locked_until, equipped_badge_id, avatar_crop').in('agent_no', nos)
    : { data: [] as any[] }
  const by = new Map<string, any>((players || []).map((p: any) => [p.agent_no, p]))
  const targets: string[] = [...new Set<string>((reports || []).map((r: any) => String(r.target_no)))]
  const art: Map<string, any> = targets.length
    ? await resolveEquippedBadges(supabase, targets.map((t) => ({ agentNo: t, badgeId: by.get(t)?.equipped_badge_id || null }))).catch(() => new Map())
    : new Map()
  const groups = new Map<string, any>()
  for (const r of reports || []) {
    const p: any = by.get(r.target_no) || {}
    if (!groups.has(r.target_no)) {
      const a = art.get(r.target_no)
      groups.set(r.target_no, {
        agentNo: r.target_no, codename: p.codename || r.target_no, cardKey: p.card_key || null,
        bio: p.card_bio || null, bioHidden: !!p.card_bio_hidden_at,
        bioLockedUntil: p.card_bio_locked_until || null,
        photo: a?.artworkUrl ? { artworkUrl: a.artworkUrl, artFrame: a.artFrame || null, crop: p.avatar_crop || null } : null,
        reports: [],
      })
    }
    groups.get(r.target_no).reports.push({
      id: r.id, reason: r.reason, note: r.note, bioSnapshot: r.bio_snapshot, at: r.created_at,
      reporter: by.get(r.reporter)?.codename || r.reporter,
    })
  }
  return { success: true, cards: [...groups.values()] }
}

// Which open reports each admin action closes, and how.
const MODERATION: Record<string, { reasons: string[] | null, resolution: string | null }> = {
  dismiss: { reasons: null, resolution: 'dismissed' },        // reasons from params
  handled: { reasons: null, resolution: 'handled' },          // dealt with elsewhere
  restore_bio: { reasons: ['bio'], resolution: 'bio_restored' },
  clear_bio: { reasons: ['bio'], resolution: 'bio_cleared' },
  lock_bio: { reasons: ['bio'], resolution: 'bio_locked' },
  unlock_bio: { reasons: [], resolution: null },
  rename_codename: { reasons: ['name'], resolution: 'codename_changed' },
  reset_photo: { reasons: ['photo'], resolution: 'photo_reset' },
}

/** Bio: restore_bio | clear_bio | lock_bio (days, 0 = for good) | unlock_bio.
 *  Codename: rename_codename (codename, same rules as Settings).
 *  Photo: reset_photo (unequips the badge photo and its framing).
 *  Any reason: dismiss | handled (params.reasons; default all). */
export async function adminModerateCard(supabase: SupabaseDB, params: any) {
  const agentNo = String(params.targetAgentNo || '').trim().toUpperCase()
  const action = String(params.op || '') // `op`, not `action`: params.action is the route name
  const rule = MODERATION[action]
  if (!agentNo) return fail('target_required')
  if (!rule) return fail('bad_action')
  const now = new Date().toISOString()
  const picked = Array.isArray(params.reasons) ? params.reasons.filter((r: any) => REPORT_REASONS.includes(r)) : []
  const reasons = rule.reasons ?? (picked.length ? picked : REPORT_REASONS)
  const detail: Record<string, unknown> = { reasons }

  let patch: Record<string, unknown> | null = null
  if (action === 'dismiss' && reasons.includes('bio')) patch = { card_bio_hidden_at: null }
  else if (action === 'restore_bio') patch = { card_bio_hidden_at: null }
  else if (action === 'clear_bio') patch = { card_bio: null, card_bio_hidden_at: null }
  else if (action === 'lock_bio') {
    const days = Number(params.days)
    detail.days = days > 0 ? Math.min(days, 365) : 0
    patch = { card_bio: null, card_bio_hidden_at: null, card_bio_locked_until: days > 0 ? new Date(Date.now() + Math.min(days, 365) * 86_400_000).toISOString() : '9999-12-31T00:00:00Z' }
  } else if (action === 'unlock_bio') patch = { card_bio_locked_until: null }
  else if (action === 'reset_photo') patch = { equipped_badge_id: null, avatar_crop: null }
  else if (action === 'rename_codename') {
    const codename = String(params.codename || '').trim()
    const [{ data: agent }, { data: player }] = await Promise.all([
      supabase.from('rc_agents').select('handle').eq('agent_no', agentNo).maybeSingle(),
      supabase.from('rc_players').select('codename').eq('agent_no', agentNo).maybeSingle(),
    ])
    if (!player) return fail('not_found')
    const bad = validateCodename(codename, agentNo, agent?.handle || null)
    if (bad) return fail(bad)
    detail.from = player.codename
    detail.to = codename
    patch = { codename, updated_at: now }
  }

  if (patch) {
    const { error } = await supabase.from('rc_players').update(patch).eq('agent_no', agentNo)
    if (error) return fail(String(error.code) === '23505' && action === 'rename_codename' ? 'codename_taken' : 'moderation_failed')
  }
  if (rule.resolution && reasons.length) {
    await supabase.from('rc_card_reports').update({ resolved_at: now, resolved_by: 'admin', resolution: rule.resolution })
      .eq('target_no', agentNo).in('reason', reasons).is('resolved_at', null)
  }
  await supabase.from('rc_social_audit').insert({ actor: 'admin', action: `card_${action}`, target_no: agentNo, detail })
  return { success: true }
}
