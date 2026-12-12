// Blocking between agents (Agent Card, migration 20261207120000). A block in
// either direction hides each agent's card from the other and refuses quest
// invites both ways. Reads are on the primary key / blocked_no index, and
// fail closed only where it is safe to: an unreadable block table never
// stops an invite on its own (the invite rules still apply), but a card
// lookup treats it as "not available".
import type { SupabaseDB } from './config.ts'

/** True when either agent blocked the other. One indexed read. */
const SAFE = /^[A-Za-z0-9_-]{1,40}$/

export async function blockedBetween(supabase: SupabaseDB, a: string, b: string): Promise<boolean> {
  if (!a || !b || a === b) return false
  // Server-side agent numbers only; checked anyway because they go into a filter string.
  if (!SAFE.test(a) || !SAFE.test(b)) throw new Error('bad_agent')
  const { data, error } = await supabase.from('rc_social_blocks').select('agent_no')
    .or(`and(agent_no.eq.${a},blocked_no.eq.${b}),and(agent_no.eq.${b},blocked_no.eq.${a})`).limit(1)
  if (error) throw new Error(error.message)
  return (data || []).length > 0
}

/** Everyone this agent blocked or was blocked by. Two indexed reads. */
export async function blockedSet(supabase: SupabaseDB, agentNo: string): Promise<Set<string>> {
  const [mine, theirs] = await Promise.all([
    supabase.from('rc_social_blocks').select('blocked_no').eq('agent_no', agentNo),
    supabase.from('rc_social_blocks').select('agent_no').eq('blocked_no', agentNo),
  ])
  if (mine.error || theirs.error) throw new Error((mine.error || theirs.error)!.message)
  return new Set<string>([
    ...(mine.data || []).map((r: any) => r.blocked_no as string),
    ...(theirs.data || []).map((r: any) => r.agent_no as string),
  ])
}

/** True when the agent and anyone on the team (its joined members, plus
 *  the inviter or link owner passed in `also`) blocked each other, in either
 *  direction. Checked on every way into a team (invite accept, shared and
 *  saved links, Bulletin plan invites), so an old invite or link can't get a
 *  blocked agent onto the team. Two indexed reads, and a third only when the
 *  agent has any block at all. Throws when unreadable: callers fail closed. */
export async function blockedWithTeam(
  supabase: SupabaseDB, agentNo: string, missionId: string, also: Array<string | null | undefined> = [],
): Promise<boolean> {
  const blocked = await blockedSet(supabase, agentNo)
  if (!blocked.size) return false
  if (also.some((n) => n && n !== agentNo && blocked.has(n))) return true
  const { data, error } = await supabase.from('rc_reconnect_participants').select('agent_no')
    .eq('mission_id', missionId).eq('status', 'joined')
  if (error) throw new Error(error.message)
  return (data || []).some((r: any) => r.agent_no !== agentNo && blocked.has(r.agent_no))
}

/** The agent behind a card key (the only id other agents' clients hold),
 *  or null. One unique-index read. */
export async function agentNoByCardKey(sb: SupabaseDB, cardKey: unknown): Promise<string | null> {
  const key = String(cardKey ?? '').trim().toLowerCase()
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(key)) return null
  const { data } = await sb.from('rc_players').select('agent_no').eq('card_key', key).maybeSingle()
  return (data?.agent_no as string) || null
}

/** Agent numbers of an agent's friends (Friends, Phase 2), for tagging the
 *  Find teammates list. One primary-key range read, only when that drawer
 *  opens; never sent to the client (the drawer gets isFriend flags). */
export async function friendNos(sb: SupabaseDB, agentNo: string): Promise<Set<string>> {
  const { data, error } = await sb.from('rc_friends').select('friend_no').eq('agent_no', agentNo).limit(400)
  if (error) return new Set()
  return new Set((data || []).map((r: any) => r.friend_no as string))
}
