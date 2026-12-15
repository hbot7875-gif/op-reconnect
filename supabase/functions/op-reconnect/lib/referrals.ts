// ARMY Connector referrals + the shared tag summary (community-tags-rules.js,
// migration 20261218120000).
//
// Attribution happens once, at sign-up, from the code on the sign-up form
// (prefilled from a /j/<code> link or a LOVE IS BLIND? invite link). The
// invitee is the table's key, so a new agent has one inviter, ever. Whether
// a referral counts is decided in the database the moment the invitee
// restores Home Base (rc_referral_evaluate, with the LIB fake-account
// checks); nothing here polls.
//
// Privacy: responses speak card keys and codenames only. Blocks in either
// direction hide an invitee from the inviter's list.
import type { SupabaseDB } from './config.ts'
import {
  cleanAnyCode, cleanCardTags, newRefCode, refLink, referralState, ownConnector, ownGuide, ownAmbassador, tagsFromRow, chosenTags, LIB_CODE_RE, CARD_TAGS_MAX,
} from './community-tags-rules.js'
import { creatorHidden } from './creator-tags-rules.js'

const agentOf = (p: any) => String(p?.agentNo || '').trim().toUpperCase()
const fail = (error: string) => ({ success: false, error })
export const TAG_COLS = 'agent_no, badge_n, playlist_n, connector_q, connector_p, connector_f, guide_n, ambassador_n'

/** One agent's tag summary row (null when they have nothing to count). */
/** The app showed the milestone XP pop-up: clear that announcement, unless
 *  a newer one arrived since (then its own pop-up shows it). */
export async function ackTagRewards(supabase: SupabaseDB, params: any) {
  const me = String(params?.agentNo || '').trim().toUpperCase()
  const at = String(params?.at || '')
  if (!me || !/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(at)) return { success: false, error: 'bad_request' }
  const { error } = await supabase.from('rc_players').update({ tag_reward_signal: null })
    .eq('agent_no', me).eq('tag_reward_signal->>at', at)
  return error ? { success: false, error: 'save_failed' } : { success: true }
}

export async function tagRow(supabase: SupabaseDB, agentNo: string) {
  const { data } = await supabase.from('rc_community_tags').select(TAG_COLS).eq('agent_no', agentNo).maybeSingle()
  return data || null
}

/** Sign-up: link the new agent to whoever's code they used. Never fails the
 *  sign-up; returns why not for the response's diagnostics. */
export async function attributeReferral(supabase: SupabaseDB, invitee: string, raw: unknown) {
  const code = cleanAnyCode(raw)
  if (!code) return { attributed: false, reason: 'no_code' }
  try {
    let inviter: string | null = null
    if (LIB_CODE_RE.test(code)) {
      const { data } = await supabase.from('rc_lib_members').select('agent_no').eq('invite_code', code).maybeSingle()
      inviter = data?.agent_no || null
    } else {
      const { data } = await supabase.from('rc_players').select('agent_no').eq('ref_code', code).maybeSingle()
      inviter = data?.agent_no || null
    }
    if (!inviter) return { attributed: false, reason: 'unknown_code' }
    if (inviter === invitee) return { attributed: false, reason: 'self' }
    const { data: who } = await supabase.from('rc_agents').select('retired_at').eq('agent_no', inviter).maybeSingle()
    if (!who || who.retired_at) return { attributed: false, reason: 'unknown_code' }
    const { error } = await supabase.from('rc_referrals').insert({ invitee, inviter, code, source: LIB_CODE_RE.test(code) ? 'lib' : 'agent' })
    if (error) return { attributed: false, reason: String(error.code) === '23505' ? 'already_attributed' : 'error' }
    return { attributed: true, reason: null }
  } catch (e) {
    console.error('referral attribution:', (e as Error).message)
    return { attributed: false, reason: 'error' }
  }
}

