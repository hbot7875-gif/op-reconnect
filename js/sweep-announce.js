// One-time announcement of the Signal Sweep missed-day deduction (owner's
// copy). Shown once per agent on this device, from the moment the server
// sends the deduction block until a week after the rule starts, never
// during a War of Cards game or over another sheet (it waits for the next
// state update instead). The start comes from the server config
// (side-missions.ts SWEEP_DEDUCTION_DEFAULTS / rc_config sweep_deduction).

import { el, esc, showOverlay, hideOverlay } from './state.js'
import { getAgentNo } from './session.js'
import { getScreen } from './router.js'
import { sweepCoverHtml, SWEEP_MODE_LABEL } from './signal-sweep.js'

const KEY = 'rc_sweep_deduction_intro_seen:'
const SHOW_DAYS_AFTER_START = 7
const MODES = ['exam', 'easy', 'steady', 'medium', 'hard']
// Covers shown in the pop-up (owner: SWIM's cover left out here; it stays in Signal Sweep).
const COVER_TRACKS = [['wild-flower', 'Wild Flower'], ['haegeum', 'Haegeum'], ['killin-it-girl', "Killin' It Girl"]]
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const IST_MS = 5.5 * 3600 * 1000

/** The rule's first instant: startDate 00:00 KST (UTC+9). */
export function sweepStartMs(startDate) {
  const [y, m, d] = String(startDate || '').split('-').map(Number)
  return y && m && d ? Date.UTC(y, m - 1, d) - 9 * 3600 * 1000 : NaN
}

/** "Starting tomorrow at 8:30 PM IST (midnight KST)" and its variants, worked
 *  out in IST because that is how the owner states it. */
export function startPhrase(startDate, nowMs = Date.now()) {
  const start = sweepStartMs(startDate)
  if (!Number.isFinite(start)) return ''
  const istDay = (ms) => Math.floor((ms + IST_MS) / 86_400_000)
  const startIst = new Date(start + IST_MS)
  const time = `${((startIst.getUTCHours() + 11) % 12) + 1}:${String(startIst.getUTCMinutes()).padStart(2, '0')} ${startIst.getUTCHours() < 12 ? 'AM' : 'PM'} IST`
  const dateLabel = `${MONTHS[startIst.getUTCMonth()]} ${startIst.getUTCDate()}`
  if (nowMs >= start) return `Since ${dateLabel} at ${time} (midnight KST)`
  const days = istDay(start) - istDay(nowMs)
  if (days === 0) return `Starting today at ${time} (midnight KST)`
  if (days === 1) return `Starting tomorrow at ${time} (midnight KST)`
  return `Starting ${dateLabel} at ${time} (midnight KST)`
}

export function checkForSweepAnnounce(state) {
  const agentNo = getAgentNo()
  const d = state?.sideMissions?.deduction
  if (!agentNo || !state?.player || !d) return false
  const start = sweepStartMs(d.startDate)
  if (!Number.isFinite(start) || Date.now() > start + SHOW_DAYS_AFTER_START * 86_400_000) return false
  try {
    if (localStorage.getItem(`${KEY}${agentNo}`) === '1') return false
  } catch (_) {
    return false // no way to show it only once: don't show it at all
  }
  if (document.body.classList.contains('ra-playing') || getScreen()?.name === 'runami') return false
  const overlay = document.getElementById('overlay')
  if (overlay && !overlay.hidden) return false
  try { localStorage.setItem(`${KEY}${agentNo}`, '1') } catch (_) {}
  showOverlay(sweepAnnounceSheet(d))
  return true
}

// Copy as written by the owner.
export function sweepAnnounceSheet(deduction, nowMs = Date.now()) {
  const amounts = deduction?.amounts || {}
  const started = nowMs >= sweepStartMs(deduction?.startDate)
  const sheet = el('div', 'sheet sweep-announce')
  sheet.innerHTML = `
    <div class="sweep-announce-covers" aria-hidden="true">${COVER_TRACKS.map(([id, name]) => sweepCoverHtml(id, name)).join('')}</div>
    <h3 tabindex="-1" data-autofocus="true">SIGNAL SWEEP UPDATE</h3>
    <p class="sweep-announce-lede">Our main goal is to get the rapline to 1 BILLION streams, and every day's streams bring us closer!&nbsp;♡</p>
    <p>Stream <b>Wild Flower</b>, <b>Haegeum</b>, <b>Killin' It Girl</b> and <b>SWIM</b> at least once every day to protect your Charge Cells and earn <b>+10 XP</b>.</p>
    <p>${esc(startPhrase(deduction?.startDate, nowMs))}, missing your daily Signal Sweep goal ${started ? 'results' : 'will result'} in a Charge Cell deduction based on your mode.</p>
    <ul class="sweep-announce-modes">${MODES.map((m) => {
      const n = Number(amounts[m]) || 0
      return `<li class="${m === deduction?.mode ? 'is-mine' : ''}"><span>${SWEEP_MODE_LABEL[m]}</span><b>−${n} ${n === 1 ? 'cell' : 'cells'}</b></li>`
    }).join('')}</ul>
    <p class="sweep-announce-close">Let's keep streaming together! 💜</p>`
  const ok = el('button', 'btn btn-primary sweep-announce-ok', 'GOT IT')
  ok.type = 'button'
  ok.onclick = hideOverlay
  sheet.append(ok)
  return sheet
}
