// Agent Pack — currencies and things the agent owns. Nothing else.
//
// Redesigned as a spy/field-kit: a compact Agent ID card, then a case
// illustrated entirely in CSS (see reconnect.css's "Agent Pack — the case"
// block) with fitted compartments for the four spendable resources and a
// front pocket for Backup Pass/Tickets, then collectibles clearly outside
// the case. Iterated as a standalone preview (pack-preview.
// html, kept in the repo for history) against real data shapes before this
// file was rewritten to use the genuine getGameState() response and every
// real action (moveItem/useTicket via items.js's itemSheet, magicShopSheet,
// badgeDrawerSheet, openBackupPassFlow) — nothing about what
// any tap actually DOES changed, only how the screen looks.
//
// Every tool moved to the screen where it's actually used instead of sitting
// behind a second tap here:
//   - Agent Manual → Settings ("How to Play", screen-settings.js)
//   - Weekly Mission Board → the district screen (ui-district.js)
//   - The 148 Protocol → the district screen, as "Build today's stream
//     queue" (ui-district.js) — it's an action for finishing goals, not
//     inventory
//   - Personal Charge → tapping the ARMY Bomb itself on the World screen
//     (screen-world.js's coreBlock)
//   - Magic Shop → the City Map, as its own special location beside Candy
//     Star (city-map.js's toolMarker) — it's somewhere you GO to get/spend
//     things, not inventory you already hold. What you already own (Wings
//     included) still shows here as a read-only compartment below; only the
//     buy/claim actions moved.
// Badge Drawer is the one thing left that doesn't belong on any other
// screen, so it stays here as Quick Access.

import { el, esc, showOverlay, hideOverlay, getState, setState, toast } from './state.js'
import { isFramedArt } from './badge-frames.js'
import { photoOnly, photoOnlyCached } from './badge-photo-only.js'
import { getAgentNo } from './session.js'
import { call } from './api.js'
import { badgeDrawerSheet } from './badge-drawer.js'
import { itemArt, itemSheet, RARITY } from './items.js'
import { openBackupPassFlow, openBackupHelpFlow, countOpenBackupRequests } from './backup-pass.js'
import { recelebrateKeepsake } from './arirang-recelebrate.js'
import { libKeepsake } from './love-is-blind-venue.js'
import { packIcon } from './pack-icons.js'
import { goDiary } from './router.js'
import { cachedDiaryTheme, closedDiaryObject, rememberDiaryTheme } from './screen-diary.js'
import { importantDatesOn, nextImportantDate } from '../supabase/functions/op-reconnect/lib/diary-dates.js'
import { collectibleWeeklyXp, COLLECTION_WEEKLY_CAP } from '../supabase/functions/op-reconnect/lib/collectible-values.js'
import { kstMidnightLabel, shortReset, COLLECTION_XP_ROWS, collectionChip } from './collection-xp-ui.js'
import { collectibleTile, collectionContext, isPackObject } from './collectible-tile.js'

