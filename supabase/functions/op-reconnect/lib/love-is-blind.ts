// LOVE IS BLIND? — Supabase adapter for love-is-blind-service.js.
// Event-only tables (migration 20261126120000_rc_love_is_blind.sql) plus a
// read of rc_players / equipped badges for codename + avatar.

import type { SupabaseDB } from './config.ts'
import { throttle } from './auth.ts'
import { resolveEquippedBadges } from './badge-profile.ts'
import { createLibService } from './love-is-blind-service.js'
import { LIB_CONFIG_KEY, libConfig, libArchived, thanksRows } from './love-is-blind-rules.js'
import { CLOSER_SQL_OR } from './love-is-blind-closer.js'
import { cachedJson } from './cache.ts'
import { isPlaylistMaker } from './playlist-vault.ts'
import { socialLive, identityMap } from './social-identity.ts'

const MEMBER_COLS = 'agent_no, team, chosen_at, attempt_deadline, attempts, member_key, invite_code, choeaedol, choeaedol_public, choeaedol_at, choeaedol_ref, choeaedol_ref_public, choeaedol_ref_at, choeaedol_first_at, chat_muted_until, photo_id, photo_on_card, team_assigned_by, socials_public, team_read_id'

// Same-for-everyone event-view pieces (the venue feed, side sizes), kept in
// this function instance's memory for a few seconds so a busy evening reads
// them once per instance instead of once per agent. Memory only: no extra
// database request, nothing written; a failed load is never kept.
const sharedMemo = new Map<string, { at: number; p: Promise<unknown> }>()
function sharedFor<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const now = Date.now()
  const hit = sharedMemo.get(key)
  if (hit && now - hit.at < ttlMs) return hit.p as Promise<T>
  const p = load().catch((e) => { sharedMemo.delete(key); throw e })
  sharedMemo.set(key, { at: now, p })
  return p
}

