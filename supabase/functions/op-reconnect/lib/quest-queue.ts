// ReConnect Quest: Queued to Join (Dec 2026). Rules in quest-queue-rules.js,
// tables and the locked join in migration 20261226120000_rc_quest_queue.sql.
//
// - Asking while restoring another district records consent up front
//   (bulletin.ts bulletinInterest, autoJoin). Interests from before that need
//   the asker's OK after approval (allowAutoJoin).
// - The leader approves (approveQueue) or cancels (cancelQueue); the asker
//   withdraws by undoing their request (withdrawQueue).
// - The join runs only in the asker's own game refresh, in the same refresh
//   that marks their district restored (handlers.ts). A lapse never joins.
// - No seat is held. Everything is checked again at join time.
// Nothing here runs on an ordinary game load.
import type { SupabaseDB, GameContent } from './config.ts'
import { blockedWithTeam, agentNoByCardKey } from './social-blocks.ts'
import { openWards } from './quest-invite-rules.js'
import { finishedDistrictQuest } from './reconnect-missions.ts'
import { seatRule } from './reconnect-seats.ts'
import { logEngagementEvent } from './engagement.ts'
import { questFits, wardsAfter, endReasonFor, QUIET_ENDS } from './quest-queue-rules.js'

const clean = (v: unknown) => String(v ?? '').trim()
const agentOf = (p: any) => clean(p.agentNo).toUpperCase()
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const fail = (error: string) => ({ success: false, error })

export function districtName(content: GameContent, id: string | null) {
  const d = content.districts.find((x: any) => x.id === id)
  return d ? (d.ward_id === 'relay-zero' ? 'Home Base' : d.name) : (id || '')
}

async function codenames(supabase: SupabaseDB, nos: string[]) {
  const { data } = await supabase.from('rc_players').select('agent_no, codename').in('agent_no', [...new Set(nos)])
  return new Map<string, string>((data || []).map((r: any) => [r.agent_no, r.codename]))
}

async function note(supabase: SupabaseDB, agentNo: string, n: Record<string, unknown>) {
  await supabase.rpc('rc_quest_queue_note', { p_agent: agentNo, p_note: { id: crypto.randomUUID(), at: new Date().toISOString(), ...n } })
}

async function setMyQueue(supabase: SupabaseDB, agentNo: string, view: any) {
  await supabase.from('rc_players').update({ quest_queue: view }).eq('agent_no', agentNo)
}

/** Clear the asker's card state, only if it is about this team. */
async function clearMyQueue(supabase: SupabaseDB, agentNo: string, missionId: string) {
  await supabase.from('rc_players').update({ quest_queue: null }).eq('agent_no', agentNo).eq('quest_queue->>missionId', missionId)
}

/** Why an asker can't be queued for this team now, or null.
 *  'available' and 'here': they can simply be invited. */
export async function queueBlock(
  supabase: SupabaseDB, content: GameContent, asker: string, districtId: string, goalId: string | null, missionId: string, leader: string,
): Promise<{ why: string | null; activeDistrictId: string | null }> {
  const { data: rows } = await supabase.from('rc_player_districts').select('district_id, status').eq('agent_no', asker)
  const active = (rows || []).find((r: any) => r.status === 'active')?.district_id || null
  if (!active) return { why: 'available', activeDistrictId: null }
  if (active === districtId) return { why: 'here', activeDistrictId: active }
  const restored = new Set<string>((rows || []).filter((r: any) => r.status === 'restored').map((r: any) => r.district_id))
  if (restored.has(districtId)) return { why: 'district_already_restored', activeDistrictId: active }
  if ((await finishedDistrictQuest(supabase, districtId, [asker])).size) return { why: 'already_completed', activeDistrictId: active }
  if (!questFits(content.goals, districtId, goalId)) return { why: 'quest_varies', activeDistrictId: active }
  const district = content.districts.find((d: any) => d.id === districtId)
  if (!district || district.is_centerpiece || !wardsAfter(openWards, content, restored, active).has(district.ward_id)) {
    return { why: 'ward_locked', activeDistrictId: active }
  }
  if (await blockedWithTeam(supabase, asker, missionId, [leader]).catch(() => true)) return { why: 'blocked', activeDistrictId: active }
  return { why: null, activeDistrictId: active }
}

