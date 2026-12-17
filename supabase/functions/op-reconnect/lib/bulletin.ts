// City Bulletin (Phase 3 of Agent Card · Friends · City Bulletin).
//
// Four boards: Find teammates, Plan ahead, Playlist requests, Ask ARMY.
// Nothing here runs on a normal game load or poll. The bell reads the
// poster's own row (bulletin_signal), which the poll already selects.
//
// Reading the board is one read-only SQL call (rc_bulletin_page) plus one
// batched badge-art read, and a few small reads of the viewer's own rows to
// decide their buttons. It never writes: stale posts are filtered by the
// query and closed later by the hourly cleanup. The one exception the board
// can ask for is explicit: when the planner's own plan reports
// deliveryPending, the app sends resumeBulletinDelivery (a separate write).
//
// Agent numbers never leave this file. Faces carry the card key (the only
// public id), codename, photo and the HT team flag.
import type { SupabaseDB, GameContent } from './config.ts'
import { resolveEquippedBadges } from './badge-profile.ts'
import { blockedWithTeam } from './social-blocks.ts'
import { refreshBulletinFresh } from './bulletin-fresh.ts'
import { activeLeave } from './leave.ts'
import { freezeGoals } from './districts.ts'
import { openWards } from './quest-invite-rules.js'
import { throttle } from './auth.ts'
import { inviteActivity, findMyMission, inviteReconnectMission } from './reconnect-missions.ts'
import { missionLive, saveInviteFor } from './quest-invites.ts'
import { createShareSnapshot } from './share-snapshots.ts'
import { threadGuideMarks } from './guide.ts'
import { questFits, wardsAfter } from './quest-queue-rules.js'
import { queueBlock, withdrawQueue, endPostQueues, QUEUE_WHY_TEXT } from './quest-queue.ts'
import {
  KINDS, ASK_TOPICS, PLATFORMS, BODY_MAX, REPLY_MAX, NOTE_MAX, LINK_NAME_MAX, REPORT_REASONS, PAGE_SIZE, UUID_RE,
  cleanText, textProblem, parsePlaylistLink, askState, countState, shownPercent,
} from './bulletin-rules.js'

const agentOf = (p: any) => String(p?.agentNo || '').trim().toUpperCase()
const fail = (error: string) => ({ success: false, error })
const postIdOf = (v: unknown) => (typeof v === 'string' && UUID_RE.test(v) ? v.toLowerCase() : null)
const replyIdOf = (v: unknown) => {
  const n = Number(v)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}
const kindOf = (v: unknown) => (KINDS.includes(String(v)) ? String(v) : null)

function districtsOf(content: GameContent) {
  const by = new Map<string, any>(content.districts.map((d: any) => [d.id, d]))
  return { get: (id: string | null) => (id ? by.get(id) || null : null), name: (id: string | null) => (id ? by.get(id)?.name || null : null) }
}

/** Badge art for every face in one batched read. */
async function artFor(supabase: SupabaseDB, who: any[]) {
  const pairs = new Map<string, string>()
  for (const w of who) if (w?.no && w.badgeId) pairs.set(w.no, w.badgeId)
  if (!pairs.size) return new Map<string, any>()
  return await resolveEquippedBadges(supabase, [...pairs].map(([agentNo, badgeId]) => ({ agentNo, badgeId }))).catch(() => new Map())
}

/** What other agents may see of someone: never the agent number. */
function face(w: any, art: Map<string, any>) {
  if (!w) return null
  const a = w.no ? art.get(w.no) : null
  return {
    cardKey: w.cardKey || null,
    codename: w.codename || 'Agent',
    photo: a?.artworkUrl ? { artworkUrl: a.artworkUrl, artFrame: a.artFrame || null, crop: w.crop || null } : null,
    team: w.team === true,
  }
}

/* ── The viewer's own situation, read once per request ─────────────────── */
async function viewerContext(supabase: SupabaseDB, content: GameContent, me: string) {
  const [{ data: rows }, { data: player }, leave, { data: done }] = await Promise.all([
    supabase.from('rc_player_districts').select('district_id, status').eq('agent_no', me),
    supabase.from('rc_players').select('mode').eq('agent_no', me).maybeSingle(),
    activeLeave(supabase, me).catch(() => null),
    supabase.from('rc_reconnect_participants')
      .select('mission:rc_reconnect_missions!inner(district_id, status)')
      .eq('agent_no', me).eq('status', 'joined').eq('mission.status', 'complete'),
  ])
  const active = (rows || []).find((r: any) => r.status === 'active')?.district_id || null
  const restored = new Set<string>((rows || []).filter((r: any) => r.status === 'restored').map((r: any) => r.district_id))
  const finished = new Set<string>((done || []).map((r: any) => r.mission?.district_id).filter(Boolean))
  const wards = openWards(content, restored)
  const d = districtsOf(content)
  let onTeam = false
  if (active) {
    const mine = await findMyMission(supabase, me, active, { status: 'joined' }).catch(() => null)
    if (mine) {
      const { count } = await supabase.from('rc_reconnect_participants').select('agent_no', { count: 'exact', head: true })
        .eq('mission_id', mine.id).eq('status', 'joined')
      onTeam = (count || 0) >= 2
    }
  }
  return {
    activeDistrictId: active,
    activeDistrictName: d.name(active),
    restored, finished, onLeave: !!leave, onTeam,
    wards,
    canStart(districtId: string, goalId: string | null) {
      const district = d.get(districtId)
      if (!district || district.is_centerpiece || !player || leave || active) return false
      if (restored.has(districtId) || !wards.has(district.ward_id)) return false
      return !goalId || (freezeGoals(content, player.mode, district)?.reconnect?.id || null) === goalId
    },
    // Queued to Join: restoring another district now, and could start this
    // one with this exact quest once that is restored.
    canQueue(districtId: string, goalId: string | null) {
      const district = d.get(districtId)
      if (!district || district.is_centerpiece || !player || !active || active === districtId) return false
      if (restored.has(districtId) || !goalId || !questFits(content.goals, districtId, goalId)) return false
      return wardsAfter(openWards, content, restored, active).has(district.ward_id)
    },
  }
}

