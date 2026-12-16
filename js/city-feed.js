// City News — the City card (a one-line ticker) and the rows the full feed
// (screen-city-news.js) reuses.
//
// The card rides the normal ~90 s poll (state.cityFeed, built by feed.ts)
// and rotates through what that poll already brought, locally: no extra
// calls. See all loads the rest a page at a time, only when opened.
//
// Names come privacy-checked from the server: a person with no name is
// anonymous (Appear Offline, blocked, retired) and is written "an agent",
// with no card link. A named person opens their Agent Card (agent-card.js's
// data-card taps). Entries carry card keys, never agent numbers, and no
// district names (js/share.js's rule).

import './agent-card.js'
import { el, esc, getState } from './state.js'
import { newsLine, shortAgo, KIND_ICON } from './city-news-lines.js'
import { goCityNews, goDistrict } from './router.js'
import { wantInviteDrawer } from './invite-intent.js'

// Each line stays up long enough to read: 5.5 s, longer for long lines
// (about 16 characters a second), never more than 10 s. Reduced motion:
// no fade or slide, and a calmer 8 s minimum.
const DWELL_MS = 5500
const DWELL_REDUCED_MS = 8000
const DWELL_MAX_MS = 10000
const FADE_MS = 300
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
// The announcement on show, so a poll repaint carries on from it instead
// of jumping back to the newest.
let tickId = null

// 16px line icons, one per kind, tinted by tone (css: .cnews-i.t-*).
const ICON_PATH = {
  team: '<circle cx="5.5" cy="6" r="2.2"/><circle cx="10.5" cy="6" r="2.2"/><path d="M1.8 13c.5-2.2 2-3.3 3.7-3.3s3.2 1.1 3.7 3.3M7.6 10.4c.7-.5 1.7-.7 2.9-.7 1.7 0 3.2 1.1 3.7 3.3"/>',
  home: '<path d="M2.5 7.5 8 3l5.5 4.5V13h-11z"/><path d="M6.5 13V9.5h3V13"/>',
  pin: '<path d="M8 14s4.5-4 4.5-7.5a4.5 4.5 0 0 0-9 0C3.5 10 8 14 8 14z"/><circle cx="8" cy="6.5" r="1.5"/>',
  ward: '<path d="M4 14V2.5h8l-1.6 3 1.6 3H4"/>',
  level: '<path d="M8 13V3M4 7l4-4 4 4"/>',
  sweep: '<circle cx="8" cy="8" r="5.8"/><path d="m5.5 8 1.8 1.8L10.8 6.3"/>',
  flame: '<path d="M8 14c-2.5 0-4-1.7-4-4 0-2.5 2-3.5 2.5-6 1.5 1 3 2.6 3 4.6.7-.5 1-1.3 1-2.1 1 1 1.5 2.3 1.5 3.5 0 2.3-1.5 4-4 4z"/>',
  gift: '<rect x="2.5" y="6" width="11" height="7.5" rx="1"/><path d="M8 6v7.5M2.5 9h11M8 6C6.5 6 5 5.3 5 4.2S6.4 2.6 8 6c1.6-3.4 3-2.9 3-1.8S9.5 6 8 6"/>',
  ticket: '<path d="M2.5 5.5h11v2a1.5 1.5 0 0 0 0 3v2h-11v-2a1.5 1.5 0 0 0 0-3z"/><path d="M9.5 5.5v7" stroke-dasharray="1.2 1.4"/>',
  shield: '<path d="M8 2 3 4v4c0 3 2.2 5 5 6 2.8-1 5-3 5-6V4z"/><path d="m5.8 8 1.5 1.5 3-3"/>',
  star: '<path d="m8 2 1.8 3.8 4 .5-3 2.8.8 4L8 11.2 4.4 13.1l.8-4-3-2.8 4-.5z"/>',
  cards: '<rect x="2.5" y="4.5" width="7" height="9" rx="1.2"/><path d="M6 3.2 12 2.4c.6-.1 1 .3 1.1.8l1 7.6"/>',
  zone: '<circle cx="8" cy="8" r="5.8"/><circle cx="8" cy="8" r="2.2"/><path d="M8 1v2M8 13v2M1 8h2M13 8h2"/>',
}
const TONE = {
  team: 'violet', homebase: 'teal', district: 'violet', ward: 'gold', level: 'violet', sweep: 'violet',
  streak: 'peach', item: 'gold', ticket: 'gold', backup: 'violet', tag: 'gold', war: 'peach', redzone: 'red',
}