/** The agent's personal code, made on first use (retries a clash). */
export async function ensureRefCode(supabase: SupabaseDB, agentNo: string): Promise<string | null> {
  const { data } = await supabase.from('rc_players').select('ref_code').eq('agent_no', agentNo).maybeSingle()
  if (data?.ref_code) return data.ref_code
  for (let i = 0; i < 6; i++) {
    const code = newRefCode()
    const { data: set, error } = await supabase.from('rc_players').update({ ref_code: code })
      .eq('agent_no', agentNo).is('ref_code', null).select('ref_code')
    if (!error && set?.length) return code
    if (!error) {
      // Someone (another tab) set it first: use theirs.
      const { data: again } = await supabase.from('rc_players').select('ref_code').eq('agent_no', agentNo).maybeSingle()
      if (again?.ref_code) return again.ref_code
    }
  }
  return null
}

const SAFE_NO = /^[A-Za-z0-9_-]{1,40}$/

/** The ARMY Connector sheet: code + link, totals, progress and the agent's
 *  own referrals (codename, card key, when, state, friend state). */
export async function getMyReferrals(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  if (!me || !SAFE_NO.test(me)) return fail('Agent number required')
  const [code, row, list] = await Promise.all([
    ensureRefCode(supabase, me),
    tagRow(supabase, me),
    supabase.from('rc_referrals').select('invitee, status, attributed_at, qualified_at, source')
      .eq('inviter', me).order('attributed_at', { ascending: false }).limit(200),
  ])
  const rows = (list.data || []) as any[]
  const nos = rows.map((r) => r.invitee).filter((n) => SAFE_NO.test(n))
  let people = new Map<string, any>()
  let friends = new Set<string>()
  let sent = new Set<string>()
  let received = new Set<string>()
  let blocked = new Set<string>()
  let retired = new Set<string>()
  if (nos.length) {
    const [pl, fr, rqOut, rqIn, bl, ag] = await Promise.all([
      supabase.from('rc_players').select('agent_no, codename, card_key').in('agent_no', nos),
      supabase.from('rc_friends').select('friend_no').eq('agent_no', me).in('friend_no', nos),
      supabase.from('rc_friend_requests').select('to_no').eq('from_no', me).eq('status', 'pending').in('to_no', nos),
      supabase.from('rc_friend_requests').select('from_no').eq('to_no', me).eq('status', 'pending').in('from_no', nos),
      supabase.from('rc_social_blocks').select('agent_no, blocked_no')
        .or(`and(agent_no.eq.${me},blocked_no.in.(${nos.join(',')})),and(blocked_no.eq.${me},agent_no.in.(${nos.join(',')}))`),
      supabase.from('rc_agents').select('agent_no').in('agent_no', nos).not('retired_at', 'is', null),
    ])
    people = new Map((pl.data || []).map((p: any) => [p.agent_no, p]))
    friends = new Set((fr.data || []).map((r: any) => r.friend_no))
    sent = new Set((rqOut.data || []).map((r: any) => r.to_no))
    received = new Set((rqIn.data || []).map((r: any) => r.from_no))
    blocked = new Set((bl.data || []).map((r: any) => (r.agent_no === me ? r.blocked_no : r.agent_no)))
    retired = new Set((ag.data || []).map((r: any) => r.agent_no))
  }
  const referrals = rows
    .filter((r) => !blocked.has(r.invitee) && !retired.has(r.invitee) && people.get(r.invitee)?.card_key)
    .map((r) => {
      const p = people.get(r.invitee)
      const friend = friends.has(r.invitee) ? 'friends' : sent.has(r.invitee) ? 'sent' : received.has(r.invitee) ? 'received' : 'none'
      return { cardKey: p.card_key, codename: p.codename || 'Agent', joinedAt: r.attributed_at, state: referralState(r.status), event: r.source === 'lib', friend }
    })
  return { success: true, code, link: code ? refLink(code) : null, connector: ownConnector(row), referrals }
}

/** Which tags the agent shows (up to 4; the first 2 also in Rankings).
 *  An empty list hides them all; null goes back to "highest stars". */
