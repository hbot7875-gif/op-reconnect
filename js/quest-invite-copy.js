// Every word the invite sheet and the public invite page say, in one place.
// Short and factual: what is true and what the player can do.

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const UNIT = { pooled: 'streams', checklist: 'finished', team: 'joined', signals: 'streamed' }

/** "205 / 300 streams · 2 spots open", or how the team ended. */
export function liveLine(live) {
  if (!live) return ''
  const progress = `${Number(live.progress).toLocaleString('en-US')} / ${Number(live.target).toLocaleString('en-US')} ${UNIT[live.countingType] || 'streams'}`
  if (live.status === 'complete') return `${progress} · Quest complete`
  if (live.status !== 'open') return `${progress} · Ended`
  if (live.streamsDone && live.codes?.total) return `Streams done · ${plural(live.codes.total - live.codes.solved, 'code')} left`
  const none = live.joined < live.capacity ? 'Every spot has an invite' : 'Team full'
  return `${progress} · ${live.openSpots ? `${plural(live.openSpots, 'spot')} open` : none}`
}

const fmtDay = (iso) => {
  const t = Date.parse(iso || '')
  return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : null
}

/** Title, sub line, icon and tone for each state; points for the two
 *  confirmations. */
export function stateCopy(res) {
  const place = res.district?.name || 'this district'
  const live = res.live
  switch (res.state) {
    case 'can_join': {
      const points = [['headphones', live?.countingType === 'checklist' ? 'Stream every track on the list once' : `Your streams count toward the team's ${live?.target ?? ''}`.trim()]]
      if (live?.codes?.total) points.push(['key', `Then crack ${plural(live.codes.total, 'code')} together in Team Chat`])
      if (res.folds) points.push(['users', 'Your own team here closes. Your streams come with you'])
      return { title: 'Join this team?', points }
    }
    case 'can_start': {
      const points = [['flag', `Starts ${place} as your district. Your 7-day clock begins now`], ['users', 'You join this team in the same step']]
      if (live?.codes?.total) points.push(['key', `Then crack ${plural(live.codes.total, 'code')} together in Team Chat`])
      return { title: 'Start here and join?', points }
    }
    case 'member': return { tone: 'ok', icon: 'checkCircle', title: "You're on this team" }
    case 'invited': return { tone: 'purple', icon: 'mail', title: 'This team invited you', sub: 'Accept it on the quest.' }
    case 'other_team': return { tone: 'muted', icon: 'users', title: "You're on another team here", sub: 'One team per quest.' }
    case 'completed_self': {
      const day = fmtDay(res.completedAt)
      return { tone: 'ok', icon: 'checkCircle', title: day ? `You finished this quest on ${day}` : 'You finished this quest', sub: "Each district's quest is done once." }
    }
    case 'restored': return { tone: 'ok', icon: 'checkCircle', title: `You restored ${place}` }
    case 'skipped': return { tone: 'muted', icon: 'skip', title: 'You used Quest Exit here' }
    case 'busy':
      return res.firstDistrict
        ? { tone: 'muted', icon: 'flag', title: `Finish ${res.busy?.name || 'Home Base'} first`, sub: `${place} opens after it.` }
        : { tone: 'muted', icon: 'flag', title: `You're restoring ${res.busy?.name || 'another district'}`, sub: 'One district at a time.' }
    case 'on_leave': return { tone: 'muted', icon: 'clock', title: "You're on leave", sub: 'New districts start after your leave.' }
    case 'locked': {
      const r = res.requirement
      return { tone: 'muted', icon: 'lock', title: r ? `Opens after ${r.wardName}` : 'Not open for you yet', sub: r ? `${r.done} of ${r.total} ${r.wardName} districts restored` : '' }
    }
    case 'no_team': return { tone: 'muted', icon: 'users', title: 'This link shows progress only', sub: 'It was shared before invites.' }
    // The strip above already shows the numbers; these say only what changed.
    case 'team_complete': return { tone: 'ok', icon: 'checkCircle', title: 'This team finished the quest', sub: live?.codes?.total ? `All ${plural(live.codes.total, 'code')} cracked` : '' }
    case 'team_full': return live && live.joined < live.capacity
      ? { tone: 'gold', icon: 'clock', title: 'Every spot has an invite', sub: 'A spot opens again if an invite expires.' }
      : { tone: 'gold', icon: 'users', title: 'This team is full' }
    case 'team_ended': return { tone: 'muted', icon: 'clock', title: 'This invite has ended', sub: 'The team ran out of time.' }
    case 'version_mismatch': return { tone: 'muted', icon: 'users', title: 'This team is on an earlier version', sub: 'You can join a team on yours.' }
    default: return { tone: 'muted', icon: 'x', title: 'This invite has ended' }
  }
}

/** Server errors as one plain line. */
export function inviteErrorText(code) {
  return ({
    mission_full: 'That spot was just taken.',
    mission_complete: 'This team just finished.',
    mission_expired: 'This team ran out of time.',
    invite_ended: 'This invite has ended.',
    on_another_team: "You're already on another team here.",
    already_member: "You're already on this team.",
    already_completed: "You've already finished this district's quest.",
    district_already_active: "You're restoring another district.",
    district_already_restored: "You've already restored this district.",
    ward_locked: "This district isn't open for you yet.",
    on_leave: "You're on leave.",
    goal_mismatch: 'This team is on a different version of the quest.',
    requirement_skipped: 'You used Quest Exit on this district.',
    mode_unavailable: 'Pick a streaming mode in Settings first.',
    too_many_saved: 'You can save 3 invites. Remove one in Saved invites.',
    no_local_seat: 'This team has no spot left for this district.',
    invite_expired: 'That invite expired.',
    needs_start: 'Accepting starts this district.',
  })[code] || "Couldn't do that. Try again."
}