export function newsIcon(kind) {
  return `<span class="cnews-i t-${TONE[kind] || 'violet'}" aria-hidden="true"><svg viewBox="0 0 16 16" focusable="false">${ICON_PATH[KIND_ICON[kind]] || ICON_PATH.pin}</svg></span>`
}

/** A name that opens the Agent Card, or plain text for anonymous agents. */
export function linkedName(p, atStart) {
  if (!p?.name) return atStart ? 'An agent' : 'an agent'
  return p.cardKey
    ? `<button type="button" class="feed-who cnews-name" data-card="${esc(p.cardKey)}">${esc(p.name)}</button>`
    : `<b class="cnews-name">${esc(p.name)}</b>`
}
/** Inside a row that is itself a button: names as text only. */
function plainName(p, atStart) {
  if (!p?.name) return atStart ? 'An agent' : 'an agent'
  return `<b class="cnews-name">${esc(p.name)}</b>`
}

function fullTime(iso) {
  const d = new Date(iso)
  const today = new Date().toDateString() === d.toDateString()
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  return today ? `Today, ${time}` : `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${time}`
}

function teamDetail(item) {
  const chips = (item.team || []).map((p) => (p?.name && p.cardKey
    ? `<button type="button" class="cnews-chip" data-card="${esc(p.cardKey)}"><span class="cnews-av">${esc(p.name.slice(0, 2).toUpperCase())}</span>${esc(p.name)}</button>`
    : `<span class="cnews-chip is-anon"><span class="cnews-av">?</span>${p?.name ? esc(p.name) : 'An agent'}</span>`)).join('')
  return `<div class="cnews-detail">
    <div class="cnews-chips">${chips}</div>
    <dl class="cnews-facts">
      <dt>Quest</dt><dd>${item.quest ? esc(item.quest) : 'ReConnect Quest'}</dd>
      <dt>Team</dt><dd>${(item.team || []).length} agents</dd>
      <dt>Finished</dt><dd>${esc(fullTime(item.at))}</dd>
    </dl></div>`
}

/** One announcement. Team rows are a button that opens the full team in
 *  place; open ids live in `open` so a poll repaint keeps them open. */
export function newsRow(item, open) {
  const row = el('div', 'cnews-row')
  const time = `<span class="cnews-time">${esc(shortAgo(item.at))}</span>`
  if (item.kind === 'team') {
    const isOpen = open.has(item.id)
    row.classList.toggle('is-open', isOpen)
    row.innerHTML = `<button type="button" class="cnews-toggle" aria-expanded="${isOpen}">${newsIcon(item.kind)}<span class="cnews-text">${newsLine(item, plainName, esc)}</span>${time}</button>${isOpen ? teamDetail(item) : ''}`
    row.querySelector('.cnews-toggle').onclick = () => {
      if (open.has(item.id)) open.delete(item.id); else open.add(item.id)
      row.replaceWith(newsRow(item, open))
    }
    return row
  }
  const text = newsLine(item, linkedName, esc)
  if (!text) return null
  row.innerHTML = `<div class="cnews-line">${newsIcon(item.kind)}<span class="cnews-text">${text}</span>${time}</div>`
  return row
}

/** The City card: City News + See all, one announcement at a time, and the
 *  waiting-for-a-partner line (opens Find teammates on the active
 *  district's quest). Empty when there is nothing to say. */
