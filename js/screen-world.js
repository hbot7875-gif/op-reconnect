// World screen — the hub.
//
// Reads top to bottom as: any active broadcast (HT has something to say), a
// breach if there is one (drop everything), what I'm restoring right now
// (the one button that matters — the mission dominates, it's the reason
// this screen exists), the ARMY Bomb as a compact status line (real data,
// but it's network status, not the mission), then how the whole city is
// doing and where I can go.
//
// The mission card used to sit after the ARMY Bomb, which by itself was
// most of a screen's height before a player ever reached the thing they
// came here to do. The Bomb still shows real charge/boost data, just
// smaller and lower down the page — see .army-core's ~30%-smaller sizing
// in reconnect.css.
//
// The map is a stack of ward tiles (ward-tiles.js) — each ward a card with a
// mini skyline, one building per district, lit as they restore. The tiles
// carry the name/count/state text themselves, so there is no separate ward
// list: the map IS the list. Home Base itself never gets a tile there — see
// ward-tiles.js's header comment — since it's already this mission card and
// the map's own centre landmark; a third copy was pure repetition.

import { el, esc, showOverlay, hideOverlay, unlockAfter, toast, getState, setState } from './state.js'
import { call } from './api.js'
import { goWorld, goWard, goDistrict, goCandyStar, goGoldenCorner, goSerendipityRoom, goVoting, goGda } from './router.js'
import { districtFraction } from './ui-district.js'
import { districtGoalsLeft, districtPercent } from './district-progress.js'
import { renderWardTiles, glanceStrip, wardDisplayName, districtDisplayName, HOME_BASE_WARD } from './ward-tiles.js'
import { renderCityMap } from './city-map.js'
import { armyBombInnerHtml } from './army-bomb.js'
import { districtIcon } from './landmarks.js'
import { openFinder } from './search.js'
import { openArirangRecelebrate, arirangPartyIsLive, arirangPartyIsComplete, arirangPartyIsCounting, ARIRANG_RECELEBRATE } from './arirang-recelebrate.js'
import { openCityShare, openRedZoneShare } from './share.js'
import { agentChargeSheet, boraMeterSheet } from './agent-charge.js'
import { broadcastCards, legalNoticeCard } from './broadcasts.js'
import { cityFeedCard } from './city-feed.js'
import { raplineTrackerCard } from './rapline-tracker.js'
import { openSuggestions } from './suggestions.js'
import { openMagicShop } from './magic-shop.js'
import { openHelpingZone } from './helping-zone.js'
import { openRunArmy, runArmyIsNew } from './run-army.js'
import { announceNewCover } from './album.js'
import { albumEra } from '../supabase/functions/op-reconnect/lib/album-rules.js'
import { openVmaMission } from './vma.js'
import { votingEventCard } from './voting-view.js'
import { mamaLiveCityCard } from './mama-live-city.js'
import { libCityCard, startLibCityClock, libMapVenue } from './love-is-blind-city.js'
import { LIB_ARCHIVED, libArchiveButton } from './love-is-blind-archive.js'
import { startCityClock } from './voting-city-clock.js'
import { redZoneSheet, defuseResultSheet, defenderCommsSheet, getCommsSeen } from './bomb-sheet.js'
import { paceLine } from './red-zone-details.js'
import { sharePerArmy } from '../supabase/functions/op-reconnect/lib/red-zone-pace.js'
import { tickCountdowns } from './countdown.js'
import { redZonePercent, personalSignalCopy, redZoneHeadline, redZoneGoalCopy,
  unreadCommsCount, unreadBadgeText } from './red-zone-ui.js'
import { bombHealthStatus, lastFedLabel } from './agent-charge-health.js'
import { warmShareArtwork } from './share-scene-image.js'
import { powerEraCards } from './era-card-display.js'
import { eraSymbol } from './era-symbols.js'
import { serendipityRoomArt } from './serendipity-room-scene.js'
import { birthdayPopupCard, birthdayPopupCopy, birthdayPopupSeen, markBirthdayPopupSeen, birthdayGiftContents, specialErasPopup, specialEraSectionHtml, SPECIAL_ERAS_POPUP_ID } from './birthday-era-popup.js'
import { getAgentNo } from './session.js'
import { playlistMakerKnown, isPlaylistMaker, openPlaylistMaker } from './maker-shortcut.js'

export function renderWorld(container, state) {
  container.innerHTML = ''
  const wrap = el('div', 'world-screen')
  const b = state.bomb || { charge: 0, defuse: null, brownout: false }
  announceNewCover(state.album)

  const bc = broadcastCards(state)
  if (bc.children.length) wrap.appendChild(bc)
  // Same card stack, same dismissal convention — see broadcasts.js for why
  // this is not a broadcast row and not a modal.
  const ln = legalNoticeCard(state)
  if (ln.children.length) wrap.appendChild(ln)
  // Red Zone no longer gets its own banner here — it's the existing ARMY
  // Bomb itself (coreBlock, below) that turns compromised/crimson and shows
  // progress. See maybeShowDefuseResult for the one-shot success/failure
  // acknowledgement, which also used to be this card's job.
  // The VMA claim-chest banner no longer sits on top of the City (voting
  // ended in September; it only showed for unclaimed chests). Its way in is
  // unchanged: state.vma still puts the VMA marker on the city map
  // (cityPlan below), which opens the same mission sheet.
  // Voting (MAMA 2026 first): one compact entry card with a live countdown
  // (voting-city-clock.js updates it in place each second). The page itself
  // is its own screen, not a sheet over the City.
  // MAMA 2026 live voting (admin-set Upcoming / Live): the same compact
  // card shape as the voting entry below; it opens Mnet Plus.
  // LOVE IS BLIND? (Dec 3): the featured event card, first on the City.
  // Archived: the card is gone (the archive is in the City ••• menu).
  const libCard = LIB_ARCHIVED ? null : libCityCard()
  if (libCard) { wrap.appendChild(libCard); startLibCityClock() }
  const mamaCard = mamaLiveCityCard(state.mamaLive)
  if (mamaCard) wrap.appendChild(mamaCard)
  if (state.voting) {
    const holder = el('div', '', votingEventCard(state.voting))
    const entry = holder.firstElementChild
    entry.onclick = (e) => goVoting({ x: e.clientX, y: e.clientY })
    wrap.appendChild(entry)
    startCityClock()
  }
  // Rap Line to 1B: informational Spotify totals, high enough to be seen
  // without scrolling past the City map. Not part of any mission or reward.
  wrap.appendChild(raplineTrackerCard())
  const goldenBanner = goldenCornerBanner(state)
  if (goldenBanner) wrap.appendChild(goldenBanner)
  maybeShowDefuseResult(state.bomb?.resolvedDefuse)
  maybeShowGoldenCornerComplete(state.agentCharge?.goldenCorner)

  // One playable command scene instead of a dashboard stack. The map is the
  // world; personal charge, recovery and the current mission sit on its edge
  // as HUD prompts. Ward tiles, status cards and the Era strip were duplicate
  // summaries of information already reachable by tapping the map/Bomb.
  const command = el('section', 'command-scene' + (b.defuse ? ' is-redzone' : ''))
  command.appendChild(cityPlan(state))
  command.appendChild(recoverySignal(state))
  const core = el('div', 'command-core')
  core.appendChild(coreBlock(state))
  command.appendChild(core)
  const mission = opCard(state)
  mission.classList.add('mission-beacon')
  command.appendChild(mission)
  command.appendChild(commandTools(state))
  wrap.appendChild(command)

  // "Other agents are here right now" — right under the map/Bomb scene,
  // high enough that it doesn't need scrolling to notice. command-scene
  // above is an absolutely-positioned overlay layout (map + Bomb dial
  // composited on a background), not normal flow, so this has to sit
  // outside it as a normal sibling rather than another absolute child.
  // See city-feed.js's header comment.
  wrap.appendChild(cityFeedCard(state))

  // On City, ReConnect belongs with the functional flow rather than between
  // the shared HUD and the game world. Move the already-rendered HUD button
  // itself so its visibility decision, live label/badge and click destination
  // remain exactly the ones wired by renderHud(). Other screens keep the HUD
  // placement. Dropping the id after the move prevents a duplicate during the
  // next HUD-first repaint while the old City scene is still mounted.
  const reconnectNotice = document.getElementById('hudReconnectStatus')
  if (reconnectNotice) {
    const statusText = reconnectNotice.querySelector('b')?.textContent?.trim() || 'Open ReConnect'
    const icon = reconnectNotice.querySelector('span')
    if (icon) {
      icon.className = 'city-reconnect-icon'
      icon.setAttribute('aria-hidden', 'true')
      icon.innerHTML = '<svg viewBox="0 0 24 24" focusable="false"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>'
    }
    const unread = reconnectNotice.querySelector('.hud-reconnect-chat-badge')
    if (unread) unread.textContent = unread.textContent.replace('💬', '').trim()
    if (!reconnectNotice.hasAttribute('aria-label')) {
      reconnectNotice.setAttribute('aria-label', `ReConnect. ${statusText}`)
    }
    reconnectNotice.removeAttribute('id')
    reconnectNotice.classList.add('city-reconnect-notice')
    wrap.appendChild(reconnectNotice)
  }

  if (state.sideMissions) wrap.appendChild(sideMissionsPanel(state.sideMissions, state.album))

  // Personal weekly Era Cards are the Bomb's emergency reserve. This is not
  // the community/all-time Era Timeline: every count here belongs to this
  // agent, resets Monday, and a lit card waits here in City until they spend it.
  if (powerEraCards(state.agentCharge?.eraCards).length) wrap.appendChild(weeklyEraCards(state))

  container.appendChild(wrap)
  warmShareArtwork(state)
}

