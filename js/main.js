// Boot: session → getGameState → onboarding or game. Refreshes on tab focus
// and a gentle 90s poll while visible. The game itself is one scene container
// routed World ↔ Ward ↔ District — see router.js.

import { call } from './api.js'
import { getAgentNo, clearSession } from './session.js'
import { renderAuth } from './ui-auth.js'
import { sessionDecision, SESSION_RECHECK_MS, SIGNED_OUT_ELSEWHERE } from './session-guard.js'
import { setState, getState, subscribe, toast, el, esc, showOverlay, hideOverlay } from './state.js'
import { loadLib, onLibChange, libViewStartedAt } from './love-is-blind-data.js'
import { syncLibTeamUnread, onLibTeamUnread } from './lib-team-unread.js'
import { getScreen, onScreenChange, goDistrict } from './router.js'
import { renderOnboarding } from './ui-onboarding.js'
import { renderHud, renderTabbar, hudSyncing } from './ui-hud.js'
import { startMoonReviewCheck } from './moon-review-dot.js'
import { renderWorld, renderGoldenCorner, renderSerendipityRoom, checkForBirthdayEraPopup } from './screen-world.js'
import { checkForRunAmiLaunch } from './run-army.js'
import { checkForWarUnlock } from './war-unlock.js'
import { checkForHelpIntro } from './help-intro.js'
import { gcOnBell, isBeginner, settleBeginnerAnnouncements } from './beginner-rules.js'
import { checkForCollectionXpIntro } from './collection-xp-announce.js'
import { checkForSweepAnnounce } from './sweep-announce.js'
import { checkForCommunityTagsAnnounce } from './community-tags-announce.js'
import { checkForTagRewards } from './tag-rewards.js'
import { birthdayCompleteMessage } from './birthday-era-popup.js'
import { renderRecelebrateParty } from './screen-recelebrate.js'
import { renderWard, teardownWard } from './screen-ward.js'
import { renderDistrictScreen, teardownDistrictScreen } from './screen-district.js'
import { renderResources } from './screen-resources.js'
import { renderDearDiary } from './screen-diary.js'
import { renderSettings } from './screen-settings.js'
import { renderCandyStar } from './screen-candystar.js'
import { renderRanking } from './screen-ranking.js'
import { renderMoonStation, teardownMoonStation } from './screen-moon.js'
import { renderVoting } from './voting.js'
import { renderRunAmi, teardownRunAmi } from './screen-run-ami.js'
import { playLevelUp, takeRestorationDue } from './celebrate.js'
import { savePendingRestore } from './restore-pending.js'
import { checkForBadgeUnlocks } from './badge-reveal.js'
import { checkForExamModeAnnounce } from './exam-mode-announce.js'
import { checkForMamaTeamPopup } from './mama-team-popup.js'
import { checkForMamaLivePopup } from './mama-live-popup.js'
import { checkForBombNudge } from './bomb-nudge-popup.js'
import { checkForGcInvite } from './gc-invite-popup.js'
import { checkForSocialNotice } from './social-identity-sheet.js'
import { checkForTeamGcAnnounce } from './lib-team-gc-popup.js'
import { checkForVotingAlerts } from './voting-alerts.js'
import { playModeReview } from './mode-upgrade-announce.js'
import { districtDisplayName } from './ward-tiles.js'
import { lapseChoice } from './ui-district.js'
import { trackEngagement } from './engagement.js'
import { rememberInvite } from './battle-invite.js'
import { rememberLibInvite } from './lib-invite.js'
import { rememberRef } from './ref-link.js'
import { renderLoveIsBlind, teardownLoveIsBlind } from './screen-love-is-blind.js'
import { renderGda, teardownGda } from './screen-gda.js'
import { renderBulletin, teardownBulletin } from './screen-bulletin.js'
import { renderCityNews, teardownCityNews } from './screen-city-news.js'
import { renderLibVenue, teardownLibVenue } from './screen-lib-venue.js'
import { renderLibDebate, teardownLibDebate } from './screen-lib-debate.js'
import { renderLibBattle, teardownLibBattle } from './screen-lib-battle.js'
import { checkForLibPopup } from './love-is-blind-city.js'
import { checkForLibLetter } from './love-is-blind-letter.js'
import { LIB_ARCHIVED, checkForLibThanks } from './love-is-blind-archive.js'
import { teardownCompactHud, refreshCompactHud } from './compact-hud.js'
import { rememberDistrictLink, takeDistrictLink, withoutDistrictLink, focusQuestPanel } from './share-deeplink.js'
import { inviteFromSearch, rememberInvite as rememberQuestInvite, inviteToOpen, forgetInvite, withoutInvite } from './quest-invite-link.js'

