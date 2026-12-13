// Friends (Phase 2 of Agent Card · Friends · City Bulletin).
//
// Everything here runs only when an agent opens the Pack's Friends section,
// pages through it, or taps a friend action. The bell needs nothing from
// here: its counts are on the agent's own player row (friend_signal), which
// the game poll already selects.
//
// Every friendship change is the SQL function rc_friend_action (mutual
// acceptance, blocks, limits, cooldowns, one lock per pair). Clients name the
// other agent by card key only; agent numbers never leave the server.
import type { SupabaseDB, GameContent } from './config.ts'
import { resolveEquippedBadges } from './badge-profile.ts'
import { agentNoByCardKey } from './social-blocks.ts'
import { cleanCardKey } from './agent-card-rules.js'
import { activeQuest } from './agent-card.ts'
import { friendView, requestView, cleanAction, cleanState, FRIENDS_PAGE, signalOptions, publicSignals, SIGNAL_KINDS, SIGNAL_SEND_ERRORS } from './friends-rules.js'
import { restorationDays } from './config.ts'
import { districtDeadline, districtDeadlineExtraDays } from './districts.ts'
import { HOURS_PER_CHARGE_CELL } from './agent-charge.ts'

const agentOf = (p: any) => String(p?.agentNo || '').trim().toUpperCase()
const fail = (error: string) => ({ success: false, error })

/** Badge art for every row in one batched read (never per friend). */
async function artFor(supabase: SupabaseDB, rows: any[]) {
  const withBadge = rows.filter((r) => r.no && r.badgeId)
  if (!withBadge.length) return new Map<string, any>()
  return await resolveEquippedBadges(supabase, withBadge.map((r) => ({ agentNo: r.no, badgeId: r.badgeId }))).catch(() => new Map())
}

function namer(content: GameContent) {
  const by = new Map<string, string>(content.districts.map((d: any) => [d.id, d.name]))
  return (id: string) => by.get(id) || null
}

/** Phase 1 deadline line: the game's own deadline rule, from the activation
 *  and extension fields the page already returned (no extra read). */
function deadlineMs(content: GameContent) {
  const days = restorationDays(content)
  return (pd: any) => (pd?.a ? districtDeadline(pd.a, days, districtDeadlineExtraDays({ deadline_extended: pd.e, deadline_extension_hours: pd.h })).msLeft : null)
}

/** The Friends section: first load (friends page 1, requests, sent, counts,
 *  and the order of everyone after page 1 as card keys) or, with
 *  params.keys, the next batch of friends by those keys — so the order stays
 *  as it was when the section opened and nobody is skipped. */
export async function getFriends(supabase: SupabaseDB, content: GameContent, params: any) {
  const me = agentOf(params)
  const keys = Array.isArray(params.keys)
    ? [...new Set(params.keys.slice(0, FRIENDS_PAGE).map((k: unknown) => cleanCardKey(k)).filter(Boolean))] as string[]
    : null
  const more = keys !== null
  if (more && !keys.length) return { success: true, more: true, friends: [] }
  const [res, quest, viewerHelping] = await Promise.all([
    more
      ? supabase.rpc('rc_friends_by_keys', { p_me: me, p_keys: keys })
      : supabase.rpc('rc_friends_view', { p_me: me, p_limit: FRIENDS_PAGE }),
    activeQuest(supabase, me).catch(() => null),
    // Helping someone already? Then no Help on friends' rows (one job at a time).
    supabase.from('rc_backup_requests').select('id').eq('helper_agent_no', me).eq('status', 'joined').limit(1)
      .then((r: any) => !!(r.data && r.data.length)).catch(() => false),
  ])
  if (res.error) return fail('friends_unavailable')
  const data: any = res.data || {}
  const friends: any[] = more ? (Array.isArray(data) ? data : []) : (data.friends || [])
  const received: any[] = more ? [] : (data.received || [])
  const sent: any[] = more ? [] : (data.sent || [])
  const art = await artFor(supabase, [...friends, ...received, ...sent])
  const districtName = namer(content)
  const msLeftOf = deadlineMs(content)
  const now = Date.now()
  const out: any = {
    success: true,
    more,
    friends: friends.map((r) => friendView(r, { art: art.get(r.no), districtName, viewerQuest: quest, msLeftOf, now, hoursPerCell: HOURS_PER_CHARGE_CELL, viewerHelping })),
  }
  if (!more) {
    out.total = Number(data.total) || 0
    // Card keys only (public ids), at most 300.
    out.order = (Array.isArray(data.order) ? data.order : []).map((k: unknown) => cleanCardKey(k)).filter(Boolean)
    out.received = received.map((r) => requestView(r, art.get(r.no)))
    out.sent = sent.map((r) => requestView(r, art.get(r.no)))
    // The Pack's quest strip: only while the caller's team quest has room.
    const team = quest?.goal?.variant === 'connect' || quest?.goal?.variant === 'invite'
    out.quest = quest && team && !quest.closed ? { districtName: districtName(quest.districtId), spots: quest.spots ?? null } : null
  }
  return out
}

