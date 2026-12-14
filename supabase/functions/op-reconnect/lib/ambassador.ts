// HT Ambassador (Community Tags, Phase 3; migration 20261220120000).
//
// Every read runs when a sheet or the Hub opens; nothing polls. The only
// outside call is X's public oEmbed, once per X submission or X account
// check, to learn a post's real author (and its text, for the HT check).
// Nothing about likes, views or followers is ever fetched.
//
// Privacy: agents get card keys and codenames, never agent numbers or the
// social handles behind Hub posts. An agent's own accounts are shown only
// to them; admins see agent numbers.
import type { SupabaseDB } from './config.ts'
import { resolveEquippedBadges } from './badge-profile.ts'
import { cleanText, textProblem } from './bulletin-rules.js'
import { instagramOf } from './social-identity-rules.js'
import { ensureRefCode, tagRow } from './referrals.ts'
import { throttle } from './auth.ts'
import { ownAmbassador, refLink } from './community-tags-rules.js'
import { starsFor, creatorHidden } from './creator-tags-rules.js'
import { refreshAmbassadorNews } from './ambassador-news.ts'
import {
  parsePostUrl, cleanHandle, newVerifyCode, mentionsHT, oembedText, oembedAuthor, ambassadorTrust,
  AMB_DAY, AMB_WEEK, ACCOUNTS_MAX, CAPTION_MAX, HUB_PAGE, REPORT_REASONS, REJECT_REASONS, promoCaptions,
} from './ambassador-rules.js'

const fail = (error: string) => ({ success: false, error })
const agentOf = (p: any) => String(p?.agentNo || '').trim().toUpperCase()
const SAFE_NO = /^[A-Za-z0-9_-]{1,40}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** X's public oEmbed: the real author and the text. null when the post is
 *  private, deleted or X doesn't answer in time. */
export async function xOembed(id: string, fetcher: typeof fetch = fetch): Promise<{ author: string; text: string } | null> {
  try {
    const url = `https://publish.twitter.com/oembed?omit_script=1&dnt=1&url=${encodeURIComponent(`https://x.com/i/status/${id}`)}`
    const res = await fetcher(url, { signal: AbortSignal.timeout(6000), redirect: 'follow' })
    if (!res.ok) return null
    const j = await res.json()
    const author = oembedAuthor(j?.author_url)
    return author ? { author, text: oembedText(j?.html) } : null
  } catch { return null }
}

async function blockSet(supabase: SupabaseDB, me: string) {
  const { data } = await supabase.from('rc_social_blocks').select('agent_no, blocked_no').or(`agent_no.eq.${me},blocked_no.eq.${me}`)
  return new Set<string>((data || []).map((r: any) => (r.agent_no === me ? r.blocked_no : r.agent_no)))
}

/* ── Own sheet ──────────────────────────────────────────────────────── */

