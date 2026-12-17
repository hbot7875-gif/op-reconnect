// HT Guide · Home Base support in the Helping Zone.
//
// The heavy part is the same for every Guide, so it is worked out once and
// kept in rc_cache for 90 s (the "pool": new agents still on Home Base, from
// the attempt rows, their card snapshot, open Home Base teams, open Backup
// Pass requests and their own Bulletin posts). The pool holds nothing about
// any viewer: computePool takes no Guide, and the cache key is one constant.
// rc_cache is server-only (RLS on, no policies), so agent numbers and the
// raw progress in it never reach a client.
//
// What can change a Guide's view is applied fresh on EVERY request, never
// from the cache: the Guide rule, the Guide's own blocks, each agent's
// current "show my district" and "appear offline" settings, leave and
// retirement. An agent who hides their district is blanked here before the
// rules run, whatever the pool says. Per request: Guide rule + Happy to help (3), pool (1),
// blocks (1), live help cases (1), current settings + retirement (1), leave
// (1), usernames for the rows sent (1). Nothing polls:
//   guideHomeBase       rides on getHelpingZone: chip counts + the first 3
//   guideHomeBaseList   See all / a chip: 30 rows at a time
//   guideHomeBaseAgent  one agent's streams left, when a Guide opens them
//
// The pure rules (who, why, order, privacy) are in guide-home-base-rules.js.
// The client gets card keys and codenames, never agent numbers.
import type { GameContent, SupabaseDB } from './config.ts'
import { restorationDays } from './config.ts'
import { districtDeadline, districtDeadlineExtraDays } from './districts.ts'
import { identityMap } from './social-identity.ts'
import { inviteActivity } from './reconnect-missions.ts'
import { snapshotPercent } from './friends-rules.js'
import { cachedJson } from './cache.ts'
import { HOME_BASE, blockedWith, guideEligibilityOf } from './guide.ts'

/** Home Base support is for eligible Guides who switched on Happy to help.
 *  Both read fresh on every request (list and detail). */
export async function activeGuide(supabase: SupabaseDB, me: string) {
  const [eligibility, { data: pl }] = await Promise.all([
    guideEligibilityOf(supabase, me),
    supabase.from('rc_players').select('guide_optin').eq('agent_no', me).maybeSingle(),
  ])
  return eligibility.ok && pl?.guide_optin === true
}
import { reconnectInfo } from './district-lapse-store.ts'
import { readOnlyProgress } from './guide-home-base-progress.ts'
import { buildLapseSummary } from './district-lapse.js'
import { applyCurrentSettings, buildHomeBaseSupport, helpFreshEntries, newestHelpAt, pageRows, remainingGoals, HB_FIRST_ROWS, HB_PAGE } from './guide-home-base-rules.js'

const SAFE_NO = /^[A-Za-z0-9_-]{1,40}$/
const fail = (error: string) => ({ success: false, error })
const ADMIN_NO = 'AGENT000'

/** Every live help case (expired ones are ignored here, so an assignment is
 *  free again the moment it runs out), as agent → case. Small: at most one
 *  per new agent. */
async function liveHelp(supabase: SupabaseDB) {
  const { data, error } = await supabase.from('rc_guide_help')
    .select('id, newcomer, guide, status, extended, expires_at, topic, note, created_at, g:rc_players!rc_guide_help_guide_fkey(codename)')
    .is('closed_at', null).gt('expires_at', new Date().toISOString()).limit(500)
  if (error) throw new Error(`live help: ${error.message}`)
  return new Map<string, any>(((data || []) as any[]).map((h) => [h.newcomer, h]))
}

/** Everyone blocked with this agent, either way. */
async function myBlocks(supabase: SupabaseDB, me: string) {
  const { data, error } = await supabase.from('rc_social_blocks').select('agent_no, blocked_no').or(`agent_no.eq.${me},blocked_no.eq.${me}`)
  if (error) throw new Error(`blocks: ${error.message}`)
  return new Set<string>((data || []).map((r: any) => (r.agent_no === me ? r.blocked_no : r.agent_no)))
}
const POOL_KEY = 'guide_hb_pool_v3'
const POOL_MS = 90_000

