// Friends Phase 3: War of Cards "Invite a friend" (from inside the room)
// and Backup Pass "Ask a friend" (for the agent's normal, public request).
//
// One read builds each picker (rc_friend_invite_list, plus one batched
// tester / album read for War of Cards). A send is one RPC
// (rc_friend_invite) that re-checks friendship, leave and every limit, and
// delivers on the friend's own poll (friend_signal.sig). Agent numbers stay
// here: pickers and sends speak card keys.

import type { SupabaseDB, GameContent } from './config.ts'
import { resolveEquippedBadges } from './badge-profile.ts'
import { cleanCardKey } from './agent-card-rules.js'
import { requestView } from './friends-rules.js'
import { isAlbumEra, ALBUM_SIZE } from './album-rules.js'
import { wocPick, backupPick, backupAskCtx, INVITE_ERRORS, BACKUP_ASKS_PER_REQUEST, WOC_ROOM_SEATS } from './friends-invite-rules.js'
import { myActivePd, findFrozenGoal, ownerRawProgress } from './backup-pass.ts'

const agentOf = (p: any) => String(p?.agentNo || '').trim().toUpperCase()
const fail = (error: string) => ({ success: false, error })

async function inviteList(supabase: SupabaseDB, me: string, requestId: string | null) {
  const { data, error } = await supabase.rpc('rc_friend_invite_list', { p_me: me, p_request: requestId })
  if (error) return null
  return Array.isArray(data) ? data : []
}
async function artFor(supabase: SupabaseDB, rows: any[]) {
  const withBadge = rows.filter((r) => r.no && r.badgeId)
  if (!withBadge.length) return new Map<string, any>()
  return await resolveEquippedBadges(supabase, withBadge.map((r) => ({ agentNo: r.no, badgeId: r.badgeId }))).catch(() => new Map())
}

/* ── War of Cards ───────────────────────────────────────────────────────── */

/** The sender's room, if they sit in one that's waiting with a free seat. */
async function openRoomOf(supabase: SupabaseDB, me: string) {
  const { data: seat } = await supabase.from('rc_run_ami_seats').select('room_id').eq('agent_no', me).is('left_at', null).maybeSingle()
  if (!seat) return { error: 'no_room' }
  const [{ data: room }, { data: seats }] = await Promise.all([
    supabase.from('rc_run_ami_rooms').select('id, code, status').eq('id', seat.room_id).maybeSingle(),
    supabase.from('rc_run_ami_seats').select('agent_no').eq('room_id', seat.room_id).is('left_at', null),
  ])
  if (!room) return { error: 'no_room' }
  if (room.status !== 'waiting') return { error: 'room_started' }
  const seated = new Set<string>((seats || []).map((s: any) => s.agent_no))
  if (seated.size >= WOC_ROOM_SEATS) return { error: 'room_full' }
  return { room, seated }
}

/** Who may play: a tester, or anyone holding the full Album. Batched. */
async function playAccess(supabase: SupabaseDB, agentNos: string[]) {
  const out = new Set<string>()
  if (!agentNos.length) return out
  const [{ data: testers }, { data: covers }] = await Promise.all([
    supabase.from('rc_run_ami_testers').select('agent_no').in('agent_no', agentNos),
    supabase.from('rc_album_covers').select('agent_no, era').in('agent_no', agentNos),
  ])
  for (const t of testers || []) out.add(t.agent_no)
  const eras = new Map<string, Set<string>>()
  for (const c of covers || []) {
    if (!isAlbumEra(c.era)) continue
    if (!eras.has(c.agent_no)) eras.set(c.agent_no, new Set())
    eras.get(c.agent_no)!.add(c.era)
  }
  for (const [no, set] of eras) if (set.size >= ALBUM_SIZE) out.add(no)
  return out
}

