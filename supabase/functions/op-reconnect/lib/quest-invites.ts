// ReConnect Quest invitations (Dec 2026): a shared Quest link is a real
// invitation to the team it came from.
//
// Invite-only stays the rule. Nobody joins a stranger's team without that
// team's own invitation: a member's invite, or a link a member chose to
// share. "Other teams" offered on an invite page are only teams that have a
// live shared link of their own, and joining one goes through that link.
//
// Joining always runs in one database transaction (rc_quest_join, migration
// 20261201120000), including starting the district for an agent between
// districts, so a cut-off request never leaves a seat, a membership or a
// district attempt behind.
//
// Nothing here runs on an ordinary game load. The saved-invite check runs
// only for an agent with no active district who has saves (both known from
// the player row the poll already reads), at most every 30 minutes, and
// right after a district is restored or lapses.
import type { SupabaseDB, GameContent } from './config.ts'
import { publicQuest } from './quest-share-rules.js'
import {
  refreshMission, participantsFor, findMyMission, myActivePd, currentQuestWaiver,
  questNumbers,
} from './reconnect-missions.ts'
import { seatRule } from './reconnect-seats.ts'
import { freezeGoals } from './districts.ts'
import { activeLeave } from './leave.ts'
import { logEngagementEvent } from './engagement.ts'
import { blockedWithTeam } from './social-blocks.ts'
import { openWards, inviteStateFor, canSaveFor, savedInviteDue, nextSavedUntil, SAVE_DAYS, MAX_SAVES } from './quest-invite-rules.js'

const ID_RE = /^[A-Za-z0-9_-]{22}$/
const SITE = 'https://hopetrackers.org'
const clean = (v: unknown) => String(v ?? '').trim()
const agentOf = (p: any) => clean(p.agentNo).toUpperCase()
async function getPlayer(supabase: SupabaseDB, agentNo: string) {
  const { data } = await supabase.from('rc_players').select('*').eq('agent_no', agentNo).maybeSingle()
  return data || null
}
/** startDistrict's own checks and goal freezing (handlers.ts), passed in by
 *  index.ts so this module doesn't import the whole handler graph. */
export type PrepareStart = (agentNo: string, districtId: string) =>
  Promise<{ ok: true; frozen: any; baseline: any } | { ok: false; error: string }>

async function loadShare(supabase: SupabaseDB, id: string) {
  if (!ID_RE.test(id)) return null
  const { data } = await supabase.from('rc_share_snapshots')
    .select('id, kind, data, created_by, mission_id, expires_at')
    .eq('id', id).eq('kind', 'quest').gt('expires_at', new Date().toISOString()).maybeSingle()
  return data || null
}

async function goalFor(supabase: SupabaseDB, goalId: string | null) {
  if (!goalId) return null
  const { data } = await supabase.from('rc_goals').select('id, label, variant, config').eq('id', goalId).maybeSingle()
  return data || null
}

/** A team's live, identity-free state. Null when the team is gone. */
export async function missionLive(supabase: SupabaseDB, missionId: string | null) {
  if (!missionId) return null
  const { data: row } = await supabase.from('rc_reconnect_missions').select('*').eq('id', missionId).maybeSingle()
  if (!row) return null
  const goal = await goalFor(supabase, row.goal_id)
  const variant = goal?.variant === 'invite' ? 'invite' : 'connect'
  const mission = await refreshMission(supabase, { ...row }, variant, goal?.config || {})
  const participants = await participantsFor(supabase, mission)
  const n = questNumbers(mission, variant, participants)
  const codesTotal = Array.isArray(goal?.config?.ciphers) ? goal.config.ciphers.length : 0
  return {
    missionId: mission.id,
    status: mission.status as string,
    districtId: mission.district_id as string,
    goalId: mission.goal_id as string | null,
    title: mission.sharedTrackProgress?.label || goal?.label || 'ReConnect Quest',
    countingType: n.countingType,
    progress: n.progress, target: n.target,
    joined: n.joined, capacity: mission.required_agents as number,
    openSpots: n.openSpots,
    streamsDone: n.streamsDone,
    codes: codesTotal ? { total: codesTotal, solved: mission.status === 'complete' ? codesTotal : (mission.phase === 'cipher' ? Number(mission.cipher_index) || 0 : 0) } : null,
    expiresAt: mission.expires_at as string,
    memberNos: participants.filter((p: any) => p.status === 'joined').map((p: any) => p.agent_no as string),
    seatRule: seatRule(goal?.config),
  }
}