/** Opened the app and streamed in the last 3 days (team and plan posts).
 *  Fails open, like the invite list. */
async function isActive(supabase: SupabaseDB, me: string) {
  const act = await inviteActivity(supabase, [me]).catch(() => null)
  return act ? act.get(me)?.active === true : true
}

function topicLabel(kind: string, topic: string | null) {
  if (kind === 'ask') return (ASK_TOPICS as any)[topic || ''] || null
  if (kind === 'playlist') return (PLATFORMS as any)[topic || ''] || null
  return null
}

function postView(r: any, ctx: any, art: Map<string, any>, d: ReturnType<typeof districtsOf>) {
  const kind = r.kind
  const out: any = {
    id: r.id, kind, status: r.status,
    topic: r.topic || null, topicLabel: topicLabel(kind, r.topic),
    body: r.body || null,
    createdAt: r.createdAt, resolvedAt: r.resolvedAt || null,
    who: face(r.who, art),
    friend: r.friend === true,
  }
  if (kind === 'team' || kind === 'plan') {
    out.district = r.districtId ? { id: r.districtId, name: d.name(r.districtId) } : null
    out.interestCount = Number(r.interestCount) || 0
    out.interested = r.interested === true
  }
  if (kind === 'team') {
    out.seats = { total: Number(r.seatsTotal) || 0, joined: Number(r.seatsJoined) || 0 }
    out.pct = shownPercent(r, r.districtId)
    out.action = askState(ctx, { districtId: r.districtId, goalId: r.goalId || null })
  }
  if (kind === 'plan') {
    // What the planner is restoring now, only when their card shows it.
    out.restoringNow = r.posterDistrictId ? d.name(r.posterDistrictId) : null
    out.action = countState(ctx, { districtId: r.districtId })
  }
  if (kind === 'playlist' && r.districtId) out.district = { id: r.districtId, name: d.name(r.districtId) }
  if (kind === 'playlist' || kind === 'ask') {
    out.replyCount = Number(r.replyCount) || 0
    out.helpful = r.helpful ? { body: r.helpful.body || null, linkName: r.helpful.linkName || null, codename: r.helpful.codename || null } : null
  }
  return out
}

function mineView(m: any, art: Map<string, any>, d: ReturnType<typeof districtsOf>, seats: { total: number; joined: number } | null = null) {
  if (!m) return null
  return {
    ...(seats ? { seats } : {}),
    id: m.id, kind: m.kind, status: m.status,
    topic: m.topic || null, topicLabel: topicLabel(m.kind, m.topic),
    body: m.body || null,
    district: m.districtId ? { id: m.districtId, name: d.name(m.districtId) } : null,
    interestCount: Number(m.interestCount) || 0,
    replyCount: Number(m.replyCount) || 0,
    eventSeq: Number(m.eventSeq) || 0,
    createdAt: m.createdAt, expiresAt: m.expiresAt, resolvedAt: m.resolvedAt || null,
    stale: m.stale || null,
    deliveryPending: m.deliveryPending === true,
    faces: (m.faces || []).map((w: any) => face(w, art)),
  }
}

/** Seats on the agent's own team post, counted like the board's (joined vs
 *  required): two small reads, only when they have an open team post. */
async function teamSeats(supabase: SupabaseDB, missionId: string | null) {
  if (!missionId) return null
  const [{ data: m }, { count }] = await Promise.all([
    supabase.from('rc_reconnect_missions').select('required_agents').eq('id', missionId).maybeSingle(),
    supabase.from('rc_reconnect_participants').select('agent_no', { count: 'exact', head: true }).eq('mission_id', missionId).eq('status', 'joined'),
  ])
  const total = Number(m?.required_agents) || 0
  return total ? { total, joined: Number(count) || 0 } : null
}

function cursorOf(v: any) {
  if (!v || typeof v !== 'object') return null
  const r = Number(v.r), t = String(v.t || ''), i = String(v.i || '')
  if (![0, 1].includes(r) || !UUID_RE.test(i) || !Number.isFinite(Date.parse(t))) return null
  return { r, t, i }
}