export async function wocInviteFriends(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  const r: any = await openRoomOf(supabase, me)
  if (r.error) return fail(r.error)
  const rows = await inviteList(supabase, me, null)
  if (!rows) return fail('friends_unavailable')
  const access = await playAccess(supabase, rows.map((x: any) => x.no))
  const listed = rows
    .map((x: any) => ({ x, state: wocPick(x, { access: access.has(x.no), seated: r.seated.has(x.no) }) }))
    .filter((o: any) => o.state)
  const art = await artFor(supabase, listed.map((o: any) => o.x))
  return {
    success: true,
    seatsFree: WOC_ROOM_SEATS - r.seated.size,
    friends: listed.map((o: any) => ({ ...requestView(o.x, art.get(o.x.no)), at: undefined, state: o.state })),
  }
}

export async function wocInviteFriend(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  const key = cleanCardKey(params.cardKey)
  if (!key) return fail('not_friends')
  const { data: friend } = await supabase.from('rc_players').select('agent_no, codename').eq('card_key', key).maybeSingle()
  if (!friend || friend.agent_no === me) return fail('not_friends')
  const r: any = await openRoomOf(supabase, me)
  if (r.error) return fail(r.error)
  if (r.seated.has(friend.agent_no)) return fail('not_available')
  if (!(await playAccess(supabase, [friend.agent_no])).has(friend.agent_no)) return fail('no_access')
  const { data, error } = await supabase.rpc('rc_friend_invite', {
    p_me: me, p_other: friend.agent_no, p_kind: 'woc', p_ref: String(r.room.id), p_ctx: { code: r.room.code },
  })
  if (error) return fail('invite_failed')
  if (!data?.ok) return fail(INVITE_ERRORS.includes(data?.error) ? data.error : 'invite_failed')
  return { success: true, codename: friend.codename }
}

/* ── Backup Pass ────────────────────────────────────────────────────────── */

/** The agent's own request that is still open to anyone (nobody joined). */
async function openRequestOf(supabase: SupabaseDB, me: string) {
  const { data } = await supabase.from('rc_backup_requests').select('*')
    .eq('owner_agent_no', me).eq('status', 'open').maybeSingle()
  if (!data || Date.parse(data.expires_at) <= Date.now()) return null
  return data
}

export async function backupAskFriends(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  const req = await openRequestOf(supabase, me)
  if (!req) return fail('no_open_request')
  const rows = await inviteList(supabase, me, String(req.id))
  if (!rows) return fail('friends_unavailable')
  const listed = rows.map((x: any) => ({ x, state: backupPick(x) })).filter((o: any) => o.state)
  const asked = rows.filter((x: any) => x.asked).length
  const art = await artFor(supabase, listed.map((o: any) => o.x))
  // Ready friends first, then the rest in the list's own order.
  listed.sort((a: any, b: any) => (a.state === 'ready' ? 0 : 1) - (b.state === 'ready' ? 0 : 1))
  return {
    success: true,
    asksLeft: Math.max(0, BACKUP_ASKS_PER_REQUEST - asked),
    friends: listed.map((o: any) => ({ ...requestView(o.x, art.get(o.x.no)), at: undefined, state: o.state })),
  }
}

export async function backupAskFriend(supabase: SupabaseDB, content: GameContent, params: any) {
  const me = agentOf(params)
  const key = cleanCardKey(params.cardKey)
  if (!key) return fail('not_friends')
  const { data: friend } = await supabase.from('rc_players').select('agent_no, codename').eq('card_key', key).maybeSingle()
  if (!friend || friend.agent_no === me) return fail('not_friends')
  const req = await openRequestOf(supabase, me)
  if (!req) return fail('no_open_request')
  const pd = await myActivePd(supabase, me, req.district_id)
  const goal = pd ? findFrozenGoal(pd, req.goal_kind, req.goal_ref) : null
  const progress = goal && pd ? await ownerRawProgress(supabase, me, pd.activated_at, goal.keys).catch(() => 0) : 0
  const district = (content.districts || []).find((d: any) => d.id === req.district_id)
  const ctx = backupAskCtx({
    requestId: req.id, districtName: district?.name, goalLabel: goal?.label, goalKind: req.goal_kind,
    boostedTarget: req.boosted_target, ownerProgress: progress, expiresAt: req.expires_at,
  })
  const { data, error } = await supabase.rpc('rc_friend_invite', { p_me: me, p_other: friend.agent_no, p_kind: 'backup', p_ref: String(req.id), p_ctx: ctx })
  if (error) return fail('invite_failed')
  if (!data?.ok) return fail(INVITE_ERRORS.includes(data?.error) ? data.error : 'invite_failed')
  return { success: true, codename: friend.codename }
}