/** What anyone may see: the frozen share plus the team's live numbers. */
function publicLive(live: Awaited<ReturnType<typeof missionLive>>) {
  if (!live) return null
  const { memberNos: _m, missionId: _id, goalId: _g, seatRule: _s, ...rest } = live
  return rest
}

/** Public: the invite page's data. No names, no agent numbers, no team id. */
export async function getQuestInvite(supabase: SupabaseDB, params: any) {
  const share = await loadShare(supabase, clean(params.id))
  if (!share) return { success: false, error: 'not_found' }
  const live = await missionLive(supabase, share.mission_id)
  return { success: true, quest: publicQuest(share.data || {}), live: publicLive(live) }
}

/** Other teams for this district the viewer could join, each through its
 *  own shared link: open, on the same quest version, with a spot not held
 *  by an invite. Only teams whose members shared a link are ever listed. */
export async function sharedOpenTeams(supabase: SupabaseDB, districtId: string, goalId: string | null, excludeMission?: string | null, limit = 3) {
  if (!goalId) return []
  const { data: open } = await supabase.from('rc_reconnect_missions').select('id')
    .eq('district_id', districtId).eq('goal_id', goalId).eq('status', 'open')
  const ids = (open || []).map((m: any) => m.id).filter((id: string) => id !== excludeMission)
  if (!ids.length) return []
  const { data: shares } = await supabase.from('rc_share_snapshots').select('id, mission_id, created_by, created_at')
    .eq('kind', 'quest').in('mission_id', ids).gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
  const latest = new Map<string, any>()
  for (const s of shares || []) if (!latest.has(s.mission_id)) latest.set(s.mission_id, s)
  const out: any[] = []
  for (const share of latest.values()) {
    if (out.length >= limit) break
    const live = await missionLive(supabase, share.mission_id)
    // The sharer has to still be on the team for the link to stand as an invitation.
    if (!live || live.status !== 'open' || live.openSpots <= 0 || !live.memberNos.includes(share.created_by)) continue
    out.push({ shareId: share.id, missionId: share.mission_id, ...publicLive(live) })
  }
  return out
}

/** What starting a district would do for this agent, without writing
 *  anything: the same rules startDistrict applies. */
async function startCheck(supabase: SupabaseDB, content: GameContent, player: any, districtId: string) {
  const district = content.districts.find((d: any) => d.id === districtId)
  if (!district || district.is_centerpiece) return { ok: false, reason: 'district_unavailable' as const }
  const { data: pdRows } = await supabase.from('rc_player_districts').select('district_id, status, activated_at').eq('agent_no', player.agent_no)
  const restored = new Set<string>((pdRows || []).filter((r: any) => r.status === 'restored').map((r: any) => r.district_id))
  const active = (pdRows || []).find((r: any) => r.status === 'active') || null
  const wardOpen = openWards(content, restored).has(district.ward_id)
  const frozenGoalId = freezeGoals(content, player.mode, district)?.reconnect?.id || null
  return { ok: true, district, restored, active, wardOpen, frozenGoalId }
}

/** The requirement for a locked ward, with real progress: the ward before it. */
function wardRequirement(content: GameContent, district: any, restored: Set<string>) {
  const wards = [...content.wards].sort((a: any, b: any) => a.sort_order - b.sort_order)
  const i = wards.findIndex((w: any) => w.id === district.ward_id)
  const prev = i > 0 ? wards[i - 1] : null
  if (!prev) return null
  const list = content.districts.filter((d: any) => d.ward_id === prev.id && !d.is_centerpiece)
  return { wardName: prev.name, done: list.filter((d: any) => restored.has(d.id)).length, total: list.length }
}

async function completedHere(supabase: SupabaseDB, agentNo: string, districtId: string) {
  const { data: rows } = await supabase.from('rc_reconnect_participants')
    .select('mission_id').eq('agent_no', agentNo).eq('status', 'joined')
  const ids = (rows || []).map((r: any) => r.mission_id)
  if (!ids.length) return null
  const { data } = await supabase.from('rc_reconnect_missions').select('completed_at')
    .in('id', ids).eq('district_id', districtId).eq('status', 'complete')
    .order('completed_at', { ascending: true }).limit(1).maybeSingle()
  return data ? { completedAt: data.completed_at || null } : null
}

