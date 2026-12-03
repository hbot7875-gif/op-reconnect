// In-memory store for the LOVE IS BLIND? service tests (not a test file).
export function memStore(initial = {}) {
  const s = { cfg: initial.cfg || null, members: new Map(), invites: new Map(), marks: new Set(), audit: [], throttles: new Map(), names: new Map(initial.names || []) }
  let key = 0
  const store = {
    s,
    async config() { return s.cfg },
    async saveConfig(v) { s.cfg = v },
    async member(a) { return s.members.get(a) || null },
    async insertMember(a) {
      if (!s.members.has(a)) s.members.set(a, { agent_no: a, team: null, chosen_at: null, attempt_deadline: null, attempts: 0, member_key: `00000000-0000-4000-8000-${String(++key).padStart(12, '0')}`, invite_code: null, choeaedol: null, choeaedol_public: false, choeaedol_at: null })
      return s.members.get(a)
    },
    async updateMember(a, patch, { teamNull } = {}) {
      const m = s.members.get(a)
      if (!m || (teamNull && m.team)) return null
      if (m.team && 'team' in patch && patch.team !== m.team) throw new Error('team_locked')
      Object.assign(m, patch)
      return m
    },
    async countTeams() { const c = { love: 0, people: 0 }; for (const m of s.members.values()) if (m.team) c[m.team]++; return c },
    async memberByCode(code) { return [...s.members.values()].find((m) => m.invite_code === code) || null },
    async setInviteCode(a, code) { if ([...s.members.values()].some((m) => m.invite_code === code)) return false; s.members.get(a).invite_code = code; return true },
    async insertInvite(row) { if (s.invites.has(row.invitee)) return false; s.invites.set(row.invitee, { ...row, status: 'pending', points: 0, attributed_at: new Date().toISOString() }); return true },
    async invitesBy(a) { return [...s.invites.values()].filter((i) => i.inviter === a) },
    async updateInvite(invitee, patch) { const i = s.invites.get(invitee); if (!i) return null; Object.assign(i, patch); return i },
    async profiles(list) { return new Map(list.map((a) => [a, { name: s.names.get(a) || `Codename${a.slice(-3)}`, avatar: null }])) },
    async publicDirectory() { return [...s.members.values()].filter((m) => (m.choeaedol_public && m.choeaedol) || (m.choeaedol_ref_public && m.choeaedol_ref)) },
    async marks(a) { return new Set([...s.marks].filter((x) => x.startsWith(`${a}|`)).map((x) => x.split('|')[1])) },
    async setMark(a, k, on) { if (on) s.marks.add(`${a}|${k}`); else s.marks.delete(`${a}|${k}`) },
    async memberByKey(k) { return [...s.members.values()].find((m) => m.member_key === k) || null },
    async throttle(bucket, max) { const n = (s.throttles.get(bucket) || 0) + 1; s.throttles.set(bucket, n); return n <= max },
    async audit(actor, action, detail) { s.audit.push({ actor, action, detail }) },
    // Playlist Corner maker playlists
    async playlistTitle(url) { return (s.plTitles || {})[url] ?? null },
    async isPlaylistMaker(a) { return (s.makers || new Set()).has(a) },
    async makerPlaylists() { return [...(s.mpl || [])].sort((x, y) => y.id - x.id).map((r) => ({ ...r, by: s.names.get(r.agent_no) || `Codename${r.agent_no.slice(-3)}` })) },
    async invalidateMakerPlaylists() { s.mplInvalidated = (s.mplInvalidated || 0) + 1 },
    async insertMakerPlaylist(row) { s.mpl ||= []; if (s.mpl.some((r) => r.url === row.url)) return null; const id = (s.mplId = (s.mplId || 0) + 1); s.mpl.push({ ...row, id, created_at: new Date().toISOString() }); return id },
    async deleteMakerPlaylist(id, a) { const i = (s.mpl || []).findIndex((r) => r.id === id && (!a || r.agent_no === a)); return i < 0 ? null : s.mpl.splice(i, 1)[0] },
    async adminMembers() { return [...s.members.values()] },
    async adminInvites() { return [...s.invites.values()] },
    async auditLog() { return s.audit.slice(-60) },
    // Phase 2
    async sync() { return s.sync || null },
    async saveSync(v) { s.sync = { ...(s.sync || {}), ...v } },
    async agentKeys(list) { return new Map(list.filter((a) => s.agentKeys?.has(a)).map((a) => [a, s.agentKeys.get(a)])) },
    async teamRoster(team) { return [...s.members.values()].filter((m) => m.team === team).map((m) => ({ agent_no: m.agent_no, socials_public: !!m.socials_public })) },
    async socials(list) { return new Map(list.filter((a) => s.socials?.has(a)).map((a) => [a, s.socials.get(a)])) },
    async tallyOf(a) { return (s.tally || []).find((t) => t.agent_no === a) || null },
    async saveTally(list) { s.tally = list.map((t) => ({ agent_no: t.agentNo, team: t.team, lib: t.lib, rapline: t.rapline, by_track: t.byTrack, lib_counted: t.libCounted, rap_counted: t.rapCounted, points: t.points, closer: t.closer || 0, closer_points: t.closerPoints || 0 })) },
    async topTally(n) { return [...(s.tally || [])].sort((a, b) => b.points - a.points).slice(0, n) },
    async room() { return s.room || (s.room = { topic: 'abc', paused: false, closed_rounds: [] }) },
    async updateRoom(p) { Object.assign(await store.room(), p) },
    async ping() { s.pings = (s.pings || 0) + 1 },
    async roundCounts(n, closesAt) {
      const msgs = (s.msgs || []).filter((m) => m.round === n && m.qualifies && m.status === 'visible')
      const sets = { love: new Set(), people: new Set() }
      for (const m of msgs) sets[m.team].add(m.agent_no)
      const members = { love: 0, people: 0 }
      for (const m of s.members.values()) if (m.team && m.chosen_at <= closesAt) members[m.team]++
      const penaltiesBy = new Map()
      const penalties = { love: 0, people: 0 }
      for (const m of (s.msgs || []).filter((x) => x.round === n && x.penalty && x.status !== 'removed')) {
        const k = penaltiesBy.get(m.agent_no) || 0
        if (k < 3) { penaltiesBy.set(m.agent_no, k + 1); penalties[m.team]++ }
      }
      return { participants: { love: sets.love.size, people: sets.people.size }, members, arguers: new Set([...sets.love, ...sets.people]), penalties, penaltiesBy }
    },
    async messages(n, after, limit) { return (s.msgs || []).filter((m) => m.round === n && m.status === 'visible' && (!after || m.id > after)).slice(-limit) },
    async hiddenIds(n) { return (s.msgs || []).filter((m) => m.round === n && m.status !== 'visible').map((m) => m.id) },
    async messagesByIds(ids) { return (s.msgs || []).filter((m) => ids.includes(m.id)) },
    async chatSend({ agentNo, round, body, replyTo, qualifies, argKey, splash }) {
      const m = s.members.get(agentNo)
      if (!m?.team) return { ok: false, error: 'team_required' }
      if ((await store.room()).paused) return { ok: false, error: 'room_paused' }
      s.msgs = s.msgs || []
      const q = qualifies && !s.msgs.some((x) => x.round === round && x.qualifies && x.arg_key === argKey)
      let used = s.msgs.filter((x) => x.round === round && x.agent_no === agentNo && x.penalty && x.status !== 'removed').length
      const pen = !!splash && used < 3
      if (pen) used++
      const row = { id: s.msgs.length + 1, round, agent_no: agentNo, team: m.team, body, reply_to: replyTo, qualifies: q, arg_key: q ? argKey : null, splash: !!splash, penalty: pen, status: 'visible', created_at: new Date().toISOString() }
      s.msgs.push(row)
      return { ok: true, id: row.id, qualifies: q, splash: !!splash, penalty: pen, penalties: splash ? used : 0 }
    },
    async chatReport(a, id) {
      const m = (s.msgs || []).find((x) => x.id === id)
      if (!m) return { ok: false, error: 'not_found' }
      m.reports = (m.reports || 0) + 1
      if (m.reports >= 3) m.status = 'auto_hidden'
      return { ok: true, hidden: m.status !== 'visible' }
    },
    async windowScrobbles() { return s.scrobbles || [] },
    async gdaTeamCounts() { const n = (t) => [...s.members.values()].filter((m) => m.team === t && m.choeaedol_first_at).length; return { love: n('love'), people: n('people') } },
    async teamMap() { return new Map([...s.members.values()].filter((m) => m.team).map((m) => [m.agent_no, m.team])) },
    async allInvites() { return [...s.invites.values()] },
    async updateInvites(list) { for (const u of list) Object.assign(s.invites.get(u.invitee), u) },
    async adminMessages(n) { return (s.msgs || []).filter((m) => m.round === n) },
    async openReports() { return [] },
    async mutedMembers() { return [] },
    async setMessageStatus(id, status) { const m = (s.msgs || []).find((x) => x.id === id); if (!m) return false; m.status = status; return true },
    async resolveReports() {},
    async liveResult() { return (s.results || []).filter((r) => !r.withdrawn_at).at(-1) || null },
    async insertResult(row) { s.results = s.results || []; const r = { id: s.results.length + 1, withdrawn_at: null, ...row }; s.results.push(r); return r },
    async withdrawResult(id, at) { s.results.find((r) => r.id === id).withdrawn_at = at },
    async saveRecap(rows) { s.recap = [...(s.recap || []), ...rows] },
    async recapOf(id, a) { return (s.recap || []).find((r) => r.result_id === id && r.agent_no === a) || null },
    async allTally() { return s.tally || [] },
    async reactions(ids, agentNo) {
      const counts = new Map(); const mine = new Map()
      for (const r of s.reacts || []) {
        if (!ids.includes(r.message_id)) continue
        const c = counts.get(r.message_id) || {}; c[r.emoji] = (c[r.emoji] || 0) + 1; counts.set(r.message_id, c)
        if (r.agent_no === agentNo) mine.set(r.message_id, [...(mine.get(r.message_id) || []), r.emoji])
      }
      return { counts, mine }
    },
    async recentIds(n, k) { return (s.msgs || []).filter((m) => m.round === n && m.status === 'visible').slice(-k).map((m) => m.id) },
    // Forbidden words (mirrors rc_lib_word_pick / rc_lib_word_tally).
    async wordPick({ agentNo, round, word }) {
      const m = s.members.get(agentNo)
      if (!m?.team) return { ok: false, error: 'team_required' }
      s.picks = s.picks || []
      if ((s.vetoes || []).some((v) => v.round === round && v.team === m.team && v.word === word)) return { ok: false, error: 'word_vetoed' }
      const cur = s.picks.find((x) => x.round === round && x.agent_no === agentNo)
      s.seq = (s.seq || Date.parse('2026-12-03T00:00:00Z')) + 1000
      const at = new Date(s.seq).toISOString()
      if (!cur) { s.picks.push({ round, agent_no: agentNo, team: m.team, word, changes: 0, updated_at: at }); return { ok: true, word, changesLeft: 3 } }
      if (cur.word === word) return { ok: true, word, changesLeft: 3 - cur.changes }
      if (cur.changes >= 3) return { ok: false, error: 'no_changes_left', word: cur.word }
      Object.assign(cur, { word, changes: cur.changes + 1, updated_at: at })
      return { ok: true, word, changesLeft: 3 - cur.changes }
    },
    async wordPickOf(round, a) { return (s.picks || []).find((x) => x.round === round && x.agent_no === a) || null },
    async wordTally(round) {
      const g = new Map()
      for (const x of (s.picks || []).filter((p) => p.round === round)) {
        if ((s.vetoes || []).some((v) => v.round === round && v.team === x.team && v.word === x.word)) continue
        const k = `${x.team}|${x.word}`
        const e = g.get(k) || { team: x.team, word: x.word, votes: 0, first_at: x.updated_at }
        e.votes++
        if (x.updated_at < e.first_at) e.first_at = x.updated_at
        g.set(k, e)
      }
      return [...g.values()]
    },
    async wordVeto(round, team, word) { s.vetoes = [...(s.vetoes || []), { round, team, word, vetoed_at: new Date().toISOString() }] },
    async wordVetoes(round) { return (s.vetoes || []).filter((v) => v.round === round) },
    // Mirrors rc_lib_auto_assign (one assignment at a time) and rc_lib_gda_xp.
    async autoAssign(a, graceMs = 0) {
      const m = s.members.get(a)
      if (!m) return { ok: false, error: 'not_started' }
      if (m.team) return { ok: true, team: m.team, assignedBy: m.team_assigned_by || 'agent', already: true }
      if (!m.attempt_deadline) return { ok: false, error: 'not_started' }
      const now = s.clockNow ? s.clockNow() : Date.now()
      const due = Date.parse(m.attempt_deadline) + graceMs
      if (now < due) return { ok: false, error: 'not_yet', waitMs: due - now }
      const c = { love: 0, people: 0 }
      for (const x of s.members.values()) if (x.team) c[x.team]++
      const pick = c.love < c.people ? 'love' : c.people < c.love ? 'people' : ((s.random || Math.random)() < 0.5 ? 'love' : 'people')
      Object.assign(m, { team: pick, chosen_at: new Date(now).toISOString(), team_assigned_by: 'ht', attempt_deadline: null })
      return { ok: true, team: pick, assignedBy: 'ht' }
    },
    async awardGdaXp(a) {
      s.xp = s.xp || new Map()
      if (s.xp.has(`gda-ready:${a}`)) return false
      s.xp.set(`gda-ready:${a}`, 1)
      return true
    },
    async addFeed(row) {
      s.libFeed = s.libFeed || []
      if (s.libFeed.some((x) => x.dedup_key === row.dedup_key)) return
      s.libFeed.push({ id: s.libFeed.length + 1, ...row })
    },
    async inviteOf(a) { return s.invites.get(a) || null },
    async inviteStatuses(list) { return new Map(list.filter((a) => s.invites.has(a)).map((a) => [a, s.invites.get(a).status])) },
    async feed(limit) { return [...(s.libFeed || [])].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.id - a.id).slice(0, limit) },
    async feedEvent(a, type, key) { s.feed = s.feed || new Map(); if (!s.feed.has(`feed:${key}`)) s.feed.set(`feed:${key}`, { a, type }) },
    async chatReact({ agentNo, messageId, emoji }) {
      s.reacts = s.reacts || []
      const i = s.reacts.findIndex((r) => r.message_id === messageId && r.agent_no === agentNo && r.emoji === emoji)
      if (i >= 0) { s.reacts.splice(i, 1); return { ok: true, on: false } }
      s.reacts.push({ message_id: messageId, agent_no: agentNo, emoji })
      return { ok: true, on: true }
    },
  }
  return store
}
