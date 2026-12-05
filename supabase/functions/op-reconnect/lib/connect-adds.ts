// ARMY Connect bell: who added your CHOEAEDOL username lately. Part of the
// game state (no polling of its own). Agents who don't share a username stop
// after one primary-key read. Never returns agent numbers: codenames only,
// the same thing ARMY Connect already shows.
import type { SupabaseDB } from './config.ts'
import { connectAddsView, CONNECT_ADDS_DAYS, CONNECT_ADDS_MAX } from './connect-adds-rules.js'

export async function connectAddsFor(sb: SupabaseDB, agentNo: string, now = Date.now()) {
  const { data: me } = await sb.from('rc_lib_members').select('member_key, choeaedol, choeaedol_public').eq('agent_no', agentNo).maybeSingle()
  if (!me?.member_key || !me.choeaedol || !me.choeaedol_public) return null
  const since = new Date(now - CONNECT_ADDS_DAYS * 86_400_000).toISOString()
  const { data: marks } = await sb.from('rc_lib_friend_marks').select('agent_no, created_at')
    .eq('target_key', me.member_key).gt('created_at', since).order('created_at', { ascending: false }).limit(CONNECT_ADDS_MAX)
  if (!marks?.length) return null
  const { data: players } = await sb.from('rc_players').select('agent_no, codename').in('agent_no', marks.map((m: any) => m.agent_no))
  return connectAddsView(marks, players || [])
}