/** Signed in: the one answer for this agent and this link. Writes nothing
 *  except remembering the link on the account, so it follows the agent to
 *  another browser or phone (rc_players.quest_invite, 7 days). */
export async function resolveQuestInvite(supabase: SupabaseDB, content: GameContent, params: any) {
  const agentNo = agentOf(params)
  const id = clean(params.id)
  const share = await loadShare(supabase, id)
  if (!share) return { success: true, state: 'not_found' }
  const player = await getPlayer(supabase, agentNo)
  if (!player) return { success: false, error: 'not_joined' }
  const quest = publicQuest(share.data || {})
  const districtId = String(share.data?.districtId || '')
  const district = content.districts.find((d: any) => d.id === districtId)
  if (!district) return { success: true, state: 'not_found', quest }

  const [live, done, check, leave, savedRow] = await Promise.all([
    missionLive(supabase, share.mission_id),
    completedHere(supabase, agentNo, districtId),
    startCheck(supabase, content, player, districtId),
    activeLeave(supabase, agentNo),
    supabase.from('rc_saved_quest_invites').select('district_id').eq('agent_no', agentNo).eq('district_id', districtId)
      .gt('expires_at', new Date().toISOString()).maybeSingle(),
  ])
  const pdHere = check.ok && check.active?.district_id === districtId ? await myActivePd(supabase, agentNo, districtId) : null
  const myGoalId = pdHere?.goals?.reconnect?.id || (check.ok ? check.frozenGoalId : null)
  const myMission = pdHere && myGoalId ? await findMyMission(supabase, agentNo, districtId, { goalId: myGoalId }) : null
  let myStatus: string | null = null
  let soloStreams = false
  if (myMission) {
    const { data: rows } = await supabase.from('rc_reconnect_participants').select('agent_no, status').eq('mission_id', myMission.id)
    myStatus = (rows || []).find((r: any) => r.agent_no === agentNo)?.status || null
    soloStreams = (rows || []).filter((r: any) => r.status === 'joined').length === 1 && myStatus === 'joined'
  }
  const waived = pdHere ? !!(await currentQuestWaiver(supabase, agentNo, districtId)) : false

  let state = inviteStateFor({
    linkHasTeam: !!share.mission_id,
    live: live ? { status: live.status, openSpots: live.openSpots, goalId: live.goalId, missionId: live.missionId } : null,
    completed: !!done,
    restored: check.ok ? check.restored.has(districtId) : false,
    activeDistrictId: check.ok ? check.active?.district_id || null : null,
    restoringThis: !!pdHere,
    waived,
    onLeave: !!leave,
    wardOpen: check.ok ? check.wardOpen : false,
    myGoalId,
    myMissionId: myMission?.id || null,
    myStatus,
    mySolo: soloStreams,
  })
  // A block either way between the visitor and this team: the link reads as
  // ended (never why), the same answer joining it gives.
  if (live?.missionId && !['member', 'completed_self', 'not_found'].includes(state)
    && await blockedWithTeam(supabase, agentNo, live.missionId, [share.created_by]).catch(() => true)) state = 'team_ended'

  // Alternatives only where the visitor can't use this link but could join
  // another team here through that team's own link.
  const wantsAlternatives = ['team_complete', 'team_ended', 'team_full', 'no_team', 'version_mismatch'].includes(state)
  const alternatives = wantsAlternatives && (pdHere || (check.ok && !check.active && check.wardOpen && !done && !leave))
    ? (await sharedOpenTeams(supabase, districtId, myGoalId, live?.missionId || null)).map(({ missionId: _m, ...alt }: any) => alt)
    : []

  const busy = state === 'busy' && check.ok && check.active
    ? content.districts.find((d: any) => d.id === check.active.district_id) : null
  const requirement = state === 'locked' && check.ok ? wardRequirement(content, district, check.restored) : null

  // Follow the agent across browsers: remember the link on the account while
  // there is something left to do with it.
  if (!['member', 'completed_self', 'not_found'].includes(state)) {
    await supabase.from('rc_players').update({ quest_invite: { id, at: new Date().toISOString() } }).eq('agent_no', agentNo)
  }

  return {
    success: true, state, quest, live: publicLive(live),
    district: { id: district.id, name: district.ward_id === 'relay-zero' ? 'Home Base' : district.name, wardId: district.ward_id },
    wardName: content.wards.find((w: any) => w.id === district.ward_id)?.name || null,
    // Restoring the first district (a new agent): this invite's district opens after it.
    firstDistrict: busy ? !!busy.is_tutorial : false,
    completedAt: done?.completedAt || null,
    busy: busy ? { id: busy.id, name: busy.ward_id === 'relay-zero' ? 'Home Base' : busy.name, wardId: busy.ward_id } : null,
    requirement,
    folds: state === 'can_join' && soloStreams,
    saved: !!savedRow?.data,
    canSave: canSaveFor(state, { completed: !!done, restoringHere: !!pdHere }),
    alternatives,
  }
}