/* ── Agent ID ─────────────────────────────────────────────────────────── */
function agentIdCard(state) {
  const p = state?.player || {}
  const card = el('div', 'aid-card')
  card.appendChild(el('div', 'aid-scanline'))
  const top = el('div', 'aid-top')
  const photo = el('div', 'aid-photo')
  // A Polaroid badge shows just the photo inside its frame, like any other
  // badge (badge-photo-only.js). Until that cut is ready, the whole Polaroid.
  const frame = isFramedArt(p.equippedBadgeArtwork?.artFrame) ? p.equippedBadgeArtwork.artFrame : null
  const photoOnlySrc = frame && p.equippedBadgeArtwork?.artworkUrl ? photoOnlyCached(p.equippedBadgeArtwork.artworkUrl, frame) : null
  const artworkUrl = photoOnlySrc || p.equippedBadgeArtwork?.artworkUrl
  // The photo with its ✎ framing tool — any badge photo, including the
  // photo cut out of a Polaroid.
  const paintPhoto = (url) => {
    const crop = p.avatarCrop || { x: 50, y: 50, zoom: 1 }
    photo.classList.remove('is-polaroid')
    photo.innerHTML = `<img src="${esc(url)}" alt="" style="object-position:${crop.x}% ${crop.y}%; transform:scale(${crop.zoom})">`
    // A photo the player equipped themselves is worth letting them frame
    // themselves — object-fit:cover on a 52x52 square can otherwise crop
    // an arbitrary badge photo's interesting part right out of view.
    const adjust = el('button', 'aid-photo-adjust', '✎')
    adjust.type = 'button'
    adjust.setAttribute('aria-label', 'Adjust photo framing')
    adjust.onclick = (e) => { e.stopPropagation(); showOverlay(avatarAdjustSheet(url, crop)) }
    photo.appendChild(adjust)
  }
  if (artworkUrl && frame && !photoOnlySrc) {
    // The cut isn't ready yet: the whole Polaroid for a moment, then the
    // photo with its ✎ as soon as the cut is made.
    photo.classList.add('is-polaroid')
    photo.innerHTML = `<img src="${esc(artworkUrl)}" alt="">`
    photoOnly(artworkUrl, frame).then((src) => { if (src && photo.isConnected) paintPhoto(src) })
  } else if (artworkUrl) {
    paintPhoto(artworkUrl)
  } else {
    photo.innerHTML = `<span class="aid-photo-fallback">${packIcon('agent')}</span>`
  }
  const info = el('div', 'aid-info')
  info.appendChild(el('div', 'aid-codename', esc(p.codename || '')))
  // The level name and level, worded as the HUD strip words them
  // (ui-hud.js: level.name · Level n). The rank title was dropped from this
  // line at the player's request; the agent number lives in the strip below.
  info.appendChild(el('div', 'aid-meta', `${p.level?.name ? `${esc(p.level.name)} · ` : ''}Level ${p.level?.level ?? '—'}`))
  // A dossier header keeps the card an agent file rather than a profile:
  // the file label on the left, the agent's status on the right, which also
  // gives the codename the full width of its own row.
  const head = el('div', 'aid-head', '<span class="aid-file">Agent dossier</span>')
  head.appendChild(el('div', 'aid-active', '<i></i>Active'))
  card.appendChild(head)
  top.append(photo, info)
  card.appendChild(top)

  const strip = el('div', 'aid-strip')
  strip.innerHTML = `
    <span><b>District</b><em>${esc(state?.activeDistrict?.name || '—')}</em></span>
    <span><b>Streak</b><em>${p.streak?.current ?? 0} days</em></span>
    <span class="aid-id-no"><b>Agent ID</b><em>${esc(getAgentNo() || '—')}</em></span>
  `
  card.appendChild(strip)

  // :hover covers desktop; touch devices get the same hologram/badge-shine
  // beat on tap instead, since there's no hover state to trigger it.
  card.addEventListener('click', () => {
    card.classList.add('is-shimmer')
    setTimeout(() => card.classList.remove('is-shimmer'), 1000)
  })
  return card
}

/** Lets the player pan/zoom their equipped badge photo within the ID
 *  card's small square frame — drag to reposition, slider to zoom.
 *  Saved as object-position + scale, applied wherever the photo renders. */