const $ = (id) => document.getElementById(id)

// A MAMA Battle recruit link (?team=) is kept through sign-in and onboarding.
try { rememberInvite(location.search, localStorage) } catch { /* no storage: no invite mark */ }
// A LOVE IS BLIND? invite link (?inv=) is kept until sign-up (lib-invite.js).
try { rememberLibInvite(location.search, localStorage) } catch { /* no storage: no invite */ }
try { rememberRef(location.search, localStorage) } catch { /* no storage: the URL keeps ?ref= */ }
// A shared Quest link (?screen=district&d=…) opens that district once the
// game has loaded — after sign-in or sign-up if needed (share-deeplink.js).
try {
  if (rememberDistrictLink(location.search, sessionStorage)) {
    const clean = withoutDistrictLink(location.href)
    if (clean) history.replaceState(history.state, '', clean)
  }
} catch { /* no storage: the game opens on the City as usual */ }

// A Quest invite link (/game?invite=<id>, from /share/quest/<id>): kept in
// the address and in this browser until the agent joins, saves or puts it
// aside (quest-invite-link.js), so sign-up and a browser switch don't lose it.
try { const id = inviteFromSearch(location.search); if (id) rememberQuestInvite(id, localStorage) } catch { /* no storage */ }

function show(id) {
  for (const s of ['auth', 'loading', 'onboarding', 'game']) $(s).hidden = s !== id
  // Once past sign-in, drop the form: typed credentials don't sit in the
  // page, and there's nothing left for a phone's compositor to paint back
  // from stale tiles over the game (seen on Android, 2026-10-15).
  if (id !== 'auth') $('auth').replaceChildren()
}

function showAuth(opts = {}) {
  show('auth')
  renderAuth($('auth'), refresh, opts)
}

let lastScreenName = null
let refreshRetry = null
let engagementStarted = false

function trackScreen(scr) {
  trackEngagement('screen_viewed', { screen: scr.name, districtId: scr.districtId || undefined })
  if (scr.name === 'district') trackEngagement('district_opened', { screen: 'district', districtId: scr.districtId })
}

// A failed load retries with a growing wait (3 s, 6 s, 12 s … 60 s, each
// ±25% so apps that failed together don't retry together), so a slow server
// isn't hit by every open app every 3 s; a good load resets it.
let retryDelay = 3000
function retryRefresh() {
  if (refreshRetry) return
  const wait = Math.round(retryDelay * (0.75 + Math.random() * 0.5))
  retryDelay = Math.min(60_000, retryDelay * 2)
  refreshRetry = setTimeout(() => {
    refreshRetry = null
    refresh()
  }, wait)
}

