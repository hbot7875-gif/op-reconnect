// ARMY Connect bell, part of the game state (no polling of its own):
//   • who added your CHOEAEDOL username lately (only while you share it);
//   • whether you share a username yourself (else: a reminder in the app);
//   • ARMYs who shared a username for the first time (grouped into one
//     bell row; later edits don't count).
// Agents who don't share a username stop after one primary-key read (plus
// the shared list below), and the app reminds them to add one. The new-
// usernames list is shared by every agent and kept in memory per instance
// for NEW_CACHE_MS, so it costs one small read a few times an hour, not one
// per game load. Never returns agent numbers: codenames only, the same thing
// ARMY Connect already shows.
import type { SupabaseDB } from './config.ts'
import { connectAddsView, connectBell, CONNECT_ADDS_DAYS, CONNECT_ADDS_MAX, CONNECT_NEW_DAYS, CONNECT_NEW_MAX } from './connect-adds-rules.js'

const NEW_CACHE_MS = 5 * 60_000
let fresh: { at: number; rows: { agent_no: string; name: string; at: string }[] } | null = null

async function newUsernames(sb: SupabaseDB, now: number) {
  if (fresh && now - fresh.at < NEW_CACHE_MS) return fresh.rows
  const since = new Date(now - CONNECT_NEW_DAYS * 86_400_000).toISOString()
  const { data, error } = await sb.from('rc_lib_members').select('agent_no, choeaedol_first_at')
    .eq('choeaedol_public', true).not('choeaedol', 'is', null).gt('choeaedol_first_at', since)
    .order('choeaedol_first_at', { ascending: false }).limit(CONNECT_NEW_MAX + 1)
  if (error) return fresh?.rows || []
  const list = data || []
  const names = new Map<string, string>()
  if (list.length) {
    const { data: players } = await sb.from('rc_players').select('agent_no, codename').in('agent_no', list.map((r: any) => r.agent_no))
    for (const p of players || []) names.set(p.agent_no, String(p.codename || '').trim())
  }
  const rows = list.map((r: any) => ({ agent_no: r.agent_no, name: names.get(r.agent_no) || 'An ARMY', at: new Date(r.choeaedol_first_at).toISOString() }))
  fresh = { at: now, rows }
  return rows
}

export async function connectAddsFor(sb: SupabaseDB, agentNo: string, now = Date.now()) {
  const { data: me } = await sb.from('rc_lib_members').select('member_key, choeaedol, choeaedol_public').eq('agent_no', agentNo).maybeSingle()
  // Not sharing a username (or never opened ARMY Connect): the app reminds them.
  const sharing = !!(me?.member_key && me.choeaedol && me.choeaedol_public)
  const since = new Date(now - CONNECT_ADDS_DAYS * 86_400_000).toISOString()
  const [marks, newcomers] = await Promise.all([
    sharing
      ? sb.from('rc_lib_friend_marks').select('agent_no, created_at').eq('target_key', me.member_key).gt('created_at', since)
        .order('created_at', { ascending: false }).limit(CONNECT_ADDS_MAX).then((r: any) => r.data || [])
      : Promise.resolve([]),
    newUsernames(sb, now).catch(() => []),
  ])
  let players: any[] = []
  if (marks.length) players = (await sb.from('rc_players').select('agent_no, codename').in('agent_no', marks.map((m: any) => m.agent_no))).data || []
  return connectBell(connectAddsView(marks, players), newcomers, agentNo, sharing)
}