export async function getMyAmbassador(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  if (!me || !SAFE_NO.test(me)) return fail('Agent number required')
  const [row, posts, accounts, agent, xs, pl, code] = await Promise.all([
    tagRow(supabase, me),
    supabase.from('rc_ambassador_posts').select('id, platform, url, caption, status, auto, reject_reason, hidden_at, created_at, reviewed_at, owner_checked, account_id')
      .eq('agent_no', me).order('created_at', { ascending: false }).limit(60),
    supabase.from('rc_ambassador_accounts').select('id, platform, handle, code, status, review_note, created_at').eq('agent_no', me).order('created_at'),
    supabase.from('rc_agents').select('handle, handle_source, x_handle, retired_at').eq('agent_no', me).maybeSingle(),
    supabase.from('rc_agent_x_options').select('x, contested').eq('agent_no', me),
    supabase.from('rc_players').select('ambassador_review_all').eq('agent_no', me).maybeSingle(),
    ensureRefCode(supabase, me).catch(() => null),
  ])
  const list = (posts.data || []) as any[]
  const now = Date.now()
  const within = (r: any, days: number) => now - Date.parse(r.created_at) < days * 86_400_000
  const approved = Math.max(list.filter((r) => r.status === 'approved').length, Number(row?.ambassador_n) || 0)
  const rejected30 = list.filter((r) => r.status === 'rejected' && r.reviewed_at && within({ created_at: r.reviewed_at }, 30)).length
  const accs = (accounts.data || []) as any[]
  const have = new Set(accs.map((a) => `${a.platform}:${a.handle}`))
  const suggest: any[] = []
  const ig = instagramOf(agent.data)
  if (ig && !have.has(`ig:${ig.toLowerCase()}`)) suggest.push({ platform: 'ig', handle: ig.toLowerCase() })
  for (const o of xs.data || []) {
    const h = cleanHandle('x', o.x)
    if (h && !o.contested && !have.has(`x:${h}`) && !suggest.some((s) => s.handle === h && s.platform === 'x')) suggest.push({ platform: 'x', handle: h })
  }
  const link = code ? refLink(code) : null
  return {
    success: true,
    ambassador: ownAmbassador(row),
    counts: { approved, pending: list.filter((r) => r.status === 'pending').length, rejected: list.filter((r) => r.status === 'rejected').length },
    trust: ambassadorTrust({ approved, rejected30, reviewAll: pl.data?.ambassador_review_all === true }),
    left: {
      today: Math.max(0, AMB_DAY - list.filter((r) => within(r, 1)).length),
      week: Math.max(0, AMB_WEEK - list.filter((r) => within(r, 7)).length),
    },
    posts: list.slice(0, 30).map((r) => ({
      id: r.id, platform: r.platform, url: r.url, caption: r.caption, createdAt: r.created_at, auto: r.auto,
      status: r.status === 'approved' && r.hidden_at ? 'hidden' : r.status,
      // Pending posts say whether the account behind them is proven yet.
      proven: r.owner_checked === true || accs.some((a) => String(a.id) === String(r.account_id) && a.status === 'verified'),
      reason: r.status === 'rejected' ? (REJECT_REASONS as any)[r.reject_reason] || null : null,
    })),
    accounts: accs.map((a) => ({ id: String(a.id), platform: a.platform, handle: a.handle, status: a.status, code: a.status === 'verified' ? null : a.code,
      note: a.status === 'rejected' ? a.review_note || null : null })),
    suggest,
    link,
    captions: promoCaptions(link),
  }
}

/** Remove one of your own posts from the Hub. It still blocks a resubmit. */
export async function removeMyAmbassadorPost(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  const id = String(params?.postId || '')
  if (!UUID.test(id)) return fail('not_found')
  const { data, error } = await supabase.from('rc_ambassador_posts').update({ status: 'removed' })
    .eq('id', id).eq('agent_no', me).in('status', ['pending', 'approved']).select('id')
  if (error) return fail('save_failed')
  if (data?.length) refreshAmbassadorNews(supabase)
  return data?.length ? { success: true } : fail('not_found')
}

/* ── Accounts ───────────────────────────────────────────────────────── */

export async function addAmbassadorAccount(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  const platform = params?.platform === 'x' ? 'x' : params?.platform === 'ig' ? 'ig' : null
  const handle = platform ? cleanHandle(platform, params?.handle) : null
  if (!platform || !handle) return fail('bad_handle')
  const [{ data: mine }, { data: owner }] = await Promise.all([
    supabase.from('rc_ambassador_accounts').select('platform, handle').eq('agent_no', me),
    supabase.from('rc_ambassador_accounts').select('agent_no').eq('platform', platform).eq('handle', handle).eq('status', 'verified').maybeSingle(),
  ])
  if (owner && owner.agent_no !== me) return fail('taken')
  if ((mine || []).some((a: any) => a.platform === platform && a.handle === handle)) return fail('already_added')
  if ((mine || []).length >= ACCOUNTS_MAX) return fail('accounts_full')
  const { data, error } = await supabase.from('rc_ambassador_accounts')
    .insert({ agent_no: me, platform, handle, code: newVerifyCode() }).select('id, code').single()
  if (error) return fail(error.code === '23505' ? 'already_added' : 'save_failed')
  return { success: true, account: { id: String(data.id), platform, handle, status: 'pending', code: data.code } }
}

/** X accounts verify themselves: a public post from the account that
 *  contains the agent's code, read through oEmbed. */
