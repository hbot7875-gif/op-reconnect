// IS LOVE BLIND? — the Debate Room as its own full-screen place
// (venue → Debate Area → Enter Debate Room; ?screen=libdebate).
//
// It's the same room as before (love-is-blind-debate.js: one chat per round,
// Realtime doorbell + polling, replies, reactions, reports, slow mode,
// mutes, SPLASH penalties) — no second chat system. This screen only gives
// it the whole phone: question, forbidden words and countdown on top, the
// conversation in the middle, the message box pinned to the bottom and kept
// above the keyboard. Before a round opens it shows the countdown and a
// locked room; after a round closes the conversation stays readable.
import { el, esc } from './state.js'
import { goLibVenue, goLoveIsBlind } from './router.js'
import { loadLib, libView, onLibChange, serverNow, at, liveRounds } from './love-is-blind-data.js'
import { mountDebateRoom } from './love-is-blind-debate.js'
import { splitDuration, LIB_TEAMS } from '../supabase/functions/op-reconnect/lib/love-is-blind-rules.js'

const LOCK = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="1.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>'

function cd(ms) {
  const d = splitDuration(ms)
  const p = (n) => String(n).padStart(2, '0')
  return d.d ? `${d.d}d ${p(d.h)}h ${p(d.m)}m` : `${p(d.h)}:${p(d.m)}:${p(d.s)}`
}

/** What the room is now: 'locked' (no round has opened, or the room switch is
 *  off) or 'open' (a round is live or done — the chat mounts). */
export function roomState(v, now = serverNow()) {
  const r = liveRounds(v, now)
  const anyOpened = r.list.some((x) => x.status !== 'upcoming')
  if (!v.debate?.room || !anyOpened) return { kind: 'locked', r, roomOff: !!r.live && !v.debate?.room }
  return { kind: 'open', r }
}

let root = null
let ctl = null
let unsub = null
let ticker = null
let key = ''
let vvFit = null

function goTab(tab) {
  try { sessionStorage.setItem('rc_lib_tab', tab) } catch { /* ok */ }
  goLoveIsBlind()
}

function lockedHtml(v, s) {
  const next = s.r.live || s.r.next
  const words = v.config.forbiddenWords !== false
  const list = s.r.list.map((x) => `<li class="ld-sch is-${x.status}"><b>Round ${x.n}</b><span>${esc(at(x.opensAt).ist)}</span><em>${x.status === 'closed' ? 'Closed' : x.status === 'live' ? 'Now' : `${x.minutes || 12} min`}</em></li>`).join('')
  return `<section class="ld-locked">
      <span class="ld-lock">${LOCK}</span>
      <p class="lib-eyebrow">${s.roomOff ? 'Coming soon' : next ? `Round ${next.n} · ${esc(at(next.opensAt).ist)}` : 'Debate'}</p>
      <h2 class="ld-locked-h">${s.roomOff ? 'The room opens in a moment' : 'The room is locked'}</h2>
      ${s.roomOff ? '<p class="ld-locked-p">The chat opens as soon as the HT team switches the debate room on.</p>'
        : next ? `<p class="ld-locked-cd" data-ld-cd="${esc(next.opensAt)}">${cd(Date.parse(next.opensAt) - serverNow())}</p>
        <p class="ld-locked-p">The question is revealed when the round opens. Two sides, one chat: argue, reply and react.</p>` : ''}
      ${words && !s.roomOff ? '<p class="ld-locked-p ld-locked-words">An hour before each round, your side picks one word the other side can’t say. Say your side’s word and it’s SPLASH! 💦: −1 debate point for your team (max 3 per agent per round). It never touches your XP.</p>' : ''}
      <ol class="ld-schedule">${list}</ol>
      <button type="button" class="lib-btn lib-btn--ghost ld-rules" data-ld="rules">${words ? 'Forbidden words & rules' : 'Debate rules'}</button>
    </section>`
}

function nextBanner(s) {
  // Between rounds the last round stays readable; say when the next one opens.
  if (s.kind !== 'open' || s.r.live || !s.r.next) return ''
  return `<p class="ld-next"><span>Round ${s.r.next.n} opens in</span><b data-ld-cd="${esc(s.r.next.opensAt)}">${cd(Date.parse(s.r.next.opensAt) - serverNow())}</b></p>`
}