// Two clocks run this loop, and neither one is visible anywhere else in the
// UI — the daily 1× requirement resets at KST midnight (a track streamed at
// 11:59pm KST and again at 12:01am KST is two separate clears), and the
// weekly 20× total resets Monday KST regardless of how the daily streak
// went. Without saying so anywhere, "why did my streak/count just drop to
// zero" reads as a bug instead of the schedule working as designed — this
// panel and its detail sheet now both say it in plain words, plus the
// actual week's date range, instead of leaving it implied by a UI that
// resets silently overnight.
function weekRangeLabel(weekDates) {
  if (!weekDates?.length) return ''
  const fmt = (iso) => {
    const [y, m, d] = String(iso).split('-').map(Number)
    return `${MONTH_SHORT[(m || 1) - 1]} ${d}`
  }
  return `${fmt(weekDates[0])}–${fmt(weekDates[weekDates.length - 1])}`
}
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Signal Sweep's album reward (album-rules.js): each day's sweep also
 *  brings one new BTS album cover until all 15 are collected. Says so where
 *  the player earns it, and names the cover once today's has landed. */
function albumRewardRow(album, total) {
  if (!album || album.complete) return ''
  const era = album.todayGoalEra ? albumEra(album.todayGoalEra) : null
  return `<div class="side-reward-row${era ? ' is-done' : ''}"><span>Album</span><i>${era ? esc(era.name) : `Complete all ${total} today`}</i><b>+1 cover</b></div>`
}

function sideMissionsPanel(mission, album = null) {
  const done = Number(mission.todayDoneCount) || 0
  const total = mission.tracks?.length || 4
  const weekGaps = (mission.tracks || []).filter((t) => !t.weeklyDone).length
  const section = el('section', 'side-missions' + (mission.todayDone ? ' is-cleared' : ''))
  // One headline (title + today's count), one rule line, the four tracks, then
  // a reward footer. The full reset schedule is still here, on the compact
  // reset line's tooltip, rather than as a sentence read on every visit.
  // The weekly target (N×) is already in the rule line, so the footer only
  // says where this week stands.
  const weekNote = mission.weekDone ? 'Secured'
    : weekGaps ? `${weekGaps} of ${total} behind` : 'On track'
  section.innerHTML = `
    <div class="side-mission-head">
      <h3>Signal Sweep</h3>
      <span class="side-mission-today${mission.todayDone ? ' is-done' : ''}">${mission.todayDone ? 'Secured today' : `${done}/${total} today`}</span>
    </div>
    <p class="side-mission-rule">Stream each track <b>1×</b> today &middot; <b>${mission.weeklyRequired}×</b> this week</p>
    <div class="side-mission-tracks"></div>
    <div class="side-mission-rewards">
      <div class="side-reward-row${mission.todayDone ? ' is-done' : ''}"><span>Today</span><i>${mission.todayDone ? 'Secured' : `Complete all ${total}`}</i><b>+${mission.xpOnComplete} XP</b></div>
      <div class="side-reward-row${mission.weekDone ? ' is-done' : ''}"><span>This week</span><i>${weekNote}</i><b>+${mission.weeklyXpOnComplete} XP</b></div>
      ${albumRewardRow(album, total)}
    </div>
    <p class="side-mission-reset" title="Daily resets at midnight KST · week resets Monday KST · this week: ${esc(weekRangeLabel(mission.weekDates))}">Resets at midnight KST &middot; week ends Monday</p>`

  const list = section.querySelector('.side-mission-tracks')
  for (const track of mission.tracks || []) {
    const pct = Math.min(100, Math.round((track.weeklyTotal / Math.max(1, track.weeklyRequired)) * 100))
    const row = el('button', 'side-mission-track' + (track.todayDone ? ' is-done' : ''))
    row.type = 'button'
    const todayLabel = track.todayDone ? 'Done today' : 'Not streamed today'
    row.setAttribute('aria-label', `${track.name} by ${track.artist}. ${todayLabel}. ${track.weeklyTotal} of ${track.weeklyRequired} this week.`)
    row.innerHTML = `
      <span class="side-track-check">${track.todayDone ? '✓' : '○'}</span>
      <span class="side-track-copy"><b>${esc(track.name)}</b><i>${esc(track.artist)} &middot; ${esc(todayLabel)}</i></span>
      <span class="side-track-week">${track.weeklyTotal}/${track.weeklyRequired}</span>
      <span class="side-track-bar"><i style="width:${pct}%"></i></span>`
    row.onclick = () => showOverlay(sideMissionSheet(mission, track.id))
    list.appendChild(row)
  }
  return section
}

function sideMissionSheet(mission, selectedId = null) {
  const weekGaps = (mission.tracks || []).filter((t) => !t.weeklyDone).length
  const sheet = el('div', 'sheet side-mission-sheet')
  sheet.append(
    el('div', 'eyebrow', 'SIGNAL SWEEP'),
    el('h3', '', mission.todayDone ? 'BOTZ signal stabilized' : `${mission.todayDoneCount}/${mission.tracks.length} signals recovered`),
  )
  // Same "what's actually required, and when does it clear" question this
  // whole redesign is answering, just spelled out in full sentences for the
  // detail view: two separate requirements (1× today, 20× this week), two
  // separate clocks (midnight KST, Monday KST), and — since "today" alone
  // doesn't say which today — the actual calendar week this progress
  // belongs to.
  sheet.appendChild(el('div', 'side-sheet-status'))
  const statusRow = sheet.querySelector('.side-sheet-status')
  statusRow.innerHTML = `
    <div class="side-sheet-stat"><span>Today</span><b class="${mission.todayDone ? 'ok' : 'warn'}">${mission.todayDone ? 'SECURED' : 'PENDING'}</b></div>
    <div class="side-sheet-stat"><span>This week</span><b class="${mission.weekDone ? 'ok' : 'warn'}">${mission.weekDone ? 'CLEAR' : `${weekGaps} GAP${weekGaps === 1 ? '' : 'S'}`}</b></div>`
  sheet.appendChild(el('p', 'muted', `Each track needs 1+ stream today <b>and</b> ${mission.weeklyRequired}+ this week — separate requirements, separate clocks. Daily resets at midnight KST; the week (${weekRangeLabel(mission.weekDates)}) resets Monday KST regardless of today's progress.`))
  const days = ['M', 'T', 'W', 'T', 'F', 'S', 'S']
  for (const track of mission.tracks || []) {
    const row = el('div', 'side-sheet-track' + (track.id === selectedId ? ' is-selected' : ''))
    const todayLabel = track.todayDone ? `✓ Done today (${track.todayCount}×)` : 'Not streamed today yet'
    row.innerHTML = `
      <div class="side-sheet-title"><b>${esc(track.name)}</b><span>${track.weeklyTotal}/${track.weeklyRequired} this week</span></div>
      <div class="side-sheet-today ${track.todayDone ? 'ok' : 'warn'}">${esc(todayLabel)}</div>
      <div class="side-sheet-days">${(track.days || []).map((day, index) => `
        <span class="${day.future ? 'future' : day.done ? 'done' : 'miss'}"><i>${days[index]}</i><b>${day.future ? '·' : day.count}</b></span>`).join('')}</div>`
    sheet.appendChild(row)
  }
  sheet.appendChild(el('div', 'dim', mission.todayDone
    ? `Daily clear complete · +${mission.xpOnComplete} XP awarded once`
    : `Finish all four before midnight KST · +${mission.xpOnComplete} XP`))
  sheet.appendChild(el('div', 'dim', mission.weekDone
    ? `Weekly clear complete · +${mission.weeklyXpOnComplete} XP awarded once`
    : `Hit ${mission.weeklyRequired}× on all four before Monday · +${mission.weeklyXpOnComplete} XP`))
  const close = el('button', 'btn btn-ghost', 'Close')
  close.onclick = hideOverlay
  sheet.appendChild(close)
  return sheet
}

const ERA_CARD_DISPLAY_NAMES = {
  hyyh: 'HYYH',
  ly: 'Love Yourself',
  anthology: 'The Anthology',
}

function weeklyEraCards(state) {
  const charge = state.agentCharge || {}
  const newly = new Set(charge.newlyLitEraIds || [])
  const cards = powerEraCards(charge.eraCards)
  const ready = cards.filter((e) => e.status === 'lit').length
  const wrap = el('section', 'era-strip command-era-strip')
  wrap.innerHTML = `
    <div class="era-strip-head">
      <span class="era-strip-label">Era Cards</span>
      <span class="era-ready-count">${ready} ready${cards.some((e) => e.daily && e.status === 'lit') ? '' : ' · +10h each'}</span>
    </div>`
  // A wrapping grid, not a carousel: every card is visible at once. Each
  // card carries only its name and its state.
  const row = el('div', 'era-row')
  for (const e of cards) {
    const chip = el('button', `era-chip era-${e.status}${newly.has(e.id) ? ' just-lit' : ''}`)
    chip.type = 'button'
    const status = e.daily ? (e.status === 'used' ? 'Used today ✓' : e.status === 'lit' ? 'Ready · use today' : `${e.done}/${e.total} today`)
      : e.status === 'lit' ? 'Ready · +10h'
      : e.status === 'used' ? 'Used this week'
      : e.status === 'keepsake' ? 'Collected · 09.01'
      : `${e.done}/${e.total} · ${e.remaining} left`
    chip.setAttribute('aria-label', `${e.name}. ${status}.`)
    chip.innerHTML = `
      <span class="era-sym">${eraSymbol(e.id)}</span>
      <span class="era-name">${esc(ERA_CARD_DISPLAY_NAMES[e.id] || e.name)}</span>
      <span class="era-count">${status}</span>
      ${newly.has(e.id) ? '<i>Activated</i>' : ''}
    `
    chip.onclick = () => e.status === 'lit'
      ? showOverlay(agentChargeSheet(e.id))
      : showOverlay(eraTracksSheet(e, true))
    row.appendChild(chip)
  }
  wrap.appendChild(row)
  return wrap
}