/* ── Read: the board ───────────────────────────────────────────────────── */
export async function getBulletin(supabase: SupabaseDB, content: GameContent, params: any) {
  const me = agentOf(params)
  // 'all' mixes every category on one board (the default view).
  const kind = params.kind === 'all' ? 'all' : kindOf(params.kind) || 'team'
  const cursor = cursorOf(params.cursor)
  const needsCtx = kind !== 'playlist' && kind !== 'ask'
  const [res, ctx] = await Promise.all([
    supabase.rpc('rc_bulletin_page', { p_viewer: me, p_kind: kind, p_cursor: cursor, p_limit: PAGE_SIZE }),
    needsCtx ? viewerContext(supabase, content, me).catch(() => null) : Promise.resolve(null),
  ])
  if (res.error) return fail('bulletin_unavailable')
  const data: any = res.data || {}
  const posts: any[] = data.posts || []
  const [art, mineSeats] = await Promise.all([
    artFor(supabase, [...posts.map((p) => p.who), ...((data.mine?.faces) || [])]),
    !cursor && data.mine?.kind === 'team' && data.mine.status === 'open' ? teamSeats(supabase, data.mine.missionId).catch(() => null) : Promise.resolve(null),
  ])
  const d = districtsOf(content)
  const last = posts[posts.length - 1]
  return {
    success: true,
    kind,
    posts: posts.map((p) => postView(p, ctx, art, d)),
    more: data.more === true,
    next: data.more && last ? { r: Number(last.rank) || 0, t: last.createdAt, i: last.id } : null,
    counts: Object.fromEntries(KINDS.map((k) => [k, Number(data.counts?.[k]) || 0])),
    open: (data.open || []).filter((k: string) => KINDS.includes(k)),
    mine: cursor ? undefined : mineView(data.mine, art, d, mineSeats),
  }
}

/** What the agent could post right now, for the Create a post sheet. */
export async function getBulletinCompose(supabase: SupabaseDB, content: GameContent, params: any) {
  const me = agentOf(params)
  const [ctx, active, { data: open }, { count: today }] = await Promise.all([
    viewerContext(supabase, content, me),
    isActive(supabase, me),
    supabase.from('rc_bulletin_posts').select('kind').eq('agent_no', me).eq('status', 'open'),
    supabase.from('rc_bulletin_posts').select('id', { count: 'exact', head: true })
      .eq('agent_no', me).gt('created_at', new Date(Date.now() - 86_400_000).toISOString()),
  ])
  const d = districtsOf(content)
  let team: any = null
  let teamReason: string | null = null
  if (!ctx.activeDistrictId) teamReason = 'no_team'
  else {
    const t = await myOpenTeam(supabase, me, ctx.activeDistrictId)
    if (!t) teamReason = 'no_team'
    else if (t.joined >= t.capacity) teamReason = 'team_full'
    else team = { districtId: ctx.activeDistrictId, districtName: d.name(ctx.activeDistrictId), seatsLeft: t.capacity - t.joined }
  }
  const plans = content.districts
    .filter((x: any) => !x.is_centerpiece && x.id !== ctx.activeDistrictId && !ctx.restored.has(x.id)
      && !ctx.finished.has(x.id) && ctx.wards.has(x.ward_id))
    .map((x: any) => ({ id: x.id, name: x.name }))
  return {
    success: true,
    active,
    open: (open || []).map((r: any) => r.kind),
    postsToday: today || 0,
    team, teamReason,
    activeDistrictName: d.name(ctx.activeDistrictId),
    plans,
    topics: ASK_TOPICS, platforms: PLATFORMS,
  }
}

async function myOpenTeam(supabase: SupabaseDB, me: string, districtId: string) {
  const mission = await findMyMission(supabase, me, districtId, { status: 'joined' }).catch(() => null)
  if (!mission) return null
  const { data: m } = await supabase.from('rc_reconnect_missions').select('id, status, required_agents, expires_at').eq('id', mission.id).maybeSingle()
  if (!m || m.status !== 'open' || Date.parse(m.expires_at) <= Date.now()) return null
  const { count } = await supabase.from('rc_reconnect_participants').select('agent_no', { count: 'exact', head: true })
    .eq('mission_id', m.id).eq('status', 'joined')
  return { id: m.id as string, capacity: Number(m.required_agents) || 0, joined: count || 0 }
}

/* ── Write: posts ──────────────────────────────────────────────────────── */
export async function postBulletin(supabase: SupabaseDB, content: GameContent, params: any) {
  const me = agentOf(params)
  const kind = kindOf(params.kind)
  if (!kind) return fail('bad_kind')
  const body = cleanText(params.body)
  const problem = textProblem(body, BODY_MAX[kind as keyof typeof BODY_MAX])
  if (problem) return fail(problem)
  let topic: string | null = null
  let districtId: string | null = null
  let missionId: string | null = null
  if (kind === 'ask' || kind === 'playlist') {
    topic = String(params.topic || '')
    if (!(kind === 'ask' ? ASK_TOPICS : PLATFORMS)[topic as never]) return fail('bad_topic')
    if (!body) return fail('empty')
    // A playlist request can be tagged with the district the agent is on.
    if (kind === 'playlist' && params.forDistrict === true) {
      const { data: pd } = await supabase.from('rc_player_districts').select('district_id')
        .eq('agent_no', me).eq('status', 'active').limit(1).maybeSingle()
      districtId = pd?.district_id || null
    }
  } else {
    if (!(await isActive(supabase, me))) return fail('not_active')
    const ctx = await viewerContext(supabase, content, me)
    if (kind === 'team') {
      if (!ctx.activeDistrictId) return fail('no_team')
      const t = await myOpenTeam(supabase, me, ctx.activeDistrictId)
      if (!t) return fail('no_team')
      if (t.joined >= t.capacity) return fail('team_full')
      districtId = ctx.activeDistrictId
      missionId = t.id
    } else {
      const want = String(params.districtId || '')
      const district = districtsOf(content).get(want)
      if (!district || district.is_centerpiece || want === ctx.activeDistrictId || ctx.restored.has(want)
        || ctx.finished.has(want) || !ctx.wards.has(district.ward_id)) return fail('bad_district')
      districtId = want
    }
  }
  const { data, error } = await supabase.rpc('rc_bulletin_post', {
    p_agent: me, p_kind: kind, p_district: districtId, p_mission: missionId, p_topic: topic, p_body: body,
  })
  if (error) return fail('post_failed')
  if (data?.ok) refreshBulletinFresh(supabase)
  return data?.ok ? { success: true, id: data.id } : fail(data?.error || 'post_failed')
}