/** Short reason on the leader's row when Approve & queue isn't offered. */
export const QUEUE_WHY_TEXT: Record<string, string> = {
  district_already_restored: 'Restored it already',
  already_completed: 'Finished this quest',
  quest_varies: 'Not eligible to join this team',
  ward_locked: 'Ward not open yet',
  blocked: 'Not eligible to join this team',
  queued_elsewhere: 'Already waiting to join another team',
}

async function loadTeamPost(supabase: SupabaseDB, me: string, postId: string) {
  if (!UUID_RE.test(postId)) return null
  const { data: post } = await supabase.from('rc_bulletin_posts').select('id, agent_no, kind, district_id, mission_id')
    .eq('id', postId).eq('agent_no', me).eq('kind', 'team').maybeSingle()
  return post?.mission_id ? post : null
}

export async function approveQueue(supabase: SupabaseDB, content: GameContent, params: any) {
  const me = agentOf(params)
  const post = await loadTeamPost(supabase, me, clean(params.postId))
  if (!post) return fail('not_found')
  const asker = await agentNoByCardKey(supabase, params.cardKey)
  if (!asker || asker === me) return fail('not_found')
  const [{ data: interest }, { data: mission }, { data: seats }] = await Promise.all([
    supabase.from('rc_bulletin_interest').select('active, auto_join_ok_at').eq('post_id', post.id).eq('agent_no', asker).maybeSingle(),
    supabase.from('rc_reconnect_missions').select('id, status, expires_at, goal_id, district_id').eq('id', post.mission_id).maybeSingle(),
    supabase.from('rc_reconnect_participants').select('agent_no, status').eq('mission_id', post.mission_id),
  ])
  if (!interest?.active) return fail('not_interested')
  if (!mission || mission.status !== 'open' || Date.parse(mission.expires_at) <= Date.now()) return fail('mission_closed')
  if (!(seats || []).some((r: any) => r.agent_no === me && r.status === 'joined')) return fail('not_on_team')
  if ((seats || []).some((r: any) => r.agent_no === asker && r.status === 'joined')) return fail('already_member')
  const { why, activeDistrictId } = await queueBlock(supabase, content, asker, mission.district_id, mission.goal_id, mission.id, me)
  if (why) return fail(why === 'available' || why === 'here' ? 'invite_instead' : why)

  const okAt = interest.auto_join_ok_at || null
  const { error } = await supabase.from('rc_quest_queue').upsert({
    mission_id: mission.id, agent_no: asker, district_id: mission.district_id, goal_id: mission.goal_id, post_id: post.id,
    approved_by: me, approved_at: new Date().toISOString(), ok_at: okAt, status: 'queued', ended_reason: null, ended_at: null,
  }, { onConflict: 'mission_id,agent_no' })
  if (error) return fail(error.code === '23505' ? 'queued_elsewhere' : 'queue_failed')

  const names = await codenames(supabase, [me])
  const view = {
    missionId: mission.id, postId: post.id, districtId: mission.district_id, districtName: districtName(content, mission.district_id),
    leader: names.get(me) || null, after: districtName(content, activeDistrictId), status: okAt ? 'queued' : 'needs_ok',
    approvedAt: new Date().toISOString(), expiresAt: mission.expires_at,
  }
  await setMyQueue(supabase, asker, view)
  await note(supabase, asker, { k: okAt ? 'approved' : 'needs_ok', who: view.leader, districtName: view.districtName, after: view.after })
  return { success: true, queue: view.status }
}

export async function cancelQueue(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  const post = await loadTeamPost(supabase, me, clean(params.postId))
  if (!post) return fail('not_found')
  const asker = await agentNoByCardKey(supabase, params.cardKey)
  if (!asker) return fail('not_found')
  await supabase.from('rc_quest_queue').update({ status: 'cancelled', ended_reason: 'cancelled', ended_at: new Date().toISOString() })
    .eq('mission_id', post.mission_id).eq('agent_no', asker).eq('status', 'queued')
  await clearMyQueue(supabase, asker, post.mission_id)
  return { success: true }
}