function renderScreen(state) {
  const scr = getScreen()
  const scene = $('scene')

  // Red Zone is network-wide — a body-level class so every screen (not just
  // the World hub) reads it: buildings flicker, connections flash, everything
  // tints red while the attack is active.
  document.body.classList.toggle('red-zone', !!state.bomb?.defuse)

  if (scr.name !== 'ward') teardownWard()
  if (scr.name !== 'district') teardownDistrictScreen()
  // Moon Station condenses the shared header while it is open; this
  // puts it back for every other screen.
  if (scr.name !== 'moon') teardownMoonStation()
  // The MAMA hub compacts the shared header the same way (compact-hud.js).
  if (scr.name !== 'voting') teardownCompactHud()
  // RUN AMI owns a socket, a poll and a turn timer; stop them on the way out.
  if (scr.name !== 'runami') teardownRunAmi()
  if (scr.name !== 'loveisblind') teardownLoveIsBlind()
  if (scr.name !== 'gda') teardownGda()
  if (scr.name !== 'bulletin') teardownBulletin()
  if (scr.name !== 'citynews') teardownCityNews()
  if (scr.name !== 'libvenue') teardownLibVenue()
  if (scr.name !== 'libdebate') teardownLibDebate()
  if (scr.name !== 'libbattle') teardownLibBattle()

  // Only animate on an actual navigation (screen changed) — a plain data
  // refresh on the same screen (90s poll, tab-focus refresh) repaints in
  // place so it doesn't interrupt whatever the player's looking at.
  const isNav = lastScreenName !== null && scr.name !== lastScreenName
  lastScreenName = scr.name

  const paint = () => {
    if (scr.name === 'ward') renderWard(scene, state, scr.wardId)
    else if (scr.name === 'district') renderDistrictScreen(scene, state, scr.wardId, scr.districtId)
    else if (scr.name === 'resources') renderResources(scene, state)
    else if (scr.name === 'diary') renderDearDiary(scene, state)
    else if (scr.name === 'settings') renderSettings(scene, state)
    else if (scr.name === 'candystar') renderCandyStar(scene, state)
    else if (scr.name === 'ranking') renderRanking(scene, state)
    else if (scr.name === 'golden-corner') renderGoldenCorner(scene, state)
    else if (scr.name === 'serendipity-room') renderSerendipityRoom(scene, state)
    else if (scr.name === 'recelebrate') renderRecelebrateParty(scene, state)
    else if (scr.name === 'moon') renderMoonStation(scene, state)
    else if (scr.name === 'voting') renderVoting(scene, state)
    else if (scr.name === 'runami') renderRunAmi(scene, state)
    else if (scr.name === 'loveisblind') renderLoveIsBlind(scene, state)
    else if (scr.name === 'gda') renderGda(scene, state)
    else if (scr.name === 'bulletin') renderBulletin(scene, state, scr)
    else if (scr.name === 'citynews') renderCityNews(scene)
    else if (scr.name === 'libvenue') renderLibVenue(scene, state)
    else if (scr.name === 'libdebate') renderLibDebate(scene, state)
    else if (scr.name === 'libbattle') renderLibBattle(scene, state)
    else renderWorld(scene, state)
    if (isNav) {
      scene.classList.remove('scene-out')
      scene.classList.add('scene-in')
      setTimeout(() => scene.classList.remove('scene-in'), 420)
    }
  }

  if (isNav) {
    // Zoom from wherever the player tapped (a ward, a building) rather than
    // always the screen center — makes the transition read as "diving into
    // that spot" instead of a generic fade.
    const r = scene.getBoundingClientRect()
    scene.style.transformOrigin = scr.origin
      ? `${scr.origin.x - r.left}px ${scr.origin.y - r.top}px`
      : '50% 50%'
    scene.classList.add('scene-out')
    setTimeout(paint, 150)
  } else {
    paint()
  }
}

// state.levelUp is only ever present on the one response that just crossed
// a level (see leveling.ts's applyLevelUpIfNeeded — a completion-latch
// against rc_players.last_level, so it goes back to null on the next real
// fetch). Guarded the same way screen-district.js guards a restoration
// replay: local optimistic setState() calls elsewhere in the app spread the
// current state, which could otherwise carry a stale levelUp along for the
// ride and replay the celebration on an unrelated action.
let celebratedLevel = null
let shownModeReview = null
const celebratedEraCards = new Set()
const celebratedCollection = new Set()
let promptedLapse = null

/** "X is restored! Tap to see it" — a toast that opens the district page,
 *  where the restore moment plays. */
function restoredNotice(d) {
  const t = el('button', 'toast toast-action restored-notice', `✨ ${esc(districtDisplayName(d))} is restored! <b>Tap to see it</b>`)
  t.type = 'button'
  t.setAttribute('role', 'status')
  t.onclick = () => { t.remove(); hideOverlay(); goDistrict(d.wardId, d.id) }
  document.body.appendChild(t)
  setTimeout(() => t.remove(), 12000)
}

