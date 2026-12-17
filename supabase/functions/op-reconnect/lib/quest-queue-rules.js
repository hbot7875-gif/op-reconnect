// Queued to Join (pure, Node-testable; shared by the server and the app).
//
// An agent restoring another district asks to join a team post and agrees
// up front to join automatically. The leader approves. When the agent
// RESTORES their current district (never on a lapse), their own refresh
// starts the team's district and takes a seat, if the team still has one.
// A queue never holds a seat, and it belongs to the quest's team, not the
// post.

/** Reasons a queue ends without joining, told to the asker on the bell. */
export const END_TEXT = {
  team_full: 'The team filled up before you finished.',
  mission_complete: 'The team finished the quest before you got there.',
  mission_expired: 'The team’s quest ended before you finished.',
  mission_cancelled: 'The team’s quest ended before you finished.',
  mission_not_found: 'The team’s quest ended before you finished.',
  leader_left: 'The agent who approved you left the team.',
  already_completed: 'You already finished this district’s quest.',
  district_already_restored: 'You already restored this district.',
  quest_changed: 'This district’s quest changed, so the team can’t take you.',
  cant_start: 'The district couldn’t start for you.',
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
  return { kind: 'unavailable', why: a.queueWhy || 'Can’t join this team' }
}

/** What the asker agrees to, shown next to Ask to join (and Allow). */
export function consentText({ leader, after, district }) {
  return `If ${leader || 'they'} approve${leader ? 's' : ''}, you join automatically when you restore ${after || 'your district'}. ${district || 'Their district'} starts for you then.`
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
  const d = n.districtName || 'the district'
  if (n.k === 'joined') {
    return n.role === 'leader'
      ? { title: `${n.who || 'An agent'} joined your team`, body: `They restored their district and joined your ${d} team automatically.` }
      : { title: `You joined ${n.who || 'the'}${n.who ? '’s' : ''} team`, body: `${d} started for you. Only plays from now count toward the quest.` }
  }
  if (n.k === 'approved') return { title: `${n.who || 'The leader'} queued you to join`, body: `You join their ${d} team automatically when you restore ${n.after || 'your district'}. Withdraw any time on the Bulletin.` }
  if (n.k === 'needs_ok') return { title: `${n.who || 'The leader'} approved you`, body: `Allow auto-join on the Bulletin to join their ${d} team when you restore ${n.after || 'your district'}.` }
  if (n.k === 'ended') return { title: `You didn’t join the ${d} team`, body: END_TEXT[n.reason] || END_TEXT.cant_start }
  return null
}
