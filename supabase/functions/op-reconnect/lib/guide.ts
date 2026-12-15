// HT Guide (Community Tags, Phase 2; migration 20261219120000).
//
// Assists are written by the database at the moment a new agent restores
// Home Base (rc_guide_credit, from the Phase 1 Home Base trigger), so this
// file only reads: the Guide's own sheet, the optional "happy to help"
// switch, the new-agent questions in an opted-in Guide's Helping Zone, and
// the admin list. Nothing polls; each read runs when its sheet opens.
//
// Privacy: agents get card keys and codenames, never agent numbers. The
// list of agents a Guide helped is shown to that Guide only.
import type { SupabaseDB } from './config.ts'
import { guideEligibility, ownGuide } from './community-tags-rules.js'
import { tagRow } from './referrals.ts'
import { dropLeaderboardCache } from './leaderboard.ts'

const fail = (error: string) => ({ success: false, error })
const agentOf = (p: any) => String(p?.agentNo || '').trim().toUpperCase()
const SAFE_NO = /^[A-Za-z0-9_-]{1,40}$/
export const HOME_BASE = 'relay-zero-hq'

export async function blockedWith(supabase: SupabaseDB, me: string, nos: string[]) {
  if (!nos.length) return new Set<string>()
  const list = nos.filter((n) => SAFE_NO.test(n)).join(',')
  const { data } = await supabase.from('rc_social_blocks').select('agent_no, blocked_no')
    .or(`and(agent_no.eq.${me},blocked_no.in.(${list})),and(blocked_no.eq.${me},agent_no.in.(${list}))`)
  return new Set<string>((data || []).map((r: any) => (r.agent_no === me ? r.blocked_no : r.agent_no)))
}

/** Can this agent earn now? (5 restored + 30 days.) */
export async function guideEligibilityOf(supabase: SupabaseDB, agentNo: string) {
  const [{ data: agent }, { count }] = await Promise.all([
    supabase.from('rc_agents').select('created_at').eq('agent_no', agentNo).maybeSingle(),
    supabase.from('rc_player_districts').select('district_id', { count: 'exact', head: true }).eq('agent_no', agentNo).eq('status', 'restored'),
  ])
  return guideEligibility({ restored: count || 0, createdAt: agent?.created_at || null })
}

/** The Guide sheet: eligibility, the switch, assists + progress, and the
 *  agents they helped (codename, card key, how, when). */
export async function getMyGuide(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  if (!me || !SAFE_NO.test(me)) return fail('Agent number required')
  const [eligibility, row, pl, list] = await Promise.all([
    guideEligibilityOf(supabase, me),
    tagRow(supabase, me),
    supabase.from('rc_players').select('guide_optin').eq('agent_no', me).maybeSingle(),
    supabase.from('rc_guide_assists').select('newcomer, kind, credited_at')
      .eq('guide', me).is('removed_at', null).order('credited_at', { ascending: false }).limit(100),
  ])
  const rows = (list.data || []) as any[]
  const nos = rows.map((r) => r.newcomer).filter((n) => SAFE_NO.test(n))
  let people = new Map<string, any>()
  let hidden = new Set<string>()
  if (nos.length) {
    const [pls, blocked, retired] = await Promise.all([
      supabase.from('rc_players').select('agent_no, codename, card_key').in('agent_no', nos),
      blockedWith(supabase, me, nos),
      supabase.from('rc_agents').select('agent_no').in('agent_no', nos).not('retired_at', 'is', null),
    ])
    people = new Map((pls.data || []).map((p: any) => [p.agent_no, p]))
    hidden = new Set([...blocked, ...(retired.data || []).map((r: any) => r.agent_no)])
  }
  const helped = rows.filter((r) => !hidden.has(r.newcomer) && people.get(r.newcomer)?.card_key).map((r) => {
    const p = people.get(r.newcomer)
    return { cardKey: p.card_key, codename: p.codename || 'Agent', kind: r.kind, creditedAt: r.credited_at }
  })
  return { success: true, eligibility, optin: pl.data?.guide_optin === true, guide: ownGuide(row), helped }
}

/** "Happy to help new agents": adds their questions to the Helping Zone. */
export async function setGuideOptin(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  if (!me) return fail('Agent number required')
  const on = params?.on === true
  const { error } = await supabase.from('rc_players').update({ guide_optin: on }).eq('agent_no', me)
  if (error) return fail('save_failed')
  // Rankings is shared and cached: rebuild it so the symbol follows at once.
  await dropLeaderboardCache(supabase)
  return { success: true, optin: on }
}

/** Helping Zone additions, read only when the Zone opens:
 *    askGuide   true while the agent hasn't restored Home Base (newcomer card)
 *    guide      for opted-in agents: new agents' open Bulletin questions and
 *               Home Base "Find teammates" posts (agents who haven't restored
 *               Home Base; newest 10), without blocked pairs. Posting is the
 *               newcomer's own opt-in. */