// IS LOVE BLIND? Team GC on the bell (lib-team-unread.js): the event view
// the app already loads carries the count; the side's doorbell keeps it
// current. A count change repaints only the HUD.
onLibChange((v) => syncLibTeamUnread(v, libViewStartedAt()))
onLibTeamUnread(() => { const s = getState(); if (s?.joined) renderHud($('hud'), s) })
let libBellPrimed = false

subscribe((state) => {
  if (!state || !state.joined) return
  // Once per app open, wherever it opens (the City loads it anyway): so the
  // bell and its doorbell know this agent's side. Not repeated per refresh.
  // Archived (love-is-blind-archive.js): no event load on start at all.
  if (!libBellPrimed && !LIB_ARCHIVED) { libBellPrimed = true; loadLib().catch(() => {}) }
  if (!engagementStarted) {
    engagementStarted = true
    const scr = getScreen()
    trackEngagement('app_opened', { screen: scr.name, districtId: scr.districtId || undefined })
    trackScreen(scr)
  }
  window.__rcState = state
  // A district just restored: keep its moment until the district page plays
  // it (restore-pending.js). Saved before renderScreen so a player already on
  // that page sees it play right away.
  const restoredNow = takeRestorationDue(state)
  if (restoredNow) savePendingRestore(getAgentNo(), restoredNow, state.bomb?.charge)
  show('game')
  renderHud($('hud'), state)
  refreshCompactHud()
  renderTabbar($('tabbar'), state)
  renderScreen(state)
  // After the first paint, never before it: the Moon dot's one background
  // check (moon-review-dot.js). Repeat calls are no-ops for the same agent.
  startMoonReviewCheck(() => {
    const now = getState()
    if (now?.joined) renderTabbar($('tabbar'), now)
  })
  // The restore moment plays on the district page itself. Already there: a
  // level-up from the same refresh (the +25 XP often does it) waits until the
  // sequence has played instead of covering it. Anywhere else: a notice that
  // takes them to the page.
  const scr = getScreen()
  const onRestoredPage = !!restoredNow && scr.name === 'district' && scr.districtId === restoredNow.id
  if (restoredNow && !onRestoredPage) restoredNotice(restoredNow)
  if (state.levelUp && state.levelUp.level !== celebratedLevel) {
    celebratedLevel = state.levelUp.level
    if (onRestoredPage) setTimeout(() => playLevelUp(state), 5200)
    else playLevelUp(state)
  }
  if (state.modeReview) {
    const reviewKey = `${state.modeReview.mode}:${state.modeReview.highVolumeDays}`
    if (reviewKey !== shownModeReview) {
      shownModeReview = reviewKey
      playModeReview(state)
    }
  }
  // IS LOVE BLIND? "Closer to You" (Dec 3 05:30-14:30 IST): the letter goes
  // first, ahead of the social identity notice and the Team GC
  // announcement; when it takes the overlay the other popups wait for the
  // next refresh (90 s), so nothing stacks and none gets in front of it.
  // Archived: the thank-you letter (once) takes the place of the event popups.
  if (!(LIB_ARCHIVED ? checkForLibThanks(state) : checkForLibLetter(state))) {
    // Still learning Home Base: announcements meant for agents who already
    // know the game don't pop up (beginner-rules.js). Some are on the bell.
    const beginner = isBeginner(state)
    if (beginner) settleBeginnerAnnouncements(localStorage, getAgentNo())
    checkForBadgeUnlocks(state)
    if (!beginner) {
      // Signal Sweep missed-day deduction: announced before it starts.
      checkForSweepAnnounce(state)
      checkForExamModeAnnounce(state)
      checkForBirthdayEraPopup(state)
      checkForRunAmiLaunch(state)
    }
    checkForWarUnlock(state)
    if (!beginner) {
      checkForHelpIntro(state)
      checkForCollectionXpIntro(state)
    }
    // Makers only, once: their Creator Tags on the Agent Card.
    checkForCommunityTagsAnnounce(state)
    checkForTagRewards(state)
    // The Bomb warning goes first: missing it can cost the whole agent file.
    checkForBombNudge(state)
    if (!beginner) {
      checkForMamaTeamPopup(state)
      checkForMamaLivePopup(state)
    }
    // Before usernames switch on (and until confirmed): the account notice.
    // Social identity first, then the Team GC announcement (lib-team-gc-popup.js).
    checkForSocialNotice(state, { onClosed: () => { if (!LIB_ARCHIVED) checkForTeamGcAnnounce(getState()) } })
    if (!LIB_ARCHIVED) checkForTeamGcAnnounce(state)
    // Group chats: on the bell for agents who started with the beginner steps.
    if (!gcOnBell(localStorage, getAgentNo())) checkForGcInvite(state)
    if (!LIB_ARCHIVED) checkForLibPopup(state)
  }
  checkForVotingAlerts(state.voting?.alerts)
  // Weekly collection XP just paid (collectible-rewards.ts): one small toast.
  const paidNow = state.collection?.newlyAwarded || []
  const paidKey = paidNow.length ? `${state.collection.weekKey}:${paidNow.map((a) => a.itemId).join(',')}` : ''
  if (paidKey && !celebratedCollection.has(paidKey)) {
    celebratedCollection.add(paidKey)
    const total = paidNow.reduce((s, a) => s + a.xp, 0)
    toast(paidNow.length === 1 ? `+${total} XP · ${paidNow[0].name} (weekly collection)` : `+${total} XP from your collection this week`, 4200)
  }
  for (const eraId of state.agentCharge?.newlyLitEraIds || []) {
    if (celebratedEraCards.has(eraId)) continue
    celebratedEraCards.add(eraId)
    const era = (state.agentCharge?.eraCards || []).find((e) => e.id === eraId)
    toast(era?.isSpecial
      ? birthdayCompleteMessage(era)
      : `${era?.icon || '✨'} ${era?.name || 'Era'} Card activated — ready in City`, era?.isSpecial ? 6000 : 4800)
  }
  // Inherently one-shot, unlike levelUp — the backend deletes the lapsed
  // rc_player_districts row in the same request that reports it, so it
  // can never come back true on a later poll of the same district.
  if (state.expiredDistrict) {
    toast(`⏳ Time ran out on ${districtDisplayName(state.expiredDistrict)} — open it to see what was missing. You can start it again.`, 6000)
  }
  // A lapsed attempt waiting on "extend or reset" — ask once per session
  // wherever the agent happens to be. The same choice stays on the
  // district's own board, so dismissing this loses nothing.
  const lapsedDistrict = state.activeDistrict?.lapsed ? state.activeDistrict : null
  if (lapsedDistrict && promptedLapse !== lapsedDistrict.id) {
    promptedLapse = lapsedDistrict.id
    const sheet = el('div', 'sheet lapse-sheet')
    sheet.appendChild(el('div', 'eyebrow', esc(districtDisplayName(lapsedDistrict))))
    sheet.appendChild(lapseChoice(lapsedDistrict, { onDone: hideOverlay }))
    showOverlay(sheet)
  }
})