/** Join the link's team after the agent confirmed. start=true also starts
 *  the district in the same transaction (an agent between districts). */
export async function joinQuestByInvite(supabase: SupabaseDB, content: GameContent, params: any, prepareStart: PrepareStart) {
  const agentNo = agentOf(params)
  const share = await loadShare(supabase, clean(params.id))
  if (!share?.mission_id) return { success: false, error: 'invite_ended' }
  const { data: mission } = await supabase.from('rc_reconnect_missions').select('id, district_id, goal_id, status').eq('id', share.mission_id).maybeSingle()
  if (!mission) return { success: false, error: 'invite_ended' }
  const goal = await goalFor(supabase, mission.goal_id)
  // The sharer must still be on the team for their link to stand as an invite.
  const { data: sharer } = await supabase.from('rc_reconnect_participants').select('status')
    .eq('mission_id', mission.id).eq('agent_no', share.created_by).maybeSingle()
  if (sharer?.status !== 'joined') return { success: false, error: 'invite_ended' }
  // A block either way with the link owner or anyone on the team ends the
  // link for this agent, however old the link or saved invite is.
  if (await blockedWithTeam(supabase, agentNo, mission.id, [share.created_by]).catch(() => true)) {
    return { success: false, error: 'invite_ended' }
  }

  let start: any = null
  if (params.start === true) {
    const prepared = await prepareStart(agentNo, mission.district_id)
    if (!prepared.ok) return { success: false, error: prepared.error }
    start = { goals: prepared.frozen, baseline: prepared.baseline }
  }
  const rule = seatRule(goal?.config)
  const { data, error } = await supabase.rpc('rc_quest_join', {
    p_agent: agentNo, p_mission: mission.id, p_start: start, p_respect_invites: true,
    p_invited_by: share.created_by || null, p_local_seats: rule ? rule.localSeats : null, p_helper_seats: rule ? rule.helperSeats : null,
  })
  if (error) return { success: false, error: 'join_failed' }
  if (!data?.joined) return { success: false, error: data?.error || 'join_failed' }
  await afterJoin(supabase, agentNo, mission, goal)
  await logEngagementEvent(supabase, { agentNo, eventType: start ? 'quest_link_start_join' : 'quest_link_join', districtId: mission.district_id }).catch(() => {})
  return { success: true, joined: true, started: !!data.started, districtId: mission.district_id }
}

/** Housekeeping once someone is on a team: the link and any save for that
 *  district are done with, and a partner alert there has served its purpose. */
export async function afterJoin(supabase: SupabaseDB, agentNo: string, mission: any, goal: any) {
  await Promise.all([
    supabase.from('rc_players').update({ quest_invite: null, saved_invite_alert: null }).eq('agent_no', agentNo),
    supabase.from('rc_saved_quest_invites').delete().eq('agent_no', agentNo).eq('district_id', mission.district_id),
    supabase.from('rc_reconnect_match_alerts').update({ active: false, updated_at: new Date().toISOString() })
      .eq('agent_no', agentNo).eq('district_id', mission.district_id),
  ])
  const { data: fresh } = await supabase.from('rc_reconnect_missions').select('*').eq('id', mission.id).maybeSingle()
  if (fresh) await refreshMission(supabase, fresh, goal?.variant === 'invite' ? 'invite' : 'connect', goal?.config || {})
}

async function syncSavedUntil(supabase: SupabaseDB, agentNo: string) {
  const { data } = await supabase.from('rc_saved_quest_invites').select('expires_at').eq('agent_no', agentNo)
  await supabase.from('rc_players').update({ saved_invites_until: nextSavedUntil((data || []).map((r: any) => r.expires_at), Date.now()) })
    .eq('agent_no', agentNo)
}