function makeStore(sb: SupabaseDB) {
  return {
    shared: sharedFor,
    async config() {
      const { data } = await sb.from('rc_config').select('value').eq('key', LIB_CONFIG_KEY).maybeSingle()
      return data?.value || null
    },
    async saveConfig(value: unknown) {
      const { error } = await sb.from('rc_config').upsert({ key: LIB_CONFIG_KEY, value }, { onConflict: 'key' })
      if (error) throw new Error(error.message)
    },
    async member(agentNo: string) {
      const { data } = await sb.from('rc_lib_members').select(MEMBER_COLS).eq('agent_no', agentNo).maybeSingle()
      return data || null
    },
    async insertMember(agentNo: string) {
      await sb.from('rc_lib_members').upsert({ agent_no: agentNo }, { onConflict: 'agent_no', ignoreDuplicates: true })
      const { data } = await sb.from('rc_lib_members').select(MEMBER_COLS).eq('agent_no', agentNo).maybeSingle()
      return data || null
    },
    async updateMember(agentNo: string, patch: Record<string, unknown>, opts: { teamNull?: boolean } = {}) {
      let q = sb.from('rc_lib_members').update(patch).eq('agent_no', agentNo)
      if (opts.teamNull) q = q.is('team', null)
      const { data, error } = await q.select(MEMBER_COLS)
      if (error) return null
      return data?.[0] || null
    },
    async countTeams() {
      const [{ count: love }, { count: people }] = await Promise.all([
        sb.from('rc_lib_members').select('agent_no', { count: 'exact', head: true }).eq('team', 'love'),
        sb.from('rc_lib_members').select('agent_no', { count: 'exact', head: true }).eq('team', 'people'),
      ])
      return { love: love || 0, people: people || 0 }
    },
    async memberByCode(code: string) {
      const { data } = await sb.from('rc_lib_members').select(MEMBER_COLS).eq('invite_code', code).maybeSingle()
      return data || null
    },
    async setInviteCode(agentNo: string, code: string) {
      const { data, error } = await sb.from('rc_lib_members').update({ invite_code: code })
        .eq('agent_no', agentNo).is('invite_code', null).select('agent_no')
      return !error && !!data?.length
    },
    async insertInvite(row: { invitee: string; inviter: string; code: string }) {
      const { error } = await sb.from('rc_lib_invites').insert(row)
      return !error
    },
    async invitesBy(inviter: string) {
      const { data } = await sb.from('rc_lib_invites').select('invitee, inviter, code, status, attributed_at, points')
        .eq('inviter', inviter).order('attributed_at', { ascending: false }).limit(200)
      return data || []
    },
    async updateInvite(invitee: string, patch: Record<string, unknown>) {
      const { data } = await sb.from('rc_lib_invites').update(patch).eq('invitee', invitee).select('invitee')
      return data?.[0] || null
    },
    async profiles(agentNos: string[]) {
      const out = new Map<string, { name: string; avatar: string | null }>()
      const list = [...new Set(agentNos)].filter(Boolean)
      if (!list.length) return out
      const { data } = await sb.from('rc_players').select('agent_no, codename, equipped_badge_id').in('agent_no', list)
      const rows = data || []
      const art = await resolveEquippedBadges(sb, rows.map((r: any) => ({ agentNo: r.agent_no, badgeId: r.equipped_badge_id || null })))
      for (const r of rows) out.set(r.agent_no, { name: String(r.codename || 'AGENT'), avatar: art.get(r.agent_no)?.artworkUrl || null })
      return out
    },
    /** What sign-up stored, for the referral checks only (never returned
     *  to a player): email and Instagram / X usernames. */
    async agentKeys(agentNos: string[]) {
      const out = new Map<string, any>()
      const list = [...new Set(agentNos)].filter(Boolean)
      for (let i = 0; i < list.length; i += 500) {
        const { data } = await sb.from('rc_agents').select('agent_no, email, handle, x_handle').in('agent_no', list.slice(i, i + 500))
        for (const r of data || []) out.set(r.agent_no, { email: r.email, handle: r.handle, x_handle: r.x_handle })
      }
      return out
    },
    /** One side's members for the Streaming Battle team list. */
    async teamRoster(team: string) {
      const { data } = await sb.from('rc_lib_members').select('agent_no, socials_public').eq('team', team).limit(5000)
      return data || []
    },
    /** True once the global social identity system is live (noticeAt + 7 days):
     *  the event then shows everyone's chosen username and drops its switch. */
    async socialIdentityLive() { return socialLive(sb).catch(() => false) },
    /** Chosen identity usernames, in the same row shape as socials() so the
     *  event's socialsOf() reads them unchanged. */
    async identitySocials(agentNos: string[]) {
      const out = new Map<string, any>()
      const m = await identityMap(sb, agentNos, { live: true })
      for (const [k, id] of m) {
        const ig = id.social?.ig || null
        const x = id.social?.x || null
        if (ig || x) out.set(k, { handle: ig, handle_source: ig ? 'instagram' : 'x', x_handle: x })
      }
      return out
    },
    /** Instagram / X usernames from sign-up — only ever asked for agents who
     *  opted in (and the caller, for their own switch). */
    async socials(agentNos: string[]) {
      const out = new Map<string, any>()
      const list = [...new Set(agentNos)].filter(Boolean)
      if (!list.length) return out
      const { data } = await sb.from('rc_agents').select('agent_no, handle, handle_source, x_handle').in('agent_no', list)
      for (const r of data || []) out.set(r.agent_no, r)
      return out
    },
    async publicDirectory() {
      // Anyone sharing a username OR a referral code; the service passes on
      // only the parts each agent switched on.
      const { data } = await sb.from('rc_lib_members').select('agent_no, member_key, team, choeaedol, choeaedol_public, choeaedol_at, choeaedol_ref, choeaedol_ref_public, choeaedol_ref_at')
        .or('and(choeaedol_public.eq.true,choeaedol.not.is.null),and(choeaedol_ref_public.eq.true,choeaedol_ref.not.is.null)').limit(2000)
      return data || []
    },
    async marks(agentNo: string) {
      const { data } = await sb.from('rc_lib_friend_marks').select('target_key').eq('agent_no', agentNo).limit(2000)
      return new Set((data || []).map((r: any) => r.target_key))
    },
    async setMark(agentNo: string, key: string, on: boolean) {
      if (on) await sb.from('rc_lib_friend_marks').upsert({ agent_no: agentNo, target_key: key }, { onConflict: 'agent_no,target_key', ignoreDuplicates: true })
      else await sb.from('rc_lib_friend_marks').delete().eq('agent_no', agentNo).eq('target_key', key)
    },
    async memberByKey(key: string) {
      const { data } = await sb.from('rc_lib_members').select(MEMBER_COLS).eq('member_key', key).maybeSingle()
      return data || null
    },
    throttle: (bucket: string, max: number, windowSeconds: number) => throttle(sb, bucket, max, windowSeconds),
    async audit(actor: string, action: string, detail: unknown) {
      await sb.from('rc_lib_audit').insert({ actor, action, detail })
    },
    async adminMembers() {
      const { data } = await sb.from('rc_lib_members').select(MEMBER_COLS).order('chosen_at', { ascending: false }).limit(3000)
      return data || []
    },
    async adminInvites() {
      const { data } = await sb.from('rc_lib_invites').select('invitee, inviter, code, status, attributed_at, points, note')
        .order('attributed_at', { ascending: false }).limit(1000)
      return data || []
    },
    async auditLog(limit: number) {
      const { data } = await sb.from('rc_lib_audit').select('at, actor, action, detail').order('id', { ascending: false }).limit(limit)
      return data || []
    },

    // ── Phase 2 ─────────────────────────────────────────────────────
    async sync() {
      const { data } = await sb.from('rc_lib_sync').select('*').eq('id', 1).maybeSingle()
      return data || null
    },
    async saveSync(v: Record<string, unknown>) {
      const { error } = await sb.from('rc_lib_sync').update(v).eq('id', 1)
      if (error) throw new Error(`lib_sync: ${error.message}`)
    },
    async tallyOf(agentNo: string) {
      if (!agentNo) return null
      const { data } = await sb.from('rc_lib_tally').select('*').eq('agent_no', agentNo).maybeSingle()
      return data || null
    },
    /** Replace the tally with this run's totals (agents with no event
     *  plays left are removed, e.g. after a copy was found). */
    async saveTally(list: any[]) {
      const now = new Date().toISOString()
      const rows = list.map((t) => ({
        agent_no: t.agentNo, team: t.team, lib: t.lib, rapline: t.rapline, by_track: t.byTrack,
        lib_counted: t.libCounted, rap_counted: t.rapCounted, points: t.points,
        closer: t.closer || 0, closer_points: t.closerPoints || 0, updated_at: now,
      }))
      for (let i = 0; i < rows.length; i += 500) {
        const { error } = await sb.from('rc_lib_tally').upsert(rows.slice(i, i + 500), { onConflict: 'agent_no' })
        if (error) throw new Error(`lib_tally: ${error.message}`)
      }
      const keep = rows.map((r) => r.agent_no)
      const q = sb.from('rc_lib_tally').delete()
      const { error } = keep.length ? await q.not('agent_no', 'in', `(${keep.map((a) => `"${a}"`).join(',')})`) : await q.neq('agent_no', '')
      if (error) throw new Error(`lib_tally_prune: ${error.message}`)
    },
    async topTally(n: number) {
      const { data } = await sb.from('rc_lib_tally').select('*').order('points', { ascending: false }).limit(n)
      return data || []
    },
    async room() {
      const { data } = await sb.from('rc_lib_room').select('topic, paused, closed_rounds, team_paused, team_pins, team_topics').eq('id', 1).maybeSingle()
      return data || null
    },
    async updateRoom(p: Record<string, unknown>) {
      const { error } = await sb.from('rc_lib_room').update({ ...p, updated_at: new Date().toISOString() }).eq('id', 1)
      if (error) throw new Error(`lib_room: ${error.message}`)
    },
    async ping() { await sb.rpc('rc_lib_ping') },
    async roundCounts(round: number, closesAt: string) {
      const [{ data: msgs }, { count: love }, { count: people }, { data: pens }] = await Promise.all([
        sb.from('rc_lib_messages').select('agent_no, team').eq('round', round).eq('qualifies', true).eq('status', 'visible').limit(5000),
        sb.from('rc_lib_members').select('agent_no', { count: 'exact', head: true }).eq('team', 'love').lte('chosen_at', closesAt),
        sb.from('rc_lib_members').select('agent_no', { count: 'exact', head: true }).eq('team', 'people').lte('chosen_at', closesAt),
        // Forbidden-word penalties: a removed message takes its penalty
        // with it; each agent counts at most 3 per round.
        sb.from('rc_lib_messages').select('agent_no, team').eq('round', round).eq('penalty', true).neq('status', 'removed').order('id', { ascending: true }).limit(5000),
      ])
      const sets: Record<string, Set<string>> = { love: new Set(), people: new Set() }
      for (const m of msgs || []) sets[m.team]?.add(m.agent_no)
      const penaltiesBy = new Map<string, number>()
      const penalties: Record<string, number> = { love: 0, people: 0 }
      for (const m of pens || []) {
        const k = penaltiesBy.get(m.agent_no) || 0
        if (k < 3 && (m.team === 'love' || m.team === 'people')) { penaltiesBy.set(m.agent_no, k + 1); penalties[m.team]++ }
      }
      return {
        penalties, penaltiesBy,
        participants: { love: sets.love.size, people: sets.people.size },
        members: { love: love || 0, people: people || 0 },
        arguers: new Set([...sets.love, ...sets.people]),
      }
    },
    async messages(round: number, after: number | null, limit: number) {
      const cols = 'id, round, agent_no, team, body, reply_to, qualifies, splash, penalty, status, created_at'
      if (after) {
        const { data } = await sb.from('rc_lib_messages').select(cols).eq('round', round).eq('status', 'visible').gt('id', after).order('id', { ascending: true }).limit(limit)
        return data || []
      }
      const { data } = await sb.from('rc_lib_messages').select(cols).eq('round', round).eq('status', 'visible').order('id', { ascending: false }).limit(limit)
      return (data || []).reverse()
    },
    async hiddenIds(round: number) {
      const { data } = await sb.from('rc_lib_messages').select('id').eq('round', round).neq('status', 'visible').limit(500)
      return (data || []).map((r: any) => Number(r.id))
    },
    async messagesByIds(ids: number[]) {
      if (!ids.length) return []
      const { data } = await sb.from('rc_lib_messages').select('id, agent_no, team, body, status').in('id', ids)
      return data || []
    },
    async chatSend(p: { agentNo: string; round: number; body: string; replyTo: number | null; qualifies: boolean; argKey: string | null; opensAt: string; closesAt: string; splash?: boolean }) {
      const { data, error } = await sb.rpc('rc_lib_chat_send', {
        p_agent_no: p.agentNo, p_round: p.round, p_body: p.body, p_reply_to: p.replyTo,
        p_qualifies: p.qualifies, p_arg_key: p.argKey, p_opens: p.opensAt, p_closes: p.closesAt, p_splash: !!p.splash,
      })
      return error ? { ok: false, error: 'server_error' } : data
    },
    async autoAssign(agentNo: string, graceMs = 0) {
      const { data, error } = await sb.rpc('rc_lib_auto_assign', { p_agent_no: agentNo, p_grace_ms: graceMs })
      return error ? { ok: false, error: 'server_error' } : data
    },
    async awardGdaXp(agentNo: string) {
      const { data, error } = await sb.rpc('rc_lib_gda_xp', { p_agent_no: agentNo })
      if (error) throw new Error(`lib_gda_xp: ${error.message}`)
      return data === true
    },
    async addFeed(row: { at: string; kind: string; agent_no: string | null; payload: Record<string, unknown>; dedup_key: string }) {
      const { error } = await sb.from('rc_lib_feed').upsert(row, { onConflict: 'dedup_key', ignoreDuplicates: true })
      if (error) throw new Error(`lib_feed: ${error.message}`)
    },
    async inviteOf(invitee: string) {
      const { data } = await sb.from('rc_lib_invites').select('invitee, inviter, status').eq('invitee', invitee).maybeSingle()
      return data || null
    },
    async inviteStatuses(invitees: string[]) {
      const out = new Map<string, string>()
      const list = [...new Set(invitees)].filter(Boolean)
      for (let i = 0; i < list.length; i += 500) {
        const { data } = await sb.from('rc_lib_invites').select('invitee, status').in('invitee', list.slice(i, i + 500))
        for (const r of data || []) out.set(r.invitee, r.status)
      }
      return out
    },
    async feed(limit: number) {
      const { data } = await sb.from('rc_lib_feed').select('at, kind, agent_no, payload').order('at', { ascending: false }).order('id', { ascending: false }).limit(limit)
      return data || []
    },
    async feedEvent(agentNo: string, type: string, key: string) {
      await sb.from('rc_feed_events').upsert(
        { agent_no: agentNo, event_type: type, payload: {}, dedup_key: `feed:${key}` },
        { onConflict: 'dedup_key', ignoreDuplicates: true },
      )
    },
    async wordPick(p: { agentNo: string; round: number; word: string; from: string; until: string }) {
      const { data, error } = await sb.rpc('rc_lib_word_pick', { p_agent_no: p.agentNo, p_round: p.round, p_word: p.word, p_from: p.from, p_until: p.until })
      return error ? { ok: false, error: 'server_error' } : data
    },
    async wordPickOf(round: number, agentNo: string) {
      const { data } = await sb.from('rc_lib_word_picks').select('word, changes').eq('round', round).eq('agent_no', agentNo).maybeSingle()
      return data || null
    },
    async wordTally(round: number) {
      const { data, error } = await sb.rpc('rc_lib_word_tally', { p_round: round })
      if (error) throw new Error(`lib_word_tally: ${error.message}`)
      return (data || []).map((x: any) => ({ team: x.team, word: x.word, votes: Number(x.votes), first_at: x.first_at }))
    },
    async wordVeto(round: number, team: string, word: string) {
      const { error } = await sb.from('rc_lib_word_vetoes').upsert({ round, team, word }, { onConflict: 'round,team,word', ignoreDuplicates: true })
      if (error) throw new Error(`lib_word_veto: ${error.message}`)
    },
    async wordVetoes(round: number) {
      const { data } = await sb.from('rc_lib_word_vetoes').select('team, word, vetoed_at').eq('round', round)
      return data || []
    },
    async reactions(ids: number[], agentNo: string) {
      const counts = new Map<number, Record<string, number>>()
      const mine = new Map<number, string[]>()
      if (!ids.length) return { counts, mine }
      const { data } = await sb.from('rc_lib_reactions').select('message_id, agent_no, emoji').in('message_id', ids).limit(5000)
      for (const r of data || []) {
        const id = Number(r.message_id)
        const c = counts.get(id) || {}
        c[r.emoji] = (c[r.emoji] || 0) + 1
        counts.set(id, c)
        if (r.agent_no === agentNo) mine.set(id, [...(mine.get(id) || []), r.emoji])
      }
      return { counts, mine }
    },
    async recentIds(round: number, n: number) {
      const { data } = await sb.from('rc_lib_messages').select('id').eq('round', round).eq('status', 'visible').order('id', { ascending: false }).limit(n)
      return (data || []).map((r: any) => Number(r.id))
    },
    async chatReact(p: { agentNo: string; messageId: number; emoji: string; opensAt: string; closesAt: string }) {
      const { data, error } = await sb.rpc('rc_lib_chat_react', { p_agent_no: p.agentNo, p_message_id: p.messageId, p_emoji: p.emoji, p_opens: p.opensAt, p_closes: p.closesAt })
      return error ? { ok: false, error: 'server_error' } : data
    },
    async chatReport(agentNo: string, id: number, reason: string) {
      const { data, error } = await sb.rpc('rc_lib_chat_report', { p_agent_no: agentNo, p_message_id: id, p_reason: reason })
      return error ? { ok: false, error: 'server_error' } : data
    },
    /** Event-song candidates in the window for every agent (by agent, so
     *  the (agent_no, listened_at) index is used on this 2.7M-row table). */
    async windowScrobbles(startSec: number, endSec: number, opts: { closer?: boolean } = {}) {
      const { data: agents } = await sb.from('rc_agents').select('agent_no').limit(5000)
      const ids = (agents || []).map((a: any) => a.agent_no)
      const out: any[] = []
      const event = 'track_name.ilike.*love*is*blind*,track_name.ilike.*haegeum*,track_name.ilike.*해금*,track_name.ilike.*wild*flower*,track_name.ilike.*들꽃놀이*,track_name.ilike.*killin*girl*,track_name.ilike.*killing*girl*'
      // + Closer to You candidates (Jung Kook songs; love-is-blind-closer.js decides).
      const songs = opts.closer ? `${event},${CLOSER_SQL_OR}` : event
      for (let i = 0; i < ids.length; i += 40) {
        for (let from = 0; ; from += 1000) {
          const { data, error } = await sb.from('rc_scrobbles')
            .select('agent_no, track_name, artist_name, listened_at, source, source_client, source_clients')
            .in('agent_no', ids.slice(i, i + 40)).gte('listened_at', startSec).lt('listened_at', endSec).or(songs)
            .order('agent_no').order('listened_at').range(from, from + 999)
          if (error) throw new Error(`lib_scrobbles: ${error.message}`)
          out.push(...(data || []))
          if (!data || data.length < 1000) break
        }
      }
      return out
    },
    /** CHOEAEDOL points: agents on each side who have ever added a username. */
    async gdaTeamCounts() {
      const one = async (team: string) => {
        const { count } = await sb.from('rc_lib_members').select('agent_no', { count: 'exact', head: true }).eq('team', team).not('choeaedol_first_at', 'is', null)
        return count || 0
      }
      const [love, people] = await Promise.all([one('love'), one('people')])
      return { love, people }
    },
    async teamMap() {
      const { data } = await sb.from('rc_lib_members').select('agent_no, team').not('team', 'is', null).limit(5000)
      return new Map((data || []).map((r: any) => [r.agent_no, r.team]))
    },
    async allInvites() {
      const { data } = await sb.from('rc_lib_invites').select('invitee, inviter, code, status, attributed_at, qualified_at, points, note').limit(5000)
      return data || []
    },
    async updateInvites(list: any[]) {
      for (const u of list) {
        const { error } = await sb.from('rc_lib_invites').update({ status: u.status, points: u.points, qualified_at: u.qualified_at, note: u.note }).eq('invitee', u.invitee)
        if (error) throw new Error(`lib_invites: ${error.message}`)
      }
    },
    async adminMessages(round: number, limit: number) {
      const { data } = await sb.from('rc_lib_messages').select('id, round, agent_no, team, body, qualifies, splash, penalty, status, created_at').eq('round', round).order('id', { ascending: false }).limit(limit)
      return data || []
    },
    async openReports() {
      const { data } = await sb.from('rc_lib_reports').select('message_id, reason').is('resolved_at', null).limit(2000)
      return (data || []).map((r: any) => ({ ...r, message_id: Number(r.message_id) }))
    },
    async mutedMembers() {
      const { data } = await sb.from('rc_lib_members').select('agent_no, chat_muted_until').gt('chat_muted_until', new Date().toISOString()).limit(200)
      return data || []
    },
    async setMessageStatus(id: number, status: string) {
      const { data } = await sb.from('rc_lib_messages').update({ status }).eq('id', id).select('id')
      return !!data?.length
    },
    // ── Phase 3 ─────────────────────────────────────────────────────
    async liveResult() {
      const { data } = await sb.from('rc_lib_results').select('*').is('withdrawn_at', null).order('id', { ascending: false }).limit(1)
      return data?.[0] || null
    },
    async insertResult(row: Record<string, unknown>) {
      const { data, error } = await sb.from('rc_lib_results').insert(row).select('*').single()
      if (error) throw new Error(`lib_result: ${error.message}`)
      return data
    },
    async withdrawResult(id: number, at: string) {
      const { error } = await sb.from('rc_lib_results').update({ withdrawn_at: at }).eq('id', id)
      if (error) throw new Error(`lib_withdraw: ${error.message}`)
    },
    async saveRecap(rows: any[]) {
      for (let i = 0; i < rows.length; i += 500) {
        const { error } = await sb.from('rc_lib_recap').insert(rows.slice(i, i + 500))
        if (error) throw new Error(`lib_recap: ${error.message}`)
      }
    },
    async recapOf(resultId: number, agentNo: string) {
      const { data } = await sb.from('rc_lib_recap').select('*').eq('result_id', resultId).eq('agent_no', agentNo).maybeSingle()
      return data || null
    },
    async allTally() {
      const { data } = await sb.from('rc_lib_tally').select('*').limit(5000)
      return data || []
    },
    // ── Team Hub (migration 20261202150000) ─────────────────────────
    /** One side's hub rows + codenames/avatars + opted-in socials, cached
     *  per side for a minute (one SQL call for the whole side). */
    async teamHubData(team: string, identity = false) {
      const v: any = await cachedJson(sb, `lib_team_hub:${team}${identity ? ':id' : ''}`, 60_000, async () => {
        const { data, error } = await sb.rpc('rc_lib_team_hub', { p_team: team })
        if (error) throw new Error(`lib_team_hub: ${error.message}`)
        const rows = data || []
        const ids = rows.map((r: any) => r.agent_no)
        const open = identity ? ids : rows.filter((r: any) => r.socials_public).map((r: any) => r.agent_no)
        const [names, socials, keys] = await Promise.all([
          this.profiles(ids), identity ? this.identitySocials(open) : this.socials(open),
          // Stable member keys, for @mentions (never an agent number).
          sb.from('rc_lib_members').select('agent_no, member_key').eq('team', team).then((r: any) => r.data || []),
        ])
        const keyOf = new Map(keys.map((k: any) => [k.agent_no, k.member_key]))
        return {
          rows: rows.map((r: any) => ({ ...r, member_key: keyOf.get(r.agent_no) || null })),
          names: [...names.entries()],
          socials: [...socials.entries()].map(([k, r]: [string, any]) => [k, { handle: r.handle, handle_source: r.handle_source, x_handle: r.x_handle }]),
        }
      })
      return { rows: v.rows, names: new Map(v.names), socials: new Map(v.socials) }
    },
    // ── Playlist Corner: maker playlists (migration 20261203150000) ──
    /** Every maker playlist, newest first, with the maker's codename. One
     *  cached read shared by everyone (a minute; cleared on add / remove). */
    async makerPlaylists({ fresh = false }: { fresh?: boolean } = {}) {
      const load = async () => {
        const { data, error } = await sb.from('rc_lib_maker_playlists').select('id, agent_no, platform, title, url, created_at').order('id', { ascending: false }).limit(1000)
        if (error) throw new Error(`lib_maker_playlists: ${error.message}`)
        const rows = data || []
        const names = await this.profiles([...new Set(rows.map((r: any) => r.agent_no))])
        return rows.map((r: any) => ({ ...r, id: Number(r.id), by: names.get(r.agent_no)?.name || 'ARMY' }))
      }
      return fresh ? await load() : await cachedJson(sb, 'lib_maker_playlists', 60_000, load)
    },
    async invalidateMakerPlaylists() {
      await sb.from('rc_cache').delete().eq('key', 'lib_maker_playlists')
    },
    async insertMakerPlaylist(row: Record<string, unknown>) {
      const { data, error } = await sb.from('rc_lib_maker_playlists').insert(row).select('id').maybeSingle()
      if (error) { if (error.code === '23505') return null; throw new Error(error.message) }
      return data ? Number(data.id) : null
    },
    /** Delete one (only the maker's own when agentNo is given) → the row or null. */
    async deleteMakerPlaylist(id: number, agentNo: string | null) {
      let q = sb.from('rc_lib_maker_playlists').delete().eq('id', id)
      if (agentNo) q = q.eq('agent_no', agentNo)
      const { data, error } = await q.select('id, agent_no').maybeSingle()
      if (error) throw new Error(error.message)
      return data || null
    },
    isPlaylistMaker: (agentNo: string) => isPlaylistMaker(sb, agentNo),
    /** A playlist's own name: Spotify's public oEmbed, or the Apple Music
     *  page's og:title. 4 s at most; null when it can't be read. */
    async playlistTitle(url: string, platform: string) {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 4000)
      try {
        if (platform === 'spotify') {
          const r = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`, { signal: ctrl.signal })
          if (!r.ok) return null
          return String((await r.json())?.title || '') || null
        }
        const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; HopeTrackers)' } })
        if (!r.ok) return null
        const html = (await r.text()).slice(0, 200_000)
        const m = /<meta property="og:title" content="([^"]{1,200})"/i.exec(html)
        if (!m) return null
        const dec = m[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        return dec.replace(/\s+on Apple Music\s*$/i, '').trim() || null
      } catch { return null } finally { clearTimeout(timer) }
    },
    async invalidateTeamHub(team: string) {
      await sb.from('rc_cache').delete().in('key', [`lib_team_hub:${team}`, `lib_team_hub:${team}:id`])
    },
    /** Unread team messages (capped): own side, visible, not your own. */
    async teamUnread(team: string, readId: number, agentNo: string, cap: number) {
      const { data } = await sb.from('rc_lib_team_messages').select('id').eq('team', team).eq('status', 'visible')
        .gt('id', readId || 0).neq('agent_no', agentNo).order('id', { ascending: true }).limit(cap)
      return (data || []).length
    },
    async teamMessages(team: string, after: number | null, limit: number) {
      const cols = 'id, team, agent_no, body, reply_to, status, created_at'
      if (after) {
        const { data } = await sb.from('rc_lib_team_messages').select(cols).eq('team', team).eq('status', 'visible').gt('id', after).order('id', { ascending: true }).limit(limit)
        return data || []
      }
      const { data } = await sb.from('rc_lib_team_messages').select(cols).eq('team', team).eq('status', 'visible').order('id', { ascending: false }).limit(limit)
      return (data || []).reverse()
    },
    async teamHiddenIds(team: string) {
      const { data } = await sb.from('rc_lib_team_messages').select('id').eq('team', team).neq('status', 'visible').order('id', { ascending: false }).limit(500)
      return (data || []).map((r: any) => Number(r.id))
    },
    async teamMessagesByIds(ids: number[]) {
      if (!ids.length) return []
      const { data } = await sb.from('rc_lib_team_messages').select('id, team, agent_no, body, status').in('id', ids)
      return data || []
    },
    async teamReactions(ids: number[], agentNo: string) {
      const counts = new Map<number, Record<string, number>>()
      const mine = new Map<number, string[]>()
      if (!ids.length) return { counts, mine }
      const { data } = await sb.from('rc_lib_team_reactions').select('message_id, agent_no, emoji').in('message_id', ids).limit(5000)
      for (const r of data || []) {
        const id = Number(r.message_id)
        const c = counts.get(id) || {}
        c[r.emoji] = (c[r.emoji] || 0) + 1
        counts.set(id, c)
        if (r.agent_no === agentNo) mine.set(id, [...(mine.get(id) || []), r.emoji])
      }
      return { counts, mine }
    },
    async teamRecentIds(team: string, n: number) {
      const { data } = await sb.from('rc_lib_team_messages').select('id').eq('team', team).eq('status', 'visible').order('id', { ascending: false }).limit(n)
      return (data || []).map((r: any) => Number(r.id))
    },
    async teamSend(p: { agentNo: string; body: string; replyTo: number | null; closesAt: string }) {
      const { data, error } = await sb.rpc('rc_lib_team_send', { p_agent_no: p.agentNo, p_body: p.body, p_reply_to: p.replyTo, p_closes: p.closesAt })
      return error ? { ok: false, error: 'server_error' } : data
    },
    async teamReact(p: { agentNo: string; messageId: number; emoji: string; closesAt: string }) {
      const { data, error } = await sb.rpc('rc_lib_team_react', { p_agent_no: p.agentNo, p_message_id: p.messageId, p_emoji: p.emoji, p_closes: p.closesAt })
      return error ? { ok: false, error: 'server_error' } : data
    },
    // ── Team GC @mentions (rc_lib_team_mentions, keyed by member_key) ──
    /** Own-side members for the given member keys (who can be mentioned). */
    async membersByKeys(team: string, keys: string[]) {
      if (!keys.length) return []
      const { data } = await sb.from('rc_lib_members').select('agent_no, member_key').eq('team', team).in('member_key', keys)
      return data || []
    },
    async insertMentions(rows: { message_id: number; member_key: string; agent_no: string; team: string; pos: number; len: number }[]) {
      if (!rows.length) return
      await sb.from('rc_lib_team_mentions').insert(rows)
    },
    async teamMentions(ids: number[]) {
      if (!ids.length) return []
      const { data } = await sb.from('rc_lib_team_mentions').select('message_id, member_key, agent_no, pos, len').in('message_id', ids).limit(2000)
      return data || []
    },
    /** This agent's newest mentions after their read marker (the bell). */
    async unreadMentions(agentNo: string, readId: number, limit: number) {
      const { data } = await sb.from('rc_lib_team_mentions').select('message_id').eq('agent_no', agentNo).gt('message_id', readId || 0).order('message_id', { ascending: false }).limit(limit)
      return (data || []).map((r: any) => Number(r.message_id))
    },
    async teamReport(agentNo: string, id: number, reason: string) {
      const { data, error } = await sb.rpc('rc_lib_team_report', { p_agent_no: agentNo, p_message_id: id, p_reason: reason })
      return error ? { ok: false, error: 'server_error' } : data
    },
    async teamRead(agentNo: string, id: number) {
      await sb.rpc('rc_lib_team_read', { p_agent_no: agentNo, p_id: id })
    },
    async teamPing(team: string) { await sb.rpc('rc_lib_team_ping', { p_team: team }) },
    async adminTeamMessages(team: string, limit: number) {
      const { data } = await sb.from('rc_lib_team_messages').select('id, team, agent_no, body, status, created_at').eq('team', team).order('id', { ascending: false }).limit(limit)
      return data || []
    },
    async openTeamReports() {
      const { data } = await sb.from('rc_lib_team_reports').select('message_id, reason').is('resolved_at', null).limit(2000)
      return (data || []).map((r: any) => ({ ...r, message_id: Number(r.message_id) }))
    },
    /** → the message's side (for the doorbell), or null if there's none. */
    async setTeamMessageStatus(id: number, status: string) {
      const { data } = await sb.from('rc_lib_team_messages').update({ status }).eq('id', id).select('team')
      return data?.[0]?.team || null
    },
    async resolveTeamReports(id: number) {
      await sb.from('rc_lib_team_reports').update({ resolved_at: new Date().toISOString() }).eq('message_id', id).is('resolved_at', null)
    },
    async resolveReports(id: number) {
      await sb.from('rc_lib_reports').update({ resolved_at: new Date().toISOString() }).eq('message_id', id).is('resolved_at', null)
    },
  }
}

const svc = (sb: SupabaseDB) => createLibService(makeStore(sb))

// Archive (result approved): the event is read-only. Reads keep working
// (results, debate history, Team GCs, Your Invites); every player write
// below answers event_archived. Reports stay open, so a message can still
// be flagged for the admins.
const ARCHIVED = { success: false, error: 'event_archived' }
async function isArchived(sb: SupabaseDB) {
  try { return libArchived(libConfig(await makeStore(sb).config())) } catch { return false }
}
// deno-lint-ignore no-explicit-any
const whileOpen = (fn: (sb: SupabaseDB, p: any) => any) => async (sb: SupabaseDB, p: any) => (await isArchived(sb)) ? ARCHIVED : fn(sb, p)
// The debate was one evening: no viewer check-ins once tracking has ended.
const DEBATE_OVER_AT = Date.parse(libConfig(null).trackingEndsAt)

export const getLibEvent = (sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).getEvent(p)
export const libStartChoice = whileOpen((sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).startChoice(p))
export const libChooseTeam = whileOpen((sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).chooseTeam(p))
// ARMY Connect (username, referral code, Add) is not part of the event:
// it stays open after the archive.
export const libSetChoeaedol = (sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).setChoeaedol(p)
export const libFriendSearch = (sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).friendSearch(p)
export const libSetPhoto = whileOpen((sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).setPhoto(p))
export const libFriendMark = (sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).friendMark(p)
export const getGdaMe = (sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).gdaMe(p)
export const libSetRefCode = (sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).setRefCode(p)
/** Public event page: schedule and how many agents are on each side. */
export async function getLibPublic(sb: SupabaseDB) {
  const store = makeStore(sb)
  const r = await svc(sb).getEvent({ agentNo: '' })
  if (!r.enabled) return { success: true, enabled: false }
  // Team totals only: no agent appears on the public page.
  const st = r.streaming ? { teams: r.streaming.teams, combined: r.streaming.combined, scores: r.streaming.scores, lastSyncAt: r.streaming.lastSyncAt } : null
  // No side sizes on the public page: visitors haven't picked yet.
  // The approved result, team level only (no agent's recap on the public page).
  const result = r.result ? { approvedAt: r.result.approvedAt, winner: r.result.winner, scores: r.result.scores, rounds: r.result.rounds, streaming: { combined: r.result.streaming?.combined || null } } : null
  return { success: true, enabled: true, serverNow: r.serverNow, phase: r.phase, countdown: r.countdown, pickOpen: r.pickOpen, config: r.config, teams: null, streaming: st, result }
}
// The thank-you letter's counts (the archive's cover): streams per song per
// side and for all ARMY, straight from the running tally, so they follow
// every 5-minute recount until the result is approved, then stay frozen
// (the tally stops at approval). `final` says which. Team totals only: no
// agent appears. One shared copy a minute for everyone.
export async function getLibThanks(sb: SupabaseDB) {
  const v = await cachedJson(sb, 'lib_thanks', 60_000, async () => {
    const store = makeStore(sb)
    const [raw, tally, sync] = await Promise.all([store.config(), store.allTally(), store.sync()])
    const cfg = libConfig(raw)
    return { final: !!cfg.resultApprovedAt, countedAt: cfg.resultApprovedAt || sync?.last_ok_at || null, rows: thanksRows(tally) }
  })
  return { success: true, ...v }
}

// Debate viewers: reading the debate feed checks the agent in under its own
// presence id (the venue's check-in table, watching left empty, so no Watch
// Party credit). At most once a minute per agent per function instance, and
// never awaited: a check-in problem never slows or fails the feed.
export const LIB_DEBATE_PRESENCE_EVENT = 'love-is-blind-debate'
const debateSeen = new Map<string, number>()
function markDebateViewer(sb: SupabaseDB, agentNo: string) {
  const now = Date.now()
  if (!agentNo || now - (debateSeen.get(agentNo) || 0) < 60_000) return
  debateSeen.set(agentNo, now)
  if (debateSeen.size > 5000) debateSeen.clear()
  sb.from('rc_recelebrate_presence').upsert({ event_id: LIB_DEBATE_PRESENCE_EVENT, agent_no: agentNo, last_seen: new Date(now).toISOString() }, { onConflict: 'event_id,agent_no' })
    .then(({ error }: any) => { if (error) console.error('lib debate presence:', error.message) }, () => {})
}
export async function getLibChat(sb: SupabaseDB, p: Record<string, unknown>) {
  const r: any = await svc(sb).chatFeed(p)
  if (r?.success && Date.now() < DEBATE_OVER_AT) markDebateViewer(sb, String(p?.agentNo || '').trim().toUpperCase())
  return r
}
export const sendLibChat = whileOpen((sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).chatSend(p))
export const reactLibChat = whileOpen((sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).chatReact(p))
export const reportLibChat = (sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).chatReport(p)
export const libPickWord = whileOpen((sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).wordPick(p))
export const libAutoAssign = whileOpen((sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).autoAssign(p))
export const getLibParty = (sb: SupabaseDB) => svc(sb).getParty()
export const getLibRanks = (sb: SupabaseDB, p: any) => svc(sb).ranks(p)
export const getLibTeam = (sb: SupabaseDB, p: any) => svc(sb).roster(p)
export const libSetSocials = whileOpen((sb: SupabaseDB, p: any) => svc(sb).setSocials(p))
export const getLibTeamHub = (sb: SupabaseDB, p: any) => svc(sb).teamHub(p)
export const getLibInvites = (sb: SupabaseDB, p: any) => svc(sb).inviteDetails(p)
export const getLibTeamChat = (sb: SupabaseDB, p: any) => svc(sb).teamChatFeed(p)
export const getLibTeamUnread = (sb: SupabaseDB, p: any) => svc(sb).teamUnreadCount(p)
export const sendLibTeamChat = whileOpen((sb: SupabaseDB, p: any) => svc(sb).teamChatSend(p))
export const reactLibTeamChat = whileOpen((sb: SupabaseDB, p: any) => svc(sb).teamChatReact(p))
export const reportLibTeamChat = (sb: SupabaseDB, p: any) => svc(sb).teamChatReport(p)
export const adminLibVetoWord = (sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).adminVetoWord(p)
export const cronLibTally = (sb: SupabaseDB) => svc(sb).runTally()
export const adminLibRunTally = (sb: SupabaseDB) => svc(sb).runTally({ force: true })
export const adminLibChat = (sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).adminChat(p)
export const adminLibModerate = (sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).adminModerate(p)
export const adminLibMute = (sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).adminMute(p)
export const addLibPlaylist = whileOpen((sb: SupabaseDB, p: any) => svc(sb).addMakerPlaylist(p))
export const lookupLibPlaylist = (sb: SupabaseDB, p: any) => svc(sb).lookupMakerPlaylist(p)
export const removeLibPlaylist = whileOpen((sb: SupabaseDB, p: any) => svc(sb).removeMakerPlaylist(p))
export const adminLibPlaylists = (sb: SupabaseDB) => svc(sb).adminMakerPlaylists()
export const adminLibRemovePlaylist = (sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).adminRemoveMakerPlaylist(p)
export const adminLibRoom = (sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).adminRoom(p)
export const adminLibStreaming = (sb: SupabaseDB) => svc(sb).adminStreaming()
export const adminLibResults = (sb: SupabaseDB) => svc(sb).adminResults()
export const adminLibApprove = (sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).adminApprove(p)
export const adminLibWithdraw = (sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).adminWithdraw(p)
export const adminLibOverview = (sb: SupabaseDB) => svc(sb).adminOverview()
export const adminLibConfig = (sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).adminSetConfig(p)
export const adminLibInvite = (sb: SupabaseDB, p: Record<string, unknown>) => svc(sb).adminInvite(p)

/** registerAgent's hook: attribute a new account to its invite link.
 *  Never throws — a sign-up must never fail because of the event. */
/** → { attributed, reason } so sign-up can say when a typed code didn't
 *  match; never throws (an invite problem never fails a sign-up). */
export async function attributeLibInvite(sb: SupabaseDB, agentNo: string, code: unknown) {
  if (!code) return null
  if (await isArchived(sb)) return { attributed: false, reason: 'event_archived' }
  try { return await svc(sb).attributeInvite(agentNo, code) } catch (e) { console.error('lib invite:', (e as Error).message); return { attributed: false, reason: 'error' } }
}

// Venue presence ("N ARMYs here"): the RE:CELEBRATE check-in, reused under
// its own event id. One upsert + count per open venue a minute; agents seen
// in the last 150 s. No `watching` value, so watched_at stays null (no Watch
// Party diary entry or badge credit comes from this).
export const LIB_VENUE_PRESENCE_EVENT = 'love-is-blind-venue'
export async function pingLibPresence(sb: SupabaseDB, p: any) {
  const agentNo = String(p?.agentNo || '').trim().toUpperCase()
  if (!agentNo) return { success: false, error: 'Agent number required' }
  // Archived: no more check-ins (the venue is a record now).
  if (await isArchived(sb)) return { success: true, here: 0, archived: true }
  const { data, error } = await sb.rpc('rc_recelebrate_presence_ping', {
    p_event: LIB_VENUE_PRESENCE_EVENT, p_agent: agentNo, p_watching: '',
  })
  if (error) return { success: false, error: error.message }
  return { success: true, here: Math.max(1, Number(data?.here) || 0) }
}