function paint(v) {
  if (!root?.isConnected) return
  if (!v?.enabled) { goLibVenue(); return }
  const s = roomState(v)
  const k = `${s.kind}:${(v.debate?.rounds || []).map((x) => x.status).join(',')}:${!!v.debate?.room}`
  const chip = root.querySelector('[data-ld="chip"]')
  chip.className = `ld-chip${s.r.live && s.kind === 'open' ? ' is-live' : ''}`
  chip.innerHTML = s.kind === 'locked' ? 'Locked' : s.r.live ? `<i class="lib-dot"></i>Round ${s.r.live.n} live` : 'Read only'
  root.querySelector('[data-ld="next"]').innerHTML = nextBanner(s)
  // Which side is which: one side's messages on the left, the other's on the right.
  const sides = root.querySelector('[data-ld="sides"]')
  sides.hidden = s.kind !== 'open'
  sides.innerHTML = LIB_TEAMS.map((t) => `<span class="ld-side ld-side--${t.id}${v.me?.team === t.id ? ' is-mine' : ''}">${esc(t.mark)} ${esc(t.short)}${v.me?.team === t.id ? ' <em>you</em>' : ''}</span>`).join('')
  if (k === key) return
  key = k
  // A round opening or closing remounts the room (new round tabs, new state).
  ctl?.destroy(); ctl = null
  const body = root.querySelector('[data-ld="body"]')
  if (s.kind === 'locked') {
    body.innerHTML = lockedHtml(v, s)
    body.querySelector('[data-ld="rules"]').onclick = () => goTab('debate')
    return
  }
  body.innerHTML = ''
  const host = el('div', 'lib-room-host ld-room')
  body.appendChild(host)
  ctl = mountDebateRoom(host, v, { fill: true })
}

/** Keep the whole screen inside what's visible, so the keyboard never covers
 *  the message box: the screen takes the visual viewport's height. */
function fitViewport() {
  const vv = window.visualViewport
  if (!root || !vv) return
  // Reading the newest messages (or typing)? Stay pinned to them through the resize.
  const feed = root.querySelector('.lib-feed')
  const pin = feed && (feed.scrollHeight - feed.scrollTop - feed.clientHeight < 60 || document.activeElement?.closest?.('.lib-compose'))
  root.style.height = `${Math.round(vv.height)}px`
  root.style.top = `${Math.round(vv.offsetTop)}px`
  // Short visible area (keyboard up — iOS shrinks only the visual viewport,
  // Android the whole page): fold the header so the chat keeps its room.
  root.classList.toggle('is-compact', vv.height < 560)
  if (pin) requestAnimationFrame(() => { feed.scrollTop = feed.scrollHeight })
}

export function renderLibDebate(scene) {
  if (root?.isConnected && scene.contains(root)) return
  teardownLibDebate()
  scene.innerHTML = ''
  document.body.classList.add('lib-on', 'lib-room', 'ld-open')
  root = el('div', 'ld-screen')
  root.setAttribute('role', 'main')
  root.innerHTML = `
    <header class="ld-top">
      <button type="button" class="lib-back" data-ld="back" aria-label="Back to the party venue">‹</button>
      <div class="ld-ttl"><small>Is Love Blind?</small><b>Debate Room</b></div>
      <span class="ld-chip" data-ld="chip"></span>
    </header>
    <div data-ld="next"></div>
    <div class="ld-sides" data-ld="sides" hidden></div>
    <div class="ld-body" data-ld="body"><p class="lib-venue-empty">Loading the room…</p></div>`
  scene.appendChild(root)
  root.querySelector('[data-ld="back"]').onclick = () => goLibVenue()
  // Typing: fold the header so the messages and the box get the space.
  let typingOff = 0
  root.addEventListener('focusin', (e) => {
    if (!e.target.closest('.lib-compose')) return
    clearTimeout(typingOff)
    const feed = root.querySelector('.lib-feed')
    const pin = feed && feed.scrollHeight - feed.scrollTop - feed.clientHeight < 60
    root.classList.add('is-typing')
    if (pin) requestAnimationFrame(() => { feed.scrollTop = feed.scrollHeight })
  })
  root.addEventListener('focusout', (e) => {
    if (!e.target.closest('.lib-compose')) return
    typingOff = setTimeout(() => {
      if (!root || root.querySelector('.lib-compose')?.contains(document.activeElement)) return
      // The header unfolds and the chat gets shorter: if the newest message
      // was in view, keep it in view (no jump).
      const feed = root.querySelector('.lib-feed')
      const pin = feed && feed.scrollHeight - feed.scrollTop - feed.clientHeight < 60
      root.classList.remove('is-typing')
      if (pin) requestAnimationFrame(() => { feed.scrollTop = feed.scrollHeight })
    }, 200)
  })
  const v = libView()
  if (v) paint(v)
  loadLib().then(paint)
  unsub = onLibChange(paint)
  vvFit = () => requestAnimationFrame(fitViewport)
  window.visualViewport?.addEventListener('resize', vvFit)
  window.visualViewport?.addEventListener('scroll', vvFit)
  fitViewport()
  // Countdowns tick; a round opening/closing repaints (and remounts the room).
  ticker = setInterval(() => {
    const cur = libView()
    if (!cur || !root?.isConnected) return
    for (const n of root.querySelectorAll('[data-ld-cd]')) n.textContent = cd(Date.parse(n.dataset.ldCd) - serverNow())
    paint(cur)
  }, 1000)
}

export function teardownLibDebate() {
  clearInterval(ticker); ticker = null
  unsub?.(); unsub = null
  ctl?.destroy(); ctl = null
  key = ''
  if (vvFit) { window.visualViewport?.removeEventListener('resize', vvFit); window.visualViewport?.removeEventListener('scroll', vvFit); vvFit = null }
  if (root) document.body.classList.remove('lib-on', 'lib-room', 'ld-open')
  root = null
}