onScreenChange((scr) => {
  const state = getState()
  if (!state?.joined) return
  trackScreen(scr)
  // The tab bar reflects which screen is current, so it repaints on
  // navigation too.
  renderHud($('hud'), state)
  refreshCompactHud()
  renderTabbar($('tabbar'), state)
  renderScreen(state)
})

// One invalid_session while the game is open gets a second look before the
// player is signed out (session-guard.js).
let sessionRechecked = false
let sessionRecheck = null

// One game-state load at a time: a poll, a resume and a retry landing
// together share the load already on its way.
let refreshing = null
let refreshCtl = null
let lastLoadedAt = 0
const LOAD_TIMEOUT_MS = 45_000
function refresh() {
  if (refreshing) return refreshing
  // The HUD's Sync is already loading the same state: no second load.
  if (hudSyncing()) return Promise.resolve()
  refreshing = loadGameState().finally(() => { refreshing = null; refreshCtl = null })
  return refreshing
}

// The loader: after a while, say so and offer Retry (it cancels the slow
// load and starts again straight away).
const LOADER_HINT_MS = 12_000
let loaderHint = null
function armLoaderHint() {
  clearTimeout(loaderHint)
  const box = $('loading-slow')
  if (box) box.hidden = true
  loaderHint = setTimeout(() => { if (!$('loading').hidden && $('loading-slow')) $('loading-slow').hidden = false }, LOADER_HINT_MS)
}
$('loading-retry')?.addEventListener('click', () => {
  $('loading-slow').hidden = true
  clearTimeout(refreshRetry); refreshRetry = null
  retryDelay = 3000
  refreshCtl?.abort()
  ;(refreshing || Promise.resolve()).finally(() => { armLoaderHint(); refresh() })
})
armLoaderHint()

