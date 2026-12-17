// The one place automatic pop-ups come from. Each game-state refresh (the
// existing ~90 s poll, nothing new) calls runPopupQueue once; it shows at
// most ONE pop-up, the first in the list below that is allowed (rules in
// popup-queue-rules.js) and actually due. The rest wait for a later refresh.
//
// Every pop-up here is the existing one, with its existing "seen" record,
// rewards and eligibility; it writes that record only when it is put on
// screen. Never over an open sheet or chat, a game, Settings, a hidden tab.
//
// Not here: the badge reveal (badge-reveal.js keeps its own queue, under
// the same gate), the quest-complete moment (on the district page itself),
// and the Love Is Blind archive letter, which only opens from its ?letter link.
import { getAgentNo } from './session.js'
import { el, esc, getState, hideOverlay, showOverlay } from './state.js'
import { popupContext } from './popup-gate.js'
import { POPUP_LIST, runQueue, readDayCount, writeDayCount } from './popup-queue-rules.js'
import { isBeginner } from './beginner-rules.js'
import { playLevelUp } from './celebrate.js'
import { playModeReview } from './mode-upgrade-announce.js'
import { lapseChoice } from './ui-district.js'
import { districtDisplayName } from './ward-tiles.js'
import { checkForBombNudge } from './bomb-nudge-popup.js'
import { checkForVotingAlerts } from './voting-alerts.js'
import { checkForWarUnlock } from './war-unlock.js'
import { checkForTagRewards } from './tag-rewards.js'
import { maybeShowDefuseResult, maybeShowGoldenCornerComplete, checkForBirthdayEraPopup } from './screen-world.js'
import { checkForSocialNotice } from './social-identity-sheet.js'
import { checkForMamaTeamPopup } from './mama-team-popup.js'
import { checkForMamaLivePopup } from './mama-live-popup.js'
import { checkForCommunityTagsAnnounce } from './community-tags-announce.js'
import { checkForCollectionXpIntro } from './collection-xp-announce.js'
import { checkForHelpIntro } from './help-intro.js'
import { checkForRunAmiLaunch } from './run-army.js'
import { checkForExamModeAnnounce } from './exam-mode-announce.js'

const DAY_KEY = 'rc_popup_day:'
const SESSION_KEY = 'rc_popup_session:'
const MODE_KEY = 'rc_mode_review_seen:'

// ── The ones the refresh hands over once (level-up, lapse) ──────────────
// A level-up arrives on one refresh only; it waits here until it can show.
let pendingLevel = null
let celebratedLevel = null
let levelTimer = null
let promptedLapse = null

/** main.js: a level-up just arrived. `notBeforeMs`: hold it (the restore
 *  moment on the district page plays first). */
export function noteLevelUp(state, notBeforeMs = 0) {
  const lv = state?.levelUp
  if (!lv || lv.level === celebratedLevel || lv.level === pendingLevel?.state.levelUp.level) return
  pendingLevel = { state, notBefore: Date.now() + notBeforeMs }
  if (notBeforeMs > 0) {
    clearTimeout(levelTimer)
    levelTimer = setTimeout(() => runPopupQueue(getState()), notBeforeMs + 50)
  }
}

function showLevelUp() {
  if (!pendingLevel || Date.now() < pendingLevel.notBefore) return false
  const { state } = pendingLevel
  pendingLevel = null
  celebratedLevel = state.levelUp.level
  playLevelUp(state)
  return true
}

function showLapse(state) {
  const d = state?.activeDistrict?.lapsed ? state.activeDistrict : null
  if (!d || promptedLapse === d.id) return false
  promptedLapse = d.id
  const sheet = el('div', 'sheet lapse-sheet')
  sheet.appendChild(el('div', 'eyebrow', esc(districtDisplayName(d))))
  sheet.appendChild(lapseChoice(d, { onDone: hideOverlay }))
  showOverlay(sheet)
  return true
}

/** The mode check: once per mode + day count on this device (it used to
 *  come back on every app open while the count stood). */
function showModeReview(state) {
  const r = state?.modeReview
  const agentNo = getAgentNo()
  if (!r || !agentNo) return false
  const key = `${r.mode}:${r.highVolumeDays}`
  try { if (localStorage.getItem(MODE_KEY + agentNo) === key) return false } catch { return false }
  try { localStorage.setItem(MODE_KEY + agentNo, key) } catch { /* shown this once */ }
  playModeReview(state)
  return true
}

// ── What each one shows (order, tiers, launch dates: popup-queue-rules.js) ──
const SHOW = {
  bomb: (s) => checkForBombNudge(s),
  lapse: showLapse,
  certificate: (s) => checkForVotingAlerts(s.voting?.alerts),
  mode: showModeReview,
  level: showLevelUp,
  redzone: (s) => maybeShowDefuseResult(s.bomb?.resolvedDefuse),
  'war-unlock': (s) => checkForWarUnlock(s),
  'tag-rewards': (s) => checkForTagRewards(s),
  'golden-corner': (s) => maybeShowGoldenCornerComplete(s.agentCharge?.goldenCorner),
  social: (s) => checkForSocialNotice(s),
  'mama-team': (s) => checkForMamaTeamPopup(s),
  'mama-live': (s) => checkForMamaLivePopup(s),
  'birthday-era': (s) => checkForBirthdayEraPopup(s),
  'community-tags': (s) => checkForCommunityTagsAnnounce(s),
  'collection-xp': (s) => checkForCollectionXpIntro(s),
  'help-intro': (s) => checkForHelpIntro(s),
  'war-launch': (s) => checkForRunAmiLaunch(s),
  'exam-mode': (s) => checkForExamModeAnnounce(s),
}
export const POPUPS = POPUP_LIST.map((p) => ({ ...p, show: SHOW[p.id] }))

function counts(agentNo) {
  let session = 0
  let day = 0
  try { session = Number(sessionStorage.getItem(SESSION_KEY + agentNo)) || 0 } catch { /* none */ }
  try { day = readDayCount(localStorage.getItem(DAY_KEY + agentNo)) } catch { day = 2 }
  return { session, day }
}

function countAnnouncement(agentNo, c) {
  try { sessionStorage.setItem(SESSION_KEY + agentNo, String(c.session + 1)) } catch { /* none */ }
  try { localStorage.setItem(DAY_KEY + agentNo, writeDayCount(c.day + 1)) } catch { /* none */ }
}

/** Once per refresh (main.js). Returns the id shown, or null. */
export function runPopupQueue(state) {
  const agentNo = getAgentNo()
  if (!agentNo || !state?.joined) return null
  const c = counts(agentNo)
  const shown = runQueue(POPUPS, state, {
    ...popupContext(),
    beginner: isBeginner(state),
    joinedAt: state.player?.joinedAt || null,
    now: Date.now(),
    ...c,
  })
  if (shown?.tier === 'announcement') countAnnouncement(agentNo, c)
  return shown?.id || null
}