export async function editBulletinPost(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  const id = postIdOf(params.postId)
  if (!id) return fail('not_found')
  const { data: post } = await supabase.from('rc_bulletin_posts').select('kind').eq('id', id).eq('agent_no', me).maybeSingle()
  if (!post) return fail('not_found')
  const body = cleanText(params.body)
  const problem = textProblem(body, BODY_MAX[post.kind as keyof typeof BODY_MAX])
  if (problem) return fail(problem)
  let topic: string | null = null
  if (post.kind === 'ask' || post.kind === 'playlist') {
    topic = params.topic == null ? null : String(params.topic)
    if (topic !== null && !(post.kind === 'ask' ? ASK_TOPICS : PLATFORMS)[topic as never]) return fail('bad_topic')
  }
  const { data, error } = await supabase.rpc('rc_bulletin_edit', { p_agent: me, p_post: id, p_topic: topic, p_body: body })
  if (error) return fail('edit_failed')
  return data?.ok ? { success: true } : fail(data?.error || 'edit_failed')
}

export async function removeBulletinPost(supabase: SupabaseDB, params: any) {
  const id = postIdOf(params.postId)
  if (!id) return fail('not_found')
  const { data, error } = await supabase.rpc('rc_bulletin_remove', { p_agent: agentOf(params), p_post: id })
  if (error) return fail('remove_failed')
  if (data?.ok) {
    refreshBulletinFresh(supabase)
    await endPostQueues(supabase, id)
  }
  return data?.ok ? { success: true } : fail(data?.error || 'remove_failed')
}

/* ── Ask to join / Count me in ─────────────────────────────────────────── */
export async function bulletinInterest(supabase: SupabaseDB, content: GameContent, params: any) {
  const me = agentOf(params)
  const id = postIdOf(params.postId)
  if (!id) return fail('not_found')
  const on = params.on !== false
  let autoJoin = false
  if (!(await throttle(supabase, `blt-int:${me}`, 30, 3600))) return fail('slow_down')
  if (on) {
    const { data: post } = await supabase.from('rc_bulletin_posts')
      .select('kind, district_id, mission_id, mission:rc_reconnect_missions(goal_id)').eq('id', id).maybeSingle()
    if (!post || (post.kind !== 'team' && post.kind !== 'plan')) return fail('not_found')
    const ctx = await viewerContext(supabase, content, me)
    if (post.kind === 'team') {
      const s = askState(ctx, { districtId: post.district_id, goalId: (post as any).mission?.goal_id || null })
      if (s.state !== 'ask' && s.state !== 'queue') return { success: false, error: 'cant_join', reason: s.reason }
      // Restoring another district: asking is also agreeing to join
      // automatically once it is restored (the card shows this next to the
      // button, and the app sends autoJoin only from there).
      if (s.state === 'queue' && params.autoJoin !== true) return fail('needs_consent')
      autoJoin = s.state === 'queue'
    } else {
      const s = countState(ctx, { districtId: post.district_id })
      if (s.state !== 'count') return { success: false, error: 'cant_join', reason: s.reason }
    }
  }
  const { data, error } = await supabase.rpc('rc_bulletin_interest_set', { p_agent: me, p_post: id, p_on: on })
  if (error) return fail('interest_failed')
  if (data?.ok && on && autoJoin) {
    await supabase.from('rc_bulletin_interest').update({ auto_join_ok_at: new Date().toISOString() }).eq('post_id', id).eq('agent_no', me)
  }
  // Undoing the request also withdraws a queue for that team.
  if (data?.ok && !on) await withdrawQueue(supabase, me, id)
  return data?.ok ? { success: true, on: data.on === true } : fail(data?.error || 'interest_failed')
}

/** The poster's own list: who asked to join / is interested, with whether
 *  they're available now. Team posts add whether they're already invited or
 *  on the team; plan posts add what automatic delivery did. */
