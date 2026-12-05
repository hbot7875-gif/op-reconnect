// ARMY Connect bell (pure, shared by the server and the app).
export const CONNECT_ADDS_DAYS = 14
export const CONNECT_ADDS_MAX = 5

/** Server: the recent adds, newest first, as codenames only. */
export function connectAddsView(marks, players) {
  const names = new Map((players || []).map((p) => [p.agent_no, String(p.codename || '').trim()]))
  const recent = (marks || []).map((m) => ({ name: names.get(m.agent_no) || 'An ARMY', at: new Date(m.created_at).toISOString() }))
  return recent.length ? { latestAt: recent[0].at, recent } : null
}

/** App: the adds this agent hasn't seen yet (seenAt = ISO or null). */
export function unseenConnectAdds(adds, seenAt) {
  const seen = Date.parse(seenAt || '') || 0
  return (adds?.recent || []).filter((r) => Date.parse(r.at) > seen)
}

/** App: the bell line, e.g. "Moonlit Comet and 2 others added your username". */
export function connectAddsLine(unseen) {
  if (!unseen?.length) return ''
  const first = unseen[0].name
  const rest = unseen.length - 1
  return `${first}${rest ? ` and ${rest} other${rest === 1 ? '' : 's'}` : ''} added your username`
}
