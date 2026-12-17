// HT Guide help: offers, requests, assignments and the private chat
// (migration 20261222120000). Every change is one locked SQL function, so
// two Guides can't both get an agent and expiry is judged on each access.
//
// Privacy: agents are named by codename and card key, never agent number.
// A chat is readable by its two agents only. Guides must pass the Guide rule
// with Happy to help on to START helping; finishing or releasing needs
// neither, so turning it off never strands an agent.
//
// Nothing polls in the background. The bell rides on the player row the
// normal poll reads (guide_signal); an OPEN, VISIBLE chat asks for messages
// after the last one it has.
import type { GameContent, SupabaseDB } from './config.ts'
import { restorationDays } from './config.ts'
import { districtDeadline, districtDeadlineExtraDays } from './districts.ts'
import { HOME_BASE } from './guide.ts'
import { activeGuide, myAgentsLive } from './guide-home-base.ts'
import { identityMap } from './social-identity.ts'
import { snapshotPercent } from './friends-rules.js'
import { HELP_NOTE_MAX, HELP_TOPIC, REPORT_REASONS, checkHelpText, helpSignal, isKitId, offerHours, sortMine } from './guide-help-rules.js'

const fail = (error: string) => ({ success: false, error })
const SAFE_NO = /^[A-Za-z0-9_-]{1,40}$/
const agentOf = (p: any) => { const a = String(p?.agentNo || '').trim().toUpperCase(); return SAFE_NO.test(a) ? a : '' }
const idOf = (p: any) => { const n = Number(p?.id); return Number.isSafeInteger(n) && n > 0 ? n : 0 }

/** Run one of the SQL functions; on success add the caller's fresh signal. */
async function run(supabase: SupabaseDB, me: string, fn: string, args: Record<string, unknown>) {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) { console.error(`${fn} failed:`, error.message); return fail('unavailable') }
  if (!data?.ok) return { success: false, error: data?.error || 'unavailable', ...(data?.id ? { id: data.id } : {}) }
  const { data: p } = await supabase.from('rc_players').select('guide_signal').eq('agent_no', me).maybeSingle()
  return { success: true, id: data.id, status: data.status, signal: helpSignal(p?.guide_signal) }
}

/** "I'll help this agent" (an offer, or taking their open request), or
 *  outside: "I'm helping them on Instagram / X". */
export async function guideHelpStart(supabase: SupabaseDB, content: GameContent, params: any) {
  const me = agentOf(params)
  const cardKey = String(params?.cardKey || '').trim()
  const outside = params?.outside === true
  if (!me || !/^[A-Za-z0-9_-]{4,64}$/.test(cardKey)) return fail('bad_request')
  if (!(await activeGuide(supabase, me))) return fail('not_guide')
  const { data: p } = await supabase.from('rc_players').select('agent_no, card_show_district').eq('card_key', cardKey).maybeSingle()
  if (!p || p.agent_no === me) return fail('not_found')
  let hours = 24
  if (outside) {
    // Only for agents who show an account: no account shown, no outside contact.
    const s = (await identityMap(supabase, [p.agent_no], { content }).catch(() => new Map())).get(p.agent_no)?.social
    if (!s?.ig && !s?.x) return fail('no_social')
  } else {
    const { data: pd } = await supabase.from('rc_player_districts').select('activated_at, deadline_extended, deadline_extension_hours')
      .eq('agent_no', p.agent_no).eq('district_id', HOME_BASE).eq('status', 'active').maybeSingle()
    const end = pd ? districtDeadline(pd.activated_at, restorationDays(content), districtDeadlineExtraDays(pd)).expiresAt : null
    hours = offerHours(end ? Date.parse(end) - Date.now() : NaN, p.card_show_district !== false)
  }
  return run(supabase, me, 'rc_guide_help_start', { p_guide: me, p_newcomer: p.agent_no, p_hours: hours, p_outside: outside })
}