export async function verifyXAccount(supabase: SupabaseDB, params: any, fetcher: typeof fetch = fetch) {
  const me = agentOf(params)
  const id = Number(params?.accountId)
  const parsed: any = parsePostUrl(params?.url)
  if (!Number.isFinite(id) || parsed.error || parsed.platform !== 'x') return fail(parsed.error || 'bad_link')
  const { data: acc } = await supabase.from('rc_ambassador_accounts').select('id, handle, code, status, platform')
    .eq('id', id).eq('agent_no', me).maybeSingle()
  if (!acc || acc.platform !== 'x') return fail('not_found')
  if (acc.status === 'verified') return { success: true, status: 'verified' }
  if (!(await throttle(supabase, `amb_x:${me}`, 20, 3600))) return fail('slow_down')
  const o = await xOembed(parsed.id, fetcher)
  if (!o || o.author !== acc.handle || !o.text.toUpperCase().includes(acc.code)) return fail('verify_failed')
  const { error } = await supabase.from('rc_ambassador_accounts')
    .update({ status: 'verified', verified_by: 'oembed', verified_at: new Date().toISOString() }).eq('id', acc.id)
  if (error) return fail(error.code === '23505' ? 'taken' : 'save_failed')
  return { success: true, status: 'verified' }
}

export async function removeAmbassadorAccount(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  const id = Number(params?.accountId)
  if (!Number.isFinite(id)) return fail('not_found')
  const { error } = await supabase.from('rc_ambassador_accounts').delete().eq('id', id).eq('agent_no', me)
  if (error) return fail('save_failed')
  await accountSignal(supabase, me, id, null)
  return { success: true }
}

/* ── Submitting ─────────────────────────────────────────────────────── */

export async function submitAmbassadorPost(supabase: SupabaseDB, params: any, fetcher: typeof fetch = fetch) {
  const me = agentOf(params)
  if (!me || !SAFE_NO.test(me)) return fail('Agent number required')
  const parsed: any = parsePostUrl(params?.url)
  if (parsed.error) return fail(parsed.error)
  const caption = cleanText(params?.caption).slice(0, CAPTION_MAX)
  if (caption && textProblem(caption, CAPTION_MAX)) return fail('bad_caption')
  // Fast duplicate answer before any outside call (the RPC checks again).
  const { data: dup } = await supabase.from('rc_ambassador_posts').select('id').eq('post_key', parsed.key).maybeSingle()
  if (dup) return fail('duplicate')

  let account: number | null = Number(params?.accountId) || null
  let author: string | null = null
  let ownerOk = false
  let mentions = false
  if (parsed.platform === 'x') {
    if (!(await throttle(supabase, `amb_x:${me}`, 20, 3600))) return fail('slow_down')
    const o = await xOembed(parsed.id, fetcher)
    if (o) {
      author = o.author
      mentions = mentionsHT(o.text)
      const { data: owners } = await supabase.from('rc_ambassador_accounts').select('id, agent_no')
        .eq('platform', 'x').eq('handle', o.author).eq('status', 'verified')
      const owner = (owners || [])[0]
      if (owner && owner.agent_no !== me) return fail('not_yours')
      if (owner) { ownerOk = true; account = owner.id }
    }
  }
  const { data, error } = await supabase.rpc('rc_ambassador_submit', {
    p_agent: me, p_platform: parsed.platform, p_key: parsed.key, p_url: parsed.url, p_caption: caption || null,
    p_account: account, p_author: author, p_owner_ok: ownerOk, p_mentions: mentions,
  })
  if (error) return fail('save_failed')
  if (!data?.ok) return fail(data?.error || 'save_failed')
  if (data.status === 'approved') refreshAmbassadorNews(supabase) // auto-approved: on the bell now
  return { success: true, id: data.id, status: data.status, auto: data.auto === true }
}

/* ── The Hub ────────────────────────────────────────────────────────── */

/** One page of approved posts, newest first. platform: 'ig' | 'x' | null.
 *  cursor: the previous page's last publishedAt|id. */
