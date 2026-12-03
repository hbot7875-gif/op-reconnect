// In-memory team chat + hub store for the Team Hub tests and the preview
// harness (not a test file). Mirrors the SQL functions in migration
// 20261202150000, side checks included.
/** The team SQL functions, in memory, with the same side checks. */
export function teamMem(store) {
  const s = store.s
  s.tmsgs = []; s.treports = []; s.treacts = []; s.tments = []
  const side = (a) => s.members.get(a)?.team || null
  Object.assign(store, {
    async teamHubData(team, identity = false) {
      const rows = [...s.members.values()].filter((m) => m.team === team).map((m) => {
        const t = (s.tally || []).find((x) => x.agent_no === m.agent_no && x.team === m.team)
        const inv = [...s.invites.values()].filter((i) => i.inviter === m.agent_no)
        const src = s.sources?.get(m.agent_no) || {}
        return {
          agent_no: m.agent_no, member_key: m.member_key, socials_public: !!m.socials_public, gda: !!m.choeaedol_first_at, source_saved: !!src.saved, last_play: src.last ?? null,
          lib: t?.lib || 0, rapline: t?.rapline || 0, lib_counted: t?.lib_counted || 0, rap_counted: t?.rap_counted || 0, stream_points: t?.points || 0,
          invited: inv.filter((i) => i.status !== 'rejected').length, qualified: inv.filter((i) => i.status === 'qualified').length,
          closer: t?.closer || 0, closer_points: t?.closer_points || 0,
        }
      })
      s.hubReads = (s.hubReads || 0) + 1
      const socials = identity ? await store.identitySocials(rows.map((r) => r.agent_no)) : await store.socials(rows.filter((r) => r.socials_public).map((r) => r.agent_no))
      return { rows, names: await store.profiles(rows.map((r) => r.agent_no)), socials }
    },
    async invalidateTeamHub(team) { s.invalidated = [...(s.invalidated || []), team] },
    async teamUnread(team, readId, a, cap) { return s.tmsgs.filter((m) => m.team === team && m.status === 'visible' && m.id > readId && m.agent_no !== a).slice(0, cap).length },
    async teamMessages(team, after, limit) { return s.tmsgs.filter((m) => m.team === team && m.status === 'visible' && (!after || m.id > after)).slice(-limit) },
    async teamHiddenIds(team) { return s.tmsgs.filter((m) => m.team === team && m.status !== 'visible').map((m) => m.id) },
    async teamMessagesByIds(ids) { return s.tmsgs.filter((m) => ids.includes(m.id)) },
    async teamReactions(ids, a) {
      const counts = new Map(); const mine = new Map()
      for (const r of s.treacts.filter((x) => ids.includes(x.message_id))) {
        const c = counts.get(r.message_id) || {}; c[r.emoji] = (c[r.emoji] || 0) + 1; counts.set(r.message_id, c)
        if (r.agent_no === a) mine.set(r.message_id, [...(mine.get(r.message_id) || []), r.emoji])
      }
      return { counts, mine }
    },
    async teamRecentIds(team, n) { return s.tmsgs.filter((m) => m.team === team && m.status === 'visible').slice(-n).map((m) => m.id) },
    async teamSend({ agentNo, body, replyTo }) {
      const t = side(agentNo)
      if (!t) return { ok: false, error: 'team_required' }
      if ((await store.room()).team_paused) return { ok: false, error: 'room_paused' }
      const re = s.tmsgs.find((m) => m.id === replyTo && m.team === t && m.status === 'visible')
      const row = { id: (s.nextId = (s.nextId || 0) + 1), team: t, agent_no: agentNo, body, reply_to: re ? re.id : null, status: 'visible', created_at: new Date(s.clockNow()).toISOString() }
      s.tmsgs.push(row)
      const me = s.members.get(agentNo); me.team_read_id = Math.max(me.team_read_id || 0, row.id)
      return { ok: true, id: row.id }
    },
    async teamReact({ agentNo, messageId, emoji }) {
      const t = side(agentNo)
      if (!t) return { ok: false, error: 'team_required' }
      const m = s.tmsgs.find((x) => x.id === messageId)
      if (!m || m.team !== t || m.status !== 'visible') return { ok: false, error: 'not_found' }
      const i = s.treacts.findIndex((r) => r.message_id === messageId && r.agent_no === agentNo && r.emoji === emoji)
      if (i >= 0) { s.treacts.splice(i, 1); return { ok: true, on: false } }
      s.treacts.push({ message_id: messageId, agent_no: agentNo, emoji }); return { ok: true, on: true }
    },
    async teamReport(a, id, reason) {
      const t = side(a)
      if (!t) return { ok: false, error: 'team_required' }
      const m = s.tmsgs.find((x) => x.id === id)
      if (!m || m.team !== t) return { ok: false, error: 'not_found' }
      if (m.agent_no === a) return { ok: false, error: 'own_message' }
      if (!s.treports.some((r) => r.message_id === id && r.reporter === a)) s.treports.push({ message_id: id, reporter: a, reason })
      if (s.treports.filter((r) => r.message_id === id).length >= 3) m.status = 'auto_hidden'
      return { ok: true, hidden: m.status !== 'visible' }
    },
    async teamRead(a, id) {
      const t = side(a); const me = s.members.get(a)
      const max = Math.max(0, ...s.tmsgs.filter((m) => m.team === t).map((m) => m.id))
      me.team_read_id = Math.max(me.team_read_id || 0, Math.min(id, max))
    },
    async membersByKeys(team, keys) { return [...s.members.values()].filter((m) => m.team === team && keys.includes(m.member_key)).map((m) => ({ agent_no: m.agent_no, member_key: m.member_key })) },
    async insertMentions(rows) { s.tments.push(...rows) },
    async teamMentions(ids) { return s.tments.filter((x) => ids.includes(x.message_id)) },
    async unreadMentions(a, readId, limit) { return s.tments.filter((x) => x.agent_no === a && x.message_id > (readId || 0)).map((x) => x.message_id).sort((p, q) => q - p).slice(0, limit) },
    async teamPing(team) { s.teamPings = [...(s.teamPings || []), team] },
    async adminTeamMessages(team) { return s.tmsgs.filter((m) => m.team === team).slice().reverse() },
    async openTeamReports() { return s.treports.filter((r) => !r.resolved_at) },
    async setTeamMessageStatus(id, status) { const m = s.tmsgs.find((x) => x.id === id); if (!m) return null; m.status = status; return m.team },
    async resolveTeamReports(id) { for (const r of s.treports) if (r.message_id === id) r.resolved_at = 'now' },
  })
  const baseRoom = store.room
  store.room = async () => { const r = await baseRoom(); r.team_topics = r.team_topics || { love: 'tl', people: 'tp' }; r.team_pins = r.team_pins || {}; r.team_paused = !!r.team_paused; return r }
}
