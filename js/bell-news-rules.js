// Pure rules for bell entries that used to be pop-ups (Node-testable).
// Each keeps the "seen" record its pop-up already used, so nobody who saw
// the pop-up is told again on the bell.

import { gcBellDue, isBeginner } from './beginner-rules.js'
import { birthdayPopupCard, birthdayPopupSeen, specialErasPopup, SPECIAL_ERAS_POPUP_ID } from './birthday-era-popup.js'
import { mamaPopupDue } from '../supabase/functions/op-reconnect/lib/mama-live-rules.js'

// ── Moon Station mode check (state.modeReview, lib/mode-guard.ts) ──────
// Once per mode + high-volume-day count, per agent on this device.
export const MODE_REVIEW_KEY = 'rc_mode_review_seen:'
const MODE_LABEL = { exam: 'School/Exam', easy: 'Easy', steady: 'Easy+', medium: 'Medium', hard: 'Hard' }
export const modeLabel = (m) => MODE_LABEL[m] || m || ''
export const modeReviewKey = (r) => `${r.mode}:${r.highVolumeDays}`

export function modeReviewDue(storage, agentNo, review) {
  if (!agentNo || !review) return false
  try { return storage.getItem(MODE_REVIEW_KEY + agentNo) !== modeReviewKey(review) } catch { return false }
}
export function markModeReviewSeen(storage, agentNo, review) {
  try { storage.setItem(MODE_REVIEW_KEY + agentNo, modeReviewKey(review)) } catch { /* no storage */ }
}

/** Same words as the old Moon Station pop-up. */
export function modeReviewCopy(review) {
  const label = modeLabel(review.mode)
  const suggestion = review.suggestedMode ? modeLabel(review.suggestedMode) : ''
  return {
    title: 'Check your streaming mode',
    body: `We saw high stream totals on ${review.highVolumeDays} recent days. You are on ${label}.` +
      (suggestion ? ` ${suggestion} may fit your recent pace better.` : ' Check that this still fits how many accounts you use.') +
      ' We did not change your mode or your current district goals.',
    settingsNote: `Moon Station saw high totals on ${review.highVolumeDays} recent days.` + (suggestion ? ` ${suggestion} may fit better.` : ' Check it still fits.'),
  }
}

// ── Red Zone result (state.bomb.resolvedDefuse) ─────────────────────────
// The server only sends a result to agents who joined before it ended
// (lib/red-zone.js resultVisibleTo). Same key as the pop-up.
export const DEFUSE_RESULT_KEY = 'rc_last_defuse_result_shown'

export function redZoneResultDue(storage, resolved) {
  if (!resolved?.id) return false
  try { return storage.getItem(DEFUSE_RESULT_KEY) !== resolved.id } catch { return false }
}
export function markRedZoneResultSeen(storage, resolved) {
  try { storage.setItem(DEFUSE_RESULT_KEY, resolved.id) } catch { /* no storage */ }
}
export function redZoneResultCopy(resolved) {
  const saved = resolved.status === 'defused'
  if (!saved) return { title: "The City went dark", body: "We didn't reach the Red Zone streaming goal in time. Feed your ARMY Bomb to bring it back online." }
  const xp = Number(resolved.yourXpAwarded) || 0
  return {
    title: 'We protected the ARMY Bomb! 💜',
    body: 'The Red Zone has been cleared.' + (xp > 0 ? ` Your reward: +${xp.toLocaleString('en-US')} XP.` : ''),
  }
}

// ── Which bell entries are due (beginner-bell.js builds them in this order) ──

/** The Birthday Era event a pop-up/bell entry is about, or null. */
export function eraBellId(state) {
  const special = specialErasPopup(state)
  return special ? SPECIAL_ERAS_POPUP_ID : (birthdayPopupCard(state)?.id || null)
}

/** ['gc', 'mode', 'redzone', 'era', 'mama'], the ones due for this agent. */
export function bellNewsIds(state, store, agentNo) {
  if (!agentNo || !state?.joined) return []
  const out = []
  if (gcBellDue(store, agentNo)) out.push('gc')
  if (modeReviewDue(store, agentNo, state.modeReview)) out.push('mode')
  if (!isBeginner(state)) return out
  if (redZoneResultDue(store, state.bomb?.resolvedDefuse)) out.push('redzone')
  const eraId = eraBellId(state)
  if (eraId && !birthdayPopupSeen(store, agentNo, eraId)) out.push('era')
  if (state.mamaLive?.state === 'live' && mamaPopupDue(state.mamaLive, store)) out.push('mama')
  return out
}