export async function getBulletinInterest(supabase: SupabaseDB, content: GameContent, params: any) {
  const me = agentOf(params)
  const id = postIdOf(params.postId)
  if (!id) return fail('not_found')
  const { data: post } = await supabase.from('rc_bulletin_posts').select('id, kind, mission_id, district_id')
    .eq('id', id).eq('agent_no', me).maybeSingle()
  if (!post || (post.kind !== 'team' && post.kind !== 'plan')) return fail('not_found')
  const { data: rows } = await supabase.from('rc_bulletin_interest').select('agent_no, created_at, outcome')
    .eq('post_id', id).eq('active', true).order('created_at', { ascending: false }).limit(60)
  let nos = (rows || []).map((r: any) => r.agent_no as string)
  if (!nos.length) return { success: true, kind: post.kind, agents: [] }
  const [{ data: players }, { data: pds }, { data: blocks }, { data: seats }] = await Promise.all([
    supabase.from('rc_players').select('agent_no, card_key, codename, equipped_badge_id, avatar_crop, card_show_district').in('agent_no', nos),
    supabase.from('rc_player_districts').select('agent_no, district_id').in('agent_no', nos).eq('status', 'active'),
    supabase.from('rc_social_blocks').select('agent_no, blocked_no')
      .or(`and(agent_no.eq.${me},blocked_no.in.(${nos.join(',')})),and(blocked_no.eq.${me},agent_no.in.(${nos.join(',')}))`),
    post.mission_id
      ? supabase.from('rc_reconnect_participants').select('agent_no, status, joined_at').eq('mission_id', post.mission_id).in('agent_no', nos)
      : Promise.resolve({ data: [] as any[] }),
  ])
  // Queued to Join (team posts): who is queued or waiting for their OK, and
  // who else is queued for another team.
  const { data: queues } = post.kind === 'team' && post.mission_id
    ? await supabase.from('rc_quest_queue').select('mission_id, agent_no, ok_at').eq('status', 'queued').in('agent_no', nos)
    : { data: [] as any[] }
  const queueOf = new Map<string, any>((queues || []).map((q: any) => [q.agent_no, q]))
  const blocked = new Set<string>((blocks || []).flatMap((b: any) => [b.agent_no, b.blocked_no]).filter((n: string) => n !== me))
  nos = nos.filter((n) => !blocked.has(n))
  const byNo = new Map<string, any>((players || []).map((p: any) => [p.agent_no, p]))
  const activeOf = new Map<string, string>((pds || []).map((r: any) => [r.agent_no, r.district_id]))
  const seatOf = new Map<string, any>((seats || []).map((r: any) => [r.agent_no, r]))
  const art = await artFor(supabase, nos.map((n) => ({ no: n, badgeId: byNo.get(n)?.equipped_badge_id })))
  const d = districtsOf(content)
  const outcomeOf = new Map<string, string | null>((rows || []).map((r: any) => [r.agent_no, r.outcome]))
  const { data: mission } = post.kind === 'team' && post.mission_id
    ? await supabase.from('rc_reconnect_missions').select('goal_id, status').eq('id', post.mission_id).maybeSingle()
    : { data: null as any }
  // Approve & queue: only for agents restoring another district who aren't
  // on the team, invited or queued already. A few reads per such agent.
  const queueWhy = new Map<string, string | null>()
  for (const n of nos) {
    const where = activeOf.get(n)
    const q = queueOf.get(n)
    const seat = seatOf.get(n)
    if (!mission || mission.status !== 'open' || !where || where === post.district_id || seat?.status === 'joined') continue
    if (q) { if (q.mission_id !== post.mission_id) queueWhy.set(n, 'queued_elsewhere'); continue }
    const r = await queueBlock(supabase, content, n, post.district_id, mission.goal_id, post.mission_id, me)
    queueWhy.set(n, r.why)
  }
  const agents = nos.map((n) => {
    const p = byNo.get(n)
    if (!p) return null
    const where = activeOf.get(n) || null
    const shows = p.card_show_district !== false
    const seat = seatOf.get(n)
    const liveInvite = seat?.status === 'invited' && Date.now() - Date.parse(seat.joined_at) < 24 * 3600_000
    return {
      ...face({ no: n, cardKey: p.card_key, codename: p.codename, badgeId: p.equipped_badge_id, crop: p.avatar_crop, team: n === 'AGENT000' }, art),
      // Available = between districts. Currently restoring names the district
      // only when their card shows it.
      status: where ? 'restoring' : 'available',
      restoring: where && shows ? d.name(where) : null,
      here: where === post.district_id,
      seat: seat?.status === 'joined' ? 'joined' : liveInvite ? 'invited' : null,
      outcome: post.kind === 'plan' ? outcomeOf.get(n) || null : null,
      ...(post.kind === 'team' ? queueFields(queueOf.get(n), queueWhy, n, post.mission_id) : {}),
    }
  }).filter(Boolean)
  return { success: true, kind: post.kind, agents }
}

function queueFields(q: any, why: Map<string, string | null>, n: string, missionId: string | null) {
  const mine = q && q.mission_id === missionId
  const w = why.has(n) ? why.get(n) : undefined
  return {
    queue: mine ? (q.ok_at ? 'queued' : 'needs_ok') : null,
    canQueue: w === null,
    queueWhy: w ? (QUEUE_WHY_TEXT[w] || null) : null,
  }
}

/* ── Threads and replies ───────────────────────────────────────────────── */
export async function getBulletinThread(supabase: SupabaseDB, content: GameContent, params: any) {
  const me = agentOf(params)
  const id = postIdOf(params.postId)
  if (!id) return fail('not_found')
  const { data, error } = await supabase.rpc('rc_bulletin_thread', { p_viewer: me, p_post: id })
  if (error) return fail('thread_unavailable')
  if (!data) return fail('not_found')
  const replies: any[] = data.replies || []
  const p = data.post
  const [art, marks] = await Promise.all([
    artFor(supabase, [data.post?.who, ...replies.map((r) => r.who)]),
    // HT Guide: a "Guide" chip on replies by Guides, "New agent" on questions
    // from agents still on Home Base. Never fails the thread.
    threadGuideMarks(supabase, p?.kind === 'ask' ? p?.who?.no || null : null, replies.map((r) => r.who?.no))
      .catch(() => ({ guides: new Set<string>(), newAgent: false })),
  ])
  return {
    success: true,
    post: {
      id: p.id, kind: p.kind, status: p.status, topic: p.topic, topicLabel: topicLabel(p.kind, p.topic), body: p.body,
      createdAt: p.createdAt, resolvedAt: p.resolvedAt || null, expiresAt: p.expiresAt,
      helpfulReplyId: p.helpfulReplyId ? String(p.helpfulReplyId) : null,
      replyCount: Number(p.replyCount) || 0, eventSeq: Number(p.eventSeq) || 0,
      mine: p.mine === true, everReplied: p.everReplied === true,
      district: p.districtId ? { id: p.districtId, name: districtsOf(content).name(p.districtId) } : null,
      who: face(p.who, art),
      newAgent: marks.newAgent === true,
    },
    replies: replies.map((r) => ({
      id: String(r.id), body: r.body || null,
      link: r.linkUrl ? { url: r.linkUrl, platform: r.linkPlatform, name: r.linkName || null } : null,
      createdAt: r.createdAt, mine: r.mine === true, who: face(r.who, art), guide: marks.guides.has(r.who?.no),
    })),
    myReplies: Number(data.myReplies) || 0,
  }
}

