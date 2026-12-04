// LOVE IS BLIND? on the City: a compact featured card at the top (always,
// while the event is on — the way into the venue), and the
// pre-event popup for agents who haven't chosen a side yet.
//
// The popup shows at most once a day (IST) per agent until they choose; a
// chosen side is server state, so an agent who chose on another device is
// never asked again. "Later" keeps the City card as the way back in.
import { esc, toast } from './state.js'
import { getAgentNo } from './session.js'
import { getScreen, goLoveIsBlind, goLibVenue } from './router.js'
import { loadLib, libView, onLibChange, serverNow, pad, team as teamOf, liveCountdown, liveRounds } from './love-is-blind-data.js'
import { getState, setState } from './state.js'
import { openLibVenue, agoShort } from './love-is-blind-venue.js'
import { openLibChooser } from './love-is-blind-chooser.js'
import { checkForLibReveal, resultHeadline } from './love-is-blind-reveal.js'
import { splitDuration } from '../supabase/functions/op-reconnect/lib/love-is-blind-rules.js'
import { LIB_ARCHIVED } from './love-is-blind-archive.js'

const SEEN = 'rc_lib_popup_seen:'
const istDay = (ms) => new Date(ms + 5.5 * 3600_000).toISOString().slice(0, 10)

function cdShort(v) {
  if (v.result) return `Results are in · ${resultHeadline(v.result)}`
  const c = liveCountdown(v)
  if (c.kind === 'complete') return 'Results being finalized'
  const left = Date.parse(c.target) - serverNow()
  const d = splitDuration(left)
  const clock = d.d ? `${d.d}d ${d.h}h ${pad(d.m)}m` : `${d.h}h ${pad(d.m)}m ${pad(d.s)}s`
  return c.kind === 'release' ? `Release in ${clock}` : `Tracking · ${clock} left`
}

/** "♡ Closer to You is LIVE!" while the pre-release mission runs (by the
 *  clock, so it goes away at 2:30 PM IST without a reload). */
const MOMENT_FRESH_MS = 12 * 3600_000
const MISSION_FRESH_MS = 20 * 60_000
/** The one venue moment to show (City card + venue): recent real activity
 *  first. During the mission, mission streams heard in the last 20 minutes;
 *  then the newest recent line that isn't a pass sign-up; then the newest
 *  line. From the event view only (no extra call). */
export function venueMoment(v, now = serverNow()) {
  const m = v?.closerAll
  if (m && closerLiveNow(v, now) && m.latestPlayAt && now - Date.parse(m.latestPlayAt) < MISSION_FRESH_MS) {
    return { kind: 'mission', at: m.latestPlayAt, text: `♡ Closer to You streams coming in · ${Number(m.streams || 0).toLocaleString('en-US')} so far` }
  }
  const feed = v?.party?.feed || []
  const fresh = (l) => now - Date.parse(l.at) < MOMENT_FRESH_MS
  return feed.find((l) => l.kind !== 'pass' && fresh(l)) || feed.find(fresh) || feed[0] || null
}

export function closerLiveNow(v, now = serverNow()) {
  const m = v?.closerAll || v?.closer
  return !!m && now >= Date.parse(m.startsAt) && now < Date.parse(m.endsAt) && now < Date.parse(v.config.releaseAt)
}