/** Add / accept / decline / cancel / remove, by card key. Returns the
 *  caller's new relation with that agent (none | sent | received | friends). */
export async function friendAction(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  // `op`, not `action`: params.action is the route name ('friendAction').
  const action = cleanAction(params.op)
  if (!action) return fail('bad_action')
  const other = await agentNoByCardKey(supabase, params.cardKey)
  if (!other || other === me) return fail('not_found')
  const { data, error } = await supabase.rpc('rc_friend_action', { p_me: me, p_other: other, p_action: action })
  if (error) return fail('friend_failed')
  const r: any = data || {}
  return r.ok ? { success: true, state: cleanState(r.state) } : { success: false, error: String(r.error || 'friend_failed'), state: cleanState(r.state) }
}

/* ── Phase 2: Friend Signals ──────────────────────────────────────────────
   Send: the friend's fresh row (one indexed read, friends only) through the
   same signalOptions() that drew the button, then rc_friend_signal_send,
   which enforces every cooldown and limit under the pair lock. Delivery is
   the friend's own player row (friend_signal.sig) on their next poll. */
export async function sendFriendSignal(supabase: SupabaseDB, content: GameContent, params: any) {
  const me = agentOf(params)
  const kind = String(params.kind || '')
  if (!SIGNAL_KINDS.includes(kind)) return fail('bad_signal')
  const key = cleanCardKey(params.cardKey)
  if (!key) return fail('not_found')
  const res = await supabase.rpc('rc_friends_by_keys', { p_me: me, p_keys: [key] })
  if (res.error) return fail('signal_failed')
  const row = Array.isArray(res.data) ? res.data[0] : null
  if (!row?.no) return fail('not_friends')
  const opt = signalOptions(row, { districtName: namer(content), msLeftOf: deadlineMs(content), hoursPerCell: HOURS_PER_CHARGE_CELL })
    .find((o: any) => o.kind === kind)
  if (!opt) return fail('not_available')
  if (opt.state === 'sent') return fail('sent_recently')
  if (opt.state === 'reminded') return fail('reminded_recently')
  const { data, error } = await supabase.rpc('rc_friend_signal_send', { p_me: me, p_other: row.no, p_kind: kind, p_ref: opt.ref || null, p_ctx: opt.ctx || null })
  if (error) return fail('signal_failed')
  const r: any = data || {}
  if (!r.ok) return fail(SIGNAL_SEND_ERRORS.includes(r.error) ? r.error : 'signal_failed')
  return { success: true, kind }
}

/** Every Friend Signal that fits this friend now, for their Agent Card.
 *  Not friends → [] (rc_friends_by_keys joins on the friendship). */
export async function cardSignals(supabase: SupabaseDB, content: GameContent, viewer: string, cardKey: string) {
  const res = await supabase.rpc('rc_friends_by_keys', { p_me: viewer, p_keys: [cardKey] })
  const row = !res.error && Array.isArray(res.data) ? res.data[0] : null
  if (!row?.no) return []
  return publicSignals(signalOptions(row, { districtName: namer(content), msLeftOf: deadlineMs(content), hoursPerCell: HOURS_PER_CHARGE_CELL }))
}

/** 💜 Thanks for one or more received signals (ids from friend_signal.sig). */
export async function thankFriendSignals(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  const ids = (Array.isArray(params.ids) ? params.ids : [params.ids])
    .map((v: unknown) => Number(v)).filter((n: number) => Number.isSafeInteger(n) && n > 0).slice(0, 12)
  if (!ids.length) return fail('bad_signal')
  const { data, error } = await supabase.rpc('rc_friend_thanks', { p_me: me, p_ids: ids })
  if (error || !data?.ok) return fail('signal_failed')
  return { success: true, sent: Number(data.sent) || 0 }
}
