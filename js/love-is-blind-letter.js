// IS LOVE BLIND? — "Closer to You", the pre-release love letter, its mission
// card on the Streaming Battle page.
//
// Nothing about the mission lives in this file: the wording, the times and
// the playlist all come from getLibEvent's `closer`, which the server sends
// only from Dec 3 05:30 IST (love-is-blind-closer.js). Before then the
// bundle has no letter to show.
//
// The letter: shown once per agent (per device) to agents with a side,
// only while the mission is on. Closing it without opening counts as seen.
// Once opened it opens straight to the letter (no animation again). Either
// way the mission card on the Scoreboard keeps it reachable. No requests
// of its own: it reads the event view the City and the event screens
// already load.
import { el, esc, showOverlay, hideOverlay } from './state.js'
import { getAgentNo } from './session.js'
import { getScreen } from './router.js'
import { libView, loadLib, serverNow } from './love-is-blind-data.js'
import { fmtLeftShort } from './countdown.js'

const KEY = 'rc_lib_letter:'
const fmt = (n) => Number(n || 0).toLocaleString('en-US')
const store = () => { try { return localStorage } catch { return null } }
const seenOf = (agentNo) => store()?.getItem(`${KEY}${agentNo}`) || null
const mark = (agentNo, v) => { try { store()?.setItem(`${KEY}${agentNo}`, v) } catch { /* shown once this session anyway */ } }

/** The mission from an event view, while it's open for this agent. */
const liveMission = (v, now = serverNow()) => {
  const c = v?.enabled && v.me?.team ? v.closer : null
  return c && now >= Date.parse(c.startsAt) && now < Date.parse(c.endsAt) ? c : null
}

let pending = false
/**
 * From main.js after each state refresh, FIRST among the popups. Returns
 * true when the letter takes the overlay this time (the other popups then
 * wait for the next refresh, so nothing stacks and no older announcement
 * gets in front of it). Never a request of its own: it uses the cached
 * event view; on the City, where the event view is loaded anyway, a stale
 * view is refreshed and the letter follows if the overlay is still free.
 */
export function checkForLibLetter(state) {
  const agentNo = getAgentNo()
  if (!agentNo || !state?.joined || seenOf(agentNo)) return false
  const overlay = document.getElementById('overlay')
  const busy = () => overlay && !overlay.hidden
  const c = liveMission(libView())
  if (c) {
    if (busy()) return false
    mark(agentNo, 'shown')
    openLibLetter(c)
    return true
  }
  if (pending || getScreen()?.name !== 'world') return false
  pending = true
  loadLib().then((v) => {
    pending = false
    const m = liveMission(v)
    if (!m || seenOf(agentNo) || busy()) return
    mark(agentNo, 'shown')
    openLibLetter(m)
  }).catch(() => { pending = false })
  return false
}

const svgHeart = '<svg viewBox="0 0 24 22" aria-hidden="true"><path d="M12 21s-7.5-4.6-10-9.4C.3 8.3 1.9 3.6 6 2.6c2.4-.6 4.6.6 6 2.6 1.4-2 3.6-3.2 6-2.6 4.1 1 5.7 5.7 4 9-2.5 4.8-10 9.4-10 9.4z"/></svg>'

function paperHtml(c) {
  const L = c.letter
  return `<div class="ll-paper" aria-hidden="true">
      <div class="ll-text">
        <p class="ll-kicker">${esc(L.kicker)}</p>
        <h2 class="ll-title" id="ll-title" tabindex="-1">${esc(L.title)}</h2>
        <p class="ll-dear">${esc(L.greeting)}</p>
        ${L.lines.map((x) => `<p class="ll-line">${esc(x)}</p>`).join('')}
        <p class="ll-rule">${esc(L.rule)}</p>
        <p class="ll-when"><span>${esc(L.starts)}</span><span>${esc(L.ends)}</span></p>
        <a class="ll-play" href="${esc(L.playlist.url)}" target="_blank" rel="noopener noreferrer" tabindex="-1">${esc(L.playlist.label)}</a>
        <p class="ll-sign">${esc(L.signoff)}</p>
      </div>
    </div>`
}

/** The unfolded sheet ends just under the sign-off: --ll-cut is the empty
 *  paper below it, trimmed off and split above/below so the letter sits in
 *  the middle. The envelope and the folding are unchanged (they use the
 *  full scene); only the open sheet is shorter. */
function fitPaper(sheet, paper) {
  const sign = paper?.querySelector('.ll-sign')
  if (!sign) return
  const pad = 22
  const cut = Math.max(0, Math.floor(paper.clientHeight - (sign.offsetTop + sign.offsetHeight + pad)))
  sheet.style.setProperty('--ll-cut', `${cut}px`)
}