/** Agents on leave right now, of these. */
async function onLeave(supabase: SupabaseDB, nos: string[]) {
  const nowIso = new Date().toISOString()
  const { data } = await supabase.from('rc_player_leaves').select('agent_no, starts_at, ends_at, ended_at')
    .in('agent_no', nos).lte('starts_at', nowIso).gt('ends_at', nowIso)
  return new Set<string>((data || []).filter((r: any) => !r.ended_at || r.ended_at > nowIso).map((r: any) => r.agent_no))
}

/** Home Base team state per agent: complete, or the open team's seats. */
async function homeBaseTeams(supabase: SupabaseDB, nos: string[]) {
  const { data } = await supabase.from('rc_reconnect_participants')
    .select('agent_no, mission:rc_reconnect_missions!inner(id, district_id, status, required_agents, created_at)')
    .in('agent_no', nos).eq('status', 'joined').eq('mission.district_id', HOME_BASE).in('mission.status', ['open', 'complete'])
  const done = new Set<string>()
  const open = new Map<string, any>()
  for (const r of (data || []) as any[]) {
    if (r.mission?.status === 'complete') done.add(r.agent_no)
    else if (r.mission?.status === 'open') open.set(r.agent_no, r.mission)
  }
  const ids = [...new Set([...open.values()].map((m) => m.id))]
  const joined = new Map<string, number>()
  if (ids.length) {
    const { data: seats } = await supabase.from('rc_reconnect_participants').select('mission_id').in('mission_id', ids).eq('status', 'joined')
    for (const s of seats || []) joined.set(s.mission_id, (joined.get(s.mission_id) || 0) + 1)
  }
  const teams = new Map<string, { id: string; joined: number; total: number; since: string }>()
  for (const [no, m] of open) teams.set(no, { id: m.id, joined: joined.get(m.id) || 1, total: Number(m.required_agents) || 2, since: m.created_at })
  return { done, teams }
}

/** Everyone who might show, the same for every Guide (no viewer input).
 *  Keeps the raw district fields; guideView decides per request, from the
 *  agent's current settings, what a Guide may see. */
async function computePool(supabase: SupabaseDB, content: GameContent) {
  const { data: pds } = await supabase.from('rc_player_districts')
    .select('agent_no, activated_at, deadline_extended, deadline_extension_hours')
    .eq('district_id', HOME_BASE).eq('status', 'active')
  const all = ((pds || []) as any[]).filter((r) => r.agent_no !== ADMIN_NO && SAFE_NO.test(r.agent_no))
  if (!all.length) return []
  const nos = all.map((r) => r.agent_no)
  const nowIso = new Date().toISOString()
  const [players, retired, leave, teams, backups, posts, activity] = await Promise.all([
    supabase.from('rc_players').select('agent_no, card_key, card_live').in('agent_no', nos),
    supabase.from('rc_agents').select('agent_no').in('agent_no', nos).not('retired_at', 'is', null),
    onLeave(supabase, nos),
    homeBaseTeams(supabase, nos),
    supabase.from('rc_backup_requests').select('id, owner_agent_no, original_target, boosted_target, expires_at, opened_at')
      .eq('district_id', HOME_BASE).eq('status', 'open').gt('expires_at', nowIso).in('owner_agent_no', nos),
    supabase.from('rc_bulletin_posts').select('id, agent_no, kind, district_id, mission_id, topic, body, reply_count, created_at')
      .in('kind', ['ask', 'team']).eq('status', 'open').is('hidden_at', null).gt('expires_at', nowIso).in('agent_no', nos)
      .order('created_at', { ascending: false }),
    inviteActivity(supabase, nos).catch(() => null),
  ])
  const gone = new Set<string>([...(retired.data || []).map((r: any) => r.agent_no), ...leave])
  const byNo = new Map<string, any>(((players.data || []) as any[]).map((p) => [p.agent_no, p]))
  const backupOf = new Map<string, any>()
  for (const b of (backups.data || []) as any[]) if (!backupOf.has(b.owner_agent_no)) backupOf.set(b.owner_agent_no, b)
  const askOf = new Map<string, any>()
  const teamPostOf = new Map<string, any>()
  for (const p of (posts.data || []) as any[]) {
    if (p.kind === 'ask' && !askOf.has(p.agent_no)) askOf.set(p.agent_no, p)
    if (p.kind === 'team' && p.district_id === HOME_BASE && !teamPostOf.has(p.agent_no)) teamPostOf.set(p.agent_no, p)
  }
  const days = restorationDays(content)
  return all.filter((r) => !gone.has(r.agent_no) && byNo.get(r.agent_no)?.card_key).map((r) => {
    const p = byNo.get(r.agent_no)
    const team = teams.teams.get(r.agent_no) || null
    const b = backupOf.get(r.agent_no)
    const ask = askOf.get(r.agent_no)
    const tp = teamPostOf.get(r.agent_no)
    return {
      no: r.agent_no,
      pct: snapshotPercent(p.card_live, HOME_BASE),
      activatedAt: r.activated_at,
      endsAt: districtDeadline(r.activated_at, days, districtDeadlineExtraDays(r)).expiresAt,
      team,
      teamDone: teams.done.has(r.agent_no),
      playing: activity?.get(r.agent_no)?.active === true,
      backup: b ? { requestId: b.id, from: b.original_target, to: b.boosted_target, expiresAt: b.expires_at, openedAt: b.opened_at } : null,
      ask: ask ? { postId: ask.id, topic: ask.topic, body: String(ask.body || '').slice(0, 140), replies: ask.reply_count, createdAt: ask.created_at } : null,
      teamPost: tp ? { postId: tp.id, createdAt: tp.created_at, seats: team && tp.mission_id === team.id ? { joined: team.joined, total: team.total } : null } : null,
    }
  })
}