/** The City card element, or null while the event is off. */
export function libCityCard() {
  const v = libView()
  if (!v?.enabled) { loadLib(); return null }
  const t = v.me?.team ? teamOf(v.me.team) : null
  const live = !!v.debate?.room && v.config.rounds.some((r) => r.status === 'live')
  const a = document.createElement('button')
  a.type = 'button'
  a.className = `lib-city${t ? ` lib-city--${t.id}` : ''}`
  a.innerHTML = `
    <span class="lib-city-mark" aria-hidden="true">${t ? t.icon : '❤️‍🔥'}</span>
    <span class="lib-city-txt">
      <span class="lib-city-k">Special event${live ? ' <i class="lib-live">LIVE</i>' : ''}</span>
      <span class="lib-city-t">Is Love Blind?</span>
      ${closerLiveNow(v) ? '<span class="lib-city-ms" data-lib-city-ms>♡ Closer to You is LIVE!</span>' : ''}
      <span class="lib-city-s" data-lib-city-cd>${esc(cdShort(v))}</span>
      ${(() => { const l = !v.result && venueMoment(v); return l ? `<span class="lib-city-news">${esc(l.text)} · ${esc(agoShort(l.at))}</span>` : '' })()}
    </span>
    <span class="lib-city-go">${v.result ? 'See results' : 'Enter the venue'}</span>`
  a.setAttribute('aria-label', `IS LOVE BLIND? special event.${closerLiveNow(v) ? ' Closer to You is live.' : ''} ${t ? `You're on Team ${t.label}.` : ''} Enter the venue.`)
  // Straight into the venue; the pass, ARMY Connect and the rest are inside.
  a.onclick = () => goLibVenue()
  return a
}

/** Release day: the first time this agent sees the City after the doors
 *  open, the tape falls away and one plain banner says so. Once per agent
 *  (per device). */
const DOORS = 'rc_lib_doors_seen:'
function doorsMoment() {
  const v = libView()
  if (!v || liveCountdown(v).kind !== 'tracking') return false
  try { return !localStorage.getItem(`${DOORS}${v.me?.agentNo || ''}`) } catch { return false }
}
export function checkForLibDoors() {
  if (!doorsMoment()) return
  const v = libView()
  try { localStorage.setItem(`${DOORS}${v.me?.agentNo || ''}`, '1') } catch { /* shown once this session anyway */ }
  toast('Love Is Blind is out. The party’s started.', 6000)
}

/** The venue on the City map (city-map.js libVenue): its lights and the
 *  line under it, from the same view the card uses. null while off. */
export function libMapVenue() {
  const v = libView()
  if (!v?.enabled) return null
  const onOpen = () => openLibVenue()
  // Stage (real passes) and speakers (playlists up), from the event view.
  const build = { level: v.party?.stage?.level || 0, speakers: !!v.party?.playlists }
  if (v.result) return { state: 'final', line: ['RESULTS IN ✦'], onOpen }
  const c = liveCountdown(v)
  if (c.kind === 'release') return { state: 'setup', line: ['DROPS IN ', v.config.releaseAt], onOpen, ...build }
  // The first City view after release: the tape falls away, once.
  const opening = doorsMoment()
  if (c.kind === 'complete') return { state: 'on', line: ['RESULTS SOON ✦'], onOpen }
  const r = liveRounds(v)
  if (r.live) return v.debate?.room ? { state: 'live', line: [`ROUND ${r.live.n} LIVE ✦`], onOpen } : { state: 'on', line: [`ROUND ${r.live.n} SOON`], onOpen, opening }
  if (r.next) return { state: 'on', line: [`ROUND ${r.next.n} IN `, r.next.opensAt], onOpen, opening }
  return { state: 'on', line: ['STREAMING · ', c.target], onOpen, opening }
}

let ticker = null
export function startLibCityClock() {
  clearInterval(ticker)
  ticker = setInterval(() => {
    const node = document.querySelector('[data-lib-city-cd]')
    const v = libView()
    if (!node || !v?.enabled) { clearInterval(ticker); return }
    node.textContent = cdShort(v)
    // The mission line goes when the mission (or the wait for the song) ends.
    if (!closerLiveNow(v)) document.querySelector('[data-lib-city-ms]')?.remove()
  }, 1000)
}

let asked = false
/** From main.js after each state render: maybe show the pre-event popup. */
export async function checkForLibPopup(state) {
  const agentNo = getAgentNo()
  if (!agentNo || !state?.joined || asked) return
  if (getScreen()?.name !== 'world') return
  const v = await loadLib()
  if (getScreen()?.name === 'world') checkForLibDoors()
  if (v?.result && getScreen()?.name === 'world') { checkForLibReveal(v, { onOpen: () => goLoveIsBlind() }); return }
  if (!v?.enabled || !v.popup || !v.pickOpen || v.me?.team) return
  let storage
  try { storage = localStorage } catch { return }
  const key = `${SEEN}${agentNo}`
  const today = istDay(serverNow())
  try { if (storage.getItem(key) === today) return } catch { return }
  const overlay = document.getElementById('overlay')
  if (overlay && !overlay.hidden) return
  if (getScreen()?.name !== 'world') return
  asked = true
  try { storage.setItem(key, today) } catch { /* shown once this session anyway */ }
  openLibChooser({ onDone: (_, go) => { try { sessionStorage.setItem('rc_lib_tab', go === 'invite' ? 'invite' : 'pass') } catch { /* ok */ } goLoveIsBlind() } })
}

// The City repaints its card when the view changes (a pick, a reload).
onLibChange(() => {
  if (LIB_ARCHIVED) return // no card or map venue to keep in step
  const old = document.querySelector('.lib-city')
  if (old) { const next = libCityCard(); if (next) old.replaceWith(next) }
  // First load (or the event switched on/off): redraw the City so the map
  // venue appears / goes away.
  const map = document.querySelector('.city-plan')
  if (map && !!map.querySelector('.cm-lib') !== !!libMapVenue() && getState()?.joined) setState({ ...getState() })
})
