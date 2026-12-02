// Pure rules for ReConnect Quest invitations, shared by the Edge Function and
// the game client. No database, no DOM.

export const SAVE_DAYS = 14
export const MAX_SAVES = 3
export const INTENT_DAYS = 7
export const SAVED_RECHECK_MS = 30 * 60 * 1000
export const INVITE_ID = /^[A-Za-z0-9_-]{22}$/

/** The one answer for a signed-in agent opening a team's link. Personal
 *  blockers come first (they decide what the agent can do at all), then the
 *  team's own state, then whether joining needs a district start.
 *
 *  completed_self  finished this district's quest on some team: can't repeat
 *  restored        district restored without a completion here (no quest left)
 *  member          already on this team
 *  invited         has a pending invite from this team: accept it
 *  skipped         used Quest Exit on this district
 *  other_team      on another team here with at least one teammate
 *  busy            restoring a different district
 *  on_leave        on leave: no new district can start
 *  locked          the district's ward isn't open yet
 *  no_team         an old link that never knew its team
 *  team_ended      the team ran out of time or is gone
 *  team_complete   the team finished
 *  team_full       no spot free (spots held by live invites count as taken)
 *  version_mismatch the agent would be on a different version of the quest
 *  can_join        restoring this district: join after confirming
 *  can_start       between districts: start this district and join, one step */
export function inviteStateFor(i) {
  const live = i.live || null
  if (i.completed) return 'completed_self'
  if (i.restored) return 'restored'
  if (live && i.myMissionId && i.myMissionId === live.missionId) {
    if (i.myStatus === 'joined') return 'member'
    if (i.myStatus === 'invited') return 'invited'
  }
  // restoringThis: the agent's active attempt is on this very district.
  const here = i.restoringThis === true
  if (here && i.waived) return 'skipped'
  if (here && i.myMissionId && i.myStatus === 'joined' && !i.mySolo) return 'other_team'
  if (!here && i.activeDistrictId) return 'busy'
  if (!here && i.onLeave) return 'on_leave'
  if (!here && !i.wardOpen) return 'locked'
  if (!i.linkHasTeam) return 'no_team'
  if (!live || (live.status !== 'open' && live.status !== 'complete')) return 'team_ended'
  if (live.status === 'complete') return 'team_complete'
  if (live.openSpots <= 0) return 'team_full'
  if ((i.myGoalId || null) !== (live.goalId || null)) return 'version_mismatch'
  return here ? 'can_join' : 'can_start'
}

/** Whether "Save for next district" is offered: the agent can't act on this
 *  district now (or this team has no room) and hasn't finished it. */
export function canSaveFor(state, { completed = false, restoringHere = false } = {}) {
  if (completed || restoringHere) return false
  return ['busy', 'locked', 'on_leave', 'team_full', 'team_complete', 'team_ended', 'no_team'].includes(state)
}

/** Look at saved invites on this poll? Only with no active district, only
 *  while there are saves, and at most every SAVED_RECHECK_MS unless a
 *  district just ended. */
export function savedInviteDue({ hasActiveDistrict, savedUntil, checkedAt, districtJustEnded = false, now = Date.now() }) {
  if (hasActiveDistrict) return false
  const until = savedUntil ? Date.parse(savedUntil) : NaN
  if (!Number.isFinite(until) || until <= now) return false
  if (districtJustEnded) return true
  const checked = checkedAt ? Date.parse(checkedAt) : NaN
  return !Number.isFinite(checked) || now - checked >= SAVED_RECHECK_MS
}

/** The latest expiry still ahead, or null when nothing is saved. */
export function nextSavedUntil(expiries, now = Date.now()) {
  let best = null
  for (const e of expiries || []) {
    const t = Date.parse(e)
    if (Number.isFinite(t) && t > now && (best == null || t > best)) best = t
  }
  return best == null ? null : new Date(best).toISOString()
}

/** A remembered link on the account, if it is recent enough to offer. */
export function pendingQuestInvite(value, now = Date.now()) {
  const id = value?.id
  const at = Date.parse(value?.at || '')
  if (!INVITE_ID.test(String(id || '')) || !Number.isFinite(at)) return null
  return now - at <= INTENT_DAYS * 86400000 ? id : null
}

/** Which wards are open for an agent with these restored districts: the
 *  first ward always, each later one once every non-centerpiece district of
 *  the ward before it is restored. Same rule as handlers.ts's wardStates. */
export function openWards(content, restored) {
  const open = new Set()
  const sorted = [...(content.wards || [])].sort((a, b) => a.sort_order - b.sort_order)
  for (let i = 0; i < sorted.length; i++) {
    if (i === 0) { open.add(sorted[i].id); continue }
    const prev = (content.districts || []).filter((d) => d.ward_id === sorted[i - 1].id && !d.is_centerpiece)
    if (prev.length > 0 && prev.every((d) => restored.has(d.id))) open.add(sorted[i].id)
  }
  return open
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** The factual share message: name, progress, spots. No captions. */
export function questShareLines(q) {
  const place = q.districtName || q.title || 'ReConnect Quest'
  const lines = [`${place} · ReConnect Quest`]
  const what = q.title && q.title !== place ? q.title.replace(/:\s*\d[\d,]*\s*Together$/i, '') : ''
  const unit = q.countingType === 'pooled' ? 'streams' : q.countingType === 'checklist' ? 'finished' : q.countingType === 'team' ? 'joined' : 'streamed'
  lines.push([what, `${q.progress}/${q.target} ${unit}`].filter(Boolean).join(' · '))
  if (q.complete) lines.push('Quest complete')
  else if (q.streamsDone && q.codes?.total) lines.push(`Streams done · ${plural(q.codes.total - q.codes.solved, 'code')} left`)
  else if (q.availableSeats > 0) lines.push(plural(q.availableSeats, 'spot') + ' open')
  // No spot free, but not everyone has joined: invites are out for the rest.
  else if (q.capacity && q.joined < q.capacity) lines.push('Every spot has an invite')
  else lines.push('Team full')
  return lines
}

/** The message sent with the link: one short line. The link preview
 *  already shows the district, the song, the progress and the spots, so the
 *  message only says what the sharer is asking for. */
export function questShareText(q) {
  const place = q.districtName || 'ReConnect'
  if (q.complete) return `We finished the ${place} ReConnect Quest`
  if (q.streamsDone && q.codes?.total) {
    const left = q.codes.total - (q.codes.solved || 0)
    return `Streams done at ${place}. ${plural(left, 'code')} left`
  }
  if (q.availableSeats > 0) return `Join my ReConnect team at ${place}`
  return `My ReConnect team at ${place}`
}