/** The Guide's view, checked fresh on every request: the Guide rule, their
 *  blocks, and each agent's current settings, leave and retirement. */
async function guideView(supabase: SupabaseDB, content: GameContent, me: string) {
  if (!me || !SAFE_NO.test(me)) return null
  const [isGuide, pool, help, blocked] = await Promise.all([
    activeGuide(supabase, me),
    cachedJson(supabase, POOL_KEY, POOL_MS, () => computePool(supabase, content)),
    liveHelp(supabase),
    myBlocks(supabase, me),
  ])
  if (!isGuide) return null
  const others = ((pool || []) as any[]).filter((a) => a.no !== me && a.no !== ADMIN_NO)
  // Someone who asked a moment ago may not be in the shared pool yet.
  const inPool = new Set(others.map((a) => a.no))
  for (const h of help.values()) {
    if (h.status === 'open' && !inPool.has(h.newcomer) && h.newcomer !== me) others.push({ no: h.newcomer, pct: null, activatedAt: null, endsAt: null, team: null, teamDone: true, playing: false })
  }
  if (!others.length) return { agents: [], support: buildHomeBaseSupport([]) }
  const nos = others.map((a) => a.no)
  const [current, leave] = await Promise.all([
    supabase.from('rc_players').select('agent_no, card_key, codename, card_show_district, appear_offline, rc_agents(retired_at)').in('agent_no', nos),
    onLeave(supabase, nos),
  ])
  if (current.error) throw new Error(`guide view settings: ${current.error.message}`)
  const curOf = new Map<string, any>(((current.data || []) as any[]).map((p) => [p.agent_no, p]))
  const now = Date.now()
  const agents = others.filter((a) => {
    const c = curOf.get(a.no)
    return c?.card_key && !c.rc_agents?.retired_at && !blocked.has(a.no) && !leave.has(a.no)
  }).map((a) => {
    const row: any = applyCurrentSettings(a, curOf.get(a.no), now)
    const h = help.get(a.no)
    if (h?.status === 'open') row.guideAsk = { topic: h.topic, note: h.note, at: h.created_at }
    else if (h?.guide === me) row.assigned = { mine: true, id: h.id, status: h.status, expiresAt: h.expires_at, canExtend: h.status === 'outside' && !h.extended }
    // The Guide's codename, unless the two of them are blocked.
    else if (h) row.assigned = { mine: false, by: blocked.has(h.guide) ? null : h.g?.codename || null, waiting: h.status === 'offered' }
    return row
  })
  return { agents, support: buildHomeBaseSupport(agents, now) }
}

/** Usernames for the rows being sent, from the cached identity table. */
async function withSocials(supabase: SupabaseDB, content: GameContent, agents: any[], rows: any[]) {
  if (!rows.length) return rows
  const noOf = new Map(agents.map((a) => [a.cardKey, a.no]))
  const names = await identityMap(supabase, rows.map((r) => noOf.get(r.cardKey)).filter(Boolean) as string[], { content }).catch(() => new Map())
  return rows.map((r) => {
    const s = names.get(noOf.get(r.cardKey))?.social
    return s ? { ...r, social: s } : r
  })
}