export async function getAmbassadorHub(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  if (!me || !SAFE_NO.test(me)) return fail('Agent number required')
  const platform = params?.platform === 'ig' || params?.platform === 'x' ? params.platform : null
  const [curAt, curId] = String(params?.cursor || '').split('|')
  const blocked = await blockSet(supabase, me)
  let q = supabase.from('rc_ambassador_posts').select('id, agent_no, platform, url, caption, published_at')
    .eq('status', 'approved').is('hidden_at', null)
    .order('published_at', { ascending: false }).order('id', { ascending: false }).limit(HUB_PAGE + 1)
  if (platform) q = q.eq('platform', platform)
  if (curAt && !Number.isNaN(Date.parse(curAt))) {
    q = UUID.test(curId || '')
      ? q.or(`published_at.lt.${curAt},and(published_at.eq.${curAt},id.lt.${curId})`)
      : q.lt('published_at', curAt)
  }
  const list = blocked.size ? q.not('agent_no', 'in', `(${[...blocked].filter((n) => SAFE_NO.test(n)).join(',')})`) : q
  const { data, error } = await list
  if (error) return fail('unavailable')
  const rows = (data || []) as any[]
  const page = rows.slice(0, HUB_PAGE)
  const nos = [...new Set(page.map((r) => r.agent_no))]
  const [pls, tags, retired] = nos.length ? await Promise.all([
    supabase.from('rc_players').select('agent_no, card_key, codename, equipped_badge_id, avatar_crop').in('agent_no', nos),
    supabase.from('rc_community_tags').select('agent_no, ambassador_n').in('agent_no', nos),
    supabase.from('rc_agents').select('agent_no').in('agent_no', nos).not('retired_at', 'is', null),
  ]) : [{ data: [] }, { data: [] }, { data: [] }] as any[]
  const byNo = new Map<string, any>((pls.data || []).map((p: any) => [p.agent_no, p]))
  const gone = new Set((retired.data || []).map((r: any) => r.agent_no))
  const nOf = new Map<string, number>((tags.data || []).map((t: any) => [t.agent_no, Number(t.ambassador_n) || 0]))
  const art = await resolveEquippedBadges(supabase, nos.filter((n) => byNo.get(n)?.equipped_badge_id)
    .map((n) => ({ agentNo: n, badgeId: byNo.get(n).equipped_badge_id }))).catch(() => new Map())
  const posts = page.filter((r) => byNo.get(r.agent_no) && !gone.has(r.agent_no)).map((r) => {
    const p = byNo.get(r.agent_no)
    const a: any = (art as Map<string, any>).get(r.agent_no)
    return {
      id: r.id, platform: r.platform, url: r.url, caption: r.caption || null, publishedAt: r.published_at, mine: r.agent_no === me,
      stars: creatorHidden(r.agent_no) ? 0 : starsFor('ambassador', nOf.get(r.agent_no) || 0),
      who: {
        cardKey: p.card_key || null, codename: p.codename || 'Agent', team: r.agent_no === 'AGENT000',
        photo: a?.artworkUrl ? { artworkUrl: a.artworkUrl, artFrame: a.artFrame || null, crop: p.avatar_crop || null } : null,
      },
    }
  })
  const last = page[page.length - 1]
  return { success: true, posts, next: rows.length > HUB_PAGE && last ? `${last.published_at}|${last.id}` : null }
}

export async function reportAmbassadorPost(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  const id = String(params?.postId || '')
  const reason = String(params?.reason || '')
  if (!UUID.test(id)) return fail('not_found')
  if (!(reason in REPORT_REASONS)) return fail('bad_reason')
  const { data, error } = await supabase.rpc('rc_ambassador_report', { p_agent: me, p_post: id, p_reason: reason })
  if (error) return fail('save_failed')
  if (data?.ok) refreshAmbassadorNews(supabase) // two reports hide it
  return data?.ok ? { success: true } : fail(data?.error || 'save_failed')
}

/* ── Admin ──────────────────────────────────────────────────────────── */

/** view: 'queue' (pending), 'reported' (hidden or with open reports),
 *  'accounts' (Instagram accounts waiting for a bio check), 'auto' (the
 *  last 7 days of auto-approved posts, to skim). */