/** The asker undid their request (bulletinInterest off): their queue for
 *  that post's team ends quietly. */
export async function withdrawQueue(supabase: SupabaseDB, agentNo: string, postId: string) {
  const { data: rows } = await supabase.from('rc_quest_queue').update({ status: 'withdrawn', ended_reason: 'withdrawn', ended_at: new Date().toISOString() })
    .eq('agent_no', agentNo).eq('post_id', postId).eq('status', 'queued').select('mission_id')
  for (const r of rows || []) await clearMyQueue(supabase, agentNo, r.mission_id)
}

/** The leader removed their post: its queues end quietly (a post simply
 *  closing after 3 days doesn't end them). */
export async function endPostQueues(supabase: SupabaseDB, postId: string) {
  const { data: rows } = await supabase.from('rc_quest_queue').update({ status: 'cancelled', ended_reason: 'post_removed', ended_at: new Date().toISOString() })
    .eq('post_id', postId).eq('status', 'queued').select('agent_no, mission_id')
  for (const r of rows || []) await clearMyQueue(supabase, r.agent_no, r.mission_id)
}

/** The asker allows auto-join after approval (interests from before). */
export async function allowAutoJoin(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  const postId = clean(params.postId)
  if (!UUID_RE.test(postId)) return fail('not_found')
  const now = new Date().toISOString()
  const { data: rows } = await supabase.from('rc_quest_queue').update({ ok_at: now })
    .eq('agent_no', me).eq('post_id', postId).eq('status', 'queued').is('ok_at', null).select('mission_id')
  await supabase.from('rc_bulletin_interest').update({ auto_join_ok_at: now }).eq('post_id', postId).eq('agent_no', me)
  if (!(rows || []).length) {
    const { data: live } = await supabase.from('rc_quest_queue').select('ok_at').eq('agent_no', me).eq('post_id', postId).eq('status', 'queued').maybeSingle()
    if (!live) return fail('not_queued')
  }
  const { data: p } = await supabase.from('rc_players').select('quest_queue').eq('agent_no', me).maybeSingle()
  if (p?.quest_queue?.postId === postId) await setMyQueue(supabase, me, { ...p.quest_queue, status: 'queued' })
  return { success: true, queue: 'queued' }
}

export async function dismissQueueNotes(supabase: SupabaseDB, params: any) {
  await supabase.from('rc_players').update({ quest_queue_notes: null }).eq('agent_no', agentOf(params))
  return { success: true }
}

type Prepare = (agentNo: string, districtId: string) => Promise<{ ok: true; frozen: any; baseline: any } | { ok: false; error: string }>

async function endQueue(supabase: SupabaseDB, content: GameContent, r: any, reason: string) {
  const { data: ended } = await supabase.from('rc_quest_queue').update({ status: 'ended', ended_reason: reason, ended_at: new Date().toISOString() })
    .eq('mission_id', r.mission_id).eq('agent_no', r.agent_no).eq('status', 'queued').select('agent_no')
  await clearMyQueue(supabase, r.agent_no, r.mission_id)
  if ((ended || []).length && !QUIET_ENDS.has(reason) && reason !== 'already_member') {
    await note(supabase, r.agent_no, { k: 'ended', reason, districtName: districtName(content, r.district_id) })
  }
  return { joined: false, reason }
}

