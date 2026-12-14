// HT Guide · Home Base support in the Helping Zone.
//
// guideHomeBase rides on getHelpingZone (one call when the Zone opens, no
// polling) and is filled only for agents who pass the HT Guide rule. It
// lists new agents still on Home Base who could use help, from data the
// game already keeps: the Home Base attempt, the agent's own card snapshot
// (card_live) for progress, open Home Base teams, open Backup Pass requests
// and their own Bulletin posts. Agents on leave, retired, blocked either
// way, and AGENT000 never appear. The pure rules (who, why, order, privacy)
// are in guide-home-base-rules.js.
//
// guideHomeBaseAgent is the detail sheet: real streams left per goal, read
// only when a Guide opens one agent, and only if that agent shows their
// district on their card.
//
// The client gets card keys and codenames, never agent numbers.
import type { GameContent, SupabaseDB } from './config.ts'
import { restorationDays } from './config.ts'
import { districtDeadline, districtDeadlineExtraDays } from './districts.ts'
import { identityMap } from './social-identity.ts'
import { inviteActivity } from './reconnect-missions.ts'
import { snapshotPercent } from './friends-rules.js'
import { HOME_BASE, blockedWith, guideEligibilityOf } from './guide.ts'
import { attemptProgress, reconnectInfo } from './district-lapse-store.ts'
import { buildLapseSummary } from './district-lapse.js'
import { buildHomeBaseSupport, remainingGoals } from './guide-home-base-rules.js'

const SAFE_NO = /^[A-Za-z0-9_-]{1,40}$/
const fail = (error: string) => ({ success: false, error })
const ADMIN_NO = 'AGENT000'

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

/** The Helping Zone part. Null unless the viewer passes the Guide rule. */
export async function guideHomeBase(supabase: SupabaseDB, content: GameContent, me: string) {
  if (!me || !SAFE_NO.test(me)) return null
  const eligibility = await guideEligibilityOf(supabase, me)
  if (!eligibility.ok) return null

  const { data: pds } = await supabase.from('rc_player_districts')
    .select('agent_no, activated_at, deadline_extended, deadline_extension_hours')
    .eq('district_id', HOME_BASE).eq('status', 'active')
  const all = ((pds || []) as any[]).filter((r) => r.agent_no !== me && r.agent_no !== ADMIN_NO && SAFE_NO.test(r.agent_no))
  if (!all.length) return { counts: { all: 0 }, total: 0, rows: [] }
  const nos = all.map((r) => r.agent_no)

  const nowIso = new Date().toISOString()
  const [players, retired, leave, blocked, teams, backups, posts, activity] = await Promise.all([
    supabase.from('rc_players').select('agent_no, card_key, codename, card_live, card_show_district, appear_offline').in('agent_no', nos),
    supabase.from('rc_agents').select('agent_no').in('agent_no', nos).not('retired_at', 'is', null),
    onLeave(supabase, nos),
    blockedWith(supabase, me, nos),
    homeBaseTeams(supabase, nos),
    supabase.from('rc_backup_requests').select('id, owner_agent_no, original_target, boosted_target, expires_at')
      .eq('district_id', HOME_BASE).eq('status', 'open').gt('expires_at', nowIso).in('owner_agent_no', nos),
    supabase.from('rc_bulletin_posts').select('id, agent_no, kind, district_id, mission_id, topic, body, reply_count, created_at')
      .in('kind', ['ask', 'team']).eq('status', 'open').is('hidden_at', null).gt('expires_at', nowIso).in('agent_no', nos)
      .order('created_at', { ascending: false }),
    inviteActivity(supabase, nos).catch(() => null),
  ])

  const gone = new Set<string>([...(retired.data || []).map((r: any) => r.agent_no), ...leave, ...blocked])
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
  const now = Date.now()
  const agents = all.filter((r) => !gone.has(r.agent_no) && byNo.get(r.agent_no)?.card_key).map((r) => {
    const p = byNo.get(r.agent_no)
    const shared = p.card_show_district !== false
    const team = teams.teams.get(r.agent_no) || null
    const b = backupOf.get(r.agent_no)
    const ask = askOf.get(r.agent_no)
    const tp = teamPostOf.get(r.agent_no)
    return {
      no: r.agent_no,
      cardKey: p.card_key, codename: p.codename || 'Agent',
      shared,
      pct: shared ? snapshotPercent(p.card_live, HOME_BASE) : null,
      activatedAt: shared ? r.activated_at : null,
      deadlineMs: shared ? districtDeadline(r.activated_at, days, districtDeadlineExtraDays(r)).msLeft : null,
      team: shared ? team : null,
      teamDone: shared ? teams.done.has(r.agent_no) : false,
      // "Still playing" orders the list but is never shown; agents who
      // appear offline get the same neutral value as everyone inactive.
      active: !p.appear_offline && activity?.get(r.agent_no)?.active === true,
      backup: b ? { requestId: b.id, from: b.original_target, to: b.boosted_target, expiresAt: b.expires_at } : null,
      ask: ask ? { postId: ask.id, topic: ask.topic, body: String(ask.body || '').slice(0, 140), replies: ask.reply_count, createdAt: ask.created_at } : null,
      teamPost: tp ? { postId: tp.id, createdAt: tp.created_at, seats: team && tp.mission_id === team.id ? { joined: team.joined, total: team.total } : null } : null,
    }
  })

  const out = buildHomeBaseSupport(agents, now)
  // Usernames only for the rows that are sent, from the cached identity map.
  const sent = new Set(out.rows.map((r: any) => r.cardKey))
  const sentNos = agents.filter((a) => sent.has(a.cardKey)).map((a) => a.no)
  const names = await identityMap(supabase, sentNos, { content }).catch(() => new Map())
  const socialByKey = new Map(agents.map((a) => [a.cardKey, names.get(a.no)?.social || null]))
  for (const r of out.rows as any[]) {
    const s = socialByKey.get(r.cardKey)
    if (s) r.social = s
  }
  return out
}

