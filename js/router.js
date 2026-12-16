// Screen router — World (the network, ARMY Bomb + wards) → Ward (zoomed
// neighborhood of districts) → District (mission page). Nothing fancier than
// a tiny state + subscriber list; main.js re-renders the active screen on change.
// `origin` (optional {x,y} in viewport coords, from the click that triggered
// navigation) lets the zoom transition expand from where the player tapped
// instead of always the screen center.

// botz.html is a separate page (its own <a href> nav, not an in-app click),
// so it can't call goResources()/goCandyStar()/etc. directly the way the
// real in-game tab bar does — every one of its bottom-nav links just pointed
// at bare "game.html" with no way to say which screen, so City/Pack/Candy/
// Ranks/Settings all landed on the same default World screen regardless of
// which was tapped. A ?screen= query param read once at boot is what lets
// those links actually mean what their labels say; goWorld/goResources/etc.
// still work exactly as before for every in-app navigation after that.
const DEEP_LINKABLE = new Set(['world', 'resources', 'moon', 'diary', 'settings', 'candystar', 'ranking', 'voting', 'runami', 'loveisblind', 'gda', 'bulletin', 'libvenue', 'libdebate', 'libbattle'])
function initialScreen() {
  const requested = new URLSearchParams(location.search).get('screen')
  return { name: DEEP_LINKABLE.has(requested) ? requested : 'world', wardId: null, districtId: null, origin: null }
}

let screen = initialScreen()
const subs = []

export function getScreen() {
  return screen
}

export function onScreenChange(fn) {
  subs.push(fn)
}

function set(next) {
  screen = next
  for (const fn of subs) fn(screen)
}

export function goWorld(origin = null) {
  set({ name: 'world', wardId: null, districtId: null, origin })
}

export function goResources(origin = null) {
  set({ name: 'resources', wardId: null, districtId: null, origin })
}

export function goDiary(origin = null) {
  set({ name: 'diary', wardId: null, districtId: null, origin })
}

export function goSettings(origin = null) {
  set({ name: 'settings', wardId: null, districtId: null, origin })
}

export function goCandyStar(origin = null) {
  set({ name: 'candystar', wardId: null, districtId: null, origin })
}

export function goGoldenCorner(origin = null) {
  set({ name: 'golden-corner', wardId: null, districtId: null, origin })
}

export function goSerendipityRoom(origin = null) {
  set({ name: 'serendipity-room', wardId: null, districtId: null, origin })
}

// ARIRANG RE:CELEBRATE live Party page (screen-recelebrate.js).
export function goRecelebrate(origin = null) {
  set({ name: 'recelebrate', wardId: null, districtId: null, origin })
}

/** Voting (MAMA 2026 first) — voting.js. Deep-linkable so an announcement
 *  can link straight to it with game.html?screen=voting. */
export function goVoting(origin = null) {
  set({ name: 'voting', wardId: null, districtId: null, origin })
}

// RUN AMI — LAST CARD, the Game Room (screen-run-ami.js). Reached from its
// card on City; deep-linkable as ?screen=runami.
export function goRunAmi(origin = null) {
  set({ name: 'runami', wardId: null, districtId: null, origin })
}

// LOVE IS BLIND? (Dec 3 event) — screen-love-is-blind.js; ?screen=loveisblind.
export function goLoveIsBlind(origin = null) {
  set({ name: 'loveisblind', wardId: null, districtId: null, origin })
}

// LOVE IS BLIND? venue hall — screen-lib-venue.js; ?screen=libvenue. The
// City map venue opens it; its spaces lead into the event page's tabs.
export function goLibVenue(origin = null) {
  set({ name: 'libvenue', wardId: null, districtId: null, origin })
}

// LOVE IS BLIND? Debate Room, full screen — screen-lib-debate.js;
// ?screen=libdebate. Reached from the venue's Debate Area; Back → venue.
export function goLibDebate(origin = null) {
  set({ name: 'libdebate', wardId: null, districtId: null, origin })
}

// LOVE IS BLIND? Streaming Battle — screen-lib-battle.js; ?screen=libbattle.
// Reached from the venue's Streaming Battle space; Back → venue.
export function goLibBattle(origin = null) {
  set({ name: 'libbattle', wardId: null, districtId: null, origin })
}

// ARMY Connect (CHOEAEDOL friend list) — screen-gda.js; ?screen=gda. Its own
// place on the City map, independent of the LOVE IS BLIND? event.
/** City Bulletin (screen-bulletin.js). kind opens that board, postId that
 *  post's thread (from the bell). */
export function goBulletin(origin = null, kind = null, postId = null) {
  set({ name: 'bulletin', wardId: null, districtId: null, origin, bulletinKind: kind, bulletinPost: postId })
}

/** City News, See all (screen-city-news.js). */
export function goCityNews(origin = null) {
  set({ name: 'citynews', wardId: null, districtId: null, origin })
}

export function goGda(origin = null) {
  set({ name: 'gda', wardId: null, districtId: null, origin })
}

export function goRanking(origin = null) {
  set({ name: 'ranking', wardId: null, districtId: null, origin })
}

/** Moon Station. A screen rather than a sheet since 2026-10-09 — it carries
 *  two independent checks and a 25-row sequence, which is more than a modal
 *  should hold. Deep-linkable so botz.html's own tab bar can reach it the
 *  same way its other tabs reach City/Pack/Candy/Ranks/Settings. */
export function goMoon(origin = null) {
  set({ name: 'moon', wardId: null, districtId: null, origin })
}

export function goWard(wardId, origin = null) {
  set({ name: 'ward', wardId, districtId: null, origin })
}

export function goDistrict(wardId, districtId, origin = null) {
  set({ name: 'district', wardId, districtId, origin })
}