export async function replyBulletin(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  const id = postIdOf(params.postId)
  if (!id) return fail('not_found')
  const { data: post } = await supabase.from('rc_bulletin_posts').select('kind').eq('id', id).maybeSingle()
  if (!post || (post.kind !== 'playlist' && post.kind !== 'ask')) return fail('not_found')
  const body = cleanText(params.body)
  let link: { url: string; platform: string } | null = null
  let linkName: string | null = null
  if (params.link) {
    if (post.kind === 'ask') return fail('no_links')
    link = parsePlaylistLink(params.link)
    if (!link) return fail('bad_link')
    linkName = cleanText(params.linkName) || null
    const nameProblem = textProblem(linkName || '', LINK_NAME_MAX)
    if (nameProblem) return fail(nameProblem)
  }
  const problem = textProblem(body, post.kind === 'playlist' ? NOTE_MAX : REPLY_MAX)
  if (problem) return fail(problem)
  if (!body && !link) return fail('empty')
  const { data, error } = await supabase.rpc('rc_bulletin_reply', {
    p_agent: me, p_post: id, p_body: body, p_link_url: link?.url || null, p_link_platform: link?.platform || null, p_link_name: linkName,
  })
  if (error) return fail('reply_failed')
  return data?.ok ? { success: true, id: String(data.id) } : fail(data?.error || 'reply_failed')
}

export async function removeBulletinReply(supabase: SupabaseDB, params: any) {
  const id = replyIdOf(params.replyId)
  if (!id) return fail('not_found')
  const { data, error } = await supabase.rpc('rc_bulletin_reply_remove', { p_agent: agentOf(params), p_reply: id })
  if (error) return fail('remove_failed')
  return data?.ok ? { success: true } : fail(data?.error || 'remove_failed')
}

export async function resolveBulletinPost(supabase: SupabaseDB, params: any) {
  const id = postIdOf(params.postId)
  if (!id) return fail('not_found')
  const helpful = params.helpfulReplyId == null || params.helpfulReplyId === '' ? null : replyIdOf(params.helpfulReplyId)
  if (params.helpfulReplyId != null && params.helpfulReplyId !== '' && !helpful) return fail('bad_reply')
  const { data, error } = await supabase.rpc('rc_bulletin_resolve', { p_agent: agentOf(params), p_post: id, p_helpful: helpful })
  if (error) return fail('resolve_failed')
  return data?.ok ? { success: true } : fail(data?.error || 'resolve_failed')
}

/** Same answer whether or not the report changed anything. */
export async function reportBulletin(supabase: SupabaseDB, params: any) {
  const type = params.type === 'reply' ? 'reply' : params.type === 'post' ? 'post' : null
  const reason = String(params.reason || '')
  if (!type) return fail('not_found')
  if (!REPORT_REASONS.includes(reason)) return fail('bad_reason')
  const itemId = type === 'post' ? postIdOf(params.id) : replyIdOf(params.id)
  if (!itemId) return fail('not_found')
  const { data, error } = await supabase.rpc('rc_bulletin_report', { p_agent: agentOf(params), p_type: type, p_id: String(itemId), p_reason: reason })
  if (error) return fail('report_failed')
  return data?.ok ? { success: true } : fail(data?.error || 'report_failed')
}

/* ── Plan ahead: automatic invites when the planner has a team ────────── */
// Errors from inviteReconnectMission that mean "never for this agent":
// skip them. Anything else (busy elsewhere, between districts with the ward
// closed, team filled meanwhile) falls back to saving the team's link.
const NEVER = new Set(['invitee_completed', 'invitee_retired', 'invitee_requirement_skipped', 'cannot_invite_self', 'invitee_required', 'they_invited_you'])
const PER_RUN = 15
const RUN_MS = 60_000

/** Runs after the planner opens or joins a team (index.ts, after the
 *  response), and when they ask for it (resumeBulletinDelivery). Safe to run
 *  twice at once or again after a cut-off: the claim is a 90-second lease,
 *  each interested agent is marked once, and existing seats and invites are
 *  read before inviting anyone. */
