// One-time Badge Collection reveal. Existing badges establish the local
// baseline on first use; only IDs first seen afterward get a celebration.
// Multiple badges earned in one server update are grouped into one reveal so
// a district restoration never turns into several blocking popups.

import { call } from './api.js'
import { isFramedArt } from './badge-frames.js'
import { badgeDrawerSheet, badgeStory } from './badge-drawer.js'
import { collectionBadgeIds } from './badges.js'
import { keepInDiaryControl } from './diary-keep.js'
import { getAgentNo } from './session.js'
import { el, esc, getState, hideOverlay, showOverlay } from './state.js'
import { badgeShareControls } from './badge-share.js'
import { BADGE_MILESTONES } from '../supabase/functions/op-reconnect/lib/badge-share-layout.js'
import { popupBlocked } from './popup-gate.js'

const SEEN_KEY = 'rc_seen_collection_badges:'
const LATE_REVEAL_MS = 24 * 3600_000
const pending = new Set()
// New badges waiting for their reveal. They are written to the seen list
// only when the reveal is on screen, so closing the app first keeps them.
const held = new Set()
const queue = []
let showing = false
let pumpTimer = null

function readSeen(agentNo) {
  try {
    const raw = localStorage.getItem(SEEN_KEY + agentNo)
    return raw === null ? null : new Set(JSON.parse(raw))
  } catch (_) { return null }
}

function writeSeen(agentNo, ids) {
  try { localStorage.setItem(SEEN_KEY + agentNo, JSON.stringify([...ids])) } catch (_) {}
}

export async function checkForBadgeUnlocks(state) {
  const agentNo = getAgentNo()
  if (!agentNo || !state?.joined) return
  const currentIds = collectionBadgeIds(state)
  const seen = readSeen(agentNo)

  // Do not replay every existing badge the first time this version loads.
  if (seen === null) { writeSeen(agentNo, new Set(currentIds)); return }

  const fresh = currentIds.filter((id) => !seen.has(id) && !pending.has(id) && !held.has(id))
  if (!fresh.length) return
  fresh.forEach((id) => pending.add(id))

  const res = await call('getBadgeCollection', { agentNo })
  fresh.forEach((id) => pending.delete(id))
  if (!res.success) return // retry on the next state refresh

  const newBadges = (res.earned || []).filter((e) => fresh.includes(e.badgeId))
  const newIds = new Set(newBadges.map((e) => e.badgeId))
  const nextSeen = readSeen(agentNo) || seen
  fresh.forEach((id) => { if (!newIds.has(id)) nextSeen.add(id) })
  writeSeen(agentNo, nextSeen)
  if (!newBadges.length) return
  newIds.forEach((id) => held.add(id))

  // Lead with the rarest/newest badge and acknowledge the rest in one card.
  newBadges.sort((a, b) => Number(b.rarity === 'rare') - Number(a.rarity === 'rare')
    || new Date(b.earnedAt || 0) - new Date(a.earnedAt || 0))
  queue.push({ badge: newBadges[0], additional: newBadges.length - 1, state, agentNo, ids: [...newIds] })
  pumpRevealQueue()
}

function pumpRevealQueue() {
  if (showing || !queue.length) return
  const overlay = document.getElementById('overlay')
  // Wait for any open sheet, a chat-like room, Settings, a hidden tab, and
  // for a War of Cards match to end (the 10th win's Card Champion badge can
  // land while the next round is on). Same rule as every pop-up (popup-gate.js).
  if (popupBlocked()) {
    clearTimeout(pumpTimer)
    pumpTimer = setTimeout(pumpRevealQueue, 650)
    return
  }
  showing = true
  const next = queue.shift()
  const sheet = unlockSheet(next.badge, next.additional, next.state)
  showOverlay(sheet)
  // On screen now: only now are these badges seen.
  const seenNow = readSeen(next.agentNo) || new Set()
  for (const id of next.ids || []) { seenNow.add(id); held.delete(id) }
  writeSeen(next.agentNo, seenNow)

  // Backdrop taps and Escape also dismiss shared overlays. Observe that path
  // so the reveal queue never gets stuck waiting for a button-only cleanup.
  const observer = new MutationObserver(() => {
    if (!overlay || overlay.hidden || !overlay.contains(sheet)) {
      showing = false
      observer.disconnect()
      setTimeout(pumpRevealQueue, 0)
    }
  })
  observer.observe(overlay, { childList: true, attributes: true, attributeFilter: ['hidden'] })
}

export function unlockSheet(badge, additional, state) {
  const rare = badge.rarity === 'rare'
  // A badge earned well before this reveal (one the app failed to announce
  // at the time) is welcomed as a catch-up, not as something just unlocked.
  const earnedMs = Date.parse(badge.earnedAt || '')
  const late = Number.isFinite(earnedMs) && Date.now() - earnedMs > LATE_REVEAL_MS
  const earnedOn = late ? new Date(earnedMs).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : ''
  const sheet = el('div', 'sheet badge-unlock' + (rare ? ' is-rare' : '') + (isFramedArt(badge.artFrame) ? ' is-polaroid' : ''))
  const art = badge.artworkUrl
    ? `<img src="${esc(badge.artworkUrl)}" alt="" decoding="async">`
    : `<span>${rare ? '🎖️' : '◇'}</span>`
  sheet.innerHTML = `
    <div class="bgu-rays" aria-hidden="true"></div>
    <div class="bgu-eyebrow">${late ? `◇ EARNED EARLIER${earnedOn ? ` · ${esc(earnedOn)}` : ''}` : rare ? '✦ RARE BADGE FOUND' : '◇ BADGE UNLOCKED'}</div>
    <div class="bgu-art"><div class="bgu-scan" aria-hidden="true"></div>${art}</div>
    <div class="bgu-name">${esc(badge.name)}</div>
    <p class="bgu-story">${esc(badgeStory(badge, state))}</p>
    ${additional ? `<div class="bgu-more">+${additional} more badge${additional === 1 ? '' : 's'} added to your collection</div>` : ''}
    <div class="bgu-saved">Saved in your Badge Collection</div>
  `
  const actions = el('div', 'bgu-actions')
  const view = el('button', 'btn btn-primary', 'View Collection')
  view.onclick = () => {
    showing = false
    showOverlay(badgeDrawerSheet(getState() || state))
    setTimeout(pumpRevealQueue, 0)
  }
  const later = el('button', 'btn btn-ghost', 'Continue')
  later.onclick = () => {
    showing = false
    hideOverlay()
    setTimeout(pumpRevealQueue, 0)
  }
  actions.append(view)
  if (Object.hasOwn(BADGE_MILESTONES,badge.templateId)) actions.append(badgeShareControls(badge.badgeId))
  actions.append(keepInDiaryControl({ kind: 'badge', ref: badge.badgeId, close: () => { showing = false; hideOverlay(); setTimeout(pumpRevealQueue, 0) } }))
  actions.append(later)
  sheet.appendChild(actions)
  return sheet
}
