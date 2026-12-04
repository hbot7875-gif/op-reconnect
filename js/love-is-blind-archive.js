// IS LOVE BLIND? — the archive (after the owner approved the result).
//
// The event is over: its City card and map venue are gone, and the app no
// longer loads the event view on start (no bell, no doorbell, no check-ins).
// Everything is kept and readable, one tap away in the City ••• menu: the
// venue, the result, all three debate rounds and both Team GCs (the server
// refuses every player write once the result is approved).
//
// The thank-you letter is the archive's cover: once per agent (per
// device) as a popup on the City until Dec 11, and any time from the City
// ••• menu. Its counts come from getLibThanks (one shared server copy a
// minute): the running tally, labelled provisional, until the owner
// approves the result; then the frozen final count. Streams, never points.
import { el, showOverlay, hideOverlay, toast } from './state.js'
import { getAgentNo } from './session.js'
import { getScreen, goLibVenue } from './router.js'
import { libCall } from './love-is-blind-data.js'
import { LIB_ARCHIVED, thanksTableHtml, thanksStatus } from './love-is-blind-final.js'

export { LIB_ARCHIVED }

const SHOW_UNTIL = Date.parse('2026-12-11T00:00:00+05:30')
const KEY = 'rc_lib_thanks:'
const seen = (agentNo) => { try { return !!localStorage.getItem(KEY + agentNo) } catch { return true } }
const mark = (agentNo) => { try { localStorage.setItem(KEY + agentNo, '1') } catch { /* shown once this session anyway */ } }

/** 'classic' (cream + burgundy) or 'venue' (blush + lavender / dusty pink). */
export const LETTER_PALETTE = 'venue'

let kept = null
let keptAt = 0
/** The counts, at most one request a minute from this app. null on failure. */
async function loadThanks() {
  if (kept && Date.now() - keptAt < 60_000) return kept
  const r = await libCall('getLibThanks').catch(() => null)
  if (!r?.success || !Array.isArray(r.rows) || !r.rows.length) return kept
  kept = r; keptAt = Date.now()
  return kept
}

/** The letter itself (also used by the preview page). */
export function libThanksSheet(data, { onArchive, palette = LETTER_PALETTE } = {}) {
  const sheet = el('div', `sheet lib-thanks${palette === 'venue' ? ' lib-thanks--venue' : ''}`)
  sheet.setAttribute('aria-labelledby', 'lt-dear')
  sheet.innerHTML = `
    <div class="lt-paper">
      <p class="lt-kicker">IS LOVE BLIND? · DEC 3</p>
      <p class="lt-dear" id="lt-dear">Dear ARMY,</p>
      <p class="lt-line">Thank you for joining our Love Is Blind streaming party! ♡</p>
      <h2 class="lt-head">LOOK WHAT WE ACHIEVED TOGETHER</h2>
      ${thanksStatus(data) ? `<p class="lt-status is-final">${thanksStatus(data)}</p>` : ''}
      ${thanksTableHtml(data)}
      <p class="lt-sign">With love, HT ♡</p>
      <div class="lt-acts">
        <button type="button" class="lt-btn lt-btn--ghost" data-lt="close">Close</button>
        <button type="button" class="lt-btn" data-lt="archive" data-autofocus="true">See the archive</button>
      </div>
    </div>`
  sheet.querySelector('[data-lt="close"]').onclick = () => hideOverlay()
  sheet.querySelector('[data-lt="archive"]').onclick = () => { hideOverlay(); (onArchive || goLibVenue)() }
  return sheet
}

/** Open the letter (City ••• menu). */
export async function openLibThanks(opts) {
  const data = await loadThanks()
  if (!data) { toast('Couldn’t load the letter. Try again in a moment.', 3500); return null }
  const sheet = libThanksSheet(data, opts)
  showOverlay(sheet)
  return sheet
}

let pending = false
let tries = 0
let reopening = false
/** From main.js after each state render: the popup, once per agent.
 *  Returns true while it is fetching the counts to show itself, so the
 *  other popups wait for the next refresh instead of stacking. Two failed
 *  fetches and it gives up for this session (never blocks other popups).
 *  Agents who have seen it never get it again. */
export function checkForLibThanks(state, now = Date.now()) {
  const agentNo = getAgentNo()
  // ?letter in the address opens it again (e.g. for an agent who has seen
  // it), as soon as the City is on screen: no waiting for the next refresh.
  let again = false
  try { again = new URLSearchParams(location.search).has('letter') } catch { /* no address */ }
  if (again && agentNo && state?.joined && !reopening) {
    reopening = true
    try { const u = new URL(location.href); u.searchParams.delete('letter'); history.replaceState(history.state, '', u) } catch { /* keep the address */ }
    let waits = 0
    const tryOpen = () => {
      const o = document.getElementById('overlay')
      if (getScreen()?.name === 'world' && !(o && !o.hidden)) { mark(agentNo); openLibThanks(); return }
      if (++waits < 30) setTimeout(tryOpen, 1000)
    }
    tryOpen()
    return true
  }
  if (!LIB_ARCHIVED || pending || tries >= 2 || !agentNo || !state?.joined || now >= SHOW_UNTIL || seen(agentNo)) return false
  if (getScreen()?.name !== 'world') return false
  const busy = () => { const o = document.getElementById('overlay'); return !!o && !o.hidden }
  if (busy()) return false
  pending = true
  tries++
  loadThanks().then((data) => {
    pending = false
    if (!data || seen(agentNo) || busy() || getScreen()?.name !== 'world') return
    mark(agentNo)
    showOverlay(libThanksSheet(data))
  }, () => { pending = false })
  return true
}

/** The City ••• menu button: the letter, then the archive from it. */
export function libArchiveButton(onBefore) {
  const b = el('button', 'btn btn-ghost', '♡ Is Love Blind? archive')
  b.onclick = () => { onBefore?.(); openLibThanks() }
  return b
}
