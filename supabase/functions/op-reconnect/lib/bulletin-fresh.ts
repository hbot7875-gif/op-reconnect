// City Bulletin map dot: when the newest post another agent could see on the
// board was created, so the City map can show a lavender dot until the agent
// next opens the board (the "seen" mark lives on the device).
//
// No per-agent query: the newest few live posts are one shared cached list
// (rc_cache, refreshed at most once a minute, and right away when someone
// posts or a post is removed), kept warm in memory for 20s. Each entry
// carries the agents its author is blocked with either way, so the poll can
// skip own posts and blocked authors without reading anything. Only a
// timestamp goes to the client, never an agent number.
import type { SupabaseDB } from './config.ts'
import { cachedJson } from './cache.ts'
import { newestFreshAt } from './bulletin-fresh-rules.js'

type FreshEntry = { at: string; x: string; a: string; bw: string[] }

const KEY = 'bulletin_fresh'
const TTL_MS = 60_000
const MEMO_MS = 20_000
const LIMIT = 8
let memo: { at: number; v: FreshEntry[] } | null = null

async function compute(supabase: SupabaseDB): Promise<FreshEntry[]> {
  const { data, error } = await supabase.rpc('rc_bulletin_live', { p_viewer: null })
    .select('agent_no, created_at, expires_at').eq('status', 'open')
    .order('created_at', { ascending: false }).limit(LIMIT)
  if (error) throw new Error(error.message)
  const rows = (data || []) as Array<{ agent_no: string; created_at: string; expires_at: string }>
  const authors = [...new Set(rows.map((r) => r.agent_no))]
  let blocks: Array<{ agent_no: string; blocked_no: string }> = []
  if (authors.length) {
    const list = authors.join(',')
    const { data: b, error: e } = await supabase.from('rc_social_blocks').select('agent_no, blocked_no')
      .or(`agent_no.in.(${list}),blocked_no.in.(${list})`)
    if (e) throw new Error(e.message)
    blocks = b || []
  }
  return rows.map((r) => ({
    at: r.created_at, x: r.expires_at, a: r.agent_no,
    bw: blocks.filter((b) => b.agent_no === r.agent_no || b.blocked_no === r.agent_no)
      .map((b) => (b.agent_no === r.agent_no ? b.blocked_no : b.agent_no)),
  }))
}

/** Newest eligible post time for this agent (ISO), or null. Never throws. */
export async function bulletinFreshAt(supabase: SupabaseDB, agentNo: string): Promise<string | null> {
  try {
    if (!memo || Date.now() - memo.at >= MEMO_MS) {
      memo = { at: Date.now(), v: await cachedJson(supabase, KEY, TTL_MS, () => compute(supabase)) }
    }
    return newestFreshAt(memo.v, agentNo)
  } catch (e) {
    console.error('bulletin fresh failed:', e instanceof Error ? e.message : e)
    return null
  }
}

/** After a post is created or removed: recompute the shared list now. */
export function refreshBulletinFresh(supabase: SupabaseDB) {
  memo = null
  const task = cachedJson(supabase, KEY, TTL_MS, () => compute(supabase), true)
    .catch((e) => console.error('bulletin fresh refresh failed:', e instanceof Error ? e.message : e))
  const rt = (globalThis as any).EdgeRuntime
  if (rt?.waitUntil) rt.waitUntil(task)
  return task
}