/** "Ask an HT Guide": a topic and an optional short note. */
export async function guideHelpRequest(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  const topic = String(params?.topic || '')
  if (!me || !Object.hasOwn(HELP_TOPIC, topic)) return fail('bad_request')
  let note: string | null = null
  if (String(params?.note || '').trim()) {
    const c = checkHelpText(params.note, HELP_NOTE_MAX)
    if (!c.ok) return fail(c.error as string)
    note = c.value as string
  }
  return run(supabase, me, 'rc_guide_help_request', { p_me: me, p_topic: topic, p_note: note })
}

const OPS = new Set(['accept', 'decline', 'cancel', 'release', 'resolve', 'end', 'extend'])
export async function guideHelpAct(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  const id = idOf(params)
  const op = String(params?.op || '')
  if (!me || !id || !OPS.has(op)) return fail('bad_request')
  return run(supabase, me, 'rc_guide_help_act', { p_me: me, p_id: id, p_op: op })
}

/** The chat: last 50 messages, or only those after `after`. Opening it also
 *  works out the Backup Pass part; a refresh sends back the `pr` it has, and
 *  the pass part comes again only when that changed (in SQL, one read). */
export async function guideHelpChat(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  const id = idOf(params)
  if (!me || !id) return fail('bad_request')
  const { data, error } = await supabase.rpc('rc_guide_help_chat', { p_me: me, p_id: id, p_after: Math.max(0, Math.floor(Number(params?.after) || 0)),
    p_pass: params?.after === undefined || params?.pr !== undefined, p_known: params?.pr ? String(params.pr).slice(0, 60) : null })
  if (error) { console.error('guideHelpChat failed:', error.message); return fail('unavailable') }
  if (!data?.ok) return fail(data?.error || 'unavailable')
  const { ok: _ok, ...chat } = data
  return { success: true, ...chat }
}

export async function guideHelpSend(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  const id = idOf(params)
  if (!me || !id) return fail('bad_request')
  let body: string | null = null
  const kit = params?.kit ? String(params.kit) : null
  if (kit) { if (!isKitId(kit)) return fail('bad_request') }
  else {
    const c = checkHelpText(params?.text)
    if (!c.ok) return fail(c.error as string)
    body = c.value as string
  }
  const { data, error } = await supabase.rpc('rc_guide_help_send', { p_me: me, p_id: id, p_body: body, p_kit: kit })
  if (error) { console.error('guideHelpSend failed:', error.message); return fail('unavailable') }
  return data?.ok ? { success: true, id: data.id, text: body, kit } : fail(data?.error || 'unavailable')
}

/** Gift one Backup Pass to the agent this Guide is helping, or suggest they
 *  open the one they have. Every rule is checked in the locked SQL function. */
export async function guideHelpPass(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  const id = idOf(params)
  const op = String(params?.op || '')
  if (!me || !id || (op !== 'gift' && op !== 'tip')) return fail('bad_request')
  const { data, error } = await supabase.rpc('rc_guide_help_pass', { p_me: me, p_id: id, p_op: op })
  if (error) { console.error('guideHelpPass failed:', error.message); return fail('unavailable') }
  return data?.ok ? { success: true, id: data.id, kit: `pass-${op}`, ...(data.item ? { item: data.item } : {}) } : fail(data?.error || 'unavailable')
}

/** Report a chat: one Help Desk ticket from the reporter (the admin already
 *  works that inbox), with the last messages as they both saw them. */