function avatarAdjustSheet(artworkUrl, initialCrop) {
  let crop = { ...initialCrop }
  const sheet = el('div', 'sheet')
  sheet.appendChild(el('div', 'eyebrow', '✎ ADJUST PHOTO'))
  sheet.appendChild(el('p', 'muted', 'Drag to reposition. Use the slider to zoom in.'))

  const frame = el('div', 'avatar-crop-frame')
  const img = document.createElement('img')
  img.src = artworkUrl
  img.alt = ''
  img.draggable = false
  frame.appendChild(img)
  sheet.appendChild(frame)

  const applyCrop = () => {
    img.style.objectPosition = `${crop.x}% ${crop.y}%`
    img.style.transform = `scale(${crop.zoom})`
  }
  applyCrop()

  let dragging = false
  let lastX = 0
  let lastY = 0
  const onPointerDown = (e) => {
    dragging = true
    lastX = e.clientX
    lastY = e.clientY
    frame.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e) => {
    if (!dragging) return
    const rect = frame.getBoundingClientRect()
    const dx = e.clientX - lastX
    const dy = e.clientY - lastY
    lastX = e.clientX
    lastY = e.clientY
    crop.x = Math.min(100, Math.max(0, crop.x - (dx / rect.width) * 100))
    crop.y = Math.min(100, Math.max(0, crop.y - (dy / rect.height) * 100))
    applyCrop()
  }
  const onPointerUp = () => { dragging = false }
  frame.addEventListener('pointerdown', onPointerDown)
  frame.addEventListener('pointermove', onPointerMove)
  frame.addEventListener('pointerup', onPointerUp)
  frame.addEventListener('pointercancel', onPointerUp)

  const zoomRow = el('div', 'avatar-crop-zoom')
  zoomRow.innerHTML = '<span>Zoom</span>'
  const zoomInput = document.createElement('input')
  zoomInput.type = 'range'
  zoomInput.min = '1'
  zoomInput.max = '2'
  zoomInput.step = '0.05'
  zoomInput.value = String(crop.zoom)
  zoomInput.oninput = () => { crop.zoom = Number(zoomInput.value); applyCrop() }
  zoomRow.appendChild(zoomInput)
  sheet.appendChild(zoomRow)

  const reset = el('button', 'btn btn-ghost avatar-crop-reset', 'Reset')
  reset.type = 'button'
  reset.onclick = () => { crop = { x: 50, y: 50, zoom: 1 }; zoomInput.value = '1'; applyCrop() }
  sheet.appendChild(reset)

  const actions = el('div', 'avatar-crop-actions')
  const cancel = el('button', 'btn btn-ghost', 'Cancel')
  cancel.type = 'button'
  cancel.onclick = hideOverlay
  const save = el('button', 'btn btn-primary', 'Save')
  save.type = 'button'
  save.onclick = async () => {
    save.disabled = true
    const res = await call('setAvatarCrop', { agentNo: getAgentNo(), crop })
    if (!res.success) { toast(res.error || "Couldn't save"); save.disabled = false; return }
    const current = getState()
    setState({ ...current, player: { ...current.player, avatarCrop: res.avatarCrop } })
    toast('Photo framing saved')
    hideOverlay()
  }
  actions.append(cancel, save)
  sheet.appendChild(actions)

  return sheet
}

/* ── Bag compartments ─────────────────────────────────────────────────── */
const SLOT_DEFS = [
  { key: 'chargeCells', cls: 'slot-cell', icon: '⚡', label: 'Charge Cells',
    desc: 'Powers your ARMY Bomb. Earned from Album Goal streams.' },
  { key: 'wings', cls: 'slot-wing', icon: '🪽', label: 'Wings',
    desc: 'Spent on the Candy Star Generator. Bought with XP in the Magic Shop.' },
  { key: 'streakFreezeCharges', cls: 'slot-freeze', icon: '🧊', label: 'Streak Freeze',
    desc: 'Protects your streak for one missed day.' },
  { key: 'deadlineExtensionCharges', cls: 'slot-ext', icon: '⏳', label: 'Extension',
    desc: 'Adds extra days to a district\'s restoration deadline.' },
]