/** The friend's Backup Pass cards, made current when the bell opens (one
 *  call, only when such a card shows): what's still to go now and the
 *  deadline, or open: false once someone joined or it ended. Only for asks
 *  this agent actually received. Keyed by signal id. */
export async function backupAskStatus(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  const ids = (Array.isArray(params.ids) ? params.ids : []).map((v: unknown) => Number(v))
    .filter((n: number) => Number.isSafeInteger(n) && n > 0).slice(0, 6)
  if (!ids.length) return { success: true, asks: {} }
  const { data: sigs } = await supabase.from('rc_friend_signals').select('id, ref')
    .in('id', ids).eq('to_no', me).eq('kind', 'backup')
  const asks: Record<string, any> = {}
  await Promise.all((sigs || []).map(async (s: any) => {
    const { data: req } = await supabase.from('rc_backup_requests').select('*').eq('id', s.ref).maybeSingle()
    if (!req || req.status !== 'open' || Date.parse(req.expires_at) <= Date.now()) { asks[s.id] = { open: false }; return }
    const pd = await myActivePd(supabase, req.owner_agent_no, req.district_id)
    const goal = pd ? findFrozenGoal(pd, req.goal_kind, req.goal_ref) : null
    const progress = goal && pd ? await ownerRawProgress(supabase, req.owner_agent_no, pd.activated_at, goal.keys).catch(() => 0) : 0
    const c = backupAskCtx({ requestId: req.id, goalKind: req.goal_kind, boostedTarget: req.boosted_target, ownerProgress: progress, expiresAt: req.expires_at })
    asks[s.id] = { open: true, r: c.r, e: c.e }
  }))
  return { success: true, asks }
}

/** Help on a friend's row: their Backup Pass request that is open to anyone
 *  (district, goal, what's still to go now, deadline). Friends only; one
 *  read on tap. Accepting is the normal joinBackupRequest. */
export async function friendBackupDetail(supabase: SupabaseDB, content: GameContent, params: any) {
  const me = agentOf(params)
  const key = cleanCardKey(params.cardKey)
  if (!key) return fail('not_friends')
  const { data: friend } = await supabase.from('rc_players').select('agent_no, codename').eq('card_key', key).maybeSingle()
  if (!friend || friend.agent_no === me) return fail('not_friends')
  const { data: fr } = await supabase.from('rc_friends').select('friend_no').eq('agent_no', me).eq('friend_no', friend.agent_no).maybeSingle()
  if (!fr) return fail('not_friends')
  const req = await openRequestOf(supabase, friend.agent_no)
  if (!req) return fail('request_taken')
  const pd = await myActivePd(supabase, friend.agent_no, req.district_id)
  const goal = pd ? findFrozenGoal(pd, req.goal_kind, req.goal_ref) : null
  const progress = goal && pd ? await ownerRawProgress(supabase, friend.agent_no, pd.activated_at, goal.keys).catch(() => 0) : 0
  const district = (content.districts || []).find((d: any) => d.id === req.district_id)
  const c = backupAskCtx({ requestId: req.id, districtName: district?.name, goalLabel: goal?.label, goalKind: req.goal_kind,
    boostedTarget: req.boosted_target, ownerProgress: progress, expiresAt: req.expires_at })
  return { success: true, codename: friend.codename, request: c }
}