export async function adminAmbassador(supabase: SupabaseDB, params: any) {
  const view = ['queue', 'reported', 'accounts', 'auto', 'counts'].includes(params?.view) ? params.view : 'queue'
  // Badge counts for the admin panel (read when the panel loads; no polling).
  if (view === 'counts') {
    const head = { count: 'exact' as const, head: true }
    // Same rules as adminAttention: reported = approved posts with an
    // unresolved report (pending ones are already in the queue).
    const [acc, queue, open] = await Promise.all([
      supabase.from('rc_ambassador_accounts').select('id', head).eq('status', 'pending').eq('platform', 'ig'),
      supabase.from('rc_ambassador_posts').select('id', head).eq('status', 'pending'),
      supabase.from('rc_ambassador_reports').select('post_id').is('resolved_at', null).limit(500),
    ])
    if (acc.error || queue.error || open.error) return fail('unavailable')
    const ids = [...new Set((open.data || []).map((r: any) => r.post_id))]
    const rep = ids.length ? await supabase.from('rc_ambassador_posts').select('id', head).in('id', ids).eq('status', 'approved') : { count: 0 }
    return { success: true, view, counts: { accounts: acc.count || 0, queue: queue.count || 0, reported: rep.count || 0 } }
  }
  if (view === 'accounts') {
    const { data, error } = await supabase.from('rc_ambassador_accounts').select('id, agent_no, platform, handle, code, status, created_at, requested_at, reviewed_at, review_note')
      .eq('status', 'pending').eq('platform', 'ig').order('requested_at', { ascending: false, nullsFirst: false }).limit(100)
    if (error) return fail('unavailable')
    return { success: true, view, accounts: await withNames(supabase, data || []) }
  }
  let q = supabase.from('rc_ambassador_posts')
    .select('id, agent_no, platform, url, caption, account_id, author_handle, owner_checked, status, auto, report_count, hidden_at, created_at, published_at')
  if (view === 'queue') q = q.eq('status', 'pending').order('created_at', { ascending: true })
  else if (view === 'reported') q = q.or('hidden_at.not.is.null,report_count.gt.0').neq('status', 'removed').order('created_at', { ascending: false })
  else q = q.eq('auto', true).gt('published_at', new Date(Date.now() - 7 * 86_400_000).toISOString()).order('published_at', { ascending: false })
  const { data, error } = await q.limit(100)
  if (error) return fail('unavailable')
  const rows = (data || []) as any[]
  const nos = [...new Set(rows.map((r) => r.agent_no))]
  const ids = rows.map((r) => r.id)
  const [accs, approvedRows, reports] = await Promise.all([
    nos.length ? supabase.from('rc_ambassador_accounts').select('id, agent_no, platform, handle, status').in('agent_no', nos) : { data: [] },
    nos.length ? supabase.from('rc_ambassador_posts').select('agent_no').in('agent_no', nos).eq('status', 'approved') : { data: [] },
    ids.length ? supabase.from('rc_ambassador_reports').select('post_id, reason, counted, resolved_at').in('post_id', ids) : { data: [] },
  ] as any)
  const approvedN = new Map<string, number>()
  for (const r of approvedRows.data || []) approvedN.set(r.agent_no, (approvedN.get(r.agent_no) || 0) + 1)
  const posts = (await withNames(supabase, rows)).map((r: any) => ({
    ...r,
    approvedCount: approvedN.get(r.agent_no) || 0,
    accounts: (accs.data || []).filter((a: any) => a.agent_no === r.agent_no).map((a: any) => ({ id: a.id, platform: a.platform, handle: a.handle, status: a.status })),
    reports: (reports.data || []).filter((x: any) => x.post_id === r.id && !x.resolved_at).map((x: any) => ({ reason: x.reason, counted: x.counted })),
  }))
  return { success: true, view, posts }
}

async function withNames(supabase: SupabaseDB, rows: any[]) {
  const nos = [...new Set(rows.map((r) => r.agent_no))]
  const { data } = nos.length ? await supabase.from('rc_players').select('agent_no, codename, ref_code').in('agent_no', nos) : { data: [] as any[] }
  const byNo = new Map((data || []).map((p: any) => [p.agent_no, p]))
  // Admin only: agents may put their HT sign-up code in the bio instead of the HT- code.
  return rows.map((r) => ({ ...r, codename: byNo.get(r.agent_no)?.codename || null, ref_code: byNo.get(r.agent_no)?.ref_code || null }))
}