/** For getHelpingZone: chip counts and the first 3. Null unless the viewer
 *  passes the Guide rule. `shownRequestIds`: Backup Pass requests the Zone
 *  already lists under Open calls. */
export async function guideHomeBase(supabase: SupabaseDB, content: GameContent, me: string, shownRequestIds: string[] = []) {
  const view = await guideView(supabase, content, me)
  if (!view) return null
  const { counts, total, rows } = view.support
  const first = pageRows(rows, { limit: HB_FIRST_ROWS, skipBackupIds: new Set(shownRequestIds) })
  return { counts, total, rows: await withSocials(supabase, content, view.agents, first.rows) }
}

/** See all / a chip: one page of 30. */
export async function guideHomeBaseList(supabase: SupabaseDB, content: GameContent, params: any) {
  const me = String(params?.agentNo || '').trim().toUpperCase()
  // Fails closed: if the current settings can't be read, show nothing.
  const view = await guideView(supabase, content, me).catch((e) => { console.error('guideHomeBaseList failed:', e instanceof Error ? e.message : e); return undefined })
  if (view === undefined) return fail('unavailable')
  if (!view) return fail('not_guide')
  const { counts, total, rows } = view.support
  const page = pageRows(rows, { filter: String(params?.filter || 'all'), offset: Number(params?.offset) || 0, limit: HB_PAGE })
  return { success: true, counts, total, filter: page.filter, nextOffset: page.nextOffset, rows: await withSocials(supabase, content, view.agents, page.rows) }
}

/** One agent's detail: streams left per goal, only when they show their
 *  district. Strictly read-only (guide-home-base-progress.ts): the same
 *  numbers the game computes for them, without the settling writes the
 *  game's own path makes. Never cached: eligibility, settings, leave,
 *  retirement and blocks are read on this request. */
export async function guideHomeBaseAgent(supabase: SupabaseDB, content: GameContent, params: any) {
  const me = String(params?.agentNo || '').trim().toUpperCase()
  const cardKey = String(params?.cardKey || '').trim()
  if (!SAFE_NO.test(me) || !/^[A-Za-z0-9_-]{4,64}$/.test(cardKey)) return fail('bad_request')
  const [guide, { data: p }] = await Promise.all([
    activeGuide(supabase, me),
    supabase.from('rc_players').select('agent_no, card_show_district').eq('card_key', cardKey).maybeSingle(),
  ])
  const no = p?.agent_no
  // A Guide who turned Happy to help off still finishes the agents they
  // are helping (My agents), so a live help of theirs opens it too.
  if (!guide && !(no && await helpingNow(supabase, me, no))) return fail('not_guide')
  if (!no || no === me || no === ADMIN_NO) return fail('not_found')
  const [{ data: pd }, { data: agent }, leave, blocked] = await Promise.all([
    supabase.from('rc_player_districts').select('*').eq('agent_no', no).eq('district_id', HOME_BASE).eq('status', 'active').maybeSingle(),
    supabase.from('rc_agents').select('retired_at').eq('agent_no', no).maybeSingle(),
    onLeave(supabase, [no]),
    blockedWith(supabase, me, [no]),
  ])
  if (!pd || agent?.retired_at || leave.has(no) || blocked.has(no)) return fail('not_found')
  if (p.card_show_district === false) return { success: true, hidden: true }
  const { progress, reconnect } = await readOnlyProgress(supabase, content, no, pd)
  const summary = buildLapseSummary(progress, reconnect, reconnectInfo(content, pd))
  const deadline = districtDeadline(pd.activated_at, restorationDays(content), districtDeadlineExtraDays(pd))
  return { success: true, hidden: false, percent: summary.percent, endsAt: deadline.expired ? null : deadline.expiresAt, goals: remainingGoals(summary) }
}

/** True while `me` is helping `no` (an offer, a chat or outside HT). */
async function helpingNow(supabase: SupabaseDB, me: string, no: string) {
  const { data } = await supabase.from('rc_guide_help').select('id').eq('guide', me).eq('newcomer', no)
    .is('closed_at', null).gt('expires_at', new Date().toISOString()).limit(1)
  return !!data?.length
}