/** One agent's detail: streams left per goal, only when they show their
 *  district. Same exclusions as the list. */
export async function guideHomeBaseAgent(supabase: SupabaseDB, content: GameContent, params: any) {
  const me = String(params?.agentNo || '').trim().toUpperCase()
  const cardKey = String(params?.cardKey || '').trim()
  if (!SAFE_NO.test(me) || !/^[A-Za-z0-9_-]{4,64}$/.test(cardKey)) return fail('bad_request')
  if (!(await guideEligibilityOf(supabase, me)).ok) return fail('not_guide')
  const { data: p } = await supabase.from('rc_players').select('agent_no, card_show_district').eq('card_key', cardKey).maybeSingle()
  const no = p?.agent_no
  if (!no || no === me || no === ADMIN_NO) return fail('not_found')
  const [{ data: pd }, { data: agent }, leave, blocked] = await Promise.all([
    supabase.from('rc_player_districts').select('*').eq('agent_no', no).eq('district_id', HOME_BASE).eq('status', 'active').maybeSingle(),
    supabase.from('rc_agents').select('retired_at').eq('agent_no', no).maybeSingle(),
    onLeave(supabase, [no]),
    blockedWith(supabase, me, [no]),
  ])
  if (!pd || agent?.retired_at || leave.has(no) || blocked.has(no)) return fail('not_found')
  if (p.card_show_district === false) return { success: true, hidden: true }
  const { progress, reconnect } = await attemptProgress(supabase, content, no, pd)
  const summary = buildLapseSummary(progress, reconnect, reconnectInfo(content, pd))
  const deadline = districtDeadline(pd.activated_at, restorationDays(content), districtDeadlineExtraDays(pd))
  return { success: true, hidden: false, percent: summary.percent, endsAt: deadline.expired ? null : deadline.expiresAt, goals: remainingGoals(summary) }
}