export async function deliverPlan(supabase: SupabaseDB, content: GameContent, agentNo: string) {
  const me = String(agentNo || '').trim().toUpperCase()
  const { data: plan } = await supabase.from('rc_bulletin_posts').select('id, district_id')
    .eq('agent_no', me).eq('kind', 'plan').eq('status', 'open').maybeSingle()
  if (!plan) return { state: 'none' }
  const districtId = plan.district_id as string
  const mission = await findMyMission(supabase, me, districtId, { status: 'joined' }).catch(() => null)
  if (!mission) return { state: 'no_team' }
  const { data: claim, error } = await supabase.rpc('rc_bulletin_plan_claim', { p_agent: me, p_district: districtId, p_mission: mission.id })
  if (error || !claim?.claimed) return { state: claim?.busy ? 'busy' : 'none' }
  const postId = claim.postId as string
  const live = await missionLive(supabase, mission.id)
  let seats = live && live.status === 'open' ? Math.max(0, Number(live.openSpots) || 0) : 0
  const members = new Set<string>(live?.memberNos || [])
  const { data: pending } = await supabase.from('rc_reconnect_participants').select('agent_no, joined_at')
    .eq('mission_id', mission.id).eq('status', 'invited')
  const invitedNow = new Set<string>((pending || []).filter((r: any) => Date.now() - Date.parse(r.joined_at) < 24 * 3600_000).map((r: any) => r.agent_no))

  let share: { id: string } | null = null
  let shareFailed = false
  const counts = { invited: 0, saved: 0, skipped: 0 }
  const started = Date.now()
  let stopped = false
  for (const i of (claim.interests || []).slice(0, PER_RUN)) {
    if (Date.now() - started > RUN_MS) break
    const no = String(i.no)
    let outcome: 'invited' | 'saved' | 'skipped' | null = null
    let detail: string | null = null
    if (members.has(no)) { outcome = 'invited'; detail = 'already_on_team' }
    else if (invitedNow.has(no)) { outcome = 'invited'; detail = 'already_invited' }
    else if (await blockedWithTeam(supabase, no, mission.id, [me]).catch(() => true)) { outcome = 'skipped'; detail = 'blocked' }
    else {
      if (seats > 0) {
        const r: any = await inviteReconnectMission(supabase, content, { agentNo: me, inviteeCardKey: i.cardKey, districtId })
        if (r?.success) { outcome = 'invited'; seats -= 1; invitedNow.add(no) }
        else if (NEVER.has(r?.error)) { outcome = 'skipped'; detail = r.error }
        else if (/duplicate/i.test(String(r?.error || ''))) { outcome = 'invited'; detail = 'already_invited' }
      }
      if (!outcome) {
        if (!share && !shareFailed) {
          const s: any = await createShareSnapshot(supabase, { agentNo: me, kind: 'quest', districtId, messageIds: [], invite: true }).catch(() => null)
          if (s?.success && s.id) share = { id: s.id }
          else shareFailed = true
        }
        // No link to save yet (throttled or failed): leave this agent for the
        // next run instead of dropping them.
        if (!share) break
        const saved: any = await saveInviteFor(supabase, no, { id: share.id, mission_id: mission.id }, districtId, { keepExisting: true })
        if (saved?.success) { outcome = 'saved'; detail = saved.kept ? 'already_saved' : null }
        else { outcome = 'skipped'; detail = saved?.error === 'too_many_saved' ? 'saves_full' : saved?.error || 'save_failed' }
      }
    }
    if (!outcome) break
    const { data: marked } = await supabase.rpc('rc_bulletin_plan_mark', { p_post: postId, p_target: no, p_outcome: outcome, p_detail: detail })
    if (marked) counts[outcome] += 1
    else {
      const { data: still } = await supabase.from('rc_bulletin_posts').select('status').eq('id', postId).maybeSingle()
      if (still?.status !== 'open') { stopped = true; break }
    }
  }
  const { data: fin } = await supabase.rpc('rc_bulletin_plan_finish', { p_post: postId, p_seats_left: seats })
  return { state: stopped ? 'gone' : fin?.state || 'partial', ...counts }
}

/** The board told the planner their delivery is unfinished: they tap (or the
 *  app sends, once per board open) this explicit write. */
export async function resumeBulletinDelivery(supabase: SupabaseDB, content: GameContent, params: any) {
  const me = agentOf(params)
  if (!(await throttle(supabase, `blt-resume:${me}`, 6, 3600))) return fail('slow_down')
  const r = await deliverPlan(supabase, content, me)
  return { success: true, ...r }
}

/** After a join or team open succeeds: deliver in the background so the
 *  join's own answer isn't slowed down. One indexed read when there's no
 *  plan, which is almost always. */
export function deliverPlanLater(supabase: SupabaseDB, content: GameContent, agentNo: string) {
  const task = deliverPlan(supabase, content, agentNo).catch((e) => { console.log('bulletin_deliver_failed', String(e?.message || e)) })
  const rt = (globalThis as any).EdgeRuntime
  if (rt?.waitUntil) rt.waitUntil(task)
  return task
}