function recoverySignal(state) {
  const wards = state.map?.wards || []
  const total = wards.reduce((sum, w) => sum + (w.totalCount || 0), 0)
  const done = wards.reduce((sum, w) => sum + (w.restoredCount || 0), 0)
  const pct = total ? Math.round((done / total) * 100) : 0
  const wrap = el('div', 'recovery-signal')
  const row = el('div', 'recovery-row', `
    <span class="recovery-orbit" style="--recovery:${pct * 3.6}deg"><b>${pct}%</b></span>
    <span class="recovery-copy"><b>City recovery</b><i>${done}/${total} online</i></span>
  `)
  wrap.appendChild(row)
  // Real agents currently on the app, not districts — deliberately worded
  // "active now" rather than reusing "online" (the span just above means
  // "this district's power is back on," a completely different thing).
  // Genuine presence (feed.ts's markOnline/getOnlineNow), not a proxy —
  // this is what actually answers "is anyone else here right now."
  //
  // Codenames only, on purpose: City is a lightweight "other agents are
  // around" signal, not a locator. Where each agent actually is now lives on
  // the district screen instead (screen-district.js's agents-here row) —
  // the one place that information is actually useful, right where you'd
  // act on it.
  const n = state.onlineNow?.count || 0
  if (n > 0) {
    const codenames = state.onlineNow.codenames || (state.onlineNow.agents || []).map((a) => a.codename)
    const shownCount = Math.min(2, codenames.length, n)
    const shown = codenames.slice(0, shownCount).map((name) => esc(name)).join(' · ')
    const more = n > shownCount ? n - shownCount : 0
    const line = el('div', 'active-now', `
      <i class="active-now-dot" aria-hidden="true"></i>
      <span class="active-now-status">${n} agent${n === 1 ? '' : 's'} active now</span>
      ${shown ? `<span class="active-now-names">${shown}</span>` : ''}
      ${more ? `<span class="active-now-more">· +${more}</span>` : ''}
    `)
    wrap.appendChild(line)
  }
  return wrap
}

function commandTools(state) {
  const button = el('button', 'command-tools', '•••')
  button.type = 'button'
  button.setAttribute('aria-label', 'City tools')
  button.onclick = () => {
    const sheet = el('div', 'sheet command-tool-sheet')
    sheet.append(el('div', 'eyebrow', 'CITY TOOLS'), el('h3', '', 'What do you need?'))
    const share = el('button', 'btn btn-ghost', '📤 Share ARMY Bomb')
    share.onclick = () => showOverlay(openCityShare())
    const find = el('button', 'btn btn-ghost', '🔍 Find an agent or district')
    find.onclick = () => { hideOverlay(); openFinder(state) }
    // Moved off the map (city-map.js's toolMarker cluster is now Candy Star
    // + Magic Shop only, two real places — a feedback form was never a
    // place). Still one tap away, just not competing for map real estate.
    const suggest = el('button', 'btn btn-ghost', '💡 Suggestions')
    suggest.onclick = () => { hideOverlay(); openSuggestions() }
    // The RE:CELEBRATE archive after its venue left the map (see cityPlan):
    // final result, Tonight's Streams, the After Party record and any
    // unopened return gifts. Only once the event is genuinely complete.
    const archive = arirangPartyIsComplete() ? el('button', 'btn btn-ghost', '✦ RE:CELEBRATE archive') : null
    if (archive) archive.onclick = () => { hideOverlay(); openArirangRecelebrate() }
    const close = el('button', 'btn btn-ghost', 'Close')
    close.onclick = hideOverlay
    // IS LOVE BLIND? (Dec 3), archived: venue, result, debate rounds, Team GCs.
    const libArchive = LIB_ARCHIVED ? libArchiveButton(hideOverlay) : null
    sheet.append(share, find, suggest, ...(archive ? [archive] : []), ...(libArchive ? [libArchive] : []), close)
    showOverlay(sheet)
  }
  return button
}

/* ── The map ────────────────────────────────────────────────────────────
   Ward skyline tiles — see ward-tiles.js. */

function mapHead(state) {
  const wrap = el('div')
  const row = el('div', 'map-head')
  row.appendChild(el('span', 'world-eyebrow', 'City map'))
  const tools = el('span', 'map-tools')
  const share = el('button', 'find-btn', '📤 Share')
  share.onclick = () => showOverlay(openCityShare())
  const find = el('button', 'find-btn', '🔍 Find')
  find.onclick = () => openFinder(state)
  tools.append(share, find)
  row.appendChild(tools)
  wrap.appendChild(row)
  // Persistent, not a one-time tip — a stranger's first instinct is to tap
  // the ARMY Bomb (it's the biggest, brightest thing on screen), not this
  // map. Saying outright that the map is the way in beats hoping the visual
  // pulse on the available ward (below) gets noticed on its own. "Tap a
  // ward" is actively wrong early on, when every ward but Home Base is
  // sealed — name the one thing that's actually open instead.
  wrap.appendChild(el('div', 'map-hint', mapHint(state)))
  return wrap
}

function mapHint(state) {
  const home = (state.map?.wards || []).find((w) => w.id === HOME_BASE_WARD)
  return home && home.status !== 'restored'
    ? 'Home Base is open — tap the center to begin.'
    : 'Tap a ward to enter the city.'
}
/* The whole world, on the home screen — the entire valley at once, one block
   per district, each lighting as that district comes back. city-map.js has
   drawn this for a long time but nothing ever mounted it; the World screen
   showed only the ward tiles below, so you could see a ward's skyline but
   never the city those wards add up to. Tapping a ward opens it, same as its
   tile. The tiles stay: this answers "how much of the world is back", the
   tiles answer "what do I do next". */
// See cityPlan's RE:CELEBRATE note — flip to true to show the venue on the map again.
const RECELEBRATE_ON_MAP = false

/** The Helping Zone's state on the map, in the order that matters to the
 *  person looking at it: your own job first, then someone else's call for
 *  one. A quiet Zone still shows — it's a permanent place, not a
 *  notification — it just doesn't ask for attention. */
function backupMapOpts(state) {
  const helping = !!state.player?.backupHelping
  const wanted = (state.player?.backupHelp?.open || 0) > 0
  return {
    onBackup: (origin) => openHelpingZone(origin),
    backupState: helping ? 'helping' : wanted ? 'wanted' : 'quiet',
  }
}

function cityPlan(state) {
  const wards = state.map?.wards || []
  if (!wards.length) return el('div')
  const box = el('div', 'city-plan')
  // The core ring is solo progress, not the shared network Bomb — see
  // renderCityMap's homeFraction doc comment. Live districtFraction while
  // you're actually restoring Home Base; once you've moved on, the ward's
  // own status says whether it ended up finished.
  const activeD = state.activeDistrict
  const homeFraction = activeD?.wardId === HOME_BASE_WARD
    ? districtFraction(activeD)
    : wards.find((w) => w.id === HOME_BASE_WARD)?.status === 'restored' ? 1 : 0
  const golden = state.agentCharge?.goldenCorner
  // The same single birthday-event marker GOLDEN's room used, with the same
  // lifecycle: the server only sends a room view during its event window.
  // While no Golden Corner is live, Jimin's room takes the slot, at the top
  // seam Candy Star normally holds (city-map.js's birthdayAtTop).
  const jiminRoom = golden ? null : state.agentCharge?.serendipityRoom
  const birthdayRoom = golden || jiminRoom
  // Playlist makers' DJ Booth (maker-shortcut.js). The first draw of a tab
  // doesn't know yet; once the check says yes, redraw so the marker appears.
  const dj = playlistMakerKnown()
  if (dj === null) isPlaylistMaker().then((yes) => { if (yes && getState()?.joined) setState({ ...getState() }) })
  const goldenProgress = birthdayRoom
    ? Math.min(1, (Number(birthdayRoom.communityLights) || 0) / Math.max(1, Number(birthdayRoom.target) || 1)) : 0
  box.appendChild(renderCityMap(wards, state.map?.districts || [],
    (w, origin) => goWard(w.id, origin), homeFraction,
    (origin) => goCandyStar(origin),
    () => openMagicShop(),
    state.vma ? () => openVmaMission() : null,
    !!(state.vma?.isPowerHour || state.vma?.isDoubleDay),
    golden ? (origin) => goGoldenCorner(origin)
      : jiminRoom ? (origin) => goSerendipityRoom(origin) : null,
    goldenProgress,
    // ARIRANG RE:CELEBRATE's venue has left the map — the event is over,
    // so the top seam goes back to Candy Star + Magic Shop. Nothing about
    // the event is deleted: partyVenue in city-map.js, the Party page, the
    // After Party gifts, battle ledger, passes and Love Songs all stay, and
    // the archive is still one tap away in the City ••• menu (agents with
    // unopened return gifts still need a way in). The plan is for these to
    // resurface in a "Dear Diary" of past events; until then, pass
    // RECELEBRATE_ON_MAP = true to put the venue back exactly as it was.
    // Always five values, never a conditional spread: the options object
    // after them has a fixed argument slot, and a spread that sometimes
    // contributes nothing would slide it into onParty's place.
    ...(RECELEBRATE_ON_MAP ? [
      () => openArirangRecelebrate(),
      arirangPartyIsLive(),
      ARIRANG_RECELEBRATE.opensAtIso,
      arirangPartyIsComplete(),
      arirangPartyIsCounting(),
    ] : [null, false, null, false, false]),
    { ...backupMapOpts(state), onRunArmy: () => openRunArmy(), runArmyNew: runArmyIsNew(), onGda: (origin) => goGda(origin),
      ...(!LIB_ARCHIVED && libMapVenue() ? { lib: libMapVenue() } : {}),
      ...(dj ? { onDjBooth: () => openPlaylistMaker() } : {}), ...(jiminRoom ? { birthdayIcon: '🌙', birthdayLabel: 'Jimin Day Party', birthdayAtTop: true } : {}),
      // MAMA 2026: on the map exactly while the server sends its summary
      // (recruiting → voting → verification → 48h of final result), then
      // gone by itself. It pulses while the battle recruits or voting runs.
      ...(state.voting ? { voting: { label: 'MAMA 2026', live: state.voting.phase === 'open' || state.voting.phase === 'soon', onOpen: (origin) => goVoting(origin) } } : {}) }))
  return box
}