/** approve | reject (with reason) | hide | restore (unhide, reports closed) | remove */
export async function adminAmbassadorDecide(supabase: SupabaseDB, params: any) {
  const id = String(params?.postId || '')
  // `op`, not `action`: params.action is the route name ('adminAmbassadorDecide').
  const action = String(params?.op || '')
  if (!UUID.test(id)) return fail('not_found')
  const by = String(params?.adminNo || params?.agentNo || 'admin').slice(0, 40)
  if (action === 'verify_approve') {
    const v = await verifyForPost(supabase, id, params?.accountId, by)
    if (!v.success) return v
    return adminAmbassadorDecide(supabase, { ...params, op: 'approve' })
  }
  const now = new Date().toISOString()
  let patch: any
  if (action === 'approve') patch = { status: 'approved', reviewed_at: now, reviewed_by: by, reject_reason: null }
  else if (action === 'reject') {
    const reason = String(params?.reason || 'other')
    if (!(reason in REJECT_REASONS)) return fail('bad_reason')
    patch = { status: 'rejected', reviewed_at: now, reviewed_by: by, reject_reason: reason, hidden_at: null }
  } else if (action === 'hide') patch = { hidden_at: now }
  else if (action === 'restore') patch = { hidden_at: null, report_count: 0 }
  else if (action === 'remove') patch = { status: 'removed', reviewed_at: now, reviewed_by: by }
  else return fail('bad_action')
  if (action === 'approve') {
    const { data: cur } = await supabase.from('rc_ambassador_posts').select('published_at').eq('id', id).maybeSingle()
    if (!cur) return fail('not_found')
    if (!cur.published_at) patch.published_at = now
    patch.hidden_at = null
  }
  const { error } = await supabase.from('rc_ambassador_posts').update(patch).eq('id', id)
  if (error) return fail('save_failed')
  if (action === 'restore' || action === 'remove' || action === 'reject') {
    await supabase.from('rc_ambassador_reports').update({ resolved_at: now }).eq('post_id', id).is('resolved_at', null)
  }
  refreshAmbassadorNews(supabase)
  return { success: true }
}

/** Verify & approve in one step: the admin has proof of who posted it.
 *  X: the author oEmbed reported (author_handle) becomes a verified account
 *  of this agent (added if they hadn't listed it). Instagram: the admin
 *  opened the post and picks which of the agent's accounts posted it. An
 *  account another agent has verified is refused. */
async function verifyForPost(supabase: SupabaseDB, postId: string, accountId: any, by: string) {
  const { data: post } = await supabase.from('rc_ambassador_posts').select('id, agent_no, platform, account_id, author_handle')
    .eq('id', postId).maybeSingle()
  if (!post) return fail('not_found')
  const now = new Date().toISOString()
  let accId: number | null = Number(accountId) || Number(post.account_id) || null
  if (!accId && post.platform === 'x' && post.author_handle) {
    const { data: mine } = await supabase.from('rc_ambassador_accounts').select('id')
      .eq('agent_no', post.agent_no).eq('platform', 'x').eq('handle', post.author_handle).maybeSingle()
    if (mine) accId = mine.id
    else {
      const { data: made, error } = await supabase.from('rc_ambassador_accounts')
        .insert({ agent_no: post.agent_no, platform: 'x', handle: post.author_handle, code: newVerifyCode(), status: 'verified', verified_by: by, verified_at: now })
        .select('id').single()
      if (error) return fail(error.code === '23505' ? 'taken' : 'save_failed')
      accId = made.id
    }
  }
  if (!accId) return fail('pick_account')
  const { data: acc } = await supabase.from('rc_ambassador_accounts').select('id, agent_no, platform, handle, status').eq('id', accId).maybeSingle()
  if (!acc || acc.agent_no !== post.agent_no || acc.platform !== post.platform) return fail('pick_account')
  if (acc.status !== 'verified') {
    const { error } = await supabase.from('rc_ambassador_accounts')
      .update({ status: 'verified', verified_by: by, verified_at: now, reviewed_at: now, review_note: null }).eq('id', acc.id)
    if (error) return fail(error.code === '23505' ? 'taken' : 'save_failed')
    if (acc.platform === 'ig') await accountSignal(supabase, post.agent_no, acc.id, { k: 'verified', p: 'ig', h: acc.handle ?? null, at: now })
  }
  const { error } = await supabase.from('rc_ambassador_posts').update({ account_id: acc.id, owner_checked: true }).eq('id', postId)
  return error ? fail('save_failed') : { success: true }
}