export function cityFeedCard(state) {
  const wrap = el('section', 'feed-card cnews-card')
  const items = (state.cityFeed || [])
    .filter((i) => i && i.kind)
    .map((item) => ({ item, html: newsLine(item, linkedName, esc) }))
    .filter((x) => x.html)
  const ordered = varied(items)
  const waiting = Number(state.waitingAgents) || 0
  const district = state.activeDistrict
  if (!items.length && !(waiting > 0 && district?.id)) return wrap

  const head = el('div', 'cnews-head')
  head.innerHTML = '<h2 class="feed-eyebrow">City News</h2>'
  const all = el('button', 'cnews-all', 'See all<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5"/></svg>')
  all.type = 'button'
  all.onclick = () => goCityNews()
  head.appendChild(all)
  wrap.appendChild(head)

  if (items.length) {
    // Rotating text is not announced (aria-live off); See all has the list.
    const ticker = el('div', 'cnews-ticker')
    ticker.setAttribute('aria-live', 'off')
    ticker._items = ordered
    ticker._i = Math.max(0, ordered.findIndex((x) => x.item.id === tickId))
    paintTick(ticker)
    wrap.appendChild(ticker)
  }

  if (waiting > 0 && district?.id) {
    const foot = el('button', 'cnews-waiting', `<i aria-hidden="true"></i>${waiting === 1 ? '1 agent is' : `${waiting} agents are`} waiting for a partner<span>Find teammates</span>`)
    foot.type = 'button'
    foot.onclick = () => {
      const d = getState()?.activeDistrict || district
      wantInviteDrawer(d.id)
      goDistrict(d.wardId, d.id)
    }
    wrap.appendChild(foot)
  }
  return wrap
}

/** Newest first, but the same kind never twice in a row while another
 *  kind is waiting: e.g. level, level, team plays level, team, level. */
function varied(items) {
  const queues = new Map()
  for (const x of items) {
    if (!queues.has(x.item.kind)) queues.set(x.item.kind, [])
    queues.get(x.item.kind).push(x)
  }
  const out = []
  while (out.length < items.length) {
    for (const q of queues.values()) if (q.length) out.push(q.shift())
  }
  return out
}

function paintTick(ticker) {
  const { item, html } = ticker._items[ticker._i]
  tickId = item.id
  ticker.innerHTML = `<span class="cnews-ti t-${TONE[item.kind] || 'violet'}" aria-hidden="true"><svg viewBox="0 0 16 16" focusable="false">${ICON_PATH[KIND_ICON[item.kind]] || ICON_PATH.pin}</svg></span><span class="cnews-tt">${html}</span><span class="cnews-time">${esc(shortAgo(item.at))}</span>`
  const chars = ticker.querySelector('.cnews-tt').textContent.length
  ticker._due = Date.now() + Math.min(DWELL_MAX_MS, Math.max(reducedMotion() ? DWELL_REDUCED_MS : DWELL_MS, chars * 60))
}

// One timer for the module: tickers are found in the DOM each tick, so a
// repaint needs no bookkeeping. Paused while hidden, hovered or focused
// (someone reaching for a name); the line on show then gets its full time.
function rotateTickers() {
  if (document.hidden) return
  const now = Date.now()
  for (const t of document.querySelectorAll('.cnews-ticker')) {
    if (!t._items || t._items.length < 2 || t._busy) continue
    if (t.matches(':hover, :focus-within')) { t._due = Math.max(t._due || 0, now + DWELL_MS); continue }
    if (now < (t._due || 0)) continue
    const next = () => { t._i = (t._i + 1) % t._items.length; paintTick(t) }
    if (reducedMotion()) { next(); continue }
    t._busy = true
    t.classList.add('is-out')
    setTimeout(() => { next(); t.classList.remove('is-out'); t._busy = false }, FADE_MS)
  }
}
setInterval(rotateTickers, 500)