function slotDetailSheet(def, value, cellProgress) {
  const progressLine = cellProgress
    ? `<p class="muted"><b style="color:var(--text)">${cellProgress.remaining} more stream${cellProgress.remaining === 1 ? '' : 's'}</b> in this district's Album Goals until your next cell.</p>`
    : ''
  const sheet = el('div', 'sheet')
  sheet.append(el('div', 'eyebrow', esc(def.label)))
  sheet.appendChild(el('div', '', `
    <div style="font-size:38px; text-align:center; margin:10px 0;">${def.icon}</div>
    <p class="muted" style="text-align:center; font-family:var(--disp); font-size:20px; font-weight:800; color:var(--text);">${value}</p>
    <p class="muted">${esc(def.desc)}</p>
    ${progressLine}
  `))
  const close = el('button', 'btn btn-ghost', 'Close')
  close.style.marginTop = '14px'
  close.onclick = hideOverlay
  sheet.appendChild(close)
  return sheet
}

function compartments(state) {
  const p = state?.player || {}
  const cellProgress = state?.activeDistrict?.chargeCellProgress
  const grid = el('div', 'bag-compartments')
  for (const def of SLOT_DEFS) {
    const value = p[def.key] || 0
    const slot = el('button', `slot ${def.cls}${value ? '' : ' is-empty'}`)
    slot.type = 'button'
    // Real progress data exists only for Charge Cells — every other
    // resource has no "toward next" number anywhere in the app, so no fill
    // bar is drawn for them rather than faking one.
    const fillHtml = def.key === 'chargeCells' && cellProgress
      ? `<span class="slot-fill"><span class="slot-fill-bar" style="width:${Math.min(100, Math.round(cellProgress.streams / cellProgress.required * 100))}%"></span></span>`
      : ''
    slot.innerHTML = `
      <span class="slot-icon">${packIcon(def.key)}</span>
      <span class="slot-val">${value}</span>
      <span class="slot-label">${esc(def.label)}</span>
      ${fillHtml}
    `
    slot.onclick = () => showOverlay(slotDetailSheet(def, value, def.key === 'chargeCells' ? cellProgress : null))
    grid.appendChild(slot)
  }
  return grid
}

function frontPocket(state) {
  const items = state.items || []
  const wrap = el('div', 'bag-pocket')
  wrap.appendChild(el('span', 'pocket-seam-label', 'Front pocket'))
  const grid = el('div', 'pocket-items')

  const backupAll = items.filter((i) => i.itemId === 'backup-pass' && !i.usedAt)
  const backup = backupAll[0]
  const backupSlot = el('button', 'pocket-slot' + (backup ? '' : ' is-locked'))
  backupSlot.type = 'button'
  backupSlot.innerHTML = `
    <span class="ps-icon">${packIcon('backupPass')}</span>
    <span class="ps-text"><span class="ps-name">Backup Pass</span><span class="ps-status">${backupAll.length
      ? 'Tap to open'
      : 'Earn one from a Supply Chest'}</span></span>
    <span class="ps-qty${backupAll.length ? ' is-ready' : ''}">${backupAll.length}</span>
    ${backup ? `<span class="ps-go">${packIcon('chevron')}</span>` : ''}
  `
  if (backup) backupSlot.onclick = () => openBackupPassFlow(backup)
  else backupSlot.disabled = true
  grid.appendChild(backupSlot)

  // The other half of Backup Pass: answering someone else's. Helping costs
  // nothing and needs no pass of your own, so this slot is never locked —
  // and without it no request could ever be joined at all (see
  // backup-pass.js's helper section).
  const helpSlot = el('button', 'pocket-slot')
  helpSlot.type = 'button'
  helpSlot.innerHTML = `
    <span class="ps-icon">${packIcon('helpAgent')}</span>
    <span class="ps-text"><span class="ps-name">Help an agent</span><span class="ps-status">See who needs backup</span></span>
    <span class="ps-go">${packIcon('chevron')}</span>
  `
  helpSlot.onclick = () => openBackupHelpFlow()
  grid.appendChild(helpSlot)
  // Live count, fetched after paint so the Pack never waits on it.
  queueMicrotask(async () => {
    const n = await countOpenBackupRequests()
    if (n === null || !helpSlot.isConnected) return
    const status = helpSlot.querySelector('.ps-status')
    status.textContent = n === 0 ? 'Nobody needs backup right now'
      : `${n} ${n === 1 ? 'agent needs' : 'agents need'} backup`
    if (n > 0) helpSlot.classList.add('is-live')
  })

  const tickets = items.filter((i) => i.kind === 'ticket')
  const unusedTickets = tickets.filter((i) => !i.usedAt)
  const ticketSlot = el('button', 'pocket-slot' + (tickets.length ? '' : ' is-locked'))
  ticketSlot.type = 'button'
  ticketSlot.innerHTML = `
    <span class="ps-icon">${packIcon('tickets')}</span>
    <span class="ps-text"><span class="ps-name">Tickets</span><span class="ps-status">${unusedTickets.length ? `${unusedTickets.length} ready` : tickets.length ? 'All used' : 'None yet'}</span></span>
    ${tickets.length ? `<span class="ps-go">${packIcon('chevron')}</span>` : ''}
  `
  if (tickets.length) {
    // The real "Use the ticket" action lives in itemSheet — reused
    // directly, not reimplemented, so Launch the Voyage keeps working
    // exactly as it did before this screen's layout changed.
    // One ticket opens straight to it; several (used ones included, now the
    // Recovered Objects filters are gone) open a short list of them all.
    ticketSlot.onclick = () => showOverlay(tickets.length === 1 ? itemSheet(tickets[0]) : ticketListSheet(tickets))
  } else {
    ticketSlot.disabled = true
  }
  grid.appendChild(ticketSlot)

  wrap.appendChild(grid)
  return wrap
}