async function joinOne(supabase: SupabaseDB, content: GameContent, r: any, prepare: Prepare) {
  const { data: leaderSeat } = await supabase.from('rc_reconnect_participants').select('status')
    .eq('mission_id', r.mission_id).eq('agent_no', r.approved_by).maybeSingle()
  if (leaderSeat?.status !== 'joined') return endQueue(supabase, content, r, 'leader_left')
  if (await blockedWithTeam(supabase, r.agent_no, r.mission_id, [r.approved_by]).catch(() => true)) return endQueue(supabase, content, r, 'blocked')
  if (!questFits(content.goals, r.district_id, r.goal_id)) return endQueue(supabase, content, r, 'quest_changed')
  const prepared = await prepare(r.agent_no, r.district_id)
  if (!prepared.ok) return endQueue(supabase, content, r, endReasonFor(prepared.error))
  if ((prepared.frozen?.reconnect?.id || null) !== r.goal_id) return endQueue(supabase, content, r, 'quest_changed')
  const rule = seatRule(content.goals.find((g: any) => g.id === r.goal_id)?.config)
  const { data, error } = await supabase.rpc('rc_quest_queue_join', {
    p_agent: r.agent_no, p_mission: r.mission_id, p_start: { goals: prepared.frozen, baseline: prepared.baseline },
    p_local_seats: rule ? rule.localSeats : null, p_helper_seats: rule ? rule.helperSeats : null,
  })
  if (error) return { joined: false, reason: 'error' }   // left queued; the next restore tries again
  if (!data?.joined) {
    if (data?.error === 'not_queued' || data?.error === 'needs_ok') return { joined: false, reason: data.error }
    return endQueue(supabase, content, r, endReasonFor(data?.error))
  }
  const names = await codenames(supabase, [r.agent_no, r.approved_by])
  const dName = districtName(content, r.district_id)
  await Promise.all([
    clearMyQueue(supabase, r.agent_no, r.mission_id),
    supabase.from('rc_saved_quest_invites').delete().eq('agent_no', r.agent_no).eq('district_id', r.district_id),
    note(supabase, r.agent_no, { k: 'joined', role: 'member', who: names.get(r.approved_by) || null, districtName: dName }),
    note(supabase, r.approved_by, { k: 'joined', role: 'leader', who: names.get(r.agent_no) || null, districtName: dName }),
  ])
  await logEngagementEvent(supabase, { agentNo: r.agent_no, eventType: 'invite_accepted', districtId: r.district_id, metadata: { via: 'queue' } }).catch(() => {})
  return { joined: true, districtId: r.district_id }
}

/** Called by handlers.ts only in the refresh that just marked this agent's
 *  district RESTORED. Joins everyone on this team's queue who is ready now
 *  (restored since approval, nothing active), earliest approval first, so
 *  a seat goes by approval order when it's short. Returns this agent's own
 *  outcome, or null when they have no live queue. */
export async function runQueueOnRestore(supabase: SupabaseDB, content: GameContent, player: any, prepare: Prepare) {
  const me = player.agent_no
  const { data: mine } = await supabase.from('rc_quest_queue').select('*').eq('agent_no', me).eq('status', 'queued').maybeSingle()
  if (!mine) {
    if (player.quest_queue) await supabase.from('rc_players').update({ quest_queue: null }).eq('agent_no', me)
    return null
  }
  if (!mine.ok_at) return { joined: false, reason: 'needs_ok' }
  const { data: rows } = await supabase.from('rc_quest_queue').select('*')
    .eq('mission_id', mine.mission_id).eq('status', 'queued').not('ok_at', 'is', null).order('approved_at')
  const others = (rows || []).filter((r: any) => r.agent_no !== me).map((r: any) => r.agent_no)
  const ready = new Set<string>([me])
  if (others.length) {
    const { data: pds } = await supabase.from('rc_player_districts').select('agent_no, status, completed_at').in('agent_no', others)
    for (const no of others) {
      const mineRows = (pds || []).filter((p: any) => p.agent_no === no)
      const q = (rows || []).find((r: any) => r.agent_no === no)
      if (mineRows.some((p: any) => p.status === 'active')) continue
      if (mineRows.some((p: any) => p.status === 'restored' && p.completed_at && Date.parse(p.completed_at) >= Date.parse(q.approved_at))) ready.add(no)
    }
  }
  let own: any = null
  for (const r of rows || []) {
    if (!ready.has(r.agent_no)) continue
    const res = await joinOne(supabase, content, r, prepare)
    if (r.agent_no === me) own = res
  }
  return own
}