/** A tiny, temporary entry point for the one-day GOLDEN birthday event —
 *  the .vma-banner card was too big next to the real VMA banner this
 *  screen can already be showing; this is the same compact single-row
 *  pill hud-reconnect-status already uses for "something needs a tap"
 *  status lines. Real light count, not a static "party open" line — hides
 *  once the room is fully lit, same as the room itself has nothing left
 *  to invite anyone into. */
function goldenCornerBanner(state) {
  const corner = state.agentCharge?.goldenCorner
  if (!corner) return null
  const community = Number(corner.communityLights) || 0
  const target = Math.max(1, Number(corner.target) || 1)
  if (community >= target) return null

  const pill = el('button', 'gc-status-pill', `
    <span>🐰 JUNG KOOK DAY</span>
    <b>${community.toLocaleString()} / ${target.toLocaleString()} lights &middot; join the party</b>
    <i>›</i>
  `)
  pill.type = 'button'
  pill.onclick = (e) => goGoldenCorner({ x: e.clientX, y: e.clientY })
  return pill
}

// Exported only so the local design-review preview (_golden_corner_preview.html)
// can render several bands side by side without duplicating this markup —
// not a second entry point into the room, nothing else imports it.
export function goldenRoom(progress, personalComplete) {
  const pct = Math.max(0, Math.min(100, Math.round(progress * 100)))
  const band = pct >= 100 ? 100 : pct >= 90 ? 90 : pct >= 75 ? 75 : pct >= 50 ? 50 : pct >= 25 ? 25 : 0
  const room = el('div', `stage gc-room gc-p${band}${personalComplete ? ' is-personal-complete' : ''}`)
  room.style.setProperty('--gc-light', String(progress))
  // --gc-light stays real/linear (it's what band thresholds and the exact
  // per-object brightness ramps below key off of). --gc-glow is an
  // eased-out version of the SAME number, used only for the whole-room
  // ambient wash/shadow: a real agent spends most of the day sitting
  // between two 25-point checkpoints, not on one, and a linear wash barely
  // moves in the first half of each band — the room read as "stuck" at a
  // live 31% because visually it was still doing its 25% impression.
  // Easing out means the room keeps visibly gaining warmth continuously
  // between checkpoints instead of only jumping at them.
  const glow = 1 - Math.pow(1 - progress, 2)
  room.style.setProperty('--gc-glow', String(glow))
  room.setAttribute('role', 'img')
  room.setAttribute('aria-label', `Golden Corner is ${pct}% lit`)
  room.innerHTML = `
    <div class="gc-props">
      <div class="gc-wall"></div><div class="gc-floor"></div>
      <div class="gc-fairy" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></div>
      <div class="gc-bunting" aria-hidden="true"><i></i><i></i><i></i></div>
      <div class="gc-hbd-sign" aria-hidden="true"><span>Happy Birthday JK</span></div>
      <div class="gc-lamp" aria-hidden="true"></div>
      <div class="gc-shelf" aria-hidden="true"><span class="gc-frame"></span><span class="gc-bunny">🐰</span><span class="gc-date">09·01</span></div>
      <div class="gc-table" aria-hidden="true"></div>
      <div class="gc-cake" aria-hidden="true"><i></i><i></i><i></i><span></span><span></span><span></span></div>
      <div class="gc-mic" aria-hidden="true"></div>
      <div class="gc-turntable" aria-hidden="true"><i></i><span></span></div>
      <div class="gc-shadow"></div>
    </div>
    <div class="stage-overlay gc-stage-overlay">
      <div class="stage-top"><div class="stage-eyebrow">${pct >= 100 ? 'ONLINE' : 'LIGHTING UP'}</div><div class="stage-name">Golden Corner</div></div>
      <div class="stage-bottom"><div class="stage-power"><span class="pw-val">${pct >= 100 ? 'FULLY' : `${pct}%`}</span><span class="pw-lbl">${pct >= 100 ? 'LIT ✦' : 'LIT'}</span></div><div class="stage-meter"><div class="stage-meter-fill" style="width:${pct}%"></div></div></div>
    </div>`
  return room
}

function goldenCornerContent(state) {
  const corner = state.agentCharge?.goldenCorner
  const card = (state.agentCharge?.eraCards || []).find((entry) => entry.id === corner?.eventId)
  const community = Number(corner?.communityLights) || 0
  const target = Math.max(1, Number(corner?.target) || 260)
  const progress = Math.min(1, community / target)
  const personalDone = Math.min(Number(card?.done) || 0, Number(card?.total) || 13)
  const personalTotal = Number(card?.total) || 13
  const personalComplete = personalDone >= personalTotal || card?.status === 'keepsake'

  const sheet = el('div', 'golden-corner-content')
  sheet.append(goldenRoom(progress, personalComplete))
  const copy = el('div', 'gc-copy')
  copy.innerHTML = progress >= 1
    ? `<h3>Happy Jung Kook Day 💜</h3><p>A little room in the City lit up today. ${personalDone ? 'You helped light it.' : ''}</p>`
    : '<h3>Light up Golden Corner together 🐰</h3><p>Complete your GOLDEN Birthday Era Card. Every track adds a little more light.</p>'
  sheet.appendChild(copy)

  // Four numbers, in the order they answer "is this working?": how lit the
  // room is, YOUR OWN share of that (each track can add up to 2 lights now
  // that a second play counts too — see ENCORE_THRESHOLD), how many of us
  // lit it, and what you personally still have left. `agents` counts
  // everyone who has lit at least one track here today — the room is not a
  // district, so there is no live presence feed to say who is standing in
  // it this second. A 2x2 grid rather than 3-across so the new personal
  // number pairs naturally with the community total above it.
  const agents = Math.max(0, Number(corner?.agents) || 0)
  const yourLightUnits = Math.max(0, Number(corner?.yourLightUnits) || 0)
  const progressRow = el('div', 'gc-progress gc-progress-4')
  progressRow.innerHTML = `
    <span><i>OUR LIGHTS</i><b>${community} / ${target}</b></span>
    <span><i>YOUR LIGHTS</i><b>${yourLightUnits}</b></span>
    <span><i>ARMY HERE</i><b>${agents}</b></span>
    <span><i>YOUR CARD</i><b>${personalDone} / ${personalTotal}</b></span>`
  sheet.appendChild(progressRow)
  // "Finished" is the harder number and the one people will ask about, so
  // it rides in the sentence rather than taking its own stat box.
  const completed = Math.max(0, Number(corner?.completed) || 0)
  const lightLine = agents === 0
    ? 'Be the first to light it today.'
    : agents === 1
      ? '1 ARMY has helped light the Corner today'
      : `${agents} ARMY have helped light the Corner today`
  const finishedLine = agents === 0 ? ''
    : completed === 0 ? ' — nobody has completed their card yet.'
    : completed === 1 ? ' · 1 completed their card.'
    : ` · ${completed} completed their card.`
  sheet.appendChild(el('p', 'gc-agents-note', `${lightLine}${finishedLine}`))
  // Encore progress — the same number the reward box below points players
  // toward once they've finished, surfaced here too so it's visible even
  // before their card is done.
  const encoreProgress = card?.encoreProgress
  if (encoreProgress && encoreProgress.done < encoreProgress.total) {
    sheet.appendChild(el('p', 'gc-agents-note gc-encore-note',
      `Encore: ${encoreProgress.done} / ${encoreProgress.total} tracks streamed twice`))
  }

  const communityComplete = progress >= 1
  if (personalComplete) {
    // Encore is a second, quieter badge (stream every track twice over) —
    // most players will never look it up in the Drawer's locked tiles on
    // their own, so the one moment they're told "your card is done" is
    // also the moment to mention there's a reason to keep streaming.
    const encoreEarned = (state.player?.badges || []).some((b) => String(b).split(':', 1)[0] === 'event_jk_golden_encore_2026')
    const reward = el('div', 'gc-reward')
    reward.innerHTML = '<b>YOUR LIGHT IS IN ✨</b><span>Jung Kook Birthday Badge · +10H charge</span>'
      + (encoreEarned ? '' : '<small>Keep streaming — play every GOLDEN track twice for a bonus Encore badge</small>')
    sheet.appendChild(reward)
  }
  // The listening moment used to be a personal-completion reward only.
  // Once the whole City finishes the room together, it plays for everyone
  // standing in it — the city's own surprise, not something you had to
  // have personally earned.
  if (personalComplete || communityComplete) {
    const music = el('section', 'gc-music')
    music.innerHTML = `
      <div><p><b>${personalComplete ? 'NOW PLAYING IN GOLDEN CORNER 🎵' : 'THE CITY LIT IT TOGETHER 🎵'}</b><span>Euphoria</span></p></div>
      <iframe title="Euphoria by Jung Kook on Spotify" src="https://open.spotify.com/embed/track/5YMXGBD6vcYP7IolemyLtK?utm_source=generator&theme=0" width="100%" height="152" frameborder="0" allowfullscreen="" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"></iframe>`
    sheet.appendChild(music)
  } else if (card) {
    sheet.appendChild(el('p', 'gc-record-note', 'Complete your GOLDEN card to unlock the birthday listening moment.'))
    const continueButton = el('button', 'btn btn-primary', 'Continue GOLDEN')
    continueButton.onclick = () => showOverlay(eraTracksSheet(card, true))
    sheet.appendChild(continueButton)
  }

  return sheet
}

export function renderGoldenCorner(container, state) {
  if (!state.agentCharge?.goldenCorner) { goWorld(); return }
  container.innerHTML = ''
  const screen = el('div', 'golden-corner-screen')
  const head = el('div', 'screen-head')
  const back = el('button', 'back-btn', 'City')
  back.onclick = (event) => goWorld({ x: event.clientX, y: event.clientY })
  head.appendChild(back)
  screen.append(head, goldenCornerContent(state))
  container.appendChild(screen)
}