/* ── Admin ─────────────────────────────────────────────────────────────── */
export async function adminBulletin(supabase: SupabaseDB, content: GameContent, params: any) {
  const view = ['reported', 'hidden', 'recent', 'paused'].includes(params.view) ? params.view : 'reported'
  const d = districtsOf(content)
  if (view === 'paused') {
    const { data } = await supabase.from('rc_players').select('agent_no, codename, bulletin_paused_until')
      .gt('bulletin_paused_until', new Date().toISOString()).order('bulletin_paused_until').limit(100)
    return { success: true, view, paused: data || [] }
  }
  const postCols = 'id, agent_no, kind, district_id, topic, body, status, close_reason, report_count, hidden_at, restored_at, created_at, interest_count, reply_count'
  const replyCols = 'id, post_id, agent_no, body, link_url, link_platform, link_name, status, removed_by, report_count, hidden_at, restored_at, created_at'
  let pq = supabase.from('rc_bulletin_posts').select(postCols).order('created_at', { ascending: false }).limit(60)
  let rq = supabase.from('rc_bulletin_replies').select(replyCols).order('created_at', { ascending: false }).limit(60)
  if (view === 'reported') { pq = pq.gt('report_count', 0).neq('status', 'removed'); rq = rq.gt('report_count', 0).eq('status', 'visible') }
  if (view === 'hidden') { pq = pq.not('hidden_at', 'is', null).neq('status', 'removed'); rq = rq.not('hidden_at', 'is', null).eq('status', 'visible') }
  const [{ data: posts }, { data: replies }] = await Promise.all([pq, rq])
  const keys = [...(posts || []).map((p: any) => p.id), ...(replies || []).map((r: any) => String(r.id))]
  const { data: reports } = keys.length
    ? await supabase.from('rc_bulletin_reports').select('item_type, item_id, reporter, reason, created_at, resolved_at').in('item_id', keys)
    : { data: [] as any[] }
  const nos = [...new Set([...(posts || []), ...(replies || [])].map((x: any) => x.agent_no))]
  const { data: players } = nos.length
    ? await supabase.from('rc_players').select('agent_no, codename, bulletin_paused_until').in('agent_no', nos)
    : { data: [] as any[] }
  const who = new Map<string, any>((players || []).map((p: any) => [p.agent_no, p]))
  const reportsFor = (type: string, id: string) => (reports || []).filter((r: any) => r.item_type === type && r.item_id === id)
  return {
    success: true, view,
    posts: (posts || []).map((p: any) => ({
      ...p, districtName: d.name(p.district_id), codename: who.get(p.agent_no)?.codename || null,
      pausedUntil: who.get(p.agent_no)?.bulletin_paused_until || null, reports: reportsFor('post', p.id),
    })),
    replies: (replies || []).map((r: any) => ({
      ...r, id: String(r.id), codename: who.get(r.agent_no)?.codename || null,
      pausedUntil: who.get(r.agent_no)?.bulletin_paused_until || null, reports: reportsFor('reply', String(r.id)),
    })),
  }
}

/** restore (unhide, reports start again from zero), remove, dismiss
 *  (reports closed, item unchanged), pause / unpause the author for 7 days. */
export async function adminModerateBulletin(supabase: SupabaseDB, params: any) {
  // `op`, not `action`: the request's own `action` names this handler.
  const action = String(params.op || '')
  if (!['restore', 'remove', 'dismiss', 'pause', 'unpause'].includes(action)) return fail('bad_action')
  const now = new Date().toISOString()
  if (action === 'pause' || action === 'unpause') {
    const target = String(params.targetAgentNo || '').trim().toUpperCase()
    if (!target) return fail('target_required')
    const until = action === 'pause' ? new Date(Date.now() + 7 * 86_400_000).toISOString() : null
    const { error } = await supabase.from('rc_players').update({ bulletin_paused_until: until }).eq('agent_no', target)
    if (error) return fail('moderation_failed')
    await supabase.from('rc_social_audit').insert({ actor: 'admin', action: `bulletin_${action}`, target_no: target, detail: { until } })
    refreshBulletinFresh(supabase)
    return { success: true }
  }
  const type = params.type === 'reply' ? 'reply' : params.type === 'post' ? 'post' : null
  const id = type === 'post' ? postIdOf(params.id) : type === 'reply' ? replyIdOf(params.id) : null
  if (!type || !id) return fail('not_found')
  const table = type === 'post' ? 'rc_bulletin_posts' : 'rc_bulletin_replies'
  const { data: item } = await supabase.from(table).select('*').eq('id', id).maybeSingle()
  if (!item) return fail('not_found')
  const postId = type === 'post' ? item.id : item.post_id
  if (action === 'restore') {
    await supabase.from(table).update({ hidden_at: null, restored_at: now }).eq('id', id)
    if (type === 'reply' && item.hidden_at && item.status === 'visible') await recountReplies(supabase, postId)
  } else if (action === 'remove') {
    if (type === 'post') {
      await supabase.from(table).update({ status: 'removed', close_reason: 'admin', closed_at: now, deliver_lease_until: null }).eq('id', id)
    } else {
      await supabase.from(table).update({ status: 'removed', removed_by: 'admin' }).eq('id', id)
      await recountReplies(supabase, postId)
      await supabase.from('rc_bulletin_posts').update({ helpful_reply_id: null }).eq('id', postId).eq('helpful_reply_id', id)
    }
  }
  await supabase.from('rc_bulletin_reports').update({ resolved_at: now, resolution: action === 'dismiss' ? 'dismissed' : action === 'restore' ? 'restored' : 'removed' })
    .eq('item_type', type).eq('item_id', String(id)).is('resolved_at', null)
  const { data: owner } = await supabase.from('rc_bulletin_posts').select('agent_no').eq('id', postId).maybeSingle()
  if (owner?.agent_no) await supabase.rpc('rc_bulletin_signal_refresh', { p_agent: owner.agent_no })
  await supabase.from('rc_social_audit').insert({ actor: 'admin', action: `bulletin_${action}`, target_no: item.agent_no, detail: { type, id: String(id) } })
  if (type === 'post') refreshBulletinFresh(supabase)
  return { success: true }
}

async function recountReplies(supabase: SupabaseDB, postId: string) {
  const { count } = await supabase.from('rc_bulletin_replies').select('id', { count: 'exact', head: true })
    .eq('post_id', postId).eq('status', 'visible').is('hidden_at', null)
  await supabase.from('rc_bulletin_posts').update({ reply_count: count || 0 }).eq('id', postId)
}
