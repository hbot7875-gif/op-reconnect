// Friends Phase 3: who the War of Cards and Backup Pass pickers list, and
// in what state. Pure, so the same rules are tested without a database.
// Rows come from rc_friend_invite_list (edge function only).

export const BACKUP_ASKS_PER_REQUEST = 3
export const WOC_ROOM_SEATS = 4

/** War of Cards picker: only friends who can play (tester or full Album),
 *  aren't on a break and aren't already in this room. 'sent' = invited in
 *  the last 10 minutes. */
export function wocPick(row, { access = false, seated = false } = {}) {
  if (!access || seated || row?.brk === true) return null
  return row?.woc ? 'sent' : 'ready'
}

/** Backup Pass picker: everyone not on a break, with why they can't be
 *  asked: asked (this request), goal (this goal, last 7 days), busy
 *  (helping someone else now). */
export function backupPick(row) {
  if (row?.brk === true) return null
  if (row?.asked) return 'asked'
  if (row?.goal) return 'goal'
  if (row?.busy) return 'busy'
  return 'ready'
}

/** What the friend's Backup Pass card shows. Remaining = the boosted
 *  target less the owner's own plays so far (a helper's streams count
 *  toward the boosted target). */
export function backupAskCtx({ requestId, districtName, goalLabel, goalKind, boostedTarget, ownerProgress, expiresAt }) {
  return {
    rq: String(requestId),
    d: districtName || 'a district',
    g: goalLabel || (goalKind === 'album' ? 'an album' : 'a track'),
    k: goalKind === 'album' ? 'album' : 'track',
    r: Math.max(1, Math.round(Number(boostedTarget) - Number(ownerProgress || 0))),
    e: expiresAt,
  }
}

export const INVITE_ERRORS = Object.freeze(['not_friends', 'not_available', 'too_many_today', 'sent_recently', 'no_open_request',
  'request_taken', 'friend_busy', 'ask_limit', 'asked_this_goal', 'no_room', 'room_full', 'room_started', 'no_access', 'bad_signal'])
