// The public invite page at /share/quest/<id>: what the quest is, how the
// team is doing right now, and the way in, for ARMYs who have never heard of
// HopeTrackers as much as for agents. It never joins anyone: signed-in
// agents continue in the game, where the invite sheet asks them to confirm.
import { districtArtCanvas } from './district-art.js'
import { liveLine } from './quest-invite-copy.js'
import { inAppBrowser, chromeIntent } from './quest-invite-link.js'

const ID = /^[A-Za-z0-9_-]{22}$/
const API = 'https://lcvmwlioqpyaprxicdfl.supabase.co/functions/v1/op-reconnect'
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const signedIn = () => { try { return !!JSON.parse(localStorage.getItem('rc_agent') || 'null')?.agentNo } catch { return false } }

function idFromPage() {
  const m = location.pathname.match(/\/share\/quest\/([A-Za-z0-9_-]{22})/)
  const q = new URLSearchParams(location.search).get('id')
  return m?.[1] || (ID.test(q || '') ? q : null)
}

async function loadData(id) {
  try {
    const inline = document.getElementById('qi-data')
    if (inline) return JSON.parse(inline.textContent)
  } catch { /* fetch instead */ }
  const res = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'getQuestInvite', id }) })
  return res.ok ? res.json() : null
}

/** "D-DAY" from "D-DAY: 300 Together". */
const shortTitle = (t) => String(t || '').replace(/:\s*\d[\d,]*\s*Together$/i, '').trim()

function render(main, id, data) {
  const q = data.quest || {}
  const live = data.live
  const place = q.districtName || q.title || 'ReConnect Quest'
  const ended = live && live.status !== 'open'
  // No open spot: either everyone joined, or invites are out for the rest.
  const full = live && live.status === 'open' && !live.openSpots
  const inApp = inAppBrowser()
  const game = (extra = '') => `/game?invite=${encodeURIComponent(id)}${extra}`
  main.innerHTML = ''

  const hero = document.createElement('section')
  hero.className = 'qi-hero'
  if (q.districtId) hero.appendChild(districtArtCanvas({ id: q.districtId, name: q.districtName || '', wardId: q.wardId || '' }, Math.min(560, main.clientWidth || 360), 190))
  const copy = document.createElement('div')
  copy.className = 'qi-hero-copy'
  copy.innerHTML = `<span class="qi-eyebrow">${signedIn() || ended || full ? 'ReConnect Quest' : "You're invited · ReConnect Quest"}</span>
    <h1>${esc(place)}</h1>
    ${q.title && q.title !== place ? `<p>${esc(shortTitle(q.title))} · ARMYs streaming together</p>` : ''}`
  hero.appendChild(copy)
  main.appendChild(hero)

  if (live) {
    const tone = live.status === 'complete' ? 'ok' : ended ? 'muted' : full ? 'gold' : 'live'
    const pct = Math.min(100, Math.round((live.progress / Math.max(1, live.target)) * 100))
    main.insertAdjacentHTML('beforeend', `<div class="qi-status is-${tone}"><span class="qi-dot"></span><span>${esc(liveLine(live))}</span></div>
      <div class="qi-bar${live.status === 'complete' ? ' is-done' : ''}"><i style="width:${pct}%"></i></div>
      <div class="qi-seats" aria-label="${live.joined} of ${live.capacity} teammates">${Array.from({ length: live.capacity }, (_, i) => `<i class="${i < live.joined ? 'on' : ''}"></i>`).join('')}<span>${live.joined} / ${live.capacity} ARMY</span></div>`)
  } else if (q.target) {
    main.insertAdjacentHTML('beforeend', `<div class="qi-status is-muted"><span class="qi-dot"></span><span>${esc(`${q.progress} / ${q.target} when shared`)}</span></div>`)
  }

  const actions = document.createElement('div')
  actions.className = 'qi-actions'
  if (signedIn()) {
    actions.innerHTML = `<a class="qi-btn primary" href="${game()}">${ended || full ? 'See open teams' : 'Open invite'}</a>`
  } else {
    const homeLine = q.wardId && q.wardId !== 'relay-zero'
      ? `<li><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg><span>Everyone starts at Home Base. Restore it and ${esc(place)} opens.</span></li>`
      : ''
    main.insertAdjacentHTML('beforeend', `<ul class="qi-facts">
      <li><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/></svg><span>HopeTrackers is a free, fan-made streaming game. Your usual BTS listening counts.</span></li>
      ${homeLine}</ul>`)
    actions.innerHTML = `<a class="qi-btn primary" href="${game()}">Create account</a><a class="qi-btn ghost" href="${game('&mode=signin')}">Log in</a>`
  }
  main.appendChild(actions)

  if (inApp) {
    const android = /Android/i.test(navigator.userAgent)
    main.insertAdjacentHTML('beforeend', `<div class="qi-inapp"><span>Opened in ${esc(inApp)}? Your sign-in stays in your usual browser.</span>${android
      ? `<a href="${esc(chromeIntent(location.href))}">Open in Chrome</a>`
      : '<em>Tap ••• then Open in browser</em>'}</div>`)
  }
  main.insertAdjacentHTML('beforeend', `<p class="qi-foot">${signedIn() ? 'Nothing happens until you confirm' : ended || full ? 'Sign in to see teams you can join' : 'Your invite is kept · No spot is held'}</p>
    <p class="qi-brand">OP: ReConnect · hopetrackers.org</p>`)
}

async function start() {
  const main = document.getElementById('qi')
  const id = idFromPage()
  if (!id) { main.innerHTML = '<p class="qi-loading">This invite link is incomplete.</p>'; return }
  const data = await loadData(id).catch(() => null)
  if (!data?.success) {
    main.innerHTML = '<section class="qi-gone"><h1>This invite has ended</h1><p>The link expired or was removed.</p><a class="qi-btn primary" href="/">Discover ReConnect</a></section>'
    return
  }
  render(main, id, data)
}

start()
