// IS LOVE BLIND? — the 7-second side choice, as a mystery.
//
// Same interaction as ARIRANG RE:CELEBRATE's side pick: the popup opens on
// the question with both answers live and the clock already running (the
// server stamps the 7-second window once, so a refresh or another device
// counts to the same moment). Tapping an answer saves and locks it; when the
// clock runs out HT assigns the side with fewer members (a coin flip on a
// tie), server-side. Either way the Event Pass opens next: the pass is the
// reveal, so there's no confirmation or surprise screen.
//
// Agents must not know they're picking a debate team: until a side is
// saved this sheet shows only the question and the two answers — no event,
// debate, streaming, dates or side sizes, and no decorative emoji.
import { el, esc, showOverlay, hideOverlay, toast } from './state.js'
import { LIB_TEAMS, CHOICE_SECONDS } from '../supabase/functions/op-reconnect/lib/love-is-blind-rules.js'
import { libCall, patchLib, libView, team as teamOf } from './love-is-blind-data.js'

const RING = 2 * Math.PI * 44

function sidesHtml(selected, enabled) {
  return `<div class="lib-sides" role="radiogroup" aria-label="Your answer">${LIB_TEAMS.map((t) => `
    <button type="button" class="lib-side lib-side--${t.id}${selected === t.id ? ' is-picked' : ''}" role="radio"
      aria-checked="${selected === t.id}" data-side="${t.id}"${enabled ? '' : ' disabled aria-disabled="true"'}>
      <span class="lib-side-ico" aria-hidden="true">${t.mark}</span>
      <span class="lib-side-name">${esc(t.short)}</span>
    </button>`).join('')}</div>`
}

/** Open the question. `onDone(team, 'pass')` runs once the side is saved
 *  (picked or assigned) and opens the Event Pass. */
export function openLibChooser({ onDone = null } = {}) {
  const v = libView()
  if (!v?.enabled) return
  if (v.me?.team) { onDone?.(v.me.team, 'pass'); return }
  const sheet = el('div', 'sheet lib-pop')
  sheet.setAttribute('aria-labelledby', 'lib-pop-title')
  let state = 'starting' // starting → counting → saving → (pass)
  let selected = null
  let auto = false
  let timer = null
  let endsAt = 0
  let finished = false

  const stop = () => { clearInterval(timer); timer = null }

  function paint() {
    const left = Math.max(0, (endsAt - Date.now()) / 1000)
    const saving = state === 'saving'
    const t = selected ? teamOf(selected) : null
    sheet.innerHTML = `
      <p class="lib-eyebrow lib-pop-q">A very important question<span class="lib-pop-dots" aria-hidden="true">…</span></p>
      <h2 id="lib-pop-title" class="lib-pop-title lib-pop-title--q">Is Love <em>Blind?</em></h2>
      <p class="lib-pop-lede lib-center">Don’t overthink it. You have 7 seconds.</p>
      <div class="lib-clock" role="timer" aria-live="off">
        <svg viewBox="0 0 100 100" aria-hidden="true"><circle class="lib-clock-track" cx="50" cy="50" r="44"/>
          <circle class="lib-clock-arc" cx="50" cy="50" r="44" stroke-dasharray="${RING}" stroke-dashoffset="${RING * (1 - (state === 'starting' ? 1 : left / CHOICE_SECONDS))}"/></svg>
        <span class="lib-clock-num" aria-label="${Math.ceil(left)} seconds left">${state === 'starting' ? CHOICE_SECONDS : Math.ceil(left)}</span>
      </div>
      ${sidesHtml(selected, state === 'counting')}
      <p class="lib-pop-note lib-pop-status" role="status">${saving ? (auto ? 'Time’s up. Choosing for you…' : `Locking in ${esc(t?.short || '')}…`) : 'If time runs out, we’ll choose for you.'}</p>`
    for (const b of sheet.querySelectorAll('.lib-side:not([disabled])')) {
      b.addEventListener('click', () => { selected = b.dataset.side; lock() })
    }
  }

  function tick() {
    if (state !== 'counting') return
    const left = (endsAt - Date.now()) / 1000
    const arc = sheet.querySelector('.lib-clock-arc')
    const num = sheet.querySelector('.lib-clock-num')
    if (arc) arc.style.strokeDashoffset = String(RING * (1 - Math.max(0, left) / CHOICE_SECONDS))
    if (num) { num.textContent = String(Math.max(0, Math.ceil(left))); num.setAttribute('aria-label', `${Math.max(0, Math.ceil(left))} seconds left`) }
    sheet.classList.toggle('is-hurry', left <= 3)
    if (left <= 0) timeUp()
  }

  async function start() {
    paint()
    const r = await libCall('libStartChoice')
    if (!sheet.isConnected) return
    if (r?.team) return finish(r.team)
    if (!r?.success) {
      toast(r?.error === 'pick_closed' ? 'This question has closed.' : 'Couldn’t load the question. Check your connection.')
      hideOverlay()
      return
    }
    // Count to the server's deadline (the same on every device).
    endsAt = Date.now() + Math.max(0, Number(r.secondsLeft) || CHOICE_SECONDS) * 1000
    state = 'counting'
    paint()
    sheet.classList.add('is-counting')
    timer = setInterval(tick, 100)
    tick()
  }

  async function lock() {
    if (!selected || state !== 'counting') return
    // The tap is the choice: stop the clock now, so a slow save can't turn a
    // choice made in time into a timeout.
    state = 'saving'
    stop()
    paint()
    const r = await libCall('libChooseTeam', { team: selected })
    if (!sheet.isConnected) return
    if (r?.team) return finish(r.team)
    // Too late after all (or offline): HT picks, same as a timeout.
    auto = true
    paint()
    return assign()
  }

  function timeUp() {
    if (state !== 'counting') return
    stop()
    state = 'saving'
    auto = true
    paint()
    assign()
  }

  /** Ask the server to assign (it refuses until its own deadline: retry). */
  async function assign(tries = 0) {
    const r = await libCall('libAutoAssign')
    if (!sheet.isConnected) return
    if (r?.team) return finish(r.team)
    if (tries < 10 && (r?.error === 'not_yet' || !r)) {
      setTimeout(() => assign(tries + 1), Math.min(1500, Math.max(250, Number(r?.waitMs) || 600)))
      return
    }
    toast('Still choosing your side. It will be on your pass in a moment.')
    hideOverlay()
  }

  function finish(teamId) {
    if (finished) return
    finished = true
    stop()
    selected = teamId
    patchLib((cur) => ({ ...cur, me: { ...cur.me, team: teamId, chosenAt: new Date().toISOString(), assignedBy: auto ? 'ht' : 'agent' } }))
    // The chosen answer stays lit for a beat, then the Event Pass takes over.
    sheet.querySelectorAll('.lib-side').forEach((b) => { b.classList.toggle('is-picked', b.dataset.side === teamId); b.disabled = true })
    sheet.classList.add('is-leaving')
    setTimeout(() => { hideOverlay(); onDone?.(teamId, 'pass') }, 650)
  }

  showOverlay(sheet)
  start()
  // Closing the sheet mid-count: the window still runs out on the server,
  // and the side is assigned on the next visit (as ARIRANG did).
  const overlay = document.getElementById('overlay')
  const obs = new MutationObserver(() => { if (!sheet.isConnected) { stop(); obs.disconnect() } })
  if (overlay) obs.observe(overlay, { childList: true })
}