export async function guideHelpReport(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  const id = idOf(params)
  const reason = String(params?.reason || '')
  if (!me || !id || !Object.hasOwn(REPORT_REASONS, reason)) return fail('bad_request')
  const { data: chat } = await supabase.rpc('rc_guide_help_chat', { p_me: me, p_id: id, p_after: 0 })
  if (!chat?.ok) return fail(chat?.error || 'unavailable')
  if (chat.reported) return fail('already_reported')
  const ticket = crypto.randomUUID()
  // Claim the case first, so a double tap makes one ticket.
  const { data: mine } = await supabase.from('rc_guide_help').update({ report_ticket: ticket }).eq('id', id).is('report_ticket', null).select('id')
  if (!mine?.length) return fail('already_reported')
  const other = chat.other?.codename || 'Agent'
  const head = `HT Guide chat report: ${(REPORT_REASONS as any)[reason]}. Chat with ${other} (${chat.role === 'n' ? 'the Guide' : 'the new agent'}).`
  const lines = (chat.messages || []).map((m: any) => `${m.s === chat.role ? 'Me' : other}: ${m.b || (m.k === 'pass-gift' ? '[gifted a Backup Pass]' : m.k === 'pass-tip' ? '[suggested opening a Backup Pass]' : '[shared a guide]')}`)
  let text = ''
  for (const l of lines.reverse()) { if (head.length + text.length + l.length + 3 > 990) break; text = `\n${l}${text}` }
  const { error } = await supabase.from('rc_help_requests')
    .insert({ id: ticket, agent_no: me, topic: 'other', message: `${head}${text ? `\n${text}` : ''}`.slice(0, 1000), diagnostics: {}, screenshot_paths: [] })
  if (error) {
    await supabase.from('rc_guide_help').update({ report_ticket: null }).eq('id', id).eq('report_ticket', ticket)
    return fail('unavailable')
  }
  return { success: true }
}

/** My Agents: who this Guide is helping, and chats still readable. One
 *  indexed read. Progress only for agents who show their district, read now. */
export async function myHelpAgents(supabase: SupabaseDB, me: string, content: GameContent | null = null) {
  const now = Date.now()
  const { data, error } = await supabase.from('rc_guide_help')
    .select('id, origin, topic, status, accepted_at, expires_at, restored_at, closed_at, created_at, extended, newcomer:rc_players!rc_guide_help_newcomer_fkey(codename, card_key, card_show_district, card_live)')
    .eq('guide', me).gt('created_at', new Date(now - 60 * 86_400_000).toISOString())
    .order('created_at', { ascending: false }).limit(60)
  if (error) throw new Error(error.message)
  const rows = (data || []).map((h: any) => {
    const live = !h.closed_at && Date.parse(h.expires_at) > now
    const at = h.closed_at || h.expires_at
    // Finished ones stay while the chat can be read; unanswered ones just go.
    if (!live && (!h.accepted_at || Date.parse(at) < now - 14 * 86_400_000)) return null
    if (!h.newcomer?.card_key) return null
    const shared = h.newcomer.card_show_district !== false
    const pct = live && shared && !h.restored_at ? snapshotPercent(h.newcomer.card_live, HOME_BASE) : null
    return {
      id: h.id, status: live ? h.status : 'done', restored: !!h.restored_at, codename: h.newcomer.codename || 'Agent', cardKey: h.newcomer.card_key,
      topic: h.topic || null, expiresAt: live ? h.expires_at : null, canExtend: live && h.status === 'outside' && !h.extended,
      shared, ...(Number.isFinite(pct) ? { pct } : {}), at: live ? h.created_at : at,
    }
  }).filter(Boolean) as any[]
  // Live % (not the last-visit snapshot) and the Instagram/X they show.
  if (content && rows.length) {
    const pctKeys = new Set<string>(rows.filter((r) => r.status !== 'done' && r.shared && !r.restored).map((r) => r.cardKey))
    const extra = await myAgentsLive(supabase, content, rows.map((r) => r.cardKey), pctKeys).catch(() => new Map())
    for (const r of rows) {
      const x = extra.get(r.cardKey)
      if (Number.isFinite(x?.pct)) r.pct = x.pct
      if (x?.social) r.social = x.social
    }
  }
  return { rows: sortMine(rows), live: rows.filter((r: any) => r.status !== 'done').length }
}
