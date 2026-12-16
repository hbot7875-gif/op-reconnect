// City News — See all. Loaded only when opened, a page at a time
// (getCityNews, 20 rows per page, cursor = the last row's time + id).
// A poll repaint keeps the list as it is: no reload, no extra request.

import { el, esc } from './state.js'
import { call } from './api.js'
import { getAgentNo } from './session.js'
import { goWorld } from './router.js'
import { newsRow } from './city-feed.js'
import { dayGroup } from './city-news-lines.js'

let root = null
let items = []
let next = null
let done = false
let loading = false
let token = 0
const open = new Set()

export function renderCityNews(scene) {
  if (root?.isConnected && scene.contains(root)) return
  teardownCityNews()
  scene.innerHTML = ''
  root = el('section', 'cnews-screen')
  root.innerHTML = `
    <div class="cnews-top"><button class="cnews-back" type="button" aria-label="Back to City"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5 5.5 8 10 12.5"/></svg></button><h1>City News</h1></div>
    <div class="cnews-feed" aria-live="polite"></div>
    <div class="cnews-more"></div>`
  scene.appendChild(root)
  root.querySelector('.cnews-back').onclick = () => goWorld()
  load()
}

export function teardownCityNews() {
  token++
  root = null
  items = []
  next = null
  done = false
  loading = false
  open.clear()
}

async function load() {
  if (loading || done) return
  loading = true
  const mine = token
  paintMore()
  const res = await call('getCityNews', { agentNo: getAgentNo(), ...(next ? { cursor: next } : {}) }).catch(() => null)
  if (mine !== token) return
  loading = false
  if (!res?.success) { paintMore(true); return }
  const seen = new Set(items.map((i) => i.id))
  items.push(...(res.items || []).filter((i) => !seen.has(i.id)))
  next = res.next || null
  done = !next
  paint()
}

function paint() {
  if (!root) return
  const feed = root.querySelector('.cnews-feed')
  feed.innerHTML = ''
  if (!items.length && done) {
    feed.appendChild(el('p', 'cnews-empty', 'No City News yet.'))
  }
  let group = null
  let list = null
  for (const item of items) {
    const g = dayGroup(item.at)
    if (g !== group) {
      group = g
      feed.appendChild(el('h2', 'cnews-day', esc(g)))
      list = el('div', 'cnews-list')
      feed.appendChild(list)
    }
    const row = newsRow(item, open)
    if (row) list.appendChild(row)
  }
  paintMore()
}

function paintMore(failed = false) {
  const host = root?.querySelector('.cnews-more')
  if (!host) return
  host.innerHTML = ''
  if (loading) { host.appendChild(el('p', 'cnews-note', 'Loading…')); return }
  if (failed) {
    const b = el('button', 'cnews-older', 'Couldn’t load. Try again')
    b.type = 'button'
    b.onclick = () => load()
    host.appendChild(b)
    return
  }
  if (done) { if (items.length) host.appendChild(el('p', 'cnews-note', 'That’s everything for now.')); return }
  const b = el('button', 'cnews-older', 'Show older news')
  b.type = 'button'
  b.onclick = () => load()
  host.appendChild(b)
}
