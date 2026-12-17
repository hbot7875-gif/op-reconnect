// New-agent journey and the quieter pop-ups: pure rules (testable in Node).
//
// Everything is read from what the game state already carries plus three
// marks on this device; there is no server call here. state.player.beginner
// is sent only until Home Base is restored, so for every other agent all of
// this is off and nothing changes.

import { invitedByNumber } from './gc-invite-rules.js'

export const BEGINNER_HOME = 'relay-zero-hq'
const KEYS = { home: 'rc_bj_home:', goals: 'rc_bj_goals:', hidden: 'rc_bj_hidden:' }

export const isBeginner = (state) => !!state?.player?.beginner

export const readMark = (storage, k, agentNo) => { try { return storage.getItem(KEYS[k] + agentNo) === '1' } catch { return false } }
export function setMark(storage, k, agentNo, on = true) {
  try { if (on) storage.setItem(KEYS[k] + agentNo, '1'); else storage.removeItem(KEYS[k] + agentNo) } catch { /* no storage */ }
}

const STEPS = [
  { id: 'connect', title: 'Connect your streaming account', body: 'So your plays can count here.', go: 'Connect now' },
  { id: 'home', title: 'Start with Home Base', list: 'Open Home Base', body: 'Tap the centre of the map to see your goals.', go: 'Open Home Base' },
  { id: 'goals', title: 'See your Track and Album goals', body: 'Play the songs and albums shown there. You have 7 days. They’re not daily goals.', go: 'See my goals' },
  { id: 'partner', title: 'Find a ReConnect partner', body: 'This quest needs 2 agents. Invite someone, or share your team link.', go: 'Find a partner', pics: 'partner' },
  { id: 'bomb', title: 'Charge your ARMY Bomb', body: 'Every 20 plays from your Album goals gives you 1 Charge Cell. Each Cell adds 2 hours. Auto Feed can use them for you, and an Era Card adds 10 hours.', go: 'Open my ARMY Bomb', pics: 'bomb' },
  { id: 'restore', title: 'Restore Home Base', body: 'Finish the goals that are left before your 7 days end.', go: 'See what’s left' },
]

/** The six steps with what's really done, and the next one. `marks`:
 *  { home, goals } from this device. Partner comes before the Bomb: team
 *  plays only count from when each person joins. */
export function beginnerSteps(state, marks = {}) {
  const ad = state?.activeDistrict?.id === BEGINNER_HOME ? state.activeDistrict : null
  const played = (ad?.trackGoals || []).some((g) => Number(g.progress) > 0) || (ad?.albums || []).some((a) => Number(a.passesDone) > 0)
  const m = ad?.reconnect?.mission
  const seats = (m?.participants || []).filter((p) => p.status === 'joined').length
  const done = {
    connect: state?.player?.beginner?.source === true,
    home: !!marks.home || played,
    goals: !!marks.goals || played,
    partner: !!ad && (!ad.reconnect || !!ad.reconnect.done || (!!m && seats >= (Number(m.requiredAgents) || 2))),
    bomb: !!state?.agentCharge?.chargedUntil,
    restore: false,
  }
  const steps = STEPS.map((s) => ({ ...s, done: done[s.id] }))
  return { steps, current: steps.findIndex((s) => !s.done), doneCount: steps.filter((s) => s.done).length }
}

/** The group-chat invite is a bell entry for every invited agent (it was a
 *  daily pop-up). Invited: the same list as before (gc-invite-rules.js).
 *  Gone once opened, or once they said they joined. */
export const GC_BELL_SEEN = 'rc_gc_bell_seen:'

export function gcBellDue(storage, agentNo) {
  try {
    return !!agentNo && invitedByNumber(agentNo) && storage.getItem(GC_BELL_SEEN + agentNo) !== '1' && storage.getItem('rc_gc_invite_done:' + agentNo) !== '1'
  } catch { return false }
}
export const markGcBellSeen = (storage, agentNo) => { try { storage.setItem(GC_BELL_SEEN + agentNo, '1') } catch { /* no storage */ } }
