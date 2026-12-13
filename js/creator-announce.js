// One-time Creator Tags announcement, only for makers: agents with Badge or
// Playlist Maker access, or with credited creations (never the admin).
//
// Same localStorage-seen pattern as sweep-announce.js / exam-mode-announce.js,
// checked on each state update, never over another sheet or a War of Cards
// game. Who qualifies isn't in game state, so an unseen agent asks the server
// once (getMyCreator: the same counts and access as their Agent Card). An
// agent who isn't a maker is remembered as checked for a few days, so the
// question isn't repeated on every update; nothing polls.
//
//   contributor (a star in any tag): their tags, stars, counts and progress
//     to the next star, with "View my Agent Card".
//   starter (maker access, nothing live yet): how Creator Stars work, with a
//     shortcut to add their first badge photo or playlist.

import { el, esc, showOverlay, hideOverlay, getState } from './state.js'
import { call } from './api.js'
import { getAgentNo } from './session.js'
import { getScreen } from './router.js'
import { rcIcon } from './reconnect-icons.js'
import {
  CREATOR_KINDS, CREATOR_LABEL, CREATOR_UNIT, announceKind,
} from '../supabase/functions/op-reconnect/lib/creator-tags-rules.js'

const KEY = 'rc_creator_tags_intro:'
const RECHECK_MS = 3 * 86_400_000 // a non-maker is asked again after this (access can be granted later)
const ICON = { badge: 'palette', playlist: 'headphones' }
const MAKER_PAGE = { badge: 'badge-admin.html', playlist: 'playlist-maker.html' }

let pending = null // the one getMyCreator in flight this tab
let ready = null // { agentNo, own } waiting for a free overlay

const stars = (n) => '★'.repeat(Math.max(0, Math.min(5, n)))
const units = (kind, n) => CREATOR_UNIT[kind][n === 1 ? 0 : 1]

function stored(agentNo) {
  try { return localStorage.getItem(KEY + agentNo) } catch (_) { return '1' } // no storage: never show
}
function store(agentNo, v) {
  try { localStorage.setItem(KEY + agentNo, v) } catch (_) {}
}

/** Should this agent be asked about (or shown) the pop-up now? */
export function creatorIntroDue(value, now = Date.now()) {
  if (value === '1') return false
  const m = /^x:(\d+)$/.exec(String(value || ''))
  return !m || now - Number(m[1]) >= RECHECK_MS
}

const overlayFree = () => {
  if (document.body.classList.contains('ra-playing') || getScreen()?.name === 'runami') return false
  const overlay = document.getElementById('overlay')
  return !overlay || overlay.hidden
}

export function checkForCreatorAnnounce(state) {
  const agentNo = getAgentNo()
  if (!agentNo || !state?.player) return false
  if (ready && ready.agentNo !== agentNo) ready = null
  if (ready) return showIfFree()
  if (pending || !creatorIntroDue(stored(agentNo))) return false
  pending = call('getMyCreator', { agentNo }).then((res) => {
    if (!res?.success || getAgentNo() !== agentNo) return // try again on a later update
    const kind = announceKind(res.own)
    if (!kind) { store(agentNo, `x:${Date.now()}`); return }
    ready = { agentNo, own: res.own }
    showIfFree()
  }).catch(() => {}).finally(() => { pending = null })
  return false
}

function showIfFree() {
  if (!ready || !overlayFree()) return false
  const { agentNo, own } = ready
  ready = null
  store(agentNo, '1')
  showOverlay(creatorAnnounceSheet(own))
  return true
}

/** The progress line for one earned tag. */
function progressHtml(kind, t) {
  if (!t.next) return '<div class="cr-prog is-top"><span>Top star reached</span></div>'
  return `<div class="cr-prog"><span>${t.next.toGo} more ${esc(units(kind, t.next.toGo))} to reach <b>${stars(t.next.stars)}</b></span><div class="ac-bar"><i style="width:${t.next.pct}%"></i></div></div>`
}

export function creatorAnnounceHtml(own) {
  const kind = announceKind(own)
  if (kind === 'contributor') {
    const earned = CREATOR_KINDS.filter((k) => own[k]?.stars > 0)
    return `<div class="cr-ann">
      <span class="cr-spark">${rcIcon('sparkles')}</span>
      <h3>Your creativity deserves a spotlight!</h3>
      <p class="cr-sub">Your contributions now earn you Creator Stars on your Agent Card.</p>
      ${earned.map((k) => {
        const t = own[k]
        return `<div class="cr-tag-block">
          <span class="ac-tag is-${k}${t.stars >= 5 ? ' is-gold' : ''} is-static">${rcIcon(ICON[k])}<span>${esc(CREATOR_LABEL[k])}</span><b aria-label="${t.stars} stars">${stars(t.stars)}</b></span>
          <p class="cr-count">${t.count} ${esc(units(k, t.count))} contributed</p>
          ${progressHtml(k, t)}
        </div>`
      }).join('')}
      <p class="cr-thanks">Thank you for making HT a little more&nbsp;special&nbsp;💜</p>
      <button type="button" class="btn btn-primary cr-btn" data-cr-card>View my Agent Card</button>
      <button type="button" class="cr-later" data-cr-later>Maybe later</button>
    </div>`
  }
  if (kind === 'starter') {
    const can = CREATOR_KINDS.filter((k) => own[k]?.canMake)
    const what = can.length > 1 ? 'a badge photo or playlist' : can[0] === 'badge' ? 'a badge photo' : 'a playlist'
    return `<div class="cr-ann">
      <span class="cr-spark">${rcIcon('sparkles')}</span>
      <h3>Unlock your first Creator Star</h3>
      <p class="cr-sub">Makers now get a tag on their Agent Card, with up to five stars for the work that goes live. Add ${what} to earn your first star.</p>
      <div class="cr-tags-row">${can.map((k) => `<span class="ac-tag is-${k} is-static is-preview">${rcIcon(ICON[k])}<span>${esc(CREATOR_LABEL[k])}</span><b>★</b></span>`).join('')}</div>
      <p class="cr-thanks">Thank you for being one of HT’s makers&nbsp;💜</p>
      ${can.map((k, i) => `<a class="btn ${i ? 'btn-ghost' : 'btn-primary'} cr-btn" href="${MAKER_PAGE[k]}">${rcIcon(ICON[k])}${k === 'badge' ? 'Add my first badge photo' : 'Add my first playlist'}</a>`).join('')}
      <button type="button" class="cr-later" data-cr-later>Maybe later</button>
    </div>`
  }
  return ''
}

export function creatorAnnounceSheet(own) {
  const sheet = el('div', 'sheet ac-sheet cr-sheet')
  sheet.setAttribute('aria-label', 'Creator Stars')
  sheet.innerHTML = creatorAnnounceHtml(own)
  sheet.querySelector('[data-cr-later]')?.addEventListener('click', hideOverlay)
  const view = sheet.querySelector('[data-cr-card]')
  if (view) {
    view.onclick = async () => {
      const key = getState()?.player?.card?.cardKey
      if (!key) { hideOverlay(); return }
      const { openAgentCard } = await import('./agent-card.js')
      openAgentCard(key)
    }
  }
  return sheet
}