export async function helpingZoneGuide(supabase: SupabaseDB, agentNo: string, opts: { skipList?: Promise<boolean> } = {}) {
  const [{ data: hb }, { data: pl }] = await Promise.all([
    supabase.from('rc_player_districts').select('status').eq('agent_no', agentNo).eq('district_id', HOME_BASE).eq('status', 'restored').maybeSingle(),
    supabase.from('rc_players').select('guide_optin').eq('agent_no', agentNo).maybeSingle(),
  ])
  const out: any = { askGuide: !hb, guide: null }
  if (!pl?.guide_optin) return out
  // Eligible Guides get Home Base support instead, which covers this list.
  if (opts.skipList && await opts.skipList.catch(() => false)) return out
  const { data: posts } = await supabase.from('rc_bulletin_posts')
    .select('id, agent_no, kind, district_id, topic, body, reply_count, created_at')
    .in('kind', ['ask', 'team']).eq('status', 'open').is('hidden_at', null).gt('expires_at', new Date().toISOString())
    .neq('agent_no', agentNo).order('created_at', { ascending: false }).limit(40)
  const authors = [...new Set((posts || []).map((p: any) => p.agent_no))].filter((n) => SAFE_NO.test(n)) as string[]
  let asks: any[] = []
  if (authors.length) {
    const [restored, blocked, pls] = await Promise.all([
      supabase.from('rc_player_districts').select('agent_no').in('agent_no', authors).eq('district_id', HOME_BASE).eq('status', 'restored'),
      blockedWith(supabase, agentNo, authors),
      supabase.from('rc_players').select('agent_no, codename, card_key').in('agent_no', authors),
    ])
    const veterans = new Set((restored.data || []).map((r: any) => r.agent_no))
    const byNo = new Map((pls.data || []).map((p: any) => [p.agent_no, p]))
    asks = (posts || []).filter((p: any) => (p.kind === 'ask' || p.district_id === HOME_BASE) && !veterans.has(p.agent_no) && !blocked.has(p.agent_no) && p.agent_no !== 'AGENT000' && byNo.get(p.agent_no))
      .slice(0, 10).map((p: any) => ({
        id: p.id, kind: p.kind, topic: p.topic, body: String(p.body || '').slice(0, 140), replies: Number(p.reply_count) || 0, createdAt: p.created_at,
        codename: byNo.get(p.agent_no).codename || 'Agent', cardKey: byNo.get(p.agent_no).card_key,
      }))
  }
  out.guide = { optin: true, asks }
  return out
}

/** Bulletin threads: Guide stars per reply author, and whether the asker is
 *  a new agent (no Home Base yet). Three small reads when a thread opens. */
export async function threadGuideMarks(supabase: SupabaseDB, askerNo: string | null, replierNos: string[]) {
  const nos = [...new Set(replierNos.filter((n) => n && SAFE_NO.test(n)))]
  const [tags, on, hb] = await Promise.all([
    nos.length ? supabase.from('rc_community_tags').select('agent_no, guide_n').in('agent_no', nos).gte('guide_n', 1) : Promise.resolve({ data: [] as any[] }),
    // The Guide mark shows only while Happy to help is on.
    nos.length ? supabase.from('rc_players').select('agent_no').in('agent_no', nos).eq('guide_optin', true) : Promise.resolve({ data: [] as any[] }),
    askerNo ? supabase.from('rc_player_districts').select('status').eq('agent_no', askerNo).eq('district_id', HOME_BASE).eq('status', 'restored').maybeSingle() : Promise.resolve({ data: true }),
  ])
  const optedIn = new Set((on.data || []).map((r: any) => r.agent_no))
  const guides = new Set<string>((tags.data || []).filter((r: any) => r.agent_no !== 'AGENT000' && optedIn.has(r.agent_no)).map((r: any) => r.agent_no))
  return { guides, newAgent: !!askerNo && !hb.data }
}

/* ── Admin ──────────────────────────────────────────────────────────── */

export async function adminGuides(supabase: SupabaseDB, _params: any) {
  const { data, error } = await supabase.from('rc_guide_assists')
    .select('guide, newcomer, kind, helped_at, credited_at, backfilled, removed_at, removed_by')
    .order('credited_at', { ascending: false }).limit(300)
  if (error) return fail('unavailable')
  const nos = [...new Set((data || []).flatMap((r: any) => [r.guide, r.newcomer]))]
  const { data: pl } = nos.length ? await supabase.from('rc_players').select('agent_no, codename').in('agent_no', nos) : { data: [] as any[] }
  const name = new Map((pl || []).map((p: any) => [p.agent_no, p.codename]))
  const per = new Map<string, number>()
  for (const r of data || []) if (!r.removed_at) per.set(r.guide, (per.get(r.guide) || 0) + 1)
  return {
    success: true,
    guides: [...per.entries()].sort((a, b) => b[1] - a[1]).map(([g, n]) => ({ agentNo: g, codename: name.get(g) || null, assists: n })),
    assists: (data || []).map((r: any) => ({ ...r, guideName: name.get(r.guide) || null, newcomerName: name.get(r.newcomer) || null })),
  }
}

/** Take back (or give back) one assist; the summary follows by trigger. */
export async function adminGuideRemove(supabase: SupabaseDB, params: any) {
  const guide = String(params?.guide || '').trim().toUpperCase()
  const newcomer = String(params?.newcomer || '').trim().toUpperCase()
  if (!SAFE_NO.test(guide) || !SAFE_NO.test(newcomer)) return fail('bad_request')
  const restore = params?.restore === true
  const { error } = await supabase.from('rc_guide_assists')
    .update(restore ? { removed_at: null, removed_by: null } : { removed_at: new Date().toISOString(), removed_by: String(params?.adminNo || params?.agentNo || 'admin').slice(0, 40) })
    .eq('guide', guide).eq('newcomer', newcomer)
  return error ? fail('save_failed') : { success: true, removed: !restore }
}