function agentBag(state) {
  const wrap = el('div', 'bag-wrap')
  const handle = el('div', 'bag-handle')
  handle.append(el('span', 'bag-handle-rivet l'), el('span', 'bag-handle-rivet r'))
  wrap.appendChild(handle)
  const body = el('div', 'bag-body')
  body.appendChild(el('div', 'bag-seam'))
  const emblem = el('div', 'bag-emblem')
  for (let i = 0; i < 7; i++) emblem.appendChild(el('span'))
  body.appendChild(emblem)
  const header = el('div', 'bag-header')
  header.innerHTML = `<span class="bag-title">Field kit</span>`
  const zip = el('div', 'bag-zip')
  for (let i = 0; i < 8; i++) zip.appendChild(el('i'))
  zip.appendChild(el('div', 'bag-zip-pull'))
  header.appendChild(zip)
  body.appendChild(header)
  body.appendChild(compartments(state))
  body.appendChild(frontPocket(state))
  wrap.appendChild(body)
  return wrap
}

/* ── weekly collection XP (lib/collectible-rewards.ts pays it) ── */

/** One compact strip: this week's collection XP against the cap, and what
 *  it takes to earn (or when it starts / resets). */
function collectionXpStrip(state) {
  const c = state.collection
  if (!c) return null
  const box = el('button', 'cx-strip')
  box.type = 'button'
  const pct = Math.max(0, Math.min(100, Math.round((c.earned / (c.cap || COLLECTION_WEEKLY_CAP)) * 100)))
  // The start is Monday 00:00 KST, shown in the viewer's own time zone
  // (Sunday 8:30 PM in India), with its day and time so it can't read a day off.
  const note = !c.started ? `Starts ${kstMidnightLabel(c.startsWeek)} · place collectibles in districts you restored`
    : c.qualified ? (c.earned >= c.cap ? `Weekly max reached · resets ${shortReset(c.resetsAt)}` : `Resets ${shortReset(c.resetsAt)}`)
    : `Unlock: ${c.plays}/${c.qualifyPlays} goal-song plays, restore a district, or ${c.qualifyPlays} ReConnect plays this week`
  box.innerHTML = `
    <span class="cx-top"><span class="cx-title">Collection XP</span><span class="cx-amount"><b>${c.earned}</b> / ${c.cap} this week</span></span>
    <span class="cx-bar"><i style="width:${pct}%"></i></span>
    <span class="cx-note">${esc(note)}</span>`
  box.setAttribute('aria-label', `Collection XP: ${c.earned} of ${c.cap} this week. ${note}. Tap for how it works.`)
  box.onclick = () => showOverlay(collectionXpSheet(c))
  return box
}