async function loadGameState() {
  const agentNo = getAgentNo()
  // Already on the sign-in screen (the 90 s poll or a resume can land here):
  // leave it alone, so a half-typed sign-in and its notice aren't wiped.
  if (!agentNo) { if ($('auth').hidden) showAuth(); return }
  refreshCtl = typeof AbortController === 'function' ? new AbortController() : null
  const res = await call('getGameState', { agentNo }, { timeoutMs: LOAD_TIMEOUT_MS, signal: refreshCtl?.signal })
  const decision = sessionDecision(res, { gameOpen: !!getState()?.joined, rechecked: sessionRechecked })
  if (decision === 'retry') {
    // A deployment, a short network interruption or a database blip on the
    // session check must not look like logout. Keep a rendered game in place
    // (or its loader on first boot) and retry.
    if (!getState()?.joined) { if ($('loading').hidden) armLoaderHint(); show('loading') }
    retryRefresh()
    return
  }
  if (decision === 'recheck') {
    sessionRechecked = true
    clearTimeout(sessionRecheck)
    sessionRecheck = setTimeout(() => { sessionRecheck = null; refresh() }, SESSION_RECHECK_MS)
    return
  }
  if (decision === 'signout') {
    // The stored session really is no good (this account signed in somewhere
    // else, it expired, or the agent is gone) — drop it so the player gets
    // the sign-in screen instead of a silent dead end, and say why.
    sessionRechecked = false
    clearTimeout(sessionRecheck)
    sessionRecheck = null
    clearSession()
    showAuth(res?.error === 'invalid_session' ? { notice: SIGNED_OUT_ELSEWHERE } : {})
    return
  }
  sessionRechecked = false
  retryDelay = 3000
  lastLoadedAt = Date.now()
  clearTimeout(loaderHint)
  if (refreshRetry) {
    clearTimeout(refreshRetry)
    refreshRetry = null
  }
  if (!res.joined) {
    show('onboarding')
    renderOnboarding($('onboarding'), res, agentNo, () => {
      const joined = getState()
      if (joined?.joined) { setState(joined); openSharedDistrict(joined) }
      else refresh()
    })
    return
  }
  setState(res)
  openSharedDistrict(res)
}

/** A Quest invite to answer: from the address, this browser, or the
 *  account (opened on another browser or phone). Once per tab session. */
async function openPendingInvite(state) {
  let id = null
  try { id = inviteToOpen({ search: location.search, local: localStorage, session: sessionStorage, accountInvite: state.questInvite }) } catch { id = null }
  if (!id) return false
  const { openQuestInvite } = await import('./quest-invite-sheet.js')
  openQuestInvite(id, {
    onDone: () => {
      try { forgetInvite(localStorage) } catch { /* no storage */ }
      const clean = withoutInvite(location.href)
      if (clean) history.replaceState(history.state, '', clean)
    },
  })
  return true
}

/** A shared Quest link remembered at boot: open its district, once. */
function openSharedDistrict(state) {
  openPendingInvite(state).catch(() => {})
  try {
    const link = takeDistrictLink(state, sessionStorage)
    if (link) {
      goDistrict(link.wardId, link.districtId)
      if (link.focus === 'quest') focusQuestPanel()
    }
  } catch { /* stay on the City */ }
}

refresh()

// Background refresh every 5 minutes while visible. Coming back to the tab
// reloads only if the last load is over 2 minutes old (a quick switch to
// another app and back doesn't reload everything). The HUD's Sync button
// still loads on demand.
const POLL_MS = 300_000
const RESUME_STALE_MS = 120_000
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && getState()?.joined && Date.now() - lastLoadedAt > RESUME_STALE_MS) refresh()
})

setInterval(() => {
  if (!document.hidden && getState()?.joined && Date.now() - lastLoadedAt > POLL_MS - 5_000) refresh()
}, POLL_MS)