// Exported for local responsive review. The scene is original DOM/CSS art:
// it borrows the song's chance-meeting and tender first-love atmosphere,
// not the official video frames, album cover, or likeness.
export function serendipityRoomScene(progress, personalComplete = false) {
  // Match district restoration's contract: one clamped, continuous fraction
  // drives both the exact meter and the scene's growing light. Thresholds only
  // decide which physical decorations have actually been restored into the
  // room; there is no parallel visual-progress value to drift out of sync.
  const restored = Math.max(0, Math.min(1, Number(progress) || 0))
  const pct = Math.round(restored * 100)
  const band = pct >= 100 ? 100 : pct >= 75 ? 75 : pct >= 50 ? 50 : pct >= 25 ? 25 : 0
  const stateLabel = band >= 100 ? 'HAPPY BIRTHDAY' : band >= 75 ? 'ALMOST READY' : band >= 50 ? 'GETTING READY' : band >= 25 ? 'FIRST LIGHT' : 'QUIET'
  const room = el('div', `stage sr-room sr-p${band}${personalComplete ? ' is-personal-complete' : ''}`)
  room.style.setProperty('--sr-light', String(restored))
  room.setAttribute('role', 'img')
  room.setAttribute('aria-label', `Jimin Birthday Room is ${pct}% ready`)
  room.innerHTML = `
    <div class="sr-props" aria-hidden="true">${serendipityRoomArt(band)}</div>
    <div class="stage-overlay sr-stage-overlay">
      <div class="stage-top"><div class="stage-eyebrow">${stateLabel}</div><div class="stage-name">Jimin Birthday Room</div></div>
      <div class="sr-alignment"><span>${pct}% ready</span><i><b style="width:${pct}%"></b></i></div>
    </div>`
  return room
}

const GIFT_BADGE_NAMES = {
  event_jimin_day_lightkeeper_2026: 'Birthday Lightkeeper',
  event_jimin_birthday_2026: 'Jimin Birthday Badge',
}

// The two separate rewards, said plainly on the room itself: your own card
// pays charge; the shared room pays the gift.
function birthdayRewardPaths(personalComplete, room) {
  const paths = el('div', 'sr-paths')
  paths.innerHTML = `
    <div class="sr-path${personalComplete ? ' is-done' : ''}"><i>YOUR ERA CARD</i><b>${personalComplete ? 'Complete' : 'Stream all 9 tracks'}</b><span>+10H ARMY Bomb charge</span></div>
    <div class="sr-path${room?.complete ? ' is-done' : ''}"><i>SHARED ROOM 100%</i><b>${room?.complete ? 'Restored' : 'Everyone streams together'}</b><span>Jimin Day Gift for everyone who helped</span></div>`
  return paths
}

function giftContentsList(gift, cardComplete) {
  const list = el('ul', 'sr-gift-items')
  for (const item of birthdayGiftContents(gift, cardComplete, GIFT_BADGE_NAMES)) {
    const row = el('li', `sr-gift-item is-${item.kind}`)
    row.innerHTML = `<i aria-hidden="true"></i><span>${esc(item.label)}</span>`
    list.appendChild(row)
  }
  return list
}

function birthdayGiftSheet(gift) {
  const sheet = el('div', 'sheet sr-gift-sheet')
  sheet.append(
    el('div', 'eyebrow', 'JIMIN DAY GIFT'),
    el('h3', '', 'Your birthday gift'),
    el('p', 'muted', 'The room is complete. Thank you for helping restore it.'),
    giftContentsList(gift, !!gift.cardComplete),
  )
  const close = el('button', 'btn btn-ghost', 'Close')
  close.onclick = hideOverlay
  sheet.appendChild(close)
  return sheet
}

function birthdayGiftCard(room, cardComplete) {
  const gift = room?.gift
  if (!gift) return null
  const box = el('section', `sr-gift is-${gift.state}`)
  if (gift.state === 'locked') {
    box.innerHTML = '<b>Jimin Day Gift</b><p>Unlocks for everyone who helped when the room reaches 100%.</p>'
    box.appendChild(giftContentsList(gift, cardComplete))
    return box
  }
  if (gift.state === 'ineligible') {
    box.innerHTML = '<b>Jimin Day Gift</b><p>The room is complete. Gifts went to everyone who added light.</p>'
    return box
  }
  if (gift.state === 'claimed') {
    box.innerHTML = '<b>Jimin Day Gift · opened</b>'
    box.appendChild(giftContentsList(gift, !!gift.cardComplete))
    return box
  }
  box.innerHTML = '<b>Jimin Day Gift</b><p>The room is complete. Your birthday gift is ready.</p>'
  box.appendChild(giftContentsList(gift, cardComplete))
  const open = el('button', 'btn btn-primary', 'Open gift')
  open.onclick = async () => {
    open.disabled = true
    const res = await call('claimBirthdayGift', { agentNo: getAgentNo() })
    if (!res.success) {
      toast(res.error === 'gift_locked' ? 'The room is not complete yet' : "Couldn't open the gift — try again")
      open.disabled = false
      return
    }
    showOverlay(birthdayGiftSheet(res.gift))
    // Pull fresh state so the badges reveal and the wallet updates.
    const next = await call('getGameState', { agentNo: getAgentNo() })
    if (next?.success && next.joined) setState(next)
    else {
      const now = getState()
      const ac = now?.agentCharge
      if (ac?.serendipityRoom) setState({ ...now, agentCharge: { ...ac, serendipityRoom: { ...ac.serendipityRoom, gift: res.gift } } })
    }
  }
  box.appendChild(open)
  return box
}

export function serendipityRoomContent(state) {
  const room = state.agentCharge?.serendipityRoom
  const card = (state.agentCharge?.eraCards || []).find((entry) => entry.id === room?.eventId)
  const community = Math.max(0, Number(room?.communityLights) || 0)
  const target = Math.max(1, Number(room?.target) || 1013)
  // A recorded completion never reads below 100%.
  const progress = room?.complete ? 1 : Math.min(1, community / target)
  const personalDone = Math.min(Number(card?.done) || 0, Number(card?.total) || 9)
  const personalTotal = Number(card?.total) || 9
  const personalComplete = personalDone >= personalTotal || card?.status === 'keepsake'
  const communityComplete = progress >= 1

  const sheet = el('div', 'serendipity-room-content')
  sheet.appendChild(serendipityRoomScene(progress, personalComplete))
  const copy = el('div', 'sr-copy')
  const roomMessage = communityComplete ? 'Happy birthday, Jimin.' : progress >= .75 ? 'Almost ready for Jimin.' : progress >= .5 ? 'Halfway there.' : 'The room is getting ready.'
  copy.innerHTML = `<h3>${roomMessage}</h3><p>Everyone's qualifying Jimin Birthday Era Card streams restore this room together.</p>`
  sheet.appendChild(copy)
  sheet.appendChild(birthdayRewardPaths(personalComplete, room))

  const agents = Math.max(0, Number(room?.agents) || 0)
  const completed = Math.max(0, Number(room?.completed) || 0)
  const yourLightUnits = Math.max(0, Number(room?.yourLightUnits) || 0)
  const progressRow = el('div', 'sr-progress')
  progressRow.innerHTML = `
    <span><i>OUR LIGHTS</i><b>${community} / ${target}</b></span>
    <span><i>YOUR LIGHTS</i><b>${yourLightUnits}</b></span>
    <span><i>ARMY HERE</i><b>${agents}</b></span>
    <span><i>YOUR CARD</i><b>${personalDone} / ${personalTotal}</b></span>`
  sheet.appendChild(progressRow)
  const people = agents === 0 ? 'Be the first to bring light into the room.'
    : `${agents} ${agents === 1 ? 'ARMY has' : 'ARMY have'} helped · ${completed} completed ${completed === 1 ? 'their card' : 'their cards'}.`
  sheet.appendChild(el('p', 'sr-agents-note', people))

  const giftCard = birthdayGiftCard(room, personalComplete)
  if (giftCard) sheet.appendChild(giftCard)
  if (!personalComplete && card && room?.live) {
    const continueButton = el('button', 'btn btn-primary', 'Continue Era Card')
    continueButton.onclick = () => showOverlay(eraTracksSheet(card, true))
    sheet.appendChild(continueButton)
  }
  // Listening Moment: a celebration only, opened by the shared room reaching
  // 100% and nothing else. It reads no reward state and grants nothing — the
  // Era Card, +10H, the gift, both badges, Wing and Charge Cell are all
  // decided elsewhere. Sits after the gift so it stays secondary.
  if (communityComplete) {
    const music = el('section', 'sr-music')
    music.innerHTML = `
      <div><p><b>THE CITY FOUND IT TOGETHER</b><span>Serendipity (Full Length Edition)</span></p></div>
      <iframe title="Serendipity (Full Length Edition) by BTS on Spotify" src="https://open.spotify.com/embed/track/5cQB9fbuQCz4muQUFkv3rR?utm_source=generator&theme=0" width="100%" height="152" frameborder="0" allowfullscreen="" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"></iframe>`
    sheet.appendChild(music)
  }
  return sheet
}

export function renderSerendipityRoom(container, state) {
  if (!state.agentCharge?.serendipityRoom) { goWorld(); return }
  container.innerHTML = ''
  const screen = el('div', 'serendipity-room-screen')
  const head = el('div', 'screen-head')
  const back = el('button', 'back-btn', 'City')
  back.onclick = (event) => goWorld({ x: event.clientX, y: event.clientY })
  head.appendChild(back)
  screen.append(head, serendipityRoomContent(state))
  container.appendChild(screen)
}

function mapField(state) {
  const wards = state.map?.wards || []
  if (!wards.length) return el('div')
  return renderWardTiles(wards, state.map?.districts || [],
    (w, origin) => goWard(w.id, origin),
    (d, w) => showOverlay(peekSheet(d, w, state)))
}