function collectionXpSheet(c) {
  const sheet = el('div', 'sheet cx-sheet')
  sheet.appendChild(el('div', 'eyebrow', 'COLLECTION XP'))
  // Same rules as How to Play → Weekly Collection XP (agent-manual.js), in brief.
  sheet.appendChild(el('p', 'cx-sheet-lede', `Collectibles placed in districts you've personally restored earn XP once a week, up to ${c.cap} XP. Unlock each week with ${c.qualifyPlays} qualifying goal-song plays, a restored district, or ${c.qualifyPlays} qualifying ReConnect plays while helping another team.`))
  sheet.appendChild(el('ul', 'cx-values', COLLECTION_XP_ROWS.map(([n, xp]) => `<li><span>${esc(n)}</span><b>${xp} XP</b></li>`).join('')))
  sheet.appendChild(el('p', 'cx-sheet-foot', 'The type sets the XP, not the rarity. Each unique collectible earns once a week; duplicate copies don’t add. Collectibles in your Pack, tickets and Backup Passes don’t earn. Resets every Sunday at 8:30 PM IST.'))
  const close = el('button', 'btn btn-primary', 'Got it')
  close.onclick = hideOverlay
  sheet.appendChild(close)
  return sheet
}

/** The shared HUD ReConnect button, moved under the Pack title the way City
 *  moves it into its flow (screen-world.js). The element renderHud() built is
 *  reused as is, so its visibility, live label, unread badge and tap target
 *  (the active district) are exactly the HUD's; only its look changes, to the
 *  compact action row. Dropping the id stops the next HUD-first repaint from
 *  finding this copy while the old Pack scene is still mounted. */
function packReconnectRow() {
  const button = document.getElementById('hudReconnectStatus')
  if (!button) return null
  const statusText = button.querySelector('b')?.textContent?.trim() || 'Open ReConnect'
  const icon = button.querySelector('span')
  if (icon) {
    icon.className = 'pack-reconnect-icon'
    icon.setAttribute('aria-hidden', 'true')
    icon.innerHTML = packIcon('users')
  }
  const unread = button.querySelector('.hud-reconnect-chat-badge')
  if (unread) unread.textContent = unread.textContent.replace('\u{1F4AC}', '').trim()
  const go = button.querySelector(':scope > i')
  if (go) { go.className = 'pack-reconnect-go'; go.setAttribute('aria-hidden', 'true'); go.innerHTML = packIcon('chevron') }
  if (!button.hasAttribute('aria-label')) button.setAttribute('aria-label', `ReConnect. ${statusText}`)
  button.removeAttribute('id')
  button.classList.add('pack-reconnect-notice')
  return button
}

/** Every ticket, ready ones first, each opening its own details (Use the
 *  ticket, Move to Pack) — so a used or placed ticket is never out of reach. */
function ticketListSheet(tickets) {
  const sheet = el('div', 'sheet ticket-list-sheet')
  sheet.appendChild(el('div', 'eyebrow', 'FRONT POCKET'))
  sheet.appendChild(el('h3', '', 'Tickets'))
  const list = el('div', 'placed-list')
  const sorted = [...tickets].sort((a, b) => (a.usedAt ? 1 : 0) - (b.usedAt ? 1 : 0))
  for (const t of sorted) {
    const row = el('button', 'placed-row')
    row.type = 'button'
    const status = t.usedAt ? 'Used' : t.districtId ? `Ready · placed in ${t.districtName || 'a district'}` : 'Ready to use'
    row.innerHTML = `<span class="pr-thumb">${itemArt(t)}</span><span class="pr-text"><b>${esc(t.name)}</b><small>${esc(status)}</small></span>`
    row.setAttribute('aria-label', `${t.name}, ${status}`)
    row.onclick = () => showOverlay(itemSheet(t))
    list.appendChild(row)
  }
  sheet.appendChild(list)
  return sheet
}

