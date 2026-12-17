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

const SEEN_KEY = 'rc_seen_collection_badges:'
const LATE_REVEAL_MS = 24 * 3600_000
const pending = new Set()
// New badges waiting for their reveal. They are written to the seen list
// only when the reveal is on screen, so closing the app first keeps them.
const held = new Set()
const queue = []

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
  readyHook?.()
}

/** The pop-up queue (popup-queue.js) calls this when it is the badges'
 *  turn: shows the next reveal for this agent, or returns false. Nothing
 *  here opens a reveal on its own, so it can never jump the queue. */
export function showNextBadgeReveal(agentNo) {
  // A reveal loaded for another agent signed in earlier in this tab is
  // dropped; theirs is still unseen and comes back when they sign in.
  while (queue.length && queue[0].agentNo !== agentNo) {
    for (const id of queue.shift().ids || []) held.delete(id)
  }
  if (!queue.length) return false
  const next = queue.shift()
  showOverlay(unlockSheet(next.badge, next.additional, next.state))
  // On screen now: only now are these badges seen.
  const seenNow = readSeen(next.agentNo) || new Set()
  for (const id of next.ids || []) { seenNow.add(id); held.delete(id) }
  writeSeen(next.agentNo, seenNow)
  return true
}

let readyHook = null
/** popup-queue.js: run me when badges finish loading. */
export function onBadgesReady(fn) { readyHook = fn }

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
  view.onclick = () => showOverlay(badgeDrawerSheet(getState() || state))
  const later = el('button', 'btn btn-ghost', 'Continue')
  later.onclick = hideOverlay
  actions.append(view)
  if (Object.hasOwn(BADGE_MILESTONES,badge.templateId)) actions.append(badgeShareControls(badge.badgeId))
  actions.append(keepInDiaryControl({ kind: 'badge', ref: badge.badgeId, close: hideOverlay }))
  actions.append(later)
  sheet.appendChild(actions)
  return sheet
}
