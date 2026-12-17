// The one place automatic pop-ups come from. Each game-state refresh (the
// existing ~90 s poll, nothing new) calls runPopupQueue once; it shows at
// most ONE pop-up, the first in the list that is allowed (rules in
// popup-queue-rules.js) and actually due. The rest wait for a later refresh.
//
// Every pop-up here is the existing one, with its existing "seen" record,
// rewards and eligibility; it writes that record only when it is put on
// screen. Never over an open sheet or chat, a game, Settings, a hidden tab.
//
// Two things can ask for a run between refreshes: a level-up held for the
// restore moment, and badges that finished loading. Those runs only happen
// if this refresh has shown nothing yet, so it is still one per refresh.
//
// Not here: the quest-complete moment (on the district page itself), and
// the Love Is Blind archive letter, which only opens from its ?letter link.
// The Moon Station mode check is on the bell and in Settings.
import { getAgentNo } from './session.js'
import { el, esc, getState, hideOverlay, showOverlay } from './state.js'
import { popupContext } from './popup-gate.js'
import {
  POPUP_LIST, runQueue, readCounts, countAnnouncement,
  addPendingLevel, nextPendingLevel, removePendingLevel,
} from './popup-queue-rules.js'
import { isBeginner } from './beginner-rules.js'
import { playLevelUp } from './celebrate.js'
import { lapseChoice } from './ui-district.js'
import { districtDisplayName } from './ward-tiles.js'
import { checkForBombNudge } from './bomb-nudge-popup.js'
import { checkForVotingAlerts } from './voting-alerts.js'
import { checkForWarUnlock } from './war-unlock.js'
import { checkForTagRewards } from './tag-rewards.js'
import { showNextBadgeReveal, onBadgesReady } from './badge-reveal.js'
import { maybeShowDefuseResult, maybeShowGoldenCornerComplete, checkForBirthdayEraPopup } from './screen-world.js'
import { checkForSocialNotice } from './social-identity-sheet.js'
import { checkForMamaTeamPopup } from './mama-team-popup.js'
import { checkForMamaLivePopup } from './mama-live-popup.js'
import { checkForCommunityTagsAnnounce } from './community-tags-announce.js'
import { checkForRunAmiLaunch } from './run-army.js'
import { checkForExamModeAnnounce } from './exam-mode-announce.js'

const local = () => { try { return localStorage } catch { return null } }
const session = () => { try { return sessionStorage } catch { return null } }

// ── Level-ups: kept on the device until shown (popup-queue-rules.js) ────
let levelTimer = null

/** main.js: a level-up just arrived. `notBeforeMs`: hold it (the restore
 *  moment on the district page plays first). */
export function noteLevelUp(state, notBeforeMs = 0) {
  const agentNo = getAgentNo()
  const store = local()
  if (!agentNo || !store || !state?.levelUp) return
  const before = nextPendingLevel(store, agentNo)
  addPendingLevel(store, agentNo, state.levelUp, state.player?.rank?.title || '', notBeforeMs > 0 ? Date.now() + notBeforeMs : 0)
  if (notBeforeMs > 0 && !before) {
    clearTimeout(levelTimer)
    levelTimer = setTimeout(() => runPopupQueue(getState(), { extra: true }), notBeforeMs + 50)
  }
}

function showLevelUp() {
  const agentNo = getAgentNo()
  const store = local()
  const next = store && agentNo ? nextPendingLevel(store, agentNo) : null
  if (!next) return false
  playLevelUp({ levelUp: next.levelUp, player: { rank: { title: next.rankTitle } } })
  removePendingLevel(store, agentNo, next.levelUp.level)
  return true
}

// Once per district per agent in this tab (as before).
const promptedLapse = new Set()
function showLapse(state) {
  const d = state?.activeDistrict?.lapsed ? state.activeDistrict : null
  const key = `${getAgentNo()}:${d?.id}`
  if (!d || promptedLapse.has(key)) return false
  promptedLapse.add(key)
  const sheet = el('div', 'sheet lapse-sheet')
  sheet.appendChild(el('div', 'eyebrow', esc(districtDisplayName(d))))
  sheet.appendChild(lapseChoice(d, { onDone: hideOverlay }))
  showOverlay(sheet)
  return true
}

// ── What each one shows (order, tiers, launch dates: popup-queue-rules.js) ──
const SHOW = {
  bomb: (s) => checkForBombNudge(s),
  lapse: showLapse,
  certificate: (s) => checkForVotingAlerts(s.voting?.alerts),
  level: showLevelUp,
  redzone: (s) => maybeShowDefuseResult(s.bomb?.resolvedDefuse),
  badges: () => showNextBadgeReveal(getAgentNo()),
  'war-unlock': (s) => checkForWarUnlock(s),
  'tag-rewards': (s) => checkForTagRewards(s),
  'golden-corner': (s) => maybeShowGoldenCornerComplete(s.agentCharge?.goldenCorner),
  social: (s) => checkForSocialNotice(s),
  'mama-team': (s) => checkForMamaTeamPopup(s),
  'mama-live': (s) => checkForMamaLivePopup(s),
  'birthday-era': (s) => checkForBirthdayEraPopup(s),
  'community-tags': (s) => checkForCommunityTagsAnnounce(s),
  'war-launch': (s) => checkForRunAmiLaunch(s),
  'exam-mode': (s) => checkForExamModeAnnounce(s),
}
export const POPUPS = POPUP_LIST.map((p) => ({ ...p, show: SHOW[p.id] }))

// One per refresh: a run between refreshes (extra) only if this one showed nothing.
let refreshSeq = 0
let shownInRefresh = -1

/** main.js calls it once per refresh; `extra` for the in-between runs.
 *  Returns the id shown, or null. */
export function runPopupQueue(state, { extra = false } = {}) {
  if (!extra) refreshSeq++
  else if (shownInRefresh === refreshSeq) return null
  const agentNo = getAgentNo()
  if (!agentNo || !state?.joined) return null
  const s = session()
  const l = local()
  const c = s && l ? readCounts(s, l, agentNo) : { session: 1, day: 2 }
  const shown = runQueue(POPUPS, state, {
    ...popupContext(),
    beginner: isBeginner(state),
    joinedAt: state.player?.joinedAt || null,
    now: Date.now(),
    ...c,
  })
  if (!shown) return null
  shownInRefresh = refreshSeq
  if (shown.tier === 'announcement' && s && l) countAnnouncement(s, l, agentNo)
  return shown.id
}

// Badges finished loading after the refresh: try now, under the same rules.
onBadgesReady(() => runPopupQueue(getState(), { extra: true }))