// Placed list: first few rows, then "View all" (kept across poll re-renders).
let placedExpanded = false

/** One placed collectible as a compact row: thumbnail, name, where, and its
 *  weekly XP status (collection-xp-ui.js, same words as the tiles). */
function placedRow(item, ctx, onOpen) {
  const row = el('button', `placed-row ${(RARITY[item.rarity] || RARITY.common).cls}`)
  row.type = 'button'
  const weekly = collectibleWeeklyXp(item)
  const isEarning = !!ctx?.earning?.has(item.id)
  const where = ctx?.restoredIds?.has(item.districtId) ? 'restored' : 'unowned'
  const chip = item.usedAt ? null : collectionChip(weekly, where, !isEarning && !!ctx?.countedIds?.has(item.itemId), isEarning && !!ctx?.earned?.has(item.itemId), ctx?.collection)
  const place = item.usedAt ? 'Used' : item.districtName || 'A district'
  row.innerHTML = `
    <span class="pr-thumb">${itemArt(item)}</span>
    <span class="pr-text"><b>${esc(item.name)}</b><small>${esc(place)}</small></span>
    ${chip ? `<span class="co-xp pr-xp is-${chip.state}">${esc(chip.text)}</span>` : ''}`
  row.setAttribute('aria-label', `${item.name}, ${place}${chip ? `, ${chip.text}` : ''}`)
  row.onclick = () => onOpen(item)
  return row
}

