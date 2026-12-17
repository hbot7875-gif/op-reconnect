// Queued to Join (pure, Node-testable; shared by the server and the app).
//
// An agent restoring another district asks to join a team post and agrees
// up front to join automatically. The leader approves. When the agent
// RESTORES their current district (never on a lapse), their own refresh
// starts the team's district and takes a seat, if the team still has one.
// A queue never holds a seat, and it belongs to the quest's team, not the
// post.

/** Reasons a request to join later ends without joining, told to the
 *  asker on the bell as { title, body }. d is the team's district. */
export const END_TEXT = {
  team_full: (d) => ({ title: 'The team is now full.', body: `You couldn’t join the ${d} team because all spots have been filled.` }),
  mission_complete: (d) => ({ title: 'The team completed their quest!', body: `Your request to join their ${d} team has ended.` }),
  mission_expired: (d) => ({ title: 'The ReConnect quest has ended.', body: `Your request to join the ${d} team is no longer active.` }),
  mission_cancelled: (d) => ({ title: 'The ReConnect quest has ended.', body: `Your request to join the ${d} team is no longer active.` }),
  mission_not_found: (d) => ({ title: 'The ReConnect quest has ended.', body: `Your request to join the ${d} team is no longer active.` }),
  leader_left: () => ({ title: 'Your request is no longer active.', body: 'The agent who accepted your request has left the team.' }),
  already_completed: (d) => ({ title: `You didn’t join the ${d} team`, body: 'You already finished this district’s quest.' }),
  district_already_restored: (d) => ({ title: `You didn’t join the ${d} team`, body: 'You already restored this district.' }),
  quest_changed: (d) => ({ title: `You didn’t join the ${d} team`, body: 'This district’s quest changed, so the team can’t take you.' }),
  cant_start: (d) => ({ title: `You didn’t join the ${d} team`, body: 'The district couldn’t start for you.' }),
}
/** Reasons that end a queue quietly (no bell): a block is never explained,
 *  and the agent's own or the leader's choice needs no telling. */
export const QUIET_ENDS = new Set(['blocked', 'withdrawn', 'cancelled', 'post_removed'])

/** rc_quest_join errors mapped to how the queue ends. */
export function endReasonFor(error) {
  const e = String(error || '')
  if (e === 'mission_full' || e === 'no_local_seat') return 'team_full'
  if (e in END_TEXT) return e
  if (e === 'goal_mismatch') return 'quest_changed'
  if (e === 'on_another_team' || e === 'already_member') return 'already_member'
  return 'cant_start'
}

/** The district's quest at start is picked from its quests at random. A
 *  queue is only safe when the district has exactly one, the team's own. */
export function questFits(goals, districtId, goalId) {
  const quests = (goals || []).filter((g) => g.kind === 'reconnect' && g.district_id === districtId)
  return quests.length === 1 && quests[0].id === goalId
}

/** Wards open once the agent's current district is restored too. */
export function wardsAfter(openWards, content, restored, activeDistrictId) {
  const after = new Set(restored || [])
  if (activeDistrictId) after.add(activeDistrictId)
  return openWards(content, after)
}

/** The leader's row in Interested agents for a team post.
 *  a: { status: 'available'|'restoring', here, seat, queue: null|'queued'|'needs_ok', canQueue, queueWhy } */
export function leaderRowAction(a) {
  if (a.seat === 'joined') return { kind: 'joined' }
  if (a.seat === 'invited') return { kind: 'invited' }
  if (a.queue === 'queued') return { kind: 'queued' }
  if (a.queue === 'needs_ok') return { kind: 'needs_ok' }
  if (a.status !== 'restoring' || a.here) return { kind: 'invite' }
  if (a.canQueue) return { kind: 'queue' }
  return { kind: 'unavailable', why: a.queueWhy || 'Not eligible to join this team' }
}

/** What the asker agrees to, shown next to Request to join later. */
export function consentText({ leader, after, district }) {
  return `If ${leader || 'they'} accept${leader ? 's' : ''} your request, you’ll automatically join their team after restoring ${after || 'your district'}, as long as a spot is available and the quest is still open. ${district || 'Their district'} will then become your active district.`
}

/** The asker's queue as their own card shows it, or null. q is
 *  state.questQueue; post a board post. Expired queues show nothing. */
export function myQueueFor(q, post, now = Date.now()) {
  if (!q || !post || q.postId !== post.id) return null
  if (q.expiresAt && Date.parse(q.expiresAt) <= now) return null
  return q.status === 'needs_ok' ? 'needs_ok' : 'queued'
}

/** Bell copy for one note. */
export function noteCopy(n) {
  if (!n) return null
  const own = noteCopyOf(n)
  // A note an admin wrote by hand keeps its own message.
  return own && typeof n.body === 'string' && n.body ? { ...own, body: n.body } : own
}
function noteCopyOf(n) {
  const d = n.districtName || 'the district'
  const who = n.who || 'The leader'
  if (n.k === 'joined') {
    return n.role === 'leader'
      ? { title: `${n.who || 'An agent'} joined your team!`, body: `They restored their previous district and joined your ${d} ReConnect team.` }
      : { title: n.who ? `You’ve joined ${n.who}’s team!` : 'You’ve joined the team!', body: `${d} is now your active district. Plays from the time you joined will count towards your ReConnect quest.` }
  }
  if (n.k === 'approved') return { title: `${who} accepted your request!`, body: `You’ll automatically join their ${d} team after restoring ${n.after || 'your district'}, if a spot is available and the quest is still open.` }
  // The leader's side of an accepted request (set up by an admin for agents who agreed).
  if (n.k === 'arranged') return { title: `${n.who || 'An agent'} will join your team`, body: `They’ll automatically join your ${d} team after restoring ${n.after || 'their district'}, if a spot is still available and the quest is open.` }
  if (n.k === 'needs_ok') return { title: `${who} accepted your request!`, body: 'Open City Bulletin to confirm that you’d like to join their team automatically.' }
  if (n.k === 'ended') return (END_TEXT[n.reason] || END_TEXT.cant_start)(d)
  return null
}