/** Save for next district: interest in this district's quest for 14 days.
 *  No spot is held and the team is not told. */
export async function saveQuestInvite(supabase: SupabaseDB, content: GameContent, params: any) {
  const agentNo = agentOf(params)
  const share = await loadShare(supabase, clean(params.id))
  const districtId = String(share?.data?.districtId || '')
  if (!share || !content.districts.some((d: any) => d.id === districtId)) return { success: false, error: 'not_found' }
  return await saveInviteFor(supabase, agentNo, share, districtId, { clearPending: true })
}

/** The save itself, shared with City Bulletin's plan delivery (which saves
 *  the planner's team link for an interested agent who is busy elsewhere or
 *  finds the team full). clearPending: the agent saved the link they were
 *  looking at, so it no longer waits on their screen. */
export async function saveInviteFor(
  supabase: SupabaseDB, agentNo: string, share: { id: string; mission_id?: string | null }, districtId: string,
  opts: { clearPending?: boolean; keepExisting?: boolean } = {},
) {
  if (await completedHere(supabase, agentNo, districtId)) return { success: false, error: 'already_completed' }
  const now = new Date()
  const { data: existing } = await supabase.from('rc_saved_quest_invites').select('district_id')
    .eq('agent_no', agentNo).gt('expires_at', now.toISOString())
  // keepExisting: an automatic save never replaces a link the agent saved
  // for this district themselves.
  if (opts.keepExisting && (existing || []).some((r: any) => r.district_id === districtId)) return { success: true, kept: true }
  const others = (existing || []).filter((r: any) => r.district_id !== districtId)
  if (others.length >= MAX_SAVES) return { success: false, error: 'too_many_saved' }
  const { error } = await supabase.from('rc_saved_quest_invites').upsert({
    agent_no: agentNo, district_id: districtId, share_id: share.id, mission_id: share.mission_id || null,
    saved_at: now.toISOString(), expires_at: new Date(now.getTime() + SAVE_DAYS * 86400000).toISOString(),
    notified_mission_id: null, notified_at: null,
  }, { onConflict: 'agent_no,district_id' })
  if (error) return { success: false, error: 'save_failed' }
  if (opts.clearPending) await supabase.from('rc_players').update({ quest_invite: null }).eq('agent_no', agentNo)
  await syncSavedUntil(supabase, agentNo)
  return { success: true }
}

export async function listSavedQuestInvites(supabase: SupabaseDB, content: GameContent, params: any) {
  const agentNo = agentOf(params)
  const { data } = await supabase.from('rc_saved_quest_invites').select('district_id, share_id, saved_at, expires_at')
    .eq('agent_no', agentNo).gt('expires_at', new Date().toISOString()).order('saved_at', { ascending: false })
  return {
    success: true,
    saved: (data || []).map((r: any) => {
      const d = content.districts.find((x: any) => x.id === r.district_id)
      return { districtId: r.district_id, districtName: d?.ward_id === 'relay-zero' ? 'Home Base' : (d?.name || r.district_id), wardId: d?.ward_id || null, shareId: r.share_id, savedAt: r.saved_at, expiresAt: r.expires_at }
    }),
  }
}

export async function removeSavedQuestInvite(supabase: SupabaseDB, params: any) {
  const agentNo = agentOf(params)
  const districtId = clean(params.districtId)
  await supabase.from('rc_saved_quest_invites').delete().eq('agent_no', agentNo).eq('district_id', districtId)
  const { data: player } = await supabase.from('rc_players').select('saved_invite_alert').eq('agent_no', agentNo).maybeSingle()
  if (player?.saved_invite_alert?.districtId === districtId) {
    await supabase.from('rc_players').update({ saved_invite_alert: null }).eq('agent_no', agentNo)
  }
  await syncSavedUntil(supabase, agentNo)
  return { success: true }
}

/** The bell entry for a saved invite was seen and put aside; the save stays. */
export async function dismissSavedInviteAlert(supabase: SupabaseDB, params: any) {
  await supabase.from('rc_players').update({ saved_invite_alert: null }).eq('agent_no', agentOf(params))
  return { success: true }
}

