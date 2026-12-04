// IS LOVE BLIND? — the archive (after the owner approved the result).
//
// The event is over: its City card and map venue are gone, and the app no
// longer loads the event view on start (no bell, no doorbell, no check-ins).
// Everything is kept and readable, one tap away in the City ••• menu: the
// venue, the result, all three debate rounds and both Team GCs (the server
// refuses every player write once the result is approved).
//
// The thank-you letter: once per agent (per device), on the City, for a
// week after the event. Its numbers are the verified final stream counts,
// frozen here (from the approved result's tally), so it costs no request.
// Streams, never points: every number below is a counted stream.
import { el, esc, showOverlay, hideOverlay } from './state.js'
import { getAgentNo } from './session.js'
import { getScreen, goLibVenue } from './router.js'
import { LIB_ARCHIVED, thanksTableHtml } from './love-is-blind-final.js'

export { LIB_ARCHIVED }

const SHOW_UNTIL = Date.parse('2026-12-11T00:00:00+05:30')
const KEY = 'rc_lib_thanks:'
const seen = (agentNo) => { try { return !!localStorage.getItem(KEY + agentNo) } catch { return true } }
const mark = (agentNo) => { try { localStorage.setItem(KEY + agentNo, '1') } catch { /* shown once this session anyway */ } }

/** The letter itself (also used by the preview page). */
/** 'classic' (cream + burgundy) or 'venue' (blush + lavender / dusty pink). */
export const LETTER_PALETTE = 'classic'

export function libThanksSheet({ onArchive, palette = LETTER_PALETTE } = {}) {
  const sheet = el('div', `sheet lib-thanks${palette === 'venue' ? ' lib-thanks--venue' : ''}`)
  sheet.setAttribute('aria-labelledby', 'lt-dear')
  sheet.innerHTML = `
    <div class="lt-paper">
      <p class="lt-kicker">IS LOVE BLIND? · DEC 3</p>
      <p class="lt-dear" id="lt-dear">Dear ARMY,</p>
      <p class="lt-line">Thank you for joining our Love Is Blind streaming party! ♡</p>
      <h2 class="lt-head">LOOK WHAT WE ACHIEVED TOGETHER</h2>
      ${thanksTableHtml()}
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

export function openLibThanks(opts) {
  const sheet = libThanksSheet(opts)
  showOverlay(sheet)
  return sheet
}

/** From main.js after each state render. Returns true when it took the
 *  overlay (the other popups then wait for the next refresh). */
export function checkForLibThanks(state, now = Date.now()) {
  const agentNo = getAgentNo()
  if (!LIB_ARCHIVED || !agentNo || !state?.joined || now >= SHOW_UNTIL || seen(agentNo)) return false
  if (getScreen()?.name !== 'world') return false
  const overlay = document.getElementById('overlay')
  if (overlay && !overlay.hidden) return false
  mark(agentNo)
  openLibThanks()
  return true
}

/** The City ••• menu button into the archive. */
export function libArchiveButton(onBefore) {
  const b = el('button', 'btn btn-ghost', '♡ Is Love Blind? archive')
  b.onclick = () => { onBefore?.(); goLibVenue() }
  return b
}