/* ── Peeking at one building ────────────────────────────────────────────
   Every building in a ward's skyline is a real district, so tapping one
   should tell you whose it is and let you go there — the skyline stops
   being a picture of the data and becomes the data. */

const PEEK_STATE = {
  restored: 'Restored', active: 'Restoring', available: 'Offline',
  locked: 'Sealed', centerpiece_dark: 'Dormant', centerpiece_lit: 'Awake',
}

function peekSheet(d, ward, state) {
  const live = state.activeDistrict?.id === d.id ? state.activeDistrict : null
  const pct = d.status === 'restored' || d.status === 'centerpiece_lit' ? 100
    : d.status === 'active' ? districtPercent(live)
    : 0

  const sheet = el('div', 'sheet peek')
  sheet.appendChild(el('div', 'peek-head', `
    <span class="peek-icon">${districtIcon(d.name)}</span>
    <span class="peek-id">
      <span class="peek-name">${esc(districtDisplayName(d))}</span>
      <span class="peek-ward">${esc(wardDisplayName(ward))} &middot; ${PEEK_STATE[d.status] || ''}</span>
    </span>
  `))

  if (d.echoOf) {
    sheet.appendChild(el('div', 'peek-guardian', `<span>👤 Guardian</span><b>${esc(d.echoOf)}</b>`))
  }

  if (d.status !== 'locked' && d.status !== 'centerpiece_dark') {
    sheet.appendChild(el('div', 'goal-line', `
      <div class="pbar" style="flex:1" role="progressbar" aria-label="${esc(districtDisplayName(d))} restoration progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><div class="pfill${pct === 100 ? ' done' : ''}" style="width:${pct}%"></div></div>
      <span class="count">${pct}%</span>`))
  }

  if (d.status === 'centerpiece_dark') {
    sheet.appendChild(el('div', 'dim', 'Nobody keeps this one. It stays dark until every district around it is back.'))
  } else if (d.status === 'locked') {
    const gate = unlockAfter(state.map?.wards || [], d.wardId)
    sheet.appendChild(el('div', 'dim', gate
      ? `🔒 Sealed until ${esc(wardDisplayName(gate))} is whole.`
      : '🔒 Opens later in the operation.'))
  }

  const open = el('button', 'btn btn-primary', 'Open district')
  open.onclick = (e) => { hideOverlay(); goDistrict(ward.id, d.id, { x: e.clientX, y: e.clientY }) }
  sheet.appendChild(open)

  const close = el('button', 'btn btn-ghost', 'Close')
  close.onclick = hideOverlay
  sheet.appendChild(close)
  return sheet
}

/* ── The ARMY Bomb ──────────────────────────────────────────────────────── */

// The World screen re-renders on every poll (main.js, every 90s + tab focus)
// — the power-on entrance and the count-up should only ever play the first
// time an agent sees the bomb this session, not replay on every refresh,
// which would read as glitchy rather than as an entrance.
let bombIntroPlayed = false
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