/** My agents (Helping Zone): the Instagram/X each one shows, and, for the
 *  live ones who share their district (`pctKeys`), Home Base % worked out
 *  now, read-only, the same way the detail sheet does, instead of the
 *  snapshot from their last visit. At most HELP_MAX_AGENTS are live. Keyed
 *  by card key so agent numbers stay in this file. */
export async function myAgentsLive(supabase: SupabaseDB, content: GameContent, cardKeys: string[], pctKeys: Set<string>) {
  const out = new Map<string, { pct?: number; social?: unknown }>()
  if (!cardKeys.length) return out
  const { data: players } = await supabase.from('rc_players').select('agent_no, card_key').in('card_key', cardKeys)
  const noOf = new Map<string, string>((players || []).map((r: any) => [r.card_key, r.agent_no]))
  const pctNos = [...pctKeys].map((k) => noOf.get(k)).filter(Boolean) as string[]
  const [names, { data: pds }] = await Promise.all([
    identityMap(supabase, [...noOf.values()], { content }).catch(() => new Map()),
    pctNos.length
      ? supabase.from('rc_player_districts').select('*').in('agent_no', pctNos).eq('district_id', HOME_BASE).eq('status', 'active')
      : Promise.resolve({ data: [] as any[] }),
  ])
  const pdOf = new Map((pds || []).map((pd: any) => [pd.agent_no, pd]))
  await Promise.all([...noOf].map(async ([key, no]) => {
    const row: { pct?: number; social?: unknown } = {}
    const social = names.get(no)?.social
    if (social) row.social = social
    const pd = pctKeys.has(key) ? pdOf.get(no) : null
    if (pd) {
      try {
        const { progress, reconnect } = await readOnlyProgress(supabase, content, no, pd)
        const pct = buildLapseSummary(progress, reconnect, reconnectInfo(content, pd)).percent
        if (Number.isFinite(pct)) row.pct = pct
      } catch (e) { console.error('myAgentsLive progress failed:', e instanceof Error ? e.message : e) }
    }
    out.set(key, row)
  }))
  return out
}

// ── Helping Zone red dot (state poll, active Guides only) ──────────────
// The newest public asks by new agents on Home Base, from the shared pool,
// with each author's block pairs, kept in rc_cache for 60 s and in memory
// for 20 s, like the City Bulletin dot. Only a time goes to the client.
const FRESH_KEY = 'guide_hb_fresh_v1'
const FRESH_MS = 60_000
const FRESH_MEMO_MS = 20_000
let freshMemo: { at: number; v: any[] } | null = null

async function computeFresh(supabase: SupabaseDB, content: GameContent) {
  const pool = await cachedJson(supabase, POOL_KEY, POOL_MS, () => computePool(supabase, content))
  const asked = [...(await liveHelp(supabase)).values()].filter((h) => h.status === 'open').map((h) => ({ no: h.newcomer, guideAsk: { at: h.created_at } }))
  const entries = helpFreshEntries([...asked, ...((pool || []) as any[])])
  const authors = [...new Set(entries.map((e: any) => e.a))].filter((n) => SAFE_NO.test(n))
  let blocks: any[] = []
  if (authors.length) {
    const list = authors.join(',')
    const { data, error } = await supabase.from('rc_social_blocks').select('agent_no, blocked_no')
      .or(`agent_no.in.(${list}),blocked_no.in.(${list})`)
    if (error) throw new Error(error.message)
    blocks = data || []
  }
  return entries.map((e: any) => ({
    ...e,
    bw: blocks.filter((b) => b.agent_no === e.a || b.blocked_no === e.a).map((b) => (b.agent_no === e.a ? b.blocked_no : b.agent_no)),
  }))
}

/** Newest ask this Guide may see (ISO) or null. Never throws. The caller
 *  only asks for agents who meet the Guide rule with Happy to help on. */
export async function guideHelpFreshAt(supabase: SupabaseDB, content: GameContent, me: string): Promise<string | null> {
  try {
    if (!freshMemo || Date.now() - freshMemo.at >= FRESH_MEMO_MS) {
      freshMemo = { at: Date.now(), v: await cachedJson(supabase, FRESH_KEY, FRESH_MS, () => computeFresh(supabase, content)) }
    }
    return newestHelpAt(freshMemo.v || [], me)
  } catch (e) {
    console.error('guideHelpFreshAt failed:', e instanceof Error ? e.message : e)
    return null
  }
}
