// ARMY Connect bell (pure, shared by the server and the app).
export const CONNECT_ADDS_DAYS = 14
export const CONNECT_ADDS_MAX = 5
/** New usernames: shared in the last 3 days, at most 20 listed. */
export const CONNECT_NEW_DAYS = 3
export const CONNECT_NEW_MAX = 20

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

/** Server: the bell payload. Adds (or null) plus the newly shared usernames,
 *  never this agent's own, codenames only. null when there is nothing. */
export function connectBell(adds, newcomers, agentNo, sharing = true) {
  const me = String(agentNo || '').toUpperCase()
  const newUsers = (newcomers || []).filter((r) => String(r.agent_no || '').toUpperCase() !== me).slice(0, CONNECT_NEW_MAX).map((r) => ({ name: r.name, at: r.at }))
  if (!adds && !newUsers.length && sharing) return null
  return { sharing: !!sharing, latestAt: adds?.latestAt || null, recent: adds?.recent || [], newUsers, newLatestAt: newUsers[0]?.at || null }
}

/** App: remind an agent who doesn't share a CHOEAEDOL username, from now
 *  until GDA voting ends. Once per phase ('before' voting, then once more
 *  when it 'open's): dismissed = the phase they last closed it in. */
export function connectRemind(bell, voteState, dismissed) {
  if (!bell || bell.sharing !== false) return null
  if (voteState?.phase !== 'before' && voteState?.phase !== 'open') return null
  if (dismissed === voteState.phase) return null
  return { phase: voteState.phase }
}

/** App: the reminder line. leftText e.g. "2d 8h". */
export function connectRemindLine(phase, leftText) {
  const when = phase === 'before' ? `GDA voting starts in ${leftText}!` : 'GDA voting is on now!'
  return `${when} Add your CHOEAEDOL username, get more friends and exchange hearts.`
}

/** App: newly shared usernames this agent hasn't seen yet. */
export function unseenNewUsernames(bell, seenAt) {
  const seen = Date.parse(seenAt || '') || 0
  return (bell?.newUsers || []).filter((r) => Date.parse(r.at) > seen)
}

/** App: one grouped line, e.g. "Lilac Moon and 2 other ARMYs shared their usernames". */
export function newUsernamesLine(list) {
  if (!list?.length) return ''
  const rest = list.length - 1
  return rest ? `${list[0].name} and ${rest} other ARMY${rest === 1 ? '' : 's'} shared their usernames` : `${list[0].name} shared their username`
}