/** The letter. `opened`: straight to the unfolded letter (no animation). */
export function openLibLetter(c, { opened = false } = {}) {
  const agentNo = getAgentNo()
  const L = c.letter
  const reduce = !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
  const sheet = el('div', 'sheet lib-letter')
  sheet.setAttribute('aria-label', 'A love letter')
  sheet.dataset.stage = opened ? 'open' : 'closed'
  sheet.innerHTML = `
    <div class="ll-scene">
      <i class="ll-star" style="--x:8%;--y:14%">✦</i><i class="ll-star" style="--x:88%;--y:22%">♡</i><i class="ll-star" style="--x:14%;--y:84%">✧</i>
      <div class="ll-env ll-env--back" aria-hidden="true"><div class="ll-back"></div></div>
      ${paperHtml(c)}
      <div class="ll-env ll-env--front" aria-hidden="true"><div class="ll-front"><span class="ll-env-line">${esc(L.envelope)}</span></div></div>
      <div class="ll-env ll-env--flap" aria-hidden="true"><div class="ll-flap"></div><span class="ll-seal"><i class="ll-seal-l">${svgHeart}</i><i class="ll-seal-r">${svgHeart}</i></span></div>
      <div class="ll-closed">
        <p class="ll-note">${esc(L.note)}</p>
        <button type="button" class="ll-break" data-ll="break" data-autofocus="true">${esc(L.cta)}</button>
      </div>
    </div>`
  // showOverlay focuses [data-autofocus] on the next frame.
  if (opened) { sheet.querySelector('[data-ll="break"]').removeAttribute('data-autofocus'); sheet.querySelector('.ll-title').dataset.autofocus = 'true' }
  showOverlay(sheet)
  const paper = sheet.querySelector('.ll-paper')
  fitPaper(sheet, paper)
  // The handwriting font can land after the sheet is up: measure again.
  globalThis.document?.fonts?.ready?.then(() => { if (sheet.isConnected) fitPaper(sheet, paper) })
  const done = () => {
    sheet.dataset.stage = 'open'
    paper.removeAttribute('aria-hidden')
    sheet.setAttribute('aria-labelledby', 'll-title')
    sheet.querySelector('.ll-play').removeAttribute('tabindex')
    sheet.querySelector('.ll-title').focus({ preventScroll: true })
  }
  if (opened) { done(); return sheet }
  const btn = sheet.querySelector('[data-ll="break"]')
  btn.onclick = () => {
    if (agentNo) mark(agentNo, 'opened')
    fitPaper(sheet, paper)
    if (reduce) { done(); return }
    // seal → flap → slide out → unfold → read (about two seconds).
    const steps = [['seal', 0], ['flap', 320], ['slide', 780], ['unfold', 1300], ['read', 1950]]
    for (const [s, t] of steps) setTimeout(() => { if (sheet.isConnected) sheet.dataset.stage = s }, t)
    setTimeout(() => { if (sheet.isConnected) done() }, 2250)
  }
  return sheet
}

// ── The mission card (Streaming Battle → Scoreboard) ───────────────────

const leftText = (c, now = serverNow()) => `${fmtLeftShort(Math.max(0, Date.parse(c.endsAt) - now)).toLowerCase()} left`

/** Card markup for the Scoreboard, or '' when there's no mission (yet). */
export function closerCardHtml(v) {
  const c = v?.me?.team ? v.closer : null
  if (!c) return ''
  const active = c.status === 'active' && serverNow() < Date.parse(c.endsAt)
  return `<section class="ll-card${active ? ' is-active' : ' is-done'}" aria-label="${esc(c.title)} mission">
    <div class="ll-card-top"><span class="ll-card-k">${esc(c.letter.kicker)}</span><span class="ll-card-st">${active ? `<i></i>Active · <span data-ll-left="${esc(c.endsAt)}">${esc(leftText(c))}</span>` : 'Completed'}</span></div>
    <h3 class="ll-card-t">${esc(c.title)}</h3>
    <p class="ll-card-s">${active ? esc(c.letter.rule) : 'Mission complete. Your points stay in the team score.'}</p>
    <div class="ll-card-nums">
      <div><b>${fmt(c.me.streams)}</b><small>your streams</small></div>
      <div><b>+${fmt(c.me.points)}</b><small>your points</small></div>
      <div><b>+${fmt(c.team.points)}</b><small>team mission points</small></div>
    </div>
    <div class="ll-card-acts">
      <button type="button" class="ll-card-read" data-ll="read">${svgHeart}<span>Read the letter</span></button>
      <a class="ll-card-play" href="${esc(c.letter.playlist.url)}" target="_blank" rel="noopener noreferrer">${esc(c.letter.playlist.label)}</a>
    </div>
  </section>`
}

/** Wire the card's "Read the letter" (after it's in the page). */
export function wireCloserCard(root, v) {
  const b = root.querySelector('[data-ll="read"]')
  if (!b || !v?.closer) return
  b.onclick = () => {
    const agentNo = getAgentNo()
    const opened = seenOf(agentNo) === 'opened'
    if (!opened && agentNo) mark(agentNo, 'shown')
    openLibLetter(v.closer, { opened })
  }
}

/** The card's "time left" each second (the screen's own ticker calls it). */
export function tickCloserCard(root) {
  const n = root?.querySelector('[data-ll-left]')
  if (n) n.textContent = `${fmtLeftShort(Math.max(0, Date.parse(n.dataset.llLeft) - serverNow())).toLowerCase()} left`
}