export function renderResources(container, state) {
  container.innerHTML = ''
  const wrap = el('div', 'res-screen')

  wrap.appendChild(el('div', 'pack-head', `
    <h1 class="pack-title"><span class="pack-title-icon">${packIcon('backpack')}</span>Agent Pack</h1>
  `))

  const reconnectRow = packReconnectRow()
  if (reconnectRow) wrap.appendChild(reconnectRow)
  wrap.appendChild(agentIdCard(state))
  wrap.appendChild(agentBag(state))

  // ── Merch — Backup Pass/Tickets now live in the case's front pocket
  // above, so they're excluded here to avoid showing the same item twice.
  const allItems = state.items || []
  const items = allItems.filter(isPackObject)
  const inPack = items.filter((i) => !i.districtId).length
  const placed = items.length - inPack

  const section = el('div', 'pack-section pack-after-bag', `
    <span class="ps-title">Recovered Objects</span>
    <span class="ps-count">${inPack} in Pack &middot; ${placed
      ? `<button type="button" class="ps-count-link" aria-label="Jump to your ${placed} placed collectibles">${placed} placed</button>`
      : '0 placed'}</span>
  `)
  wrap.appendChild(section)

  const cxStrip = items.length ? collectionXpStrip(state) : null
  if (cxStrip) wrap.appendChild(cxStrip)

  if (!items.length) {
    wrap.appendChild(el('div', 'dim pack-hint', 'Restore a district to find your first thing worth keeping.'))
  } else {
    const ctx = collectionContext(state)
    const open = (item) => showOverlay(itemSheet(item))

    // In your Pack: only what can still be placed, as the artwork gallery.
    // Copies of one collectible share a tile (×N); a copy that's placed
    // elsewhere doesn't hide the ones still in the Pack.
    wrap.appendChild(el('div', 'pack-sub', `<span>In your Pack</span><small>Ready to place in a district</small>`))
    const unplaced = items.filter((i) => !i.districtId && !i.usedAt)
    if (!unplaced.length) {
      wrap.appendChild(el('div', 'dim pack-hint', 'Everything is placed. New finds land here.'))
    } else {
      const groups = new Map()
      for (const it of unplaced) {
        const g = groups.get(it.itemId)
        if (g) g.count++
        else groups.set(it.itemId, { item: it, count: 1 })
      }
      const grid = el('div', 'collection-shelf')
      for (const { item, count } of groups.values()) grid.appendChild(collectibleTile(item, ctx, { onPick: open, count, showPlace: false }))
      wrap.appendChild(grid)
    }

    // Placed in districts: a compact list — the full artwork lives in each
    // district's ARMY's Corner. Tap a row for its details (Move to Pack).
    const placedItems = items.filter((i) => i.districtId || i.usedAt)
    if (placedItems.length) {
      const placedHead = el('div', 'pack-sub', `<span>Placed in districts</span><small>${placedItems.length}</small>`)
      placedHead.id = 'pack-placed'
      wrap.appendChild(placedHead)
      section.querySelector('.ps-count-link')?.addEventListener('click', () => {
        // Clear of the sticky HUD, which would otherwise sit over the heading.
        const hud = document.getElementById('hud')?.getBoundingClientRect().bottom || 0
        window.scrollTo({ top: placedHead.getBoundingClientRect().top + window.scrollY - Math.max(0, hud) - 12,
          behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
      })
      const list = el('div', 'placed-list')
      const LIMIT = 5
      const showAll = placedExpanded || placedItems.length <= LIMIT + 1
      for (const it of showAll ? placedItems : placedItems.slice(0, LIMIT)) list.appendChild(placedRow(it, ctx, open))
      wrap.appendChild(list)
      if (!showAll) {
        const more = el('button', 'placed-more', `View all ${placedItems.length}`)
        more.type = 'button'
        more.onclick = () => { placedExpanded = true; renderResources(container, state) }
        wrap.appendChild(more)
      }
    }
  }

  // ── Personal items — private tools belong here, not in Recovered Objects.
  // Dear Diary is rendered as the physical book it opens into rather than a
  // generic action row or collectible card.
  wrap.appendChild(el('div', 'pack-section pack-personal-head', `
    <span class="ps-title">Personal items</span>
    <span class="ps-count">Private</span>
  `))
  const savedDiaryTheme = cachedDiaryTheme(null)
  // A reason to open it: today's special day, or the next one coming up.
  const kstToday = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)
  const todaySpecial = importantDatesOn(kstToday)[0]
  const nextSpecial = todaySpecial ? null : nextImportantDate(kstToday)
  const diaryStatus = todaySpecial ? `Today · ${todaySpecial.title} ${todaySpecial.icon}`
    : nextSpecial ? `Next · ${new Date(`${nextSpecial.date}T12:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })} · ${nextSpecial.title}` : ''
  const diaryObject = closedDiaryObject({ theme: savedDiaryTheme || 'modern', status: diaryStatus, onOpen: () => {
    const rect = diaryObject.getBoundingClientRect()
    goDiary({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
  } })
  wrap.appendChild(el('div', 'pack-personal-items'))
  wrap.lastElementChild.appendChild(diaryObject)
  if (!savedDiaryTheme) queueMicrotask(async () => {
    const preference = await call('getDearDiaryPreference', { agentNo: getAgentNo() })
    if (!preference?.success || !preference.theme || !diaryObject.isConnected) return
    for (const theme of ['oldworld','school90s','y2k','modern','future']) diaryObject.classList.remove(`dd-theme-${theme}`)
    diaryObject.classList.add(`dd-theme-${preference.theme}`)
    rememberDiaryTheme(preference.theme)
  })

  // ── Event keepsakes — renders nothing unless the server has a pass ──
  wrap.appendChild(recelebrateKeepsake())
  wrap.appendChild(libKeepsake())

  // ── Quick access — the one thing that doesn't live anywhere else ──
  const quick = el('div', 'quick-links')
  const badges = el('button', 'quick-link')
  badges.innerHTML = `<span class="ql-icon">${packIcon('badges')}</span><span class="ql-name">Badge Drawer</span><span class="ql-go">${packIcon('chevron')}</span>`
  badges.onclick = () => showOverlay(badgeDrawerSheet(state))
  quick.append(badges)
  wrap.appendChild(quick)

  container.appendChild(wrap)
}