/** The link remembered on the account was dealt with or put aside. */
export async function clearQuestInvite(supabase: SupabaseDB, params: any) {
  await supabase.from('rc_players').update({ quest_invite: null }).eq('agent_no', agentOf(params))
  return { success: true }
}

/** Re-check saved invites for an agent with no active district. Called from
 *  buildState only when savedInviteDue says so (no query otherwise). Returns
 *  the bell entry to show, or null. */
export async function evaluateSavedInvites(supabase: SupabaseDB, content: GameContent, player: any, restored: Set<string>, opts: { districtJustEnded?: string | null } = {}) {
  const agentNo = player.agent_no
  const nowIso = new Date().toISOString()
  // Finishing a district's quest ends interest in it.
  if (opts.districtJustEnded && restored.has(opts.districtJustEnded)) {
    await supabase.from('rc_saved_quest_invites').delete().eq('agent_no', agentNo).eq('district_id', opts.districtJustEnded)
  }
  const { data: rows } = await supabase.from('rc_saved_quest_invites').select('*').eq('agent_no', agentNo)
  const saves = rows || []
  const expired = saves.filter((r: any) => r.expires_at <= nowIso).map((r: any) => r.district_id)
  if (expired.length) await supabase.from('rc_saved_quest_invites').delete().eq('agent_no', agentNo).in('district_id', expired)
  const live = saves.filter((r: any) => r.expires_at > nowIso)

  let alert: any = null
  const dropped = new Set<string>()
  const leave = live.length ? await activeLeave(supabase, agentNo) : null
  for (const save of live) {
    if (leave || alert) break
    const district = content.districts.find((d: any) => d.id === save.district_id)
    if (!district || restored.has(district.id)) {
      await supabase.from('rc_saved_quest_invites').delete().eq('agent_no', agentNo).eq('district_id', save.district_id)
      dropped.add(save.district_id)
      continue
    }
    if (!openWards(content, restored).has(district.ward_id)) continue
    if (await completedHere(supabase, agentNo, district.id)) {
      await supabase.from('rc_saved_quest_invites').delete().eq('agent_no', agentNo).eq('district_id', save.district_id)
      dropped.add(save.district_id)
      continue
    }
    const goalId = freezeGoals(content, player.mode, district)?.reconnect?.id || null
    const team = await missionLive(supabase, save.mission_id)
    let pick: { shareId: string; missionId: string; kind: 'saved' | 'other'; openSpots: number } | null = null
    if (team && team.status === 'open' && team.openSpots > 0 && team.goalId === goalId && save.share_id) {
      pick = { shareId: save.share_id, missionId: team.missionId, kind: 'saved', openSpots: team.openSpots }
    } else {
      // The saved team filled up or finished: interest in the district stays,
      // and another team with its own shared link can be suggested instead.
      const [other] = await sharedOpenTeams(supabase, district.id, goalId, save.mission_id, 1)
      if (other) pick = { shareId: other.shareId, missionId: other.missionId, kind: 'other', openSpots: other.openSpots }
    }
    // A team they're blocked with is never announced (joining it is refused).
    if (pick && await blockedWithTeam(supabase, agentNo, pick.missionId).catch(() => true)) pick = null
    // One bell per team: a team already announced isn't announced again.
    if (pick && pick.missionId !== save.notified_mission_id) {
      alert = {
        kind: pick.kind, shareId: pick.shareId, districtId: district.id,
        districtName: district.ward_id === 'relay-zero' ? 'Home Base' : district.name, wardId: district.ward_id,
        openSpots: pick.openSpots, at: nowIso,
      }
      await supabase.from('rc_saved_quest_invites').update({ notified_mission_id: pick.missionId, notified_at: nowIso })
        .eq('agent_no', agentNo).eq('district_id', district.id)
    }
  }
  // What is left, from what was read above (no second read).
  const remaining = live.filter((r: any) => !dropped.has(r.district_id))
  await supabase.from('rc_players').update({
    saved_invites_checked_at: nowIso,
    saved_invites_until: nextSavedUntil(remaining.map((r: any) => r.expires_at), Date.now()),
    ...(alert ? { saved_invite_alert: alert } : {}),
  }).eq('agent_no', agentNo)
  return alert || null
}

export { savedInviteDue }

export const questInviteUrl = (id: string) => `${SITE}/share/quest/${id}`
