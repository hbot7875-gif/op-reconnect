// Ambassador Hub news for the notification bell: the newest posts the HT team
// (or auto-approval) published in the last 7 days, as one shared list.
//
// No per-agent rows and no new polling: the list is cached once for everyone
// (rc_cache, at most once a minute, and straight away when a post is
// published, hidden or removed), kept warm in memory for 20s, and rides the
// game state the app already refreshes. Each phone keeps its own "seen" time.
// Only approved, visible posts are listed, so pending, rejected, hidden and
// removed posts never notify; an edit doesn't change published_at, so it
// can't notify again. The author's own post and blocked authors are dropped
// per agent (ambassador-news-rules.js). No agent number reaches the client.
import type { SupabaseDB } from './config.ts'
import { cachedJson } from './cache.ts'
import { ambassadorNewsFor } from './ambassador-news-rules.js'

type NewsEntry = { i: string; a: string; c: string; p: string; at: string; bw: string[] }

const KEY = 'ambassador_news'
const TTL_MS = 60_000
const MEMO_MS = 20_000
const LIMIT = 8
const WINDOW_MS = 7 * 86_400_000
let memo: { at: number; v: NewsEntry[] } | null = null

async function compute(supabase: SupabaseDB): Promise<NewsEntry[]> {
  const { data, error } = await supabase.from('rc_ambassador_posts').select('id, agent_no, platform, published_at')
    .eq('status', 'approved').is('hidden_at', null).not('published_at', 'is', null)
    .gt('published_at', new Date(Date.now() - WINDOW_MS).toISOString())
    .order('published_at', { ascending: false }).limit(LIMIT)
  if (error) throw new Error(error.message)
  const rows = (data || []) as Array<{ id: string; agent_no: string; platform: string; published_at: string }>
  const authors = [...new Set(rows.map((r) => r.agent_no))]
  if (!authors.length) return []
  const list = authors.join(',')
  const [pls, gone, blk] = await Promise.all([
    supabase.from('rc_players').select('agent_no, codename').in('agent_no', authors),
    supabase.from('rc_agents').select('agent_no').in('agent_no', authors).not('retired_at', 'is', null),
    supabase.from('rc_social_blocks').select('agent_no, blocked_no').or(`agent_no.in.(${list}),blocked_no.in.(${list})`),
  ])
  if (pls.error) throw new Error(pls.error.message)
  if (blk.error) throw new Error(blk.error.message)
  const name = new Map<string, string>((pls.data || []).map((p: any) => [p.agent_no, p.codename || 'Agent']))
  const retired = new Set((gone.data || []).map((r: any) => r.agent_no))
  const blocks = (blk.data || []) as Array<{ agent_no: string; blocked_no: string }>
  return rows.filter((r) => name.has(r.agent_no) && !retired.has(r.agent_no)).map((r) => ({
    i: r.id, a: r.agent_no, c: name.get(r.agent_no) as string, p: r.platform, at: r.published_at,
    bw: blocks.filter((b) => b.agent_no === r.agent_no || b.blocked_no === r.agent_no)
      .map((b) => (b.agent_no === r.agent_no ? b.blocked_no : b.agent_no)),
  }))
}

/** This agent's news ({ i, c, p, at }[], newest first). Never throws. */
export async function ambassadorNews(supabase: SupabaseDB, agentNo: string) {
  try {
    if (!memo || Date.now() - memo.at >= MEMO_MS) {
      memo = { at: Date.now(), v: await cachedJson(supabase, KEY, TTL_MS, () => compute(supabase)) }
    }
    return ambassadorNewsFor(memo.v, agentNo)
  } catch (e) {
    console.error('ambassador news failed:', e instanceof Error ? e.message : e)
    return []
  }
}

/** After a post is published, hidden or removed: recompute the shared list now. */
export function refreshAmbassadorNews(supabase: SupabaseDB) {
  memo = null
  const task = cachedJson(supabase, KEY, TTL_MS, () => compute(supabase), true)
    .catch((e) => console.error('ambassador news refresh failed:', e instanceof Error ? e.message : e))
  const rt = (globalThis as any).EdgeRuntime
  if (rt?.waitUntil) rt.waitUntil(task)
  return task
}