export async function setCardTags(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  if (!me) return fail('Agent number required')
  const tags = params?.tags === null ? null : cleanCardTags(params?.tags)
  if (params?.tags !== null && !tags) return fail('bad_tags')
  // The Guide tag isn't offered while Happy to help is off. If it was chosen
  // before, keep that choice so it comes back with the switch.
  if (tags && !tags.includes('guide') && tags.length < CARD_TAGS_MAX) {
    const { data: cur } = await supabase.from('rc_players').select('card_tags, guide_optin').eq('agent_no', me).maybeSingle()
    const at = Array.isArray(cur?.card_tags) ? cur.card_tags.indexOf('guide') : -1
    if (cur?.guide_optin !== true && at >= 0) tags.splice(Math.min(at, tags.length), 0, 'guide')
  }
  const { error } = await supabase.from('rc_players').update({ card_tags: tags }).eq('agent_no', me)
  if (error) return fail('save_failed')
  return { success: true, tags }
}

/** For the one-time tag announcement and the tag sheet: the caller's own
 *  tags and connector numbers, from the summary row. */
export async function getMyTags(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  if (!me || creatorHidden(me)) return { success: true, tags: {}, shown: [], connector: null }
  const [row, pl] = await Promise.all([
    tagRow(supabase, me),
    supabase.from('rc_players').select('card_tags, guide_optin').eq('agent_no', me).maybeSingle(),
  ])
  const tags = tagsFromRow(row, me, { guideOn: pl.data?.guide_optin === true })
  return { success: true, tags, shown: chosenTags(tags, pl.data?.card_tags ?? null), cardTags: pl.data?.card_tags ?? null, connector: ownConnector(row), guide: ownGuide(row), ambassador: ownAmbassador(row) }
}

/* ── Admin: flagged referrals ─────────────────────────────────────────── */

export async function adminReferrals(supabase: SupabaseDB, params: any) {
  const status = ['flagged', 'pending', 'qualified', 'rejected'].includes(params?.status) ? params.status : 'flagged'
  const { data, error } = await supabase.from('rc_referrals')
    .select('invitee, inviter, code, source, status, note, attributed_at, qualified_at, reviewed_by, reviewed_at')
    .eq('status', status).order('attributed_at', { ascending: false }).limit(200)
  if (error) return fail('unavailable')
  const nos = [...new Set((data || []).flatMap((r: any) => [r.invitee, r.inviter]))]
  const { data: pl } = nos.length ? await supabase.from('rc_players').select('agent_no, codename').in('agent_no', nos) : { data: [] as any[] }
  const name = new Map((pl || []).map((p: any) => [p.agent_no, p.codename]))
  const [{ count: flagged }, { count: pending }, { count: qualified }] = await Promise.all(['flagged', 'pending', 'qualified'].map((s) =>
    supabase.from('rc_referrals').select('invitee', { count: 'exact', head: true }).eq('status', s)))
  return {
    success: true, status, counts: { flagged: flagged || 0, pending: pending || 0, qualified: qualified || 0 },
    referrals: (data || []).map((r: any) => ({ ...r, inviteeName: name.get(r.invitee) || null, inviterName: name.get(r.inviter) || null })),
  }
}

/** Count (clear the flag: qualified now if Home Base is restored, else
 *  pending and never re-flagged) or reject. */
export async function adminReferralDecide(supabase: SupabaseDB, params: any) {
  const invitee = String(params?.invitee || '').trim().toUpperCase()
  const decision = String(params?.decision || '')
  if (!SAFE_NO.test(invitee) || !['count', 'reject'].includes(decision)) return fail('bad_request')
  const actor = String(params?.agentNo || params?.adminNo || 'admin').slice(0, 40)
  const now = new Date().toISOString()
  if (decision === 'reject') {
    const { error } = await supabase.from('rc_referrals').update({ status: 'rejected', reviewed_by: actor, reviewed_at: now }).eq('invitee', invitee)
    return error ? fail('save_failed') : { success: true, status: 'rejected' }
  }
  const { error } = await supabase.from('rc_referrals').update({ status: 'pending', note: 'cleared by admin', reviewed_by: actor, reviewed_at: now }).eq('invitee', invitee)
  if (error) return fail('save_failed')
  const { data: status } = await supabase.rpc('rc_referral_evaluate', { p_invitee: invitee })
  return { success: true, status: status || 'pending' }
}