export function coreBlock(state, shareOnly = false) {
  const charge = state.agentCharge || { hoursRemaining: 0, isDark: false }
  const cells = Number(state.player?.chargeCells) || 0
  const hours = Math.max(0, Number(charge.hoursRemaining) || 0)
  const neverFed = !charge.isDark && hours <= 0
  const defuse = state.bomb?.defuse || null
  const firstReveal = !shareOnly && !bombIntroPlayed
  if(!shareOnly)bombIntroPlayed = true

  const zone = el('div', 'core-block' + (defuse ? ' is-redzone' : ''))

  // Personal charge is a completely different number from Red Zone
  // progress — while an event is active the Bomb's main dial tells the
  // city's story, so charge moves to a small secondary line underneath
  // instead of disappearing. See btn.onclick below for the corresponding
  // tap-target swap.
  const chargeFrac = Math.max(0, Math.min(1, hours / 48))
  // Same 48-hour visual ceiling as the full Personal Charge sheet: one Cell
  // visibly helps without making a 2-hour feed look completely full.
  const mainFrac = defuse ? Math.max(0, Math.min(1, defuse.progress / Math.max(1, defuse.target))) : chargeFrac

  // Red Zone leads with what happened and what to do about it, in that
  // order: headline, then the instruction generated from this event's own
  // target, then the clock. The lore eyebrow ("SIGNAL BREACH") is gone on
  // purpose — it said the same thing as the headline in words a new player
  // has to translate first.
  const band = defuse ? redZoneBandOf(defuse) : null
  const head = defuse ? redZoneHeadline(band) : null
  const goal = defuse ? redZoneGoalCopy(defuse, band) : null
  if (!defuse) zone.appendChild(el('div', 'core-eyebrow', 'Your lifeline'))
  zone.appendChild(el('div', 'core-title', defuse ? head.title : 'ARMY Bomb'))
  if (defuse) {
    zone.appendChild(el('div', 'core-goal', `Stream ${esc(goal.name)} to protect the ARMY Bomb.`))
    const untilIso = defuse.activeUntil || defuse.endsAt
    zone.appendChild(el('div', 'core-timer', `<b data-deadline="${esc(untilIso)}">--:--:--</b><i>left</i>`))
  }

  const btn = el('button', 'army-core'
    + (defuse ? ` is-attack is-band-${redZoneBandOf(defuse)}` : (charge.isDark || neverFed ? ' is-brownout' : ''))
    + (firstReveal && !reducedMotion() ? ' core-intro' : ''))
  btn.setAttribute('aria-label', defuse
    ? `The City is under attack. The ARMY Bomb is ${redZonePercent(defuse.progress, defuse.target)} percent defused. ${goal.instruction}. Tap for details.`
    : charge.isDark
      ? 'Your ARMY Bomb is dark. Tap to feed it.'
      : neverFed ? 'Your ARMY Bomb is empty. Tap to charge it.'
      : `Your ARMY Bomb has ${Math.round(hours)} hours remaining. Tap to feed it.`)
  // The Bomb's markup is shared with the RE:CELEBRATE Watch venue — see
  // army-bomb.js — so the Bomb charged here is the one brought to the party.
  btn.innerHTML = armyBombInnerHtml({ chargeFrac, defuse: !!defuse })
  btn.style.setProperty('--charge', (defuse ? 0 : mainFrac).toFixed(3))
  if (defuse) {
    btn.style.setProperty('--rz-restored', mainFrac.toFixed(3))
    btn.style.setProperty('--rz-glow-opacity', (0.08 + (1 - mainFrac) * 0.18).toFixed(3))
  }
  btn.onclick = () => showOverlay(defuse ? redZoneSheet(state) : agentChargeSheet())
  if (charge.feedHealth && !defuse) {
    const stage = el('div', 'core-stage')
    stage.appendChild(btn)
    // neverFed: no charge yet, so lastFedAt is just the join time.
    const health = bombHealthStatus(charge.feedHealth, { neverCharged: neverFed })
    const lastFed = neverFed ? null : lastFedLabel(charge.feedHealth)
    if (health) {
      const healthBtn = el('button', `core-health is-${health.tone}`, `
        <span class="core-health-kicker">Bora meter</span>
        <strong><b aria-hidden="true">${health.icon}</b>${health.label}</strong>
        <i>${health.detail}</i>
        ${lastFed ? `<i class="core-health-fed">${lastFed}</i>` : ''}
      `)
      healthBtn.setAttribute('aria-label', `Bora meter ${health.label}. ${charge.feedHealth.daysLeft} days left before the 14-day ${neverFed ? 'first-charge' : 'feed'} limit.${lastFed ? ` ${lastFed.toLowerCase()}.` : ''} Tap to feed it.`)
      healthBtn.onclick = () => showOverlay(boraMeterSheet(charge.feedHealth, { neverCharged: neverFed }))
      stage.appendChild(healthBtn)
    }
    zone.appendChild(stage)
  } else {
    zone.appendChild(btn)
  }

  if (defuse) {
    const pct = redZonePercent(defuse.progress, defuse.target)
    const read = el('div', 'core-read is-redzone')
    read.innerHTML = `
      <div class="core-pct">${pct}<i>% defused</i></div>
      <div class="core-bar" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, defuse.progress / Math.max(1, defuse.target) * 100)).toFixed(1)}%"></i></div>
      <div class="core-lbl">${esc(goal.progressLine)}</div>
    `
    zone.appendChild(read)
    // Current vs needed pace, one quiet line; the details live in the sheet.
    const pace = paceLine(defuse)
    const paceBtn = el('button', 'core-pace' + (pace.status ? ` is-${pace.status}` : ''),
      `${pace.label ? `<b>${esc(pace.label)}</b>&nbsp;·&nbsp;` : ''}<span>${esc(pace.text)}</span>`)
    if (pace.status === 'behind') zone.classList.add('is-behind')
    paceBtn.type = 'button'
    paceBtn.onclick = () => showOverlay(redZoneSheet(state, { open: 'pace' }))
    zone.appendChild(paceBtn)
    // Community goal, in one line: what's left and what it means if every
    // current defender shares it. The slider lives in the popup (Adjust).
    const share = sharePerArmy(defuse.progress, defuse.target, defuse.defenderAgents)
    if (share.remaining > 0 && Number(defuse.defenderAgents) > 0) {
      const goalShare = el('div', 'core-goalshare', `
        <b>${share.remaining.toLocaleString()} streams left</b>
        <span>If ${share.people.toLocaleString()} ARMY${share.people === 1 ? '' : 's'} help, that's about ${share.each.toLocaleString()} more stream${share.each === 1 ? '' : 's'} each.</span>
      `)
      const adjust = el('button', 'core-goalshare-adj', 'Adjust')
      adjust.type = 'button'
      adjust.setAttribute('aria-label', 'Adjust the community goal estimate')
      adjust.onclick = (e) => { e.stopPropagation(); showOverlay(redZoneSheet(state, { open: 'community' })) }
      goalShare.querySelector('span').append(' ', adjust)
      zone.appendChild(goalShare)
    }
    const signal = personalSignalCopy(defuse.yourStreams, defuse.minimumStreams)
    const support = el('div', 'core-support-row')
    const myRank = defuse.defenderRanking?.yourRank?.rank
    const signalBtn = el('button', 'core-signal' + (signal.qualified ? ' is-qualified' : ''),
      `Your streams: <b>${Number(defuse.yourStreams || 0).toLocaleString()}</b>${myRank ? ` · Rank <b>#${Number(myRank)}</b>` : ''}`)
    signalBtn.type = 'button'
    signalBtn.setAttribute('aria-label', `Your streams ${signal.value}${myRank ? `, rank ${myRank}` : ''}. Tap for your defence details.`)
    signalBtn.onclick = (e) => { e.stopPropagation(); showOverlay(redZoneSheet(state, { open: 'defence' })) }
    support.appendChild(signalBtn)
    zone.appendChild(support)

    // ARMY Comms, on the City screen itself. It used to be two taps in
    // (Bomb → details sheet → Comms), which is where a live channel goes to
    // be missed — the whole point of it is that people can see each other
    // streaming while the event is running. Locked state stays visible
    // rather than hidden: "there's a room here, one stream gets you in" is
    // the more useful message than showing nothing at all.
    // Unread lines since this agent last had the room open. A count rather
    // than a plain dot: "2 new" is a reason to look, an anonymous dot is
    // just decoration. Only for agents who can actually open it.
    const unread = defuse.isDefender
      ? unreadCommsCount(defuse.messageCount, getCommsSeen(defuse.id))
      : 0
    const badge = unreadBadgeText(unread)
    const comms = el('button', 'core-comms' + (defuse.isDefender ? '' : ' is-locked'), '')
    comms.innerHTML = defuse.isDefender
      ? `ARMY Comms &middot; ${(defuse.defenderAgents || 0).toLocaleString()}`
        + (badge ? `<span class="core-comms-badge">${esc(badge)}</span>` : '')
      : '🔒 Stream once to join ARMY Comms'
    if (badge) {
      comms.setAttribute('aria-label',
        `ARMY Comms, ${unread} new message${unread === 1 ? '' : 's'}. ${defuse.defenderAgents || 0} ARMY defenders.`)
    }
    comms.disabled = !defuse.isDefender
    comms.onclick = () => showOverlay(defenderCommsSheet({
      eventId: defuse.id, progress: defuse.progress, target: defuse.target,
      defenderAgents: defuse.defenderAgents, messageCount: defuse.messageCount,
    }))
    zone.appendChild(comms)
    // Sharing brings more ARMYs in: the existing Red Zone share, kept small.
    const backup = el('button', 'core-share-btn', '↗ Call for backup')
    backup.type = 'button'
    backup.onclick = (event) => {
      event.stopPropagation()
      showOverlay(openRedZoneShare(window.__rcState || state))
    }
    zone.appendChild(backup)

    if(!shareOnly)tickCountdowns()
    return zone
  }

  const read = el('div', 'core-read' + (charge.isDark ? ' is-attack' : ''))
  const chargeText = charge.isDark ? 'DARK' : neverFed ? 'EMPTY' : `${Math.round(hours)}H`
  read.innerHTML = `
    <div class="core-pct">${chargeText}</div>
    <div class="core-lbl">${charge.isDark ? 'charge lost &middot; tap to feed'
      : neverFed ? 'tap to start charging' : 'charge remaining &middot; tap to feed'}</div>
  `
  zone.appendChild(read)

  // The same affordance the Red Zone state carries. It matters more here:
  // .core-lbl ("tap to feed") is hidden inside the City scene on every
  // width, so outside a Red Zone the Bomb had NO visible instruction at all
  // — a sphere with no chrome that happens to be the entry point to the
  // whole charge economy.
  zone.appendChild(el('div', 'core-hint', charge.isDark
    ? 'Tap the ARMY Bomb to power it back up'
    : 'Tap the ARMY Bomb to charge it'))

  if ((charge.isDark || hours <= 2) && cells > 0) {
    const low = el('button', 'core-low-cta', 'LOW POWER · FEED 1 CELL → +2 HOURS')
    low.onclick = () => showOverlay(agentChargeSheet())
    zone.appendChild(low)
  }

  const litPorts = chargeFrac > 0 ? Math.max(1, Math.ceil(chargeFrac * 4)) : 0
  const ports = el('div', 'core-ports' + (charge.isDark || neverFed ? ' is-brownout' : ''))
  ports.innerHTML = Array.from({ length: 4 }, (_, i) => `<span class="wp${i < litPorts ? ' lit' : ''}"></span>`).join('')
  zone.appendChild(ports)

  // Charges up from 0 rather than just appearing, same "this is happening
  // live" feeling the count-up rings already sell — but only on the entrance,
  // never on a routine poll where the value usually hasn't moved.
  if (firstReveal && hours > 0 && !reducedMotion()) {
    const numEl = read.querySelector('.core-pct')
    const start = performance.now()
    const dur = 900
    requestAnimationFrame(function frame(now) {
      const t = Math.min(1, (now - start) / dur)
      const eased = 1 - Math.pow(1 - t, 3)
      numEl.textContent = `${Math.round(hours * eased)}H`
      if (t < 1) requestAnimationFrame(frame)
    })
  }
  return zone
}

function redZoneBandOf(defuse) {
  const frac = defuse.target > 0 ? Math.max(0, Math.min(1, defuse.progress / defuse.target)) : 0
  if (frac >= 1) return 'restored'
  if (frac >= 0.9) return 'final-push'
  if (frac >= 0.25) return 'restoring'
  return 'compromised'
}


/** One-shot success/failure acknowledgement. resolvedDefuse never expires
 *  on the server (see bomb.ts's own doc comment) so a slow/offline client
 *  still gets its chance to see the result — this is the client half of
 *  that contract: remember the last event id already shown, in
 *  localStorage (survives a reload, unlike an in-memory flag), and never
 *  show the same one twice. */
const LAST_DEFUSE_RESULT_KEY = 'rc_last_defuse_result_shown'
function maybeShowDefuseResult(resolved) {
  if (!resolved) return
  let lastShown = null
  try { lastShown = localStorage.getItem(LAST_DEFUSE_RESULT_KEY) } catch { /* private mode etc. */ }
  if (lastShown === resolved.id) return
  try { localStorage.setItem(LAST_DEFUSE_RESULT_KEY, resolved.id) } catch { /* best-effort only */ }
  showOverlay(defuseResultSheet(resolved))
}

/** One-shot "the City finished it together" acknowledgement — everyone
 *  gets this, not just agents who personally completed their own card
 *  (that's the separate badge-unlock reveal). Same shape as
 *  maybeShowDefuseResult: keyed by event id in localStorage so it survives
 *  a reload and never repeats, checked every time the World screen renders
 *  so it reaches whoever is around when the community total ticks over,
 *  not just whoever happened to be staring at the Golden Corner screen at
 *  that exact moment. */
const SEEN_GOLDEN_COMPLETE_KEY = 'rc_seen_golden_complete:'
function maybeShowGoldenCornerComplete(corner) {
  if (!corner) return
  const target = Math.max(1, Number(corner.target) || 1)
  if ((Number(corner.communityLights) || 0) < target) return
  const key = SEEN_GOLDEN_COMPLETE_KEY + corner.eventId
  let already = null
  try { already = localStorage.getItem(key) } catch { /* private mode etc. */ }
  if (already) return
  try { localStorage.setItem(key, '1') } catch { /* best-effort only */ }
  const agents = Math.max(0, Number(corner.agents) || 0)
  const sheet = el('div', 'sheet gc-complete-sheet')
  sheet.innerHTML = `
    <div class="eyebrow">✦ GOLDEN CORNER FULLY LIT</div>
    <h3>The City lit it together tonight.</h3>
    <p class="muted">${agents.toLocaleString()} ARMY helped light the Corner. 💜</p>
  `
  const close = el('button', 'btn btn-primary', 'Close')
  close.onclick = hideOverlay
  sheet.appendChild(close)
  showOverlay(sheet)
}

/* ── The conduit ────────────────────────────────────────────────────────
   The bomb isn't decoration sitting above a list — it powers the city, and
   the city feeds it back. A pulse runs down this line into the operations
   map, faster the more personal charge remains. When the Bomb goes dark,
   it stops — the city has visibly lost its power source. */

function coreFeed(state) {
  const charge = state.agentCharge || { hoursRemaining: 0, isDark: false }
  const fraction = Math.max(0, Math.min(1, (Number(charge.hoursRemaining) || 0) / 48))
  const feed = el('div', 'core-feed' + (charge.isDark || fraction <= 0 ? ' is-brownout' : ''))
  feed.setAttribute('aria-hidden', 'true')
  feed.innerHTML = '<i class="cf-line"></i><i class="cf-pulse"></i><i class="cf-pulse d2"></i>'

  // More personal charge moves a stronger signal into the city below.
  const secs = (2.6 - fraction * 1.4).toFixed(2)
  for (const p of feed.querySelectorAll('.cf-pulse')) p.style.animationDuration = `${secs}s`
  return feed
}

/* ── Era Timeline ───────────────────────────────────────────────────────
   How much of the whole discography the NETWORK has collectively streamed,
   era by era — not per-district (districts are just agent names, nothing
   to do with BTS eras) and not per-team (this game doesn't have teams).
   One shared strip everyone sees the same numbers on, same framing as City
   Recovery below it.
   Each chip used to be read-only — a count with nothing to tap. But
   "12/16" doesn't tell you which 4 songs are still missing, and there was
   nowhere in the whole game that named them. Tapping a chip now opens the
   exact album/track list for that era, checkmarked against what the
   network has already crossed the stream threshold on. */

function eraTimelineStrip(timeline) {
  const wrap = el('div', 'era-strip')
  wrap.appendChild(el('div', 'era-strip-label', 'Era Timeline'))
  const row = el('div', 'era-row')
  for (const e of timeline.eras || []) {
    const chip = el('button', 'era-chip' + (e.done >= e.total && e.total > 0 ? ' done' : ''))
    if (e.description) chip.title = e.description
    chip.setAttribute('aria-label', `${e.name} — ${e.done} of ${e.total} streamed. Tap to see which songs.`)
    chip.innerHTML = `
      <span class="era-icon">${e.icon}</span>
      <span class="era-name">${esc(e.name)}</span>
      <span class="era-count">${e.done}/${e.total}</span>
    `
    chip.onclick = () => showOverlay(eraTracksSheet(e))
    row.appendChild(chip)
  }
  wrap.appendChild(row)
  return wrap
}

const LIB_MODE_LABELS = { exam: 'School/Exam', easy: 'Easy', steady: 'Steady', medium: 'Medium', hard: 'Hard' }

function eraTracksSheet(e, personal = false) {
  const sheet = el('div', 'sheet era-tracks')
  sheet.appendChild(el('div', 'eyebrow', `${e.icon} ${esc(e.name)}`))
  if (e.description) sheet.appendChild(el('p', 'muted', esc(e.description)))
  if (e.albums?.length && !e.daily) {
    sheet.appendChild(el('div', 'et-albums', `From: ${esc(e.albums.join(', '))}`))
  }
  sheet.appendChild(el('div', 'goal-line', `
    <div class="pbar" style="flex:1" role="progressbar" aria-label="${esc(e.name)} ${e.daily ? 'streams today' : 'tracks streamed'}" aria-valuemin="0" aria-valuemax="${e.total}" aria-valuenow="${Math.min(e.done, e.total)}"><div class="pfill${e.done >= e.total && e.total > 0 ? ' done' : ''}" style="width:${e.total ? Math.round((e.done / e.total) * 100) : 0}%"></div></div>
    <span class="count">${e.done} / ${e.total} ${e.daily ? 'streams today' : 'streamed'}</span>`))
  if (e.daily) {
    sheet.appendChild(el('div', 'lib-goal', `Your mode: <b>${esc(LIB_MODE_LABELS[e.mode] || 'Easy')}</b> · ${e.total} ${esc(e.name)} streams a day`))
  }
  sheet.appendChild(el('div', 'dim', personal && e.daily
    ? (e.status === 'used'
      ? 'Used today — +20 XP and a full ARMY Bomb charge added. A new goal opens at 00:00 KST.'
      : e.status === 'lit'
      ? 'Goal reached — +20 XP added. Use this card today for a full ARMY Bomb charge. Unused, it expires at 00:00 KST.'
      : `Stream ${esc(e.name)} today to reach your goal: +20 XP right away, then use the card for a full ARMY Bomb charge. Resets at 00:00 KST.`)
    : personal
    ? (e.isSpecial && e.roomGift
      ? (e.status === 'keepsake'
        ? 'Birthday card complete — your +10H charge is secured. Your streams also helped restore the shared room.'
        : 'Stream every track once during Jimin Day to complete your birthday card and add +10H charge. Your streams also restore the shared Jimin Birthday Room.')
      : e.isSpecial
      ? (e.status === 'keepsake'
        ? 'Birthday card complete — your badge and +10H charge are secured.'
        : 'Stream every track once today to complete your birthday card, earn the badge, and add +10H charge.')
      : e.status === 'used'
      ? 'This card has powered your ARMY Bomb and resets Monday.'
      : 'Stream every track once this week to activate this +10h emergency card.')
    : 'Stream a song enough for the whole network to cross its threshold, and it lights up here for everyone.'))

  const list = el('div', 'et-list')
  for (const t of e.tracks || []) {
    const row = el('div', 'et-row' + (t.done ? ' done' : ''))
    row.innerHTML = `<span class="et-mark">${t.done ? '✓' : '○'}</span><span class="et-title">${esc(t.title)}</span>`
    list.appendChild(row)
  }
  sheet.appendChild(list)

  const close = el('button', 'btn btn-ghost', 'Close')
  close.onclick = hideOverlay
  sheet.appendChild(close)
  return sheet
}

/** Once per agent per birthday: a compact invitation to the dated Era Card,
 *  opening the same personal track sheet the City card itself opens. Waits
 *  for a free overlay (next poll) rather than replacing a badge reveal or
 *  any other sheet, same as exam-mode-announce.js. */
export function checkForBirthdayEraPopup(state) {
  const agentNo = getAgentNo()
  if (!agentNo || !state?.joined) return
  if (checkForSpecialErasPopup(state, agentNo)) return
  const card = birthdayPopupCard(state)
  if (!card) return
  let storage
  try { storage = localStorage } catch (_) { return }
  if (birthdayPopupSeen(storage, agentNo, card.id)) return
  const overlay = document.getElementById('overlay')
  if (overlay && !overlay.hidden) return
  markBirthdayPopupSeen(storage, agentNo, card.id)

  const copy = birthdayPopupCopy(card)
  const sheet = el('div', 'sheet')
  sheet.append(
    el('div', 'eyebrow', `${esc(card.icon)} ${esc(card.name)}`),
    el('h3', '', esc(copy.title)),
    el('p', 'muted', esc(copy.body)),
  )
  if (copy.note) sheet.appendChild(el('p', 'dim birthday-popup-note', esc(copy.note)))
  const start = el('button', 'btn btn-primary', esc(copy.action))
  start.onclick = () => showOverlay(eraTracksSheet(card, true))
  const later = el('button', 'btn btn-ghost', 'Not now')
  later.onclick = hideOverlay
  sheet.append(start, later)
  showOverlay(sheet)
}


/** Jin Day + Love Is Blind Special Era: one popup in place of the generic
 *  birthday one (so nobody gets two). Same once-per-agent storage and
 *  free-overlay rules. Returns true while it owns this event. */
function checkForSpecialErasPopup(state, agentNo) {
  const popup = specialErasPopup(state)
  if (!popup) return false
  let storage
  try { storage = localStorage } catch (_) { return true }
  if (birthdayPopupSeen(storage, agentNo, SPECIAL_ERAS_POPUP_ID)) return true
  const overlay = document.getElementById('overlay')
  if (overlay && !overlay.hidden) return true
  markBirthdayPopupSeen(storage, agentNo, SPECIAL_ERAS_POPUP_ID)
  if (popup.jin) markBirthdayPopupSeen(storage, agentNo, popup.jin.id)

  const sheet = el('div', 'sheet special-eras-popup')
  sheet.appendChild(el('h3', 'sep-heading', esc(popup.heading)))
  for (const section of popup.sections) sheet.insertAdjacentHTML('beforeend', specialEraSectionHtml(section))
  const check = el('button', 'btn btn-primary', esc(popup.action))
  check.onclick = () => {
    hideOverlay()
    goWorld()
    setTimeout(() => document.querySelector('.command-era-strip')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 250)
  }
  const later = el('button', 'btn btn-ghost', 'Not now')
  later.onclick = hideOverlay
  sheet.append(check, later)
  showOverlay(sheet)
  return true
}

/* ── The one thing the player is here to do ─────────────────────────────── */

function opCard(state) {
  const wards = state.map?.wards || []
  const districts = state.map?.districts || []
  const active = districts.find((d) => d.status === 'active')
  const card = el('section', 'op-card')

  if (active) {
    const ward = wards.find((w) => w.id === active.wardId)
    const live = state.activeDistrict?.id === active.id ? state.activeDistrict : null
    const pct = live ? districtPercent(live) : 0
    const left = live ? districtGoalsLeft(live) : null

    // Home base's single district carries the same raw name as the ward
    // around it, so the two lines below would render "Relay Zero" twice —
    // on the most prominent card of the first screen after sign-in.
    // districtDisplayName/wardDisplayName both promote it to "Home Base",
    // so drop the "where" line whenever it would only repeat the title back
    // (kept general: any ward whose centrepiece shares its name hits the
    // same thing).
    const name = districtDisplayName(active)

    card.classList.add('is-live')
    card.innerHTML = `
      <div class="op-top"><span class="op-eyebrow">Your active district</span></div>
      <div class="op-name">${esc(name)}</div>
      <div class="op-meter"><div class="op-meter-fill" style="width:${pct}%"></div></div>
      <div class="op-foot">
        <span class="op-status">${left === null ? 'Loading&hellip;'
          : left === 0 ? 'Ready to restore'
          : `${pct}% &middot; ${left} goal${left === 1 ? '' : 's'} left`}</span>
        <button class="op-enter" type="button">${left === 0 ? 'Finish' : 'Enter'} <i>→</i></button>
      </div>
    `
    const go = card.querySelector('.op-enter')
    go.onclick = (e) => goDistrict(active.wardId, active.id, { x: e.clientX, y: e.clientY })
    return card
  }

  const ward = wards.find((w) => w.status === 'active')
    || wards.find((w) => w.status === 'available')
    || wards.find((w) => w.status !== 'locked')

  // Nothing open yet, so this card doubles as the tutorial: it names the
  // exact ward that's pulsing on the map below (see .wt-tile.available /
  // .cm-ward.available in reconnect.css) instead of just saying "pick one".
  card.classList.add('is-spotlight')
  card.innerHTML = `
    <div class="op-top"><span class="op-eyebrow">You're up</span></div>
    <div class="op-name">Pick a district</div>
    <div class="op-note">${ward
      ? `Start here — <b>${esc(wardDisplayName(ward))}</b> is highlighted on the map below. Open it and pick who you're bringing back.`
      : 'All quiet out there. Check back tomorrow.'}</div>
  `
  if (ward) {
    const go = el('button', 'btn btn-primary op-go', `Choose a district in ${wardDisplayName(ward)}`)
    go.onclick = (e) => goWard(ward.id, { x: e.clientX, y: e.clientY })
    card.appendChild(go)
  }
  return card
}

// The bomb's panel lives in bomb-sheet.js — it grew into a real dashboard.