/** The agent's bell notice for one account (rc_players.ambassador_signal,
 *  read by the game state they already load). null drops it. Never throws. */
async function accountSignal(supabase: SupabaseDB, agentNo: string, accountId: number, entry: any) {
  const { error } = await supabase.rpc('rc_ambassador_signal', {
    p_agent: agentNo, p_account: accountId, p_entry: entry ? { i: String(accountId), ...entry } : null,
  })
  if (error) console.error('ambassador signal failed:', error.message)
}

export const NOTE_MAX = 300

/** Instagram accounts: the admin opened the profile and saw the code (verify),
 *  or didn't (reject, with an optional message on what to add or fix). The
 *  agent hears either way on their bell. */
export async function adminAmbassadorAccount(supabase: SupabaseDB, params: any) {
  const id = Number(params?.accountId)
  const action = String(params?.op || '') // not params.action: that's the route name
  if (!Number.isFinite(id) || !['verify', 'reject'].includes(action)) return fail('bad_request')
  const by = String(params?.adminNo || params?.agentNo || 'admin').slice(0, 40)
  const { data: acc } = await supabase.from('rc_ambassador_accounts').select('id, agent_no, platform, handle, status').eq('id', id).maybeSingle()
  if (!acc) return fail('not_found')
  const now = new Date().toISOString()
  // Line breaks are kept (the prefilled message has the bio lines in it).
  const note = action === 'reject'
    ? String(params?.message ?? '').split(/\r?\n/).map((l) => cleanText(l)).filter(Boolean).join('\n').slice(0, NOTE_MAX) || null
    : null
  const { error } = await supabase.from('rc_ambassador_accounts')
    .update(action === 'verify'
      ? { status: 'verified', verified_by: by, verified_at: now, reviewed_at: now, review_note: null }
      : { status: 'rejected', reviewed_at: now, review_note: note })
    .eq('id', id)
  if (error) return fail(error.code === '23505' ? 'taken' : 'save_failed')
  await accountSignal(supabase, acc.agent_no, acc.id, action === 'verify'
    ? { k: 'verified', p: acc.platform, h: acc.handle, at: now }
    : { k: 'fix', p: acc.platform, h: acc.handle, m: note, at: now })
  return { success: true }
}

/** The agent fixed their bio and asks the HT team to look again. */
export async function requestAmbassadorRecheck(supabase: SupabaseDB, params: any) {
  const me = agentOf(params)
  const id = Number(params?.accountId)
  if (!me || !SAFE_NO.test(me) || !Number.isFinite(id)) return fail('not_found')
  const { data: acc } = await supabase.from('rc_ambassador_accounts').select('id, platform, status')
    .eq('id', id).eq('agent_no', me).maybeSingle()
  if (!acc || acc.platform !== 'ig') return fail('not_found')
  if (acc.status === 'verified') return { success: true, status: 'verified' }
  if (!(await throttle(supabase, `amb_recheck:${me}`, 6, 3600))) return fail('slow_down')
  const { error } = await supabase.from('rc_ambassador_accounts')
    .update({ status: 'pending', review_note: null, requested_at: new Date().toISOString() }).eq('id', acc.id).eq('agent_no', me)
  if (error) return fail('save_failed')
  await accountSignal(supabase, me, acc.id, null)
  return { success: true, status: 'pending' }
}

/** Per-agent "always review" switch. */
export async function adminAmbassadorReviewAll(supabase: SupabaseDB, params: any) {
  const agent = String(params?.target || '').trim().toUpperCase()
  if (!SAFE_NO.test(agent)) return fail('bad_request')
  const { error } = await supabase.from('rc_players').update({ ambassador_review_all: params?.on === true }).eq('agent_no', agent)
  return error ? fail('save_failed') : { success: true }
}
