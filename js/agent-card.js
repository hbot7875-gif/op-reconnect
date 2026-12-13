// Agent Card — the Pack's agent file, upgraded into a collectible ID card,
// and the same card for any agent tapped in Ranks, City News or a quest
// lobby (anything carrying data-card="<card key>").
//
// Nothing here runs on the game poll. Your own card paints straight from
// game state (player.card, level, streak, district) and fills in rank,
// favourite badge and Instagram/X with one getAgentCard call after paint.
// Another agent's card is one getAgentCard call when tapped.
//
// Privacy: the client only ever holds a card key. Another agent's agent
// number never reaches this file; your own Agent ID shows on your own card
// from the session you're already signed in with.

import { el, esc, showOverlay, hideOverlay, getState, setState, toast } from './state.js'
import { call } from './api.js'
import { getAgentNo } from './session.js'
import { starLadderHtml } from './tag-ladder.js'
import { rcIcon } from './reconnect-icons.js'
import { socialLineHtml } from './social-line.js'
import { isFramedArt } from './badge-frames.js'
import { photoOnly, photoOnlyCached } from './badge-photo-only.js'
import { districtPercent } from './district-progress.js'
import { friendAct, friendErrText, forgetFriends, confirmSignal, signalIcon, signalLabel } from './friends.js'
import {
  BIO_MAX, skinChoices, normalizeBio, bioProblem, BIO_PROBLEM_TEXT, REPORT_REASONS, cleanCardKey,
} from '../supabase/functions/op-reconnect/lib/agent-card-rules.js'
import {
  CREATOR_KINDS, CREATOR_LABEL, CREATOR_UNIT, unitText, nextStar,
} from '../supabase/functions/op-reconnect/lib/creator-tags-rules.js'
import { chosenTags } from '../supabase/functions/op-reconnect/lib/community-tags-rules.js'
import { tagsRowHtml, wireTags, openConnector } from './agent-card-tags.js'

const MODE_LABEL = { exam: 'School/Exam', easy: 'Easy', steady: 'Easy+', medium: 'Medium', hard: 'Hard' }
const ERRORS = {
  ...BIO_PROBLEM_TEXT,
  not_found: 'This agent card isn’t available.',
  not_available: 'This agent card isn’t available.',
  skin_locked: 'That card style isn’t unlocked yet.',
  badge_locked: 'Pick a badge you’ve earned.',
  too_many_reports: 'You’ve sent a lot of reports today. Try again tomorrow.',
  too_many_blocks: 'You’ve reached the block limit.',
  no_bio: 'They don’t have a bio to report.',
  bad_reason: 'Pick what you’re reporting.',
  invitee_not_eligible: 'They can’t join your quest right now.',
  already_in_mission: 'They’re already on a team for this quest.',
  mission_full: 'Your team is already full.',
  invitee_completed: 'They’ve already finished this district’s quest.',
  they_invited_you: 'They already invited you. Accept theirs from your quest.',
  not_eligible: 'You need an open quest to invite someone.',
}
const errText = (code) => ERRORS[code] || 'Something went wrong. Try again.'
// The real invite's codes (reconnect-missions.ts), shown when Invite to
// Quest is tapped. Its not_available means "no quest here", not "no card".
const INVITE_ERRORS = {
  not_available: 'This district has no team quest to invite them to.',
  not_in_mission: 'Open or join your quest before inviting someone.',
  not_joined: 'Open or join your quest before inviting someone.',
  invitee_retired: 'This agent card isn’t available.',
  invitee_requirement_skipped: 'They’ve already skipped this quest.',
  mission_complete: 'Your quest is already complete.',
  mission_expired: 'Your quest has ended.',
}
export const inviteErrText = (code) => INVITE_ERRORS[code] || (String(code || '').startsWith('mission_') ? 'Your quest isn’t open for invites right now.' : errText(code))

/* ── Card markup ───────────────────────────────────────────────────────── */

function photoHtml(photo, { adjustable = false } = {}) {
  if (!photo?.artworkUrl) return `<div class="ac-photo"><span class="ac-photo-fallback">${rcIcon('users')}</span></div>`
  const frame = isFramedArt(photo.artFrame) ? photo.artFrame : null
  const src = frame ? (photoOnlyCached(photo.artworkUrl, frame) || photo.artworkUrl) : photo.artworkUrl
  const polaroid = frame && src === photo.artworkUrl
  const crop = photo.crop || { x: 50, y: 50, zoom: 1 }
  // The crop is always set; .is-polaroid overrides it until the cut lands.
  const n = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d)
  const style = ` style="object-position:${n(crop.x, 50)}% ${n(crop.y, 50)}%;transform:scale(${n(crop.zoom, 1)})"`
  // A Polaroid shows whole (is-polaroid) until its photo cut is ready; the
  // framing pencil appears with the cut photo, as on the old ID card.
  return `<div class="ac-photo${polaroid ? ' is-polaroid' : ''}"><img src="${esc(src)}" alt=""${style} data-frame="${polaroid ? esc(frame) : ''}" data-full="${esc(photo.artworkUrl)}">${adjustable ? `<button class="ac-photo-adjust" type="button" aria-label="Adjust photo framing"${polaroid ? ' hidden' : ''}>✎</button>` : ''}</div>`
}

function statusPill(card) {
  if (card.between === true) return `<span class="ac-pill is-gold">${rcIcon('mapPin')}No active district</span>`
  return ''
}

/** The card itself. `card` is getAgentCard's shape (or ownCardFromState's). */
export function agentCardHtml(card, { adjustable = false } = {}) {
  const fav = card.favBadge
  const pct = card.district?.pct
  const now = card.district
    ? `<div class="ac-now"><div class="ac-now-row"><span class="ac-k">Restoring</span><b>${esc(card.district.name)}</b>${pct != null ? `<span class="ac-pct">${pct}%</span>` : ''}</div>${pct != null ? `<div class="ac-bar"><i style="width:${pct}%"></i></div>` : ''}</div>`
    : ''
  const stat = (v, suffix = '') => (v == null ? '—' : `${esc(v)}${suffix}`)
  // Usernames get their own full-width row: whole, and each one a link.
  const social = socialLineHtml(card.social, { codename: card.codename })
  return `
  <article class="ac-card ac-skin-${esc(card.skin || 'holo')}" aria-label="Agent Card: ${esc(card.codename)}">
    <span class="ac-foil" aria-hidden="true"></span>
    <header class="ac-head">
      <span class="ac-brand">Agent Card</span>
      <span class="ac-serial">${card.self ? `<em>Agent ID</em> ${esc(getAgentNo() || '')}` : esc(card.serial || '')}</span>
    </header>
    <div class="ac-main">
      ${photoHtml(card.photo, { adjustable })}
      <div class="ac-id">
        <div class="ac-codename" title="${esc(card.codename)}">${esc(card.codename)}</div>
        <div class="ac-title">${card.title ? `${esc(card.title)} · ` : ''}Level ${stat(card.level)}</div>
      </div>
      ${fav?.artworkUrl ? `<figure class="ac-fav ac-r-${esc(fav.rarity || 'common')}" role="button" tabindex="0" title="${esc(fav.name || '')}" aria-label="Favourite Badge: ${esc(fav.name || '')}" aria-pressed="false" data-fav-name="${esc(fav.name || '')}"><img src="${esc(fav.artworkUrl)}" alt=""><figcaption>Favourite Badge</figcaption></figure>` : ''}
    </div>
    ${tagsRowHtml(card)}
    ${social ? `<div class="ac-social">${social}</div>` : ''}
    ${card.bio ? `<p class="ac-bio">${esc(card.bio)}</p>` : ''}
    <dl class="ac-stats">
      <div><dt>Rank</dt><dd>${card.rank == null ? '—' : `#${esc(card.rank)}`}</dd></div>
      <div><dt>Streak</dt><dd>${card.streak == null ? '—' : `${esc(card.streak)}<small>d</small>`}</dd></div>
      <div><dt>Restored</dt><dd>${stat(card.restored)}</dd></div>
      <div><dt>Mode</dt><dd class="ac-mode-v">${esc(MODE_LABEL[card.mode] || card.mode || '—').replace('/', '/<wbr>')}</dd></div>
    </dl>
    ${now}
    ${statusPill(card) ? `<footer class="ac-foot">${statusPill(card)}</footer>` : ''}
  </article>`
}

/* ── Creator Tags ──────────────────────────────────────────────────────── */

const CREATOR_ICON = { badge: 'palette', playlist: 'headphones' }
const MAKER_PAGE = { badge: 'badge-admin.html', playlist: 'playlist-maker.html' }
const starsText = (n) => '★'.repeat(Math.max(0, Math.min(5, n)))

/** Owner only, under their own card: makers with access and nothing live
 *  yet get a quiet pointer to where they can add their first. */
function makerNudgeHtml(own) {
  const lines = CREATOR_KINDS.filter((k) => own?.[k]?.canMake && !own[k].count).map((k) => (k === 'badge'
    ? `You can make badges. <a href="${MAKER_PAGE.badge}">Add your first photo</a> to earn Badge Maker.`
    : `You can add playlists. <a href="${MAKER_PAGE.playlist}">Add your first playlist</a> to earn Playlist Maker.`))
  return lines.map((l) => `<p class="ac-own-note ac-maker-nudge">${rcIcon('zap')}<span>${l}</span></p>`).join('')
}

/** Tag taps (agent-card-tags.js): creator tags open that agent's
 *  creations, Connector its sheet, "+N" every tag; back returns to the card. */
function wireCreatorTags(root, card, back) {
  wireTags(root, card, { back, openWorks: openCreatorWorks, onTagsSaved: card.self ? ownTagsSaved : null })
}

/** The owner picked which tags show: patch the cached card and repaint. */
function ownTagsSaved(tags) {
  if (ownCache) {
    ownCache = { ...ownCache, shown: chosenTags(ownCache.tags || {}, tags), own: { ...(ownCache.own || {}), cardTags: tags } }
  }
  repaintPack?.()
}
let repaintPack = null

/** Owner-only buttons under their card: share it, invite ARMYs, edit. */
function ownActionsHtml(primaryEdit = false) {
  return `<div class="ac-own-actions ac-own-actions--3">
    <button class="ac-btn" type="button" data-ac-share>${rcIcon('share')}Share card</button>
    <button class="ac-btn" type="button" data-ac-invite>${rcIcon('heartHandshake')}Invite ARMYs</button>
    <button class="ac-btn${primaryEdit ? ' is-primary' : ''}" type="button" data-ac-edit>${rcIcon('book')}Edit Card</button></div>`
}
function wireOwnActions(root, back = null) {
  root.querySelector('[data-ac-edit]').onclick = () => openEditCard()
  root.querySelector('[data-ac-invite]').onclick = () => openConnector({ back })
  root.querySelector('[data-ac-share]').onclick = async () => {
    const { openCardShare } = await import('./card-share.js')
    openCardShare({ back })
  }
}

export async function openCreatorWorks(card, kind, back = null) {
  const sheet = sheetShell('ac-works')
  sheet.setAttribute('aria-label', CREATOR_LABEL[kind] || 'Creations')
  const body = sheet.querySelector('.ac-sheet-body')
  body.innerHTML = `<div class="eyebrow">${esc(card.codename)}</div><div class="ac-loading" role="status">Loading creations…</div>`
  showOverlay(sheet)
  const res = await call('getCreatorWorks', card.self
    ? { agentNo: getAgentNo(), self: true, kind }
    : { agentNo: getAgentNo(), cardKey: card.cardKey, kind }).catch(() => null)
  if (!sheet.isConnected) return
  if (!res?.success) { body.innerHTML = `<div class="eyebrow">${esc(card.codename)}</div><p class="ac-note">${esc(res?.error === 'not_found' || res?.error === 'not_available' ? errText(res.error) : 'Couldn’t load these right now. Try again.')}</p>`; return }
  body.innerHTML = creatorWorksHtml(res, { back: !!back })
  const backBtn = body.querySelector('[data-back]')
  if (backBtn) backBtn.onclick = () => back()
  wireMoreWorks(body, card, res)
}

/** "+N more": the next page on demand, appended to the same list. */
function wireMoreWorks(body, card, res) {
  const btn = body.querySelector('[data-more-works]')
  if (!btn) return
  let next = res.next
  let shown = (res.works || []).length
  btn.onclick = async () => {
    if (next == null) return
    btn.disabled = true
    btn.textContent = 'Loading…'
    const more = await call('getCreatorWorks', card.self
      ? { agentNo: getAgentNo(), self: true, kind: res.kind, offset: next }
      : { agentNo: getAgentNo(), cardKey: card.cardKey, kind: res.kind, offset: next }).catch(() => null)
    if (!btn.isConnected) return
    if (!more?.success) { btn.disabled = false; btn.textContent = `+${(res.count || 0) - shown} more`; toast('Couldn’t load more right now. Try again.'); return }
    const items = more.works || []
    body.querySelector('.ac-wk-grid, .ac-wk-list')?.insertAdjacentHTML('beforeend', items.map(res.kind === 'badge' ? badgeWorkHtml : playlistWorkHtml).join(''))
    shown += items.length
    next = more.next
    const left = (more.count ?? res.count ?? 0) - shown
    if (next == null || left <= 0 || !items.length) { btn.remove(); return }
    btn.disabled = false
    btn.textContent = `+${left} more`
  }
}

const badgeWorkHtml = (w) => `<li><img src="${esc(w.url || '')}" alt="${esc(w.badge || 'Badge photo')}" loading="lazy" decoding="async"><span>${esc(w.badge || '')}</span></li>`
function playlistWorkHtml(p) {
  const meta = [p.district || p.event || null, p.platform === 'apple' ? 'Apple Music' : null, p.saves ? `Saved by ${p.saves}` : null].filter(Boolean)
  return `<li><span class="ac-wk-ico">${rcIcon('listMusic')}</span><span class="ac-wk-txt"><b>${esc(p.name || 'Playlist')}</b><small>${esc(meta.join(' · '))}</small></span><a class="ac-wk-open" href="${esc(p.url || '#')}" target="_blank" rel="noopener noreferrer">Open</a></li>`
}

/** The sheet: tag + stars, count, owner-only progress, then the creations. */
export function creatorWorksHtml(res, { back = false } = {}) {
  const kind = res.kind
  const tag = res.creator?.[kind] || null
  const own = res.own || null
  const sub = [unitText(kind, res.count || 0)]
  if (kind === 'badge' && res.badges) sub.push(`on ${res.badges} badge${res.badges === 1 ? '' : 's'}`)
  const next = own ? (own.next ?? nextStar(kind, res.count || 0)) : null
  const progress = own
    ? (next
      ? `<div class="ac-wk-prog"><div class="ac-wk-prog-row"><span>${esc(`${next.toGo} more ${next.toGo === 1 ? CREATOR_UNIT[kind][0] : CREATOR_UNIT[kind][1]} to`)} <b>${starsText(next.stars)}</b></span><small>Only you see this</small></div><div class="ac-bar"><i style="width:${next.pct}%"></i></div></div>`
      : `<div class="ac-wk-prog is-top"><div class="ac-wk-prog-row"><span>Top star reached</span><small>Only you see this</small></div></div>`)
      + starLadderHtml(kind, res.count || 0, CREATOR_UNIT[kind])
    : ''
  const items = Array.isArray(res.works) ? res.works : []
  const list = kind === 'badge'
    ? `<ul class="ac-wk-grid">${items.map(badgeWorkHtml).join('')}</ul>`
    : `<ul class="ac-wk-list">${items.map(playlistWorkHtml).join('')}</ul>`
  const more = res.next != null ? (res.count || 0) - items.length : 0
  return `<div class="eyebrow">${esc(res.codename || '')}</div>
    <div class="ac-wk-head">
      ${tag ? `<span class="ac-tag is-${kind}${tag.gold ? ' is-gold' : ''} is-static">${rcIcon(CREATOR_ICON[kind])}<span>${esc(CREATOR_LABEL[kind])}</span><b aria-hidden="true">${starsText(tag.stars)}</b></span>` : `<span class="ac-tag is-${kind} is-static">${rcIcon(CREATOR_ICON[kind])}<span>${esc(CREATOR_LABEL[kind])}</span></span>`}
      <span class="ac-wk-sub">${esc(sub.join(' · '))}</span>
    </div>
    ${progress}
    ${items.length ? list : `<p class="ac-note">Nothing live right now.</p>`}
    ${more > 0 ? `<button type="button" class="ac-wk-more" data-more-works>+${more} more</button>` : ''}
    ${back ? '<div class="ac-actions is-one"><button class="btn btn-ghost ac-act" type="button" data-back>Back to card</button></div>' : ''}`
}

/** A codename never breaks inside a word. Spaces may wrap it to a second
 *  line; a single word too wide for its column steps down in size (to
 *  12px), and only past that ends in an ellipsis (the full name stays in
 *  the title and the sheet's label). Runs once laid out, again when the
 *  display font finishes loading. */
function fitCodenames(root) {
  const run = () => {
    for (const n of root.querySelectorAll('.ac-codename')) {
      if (!n.isConnected) continue
      n.classList.remove('is-clip')
      n.style.fontSize = ''
      let size = parseFloat(getComputedStyle(n).fontSize) || 16
      // Too wide (one long word) or more than the two lines it may use.
      const over = () => n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1
      while (over() && size > 12) { size -= 1; n.style.fontSize = `${size}px` }
      if (n.scrollWidth > n.clientWidth + 1) n.classList.add('is-clip')
    }
  }
  requestAnimationFrame(run)
  document.fonts?.ready?.then(() => requestAnimationFrame(run)).catch(() => {})
  // Again once a sheet's open animation has settled the column width.
  setTimeout(run, 450)
}

/** The favourite badge is labelled "Favourite Badge"; a tap (or Enter /
 *  Space) shows its actual name, and another tap the label again. */
function wireFavBadge(root) {
  for (const f of root.querySelectorAll('.ac-fav[data-fav-name]')) {
    const toggle = (e) => {
      e.stopPropagation()
      const named = f.getAttribute('aria-pressed') !== 'true'
      f.setAttribute('aria-pressed', String(named))
      f.querySelector('figcaption').textContent = named ? f.dataset.favName : 'Favourite Badge'
    }
    f.onclick = toggle
    f.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(e) } }
  }
}

function settle(root) {
  settlePhotos(root)
  fitCodenames(root)
  wireFavBadge(root)
}

/** Swap a Polaroid for its cut-out photo once ready (same as the old ID card). */
function settlePhotos(root) {
  for (const img of root.querySelectorAll('.ac-photo img[data-frame]')) {
    const frame = img.dataset.frame
    if (!frame) continue
    photoOnly(img.dataset.full, frame).then((src) => {
      if (!src || !img.isConnected) return
      img.src = src
      img.dataset.frame = ''
      const box = img.closest('.ac-photo')
      box.classList.remove('is-polaroid')
      const pencil = box.querySelector('.ac-photo-adjust')
      if (pencil) pencil.hidden = false
    })
  }
}

/* ── Your own card (Pack) ──────────────────────────────────────────────── */

let ownCache = null // getAgentCard({ self }) for this page life; patched on save

/** The owner's card as the server sends it (one call per page life), for
 *  the share export (card-share.js). */
export async function ownServerCard() {
  if (!ownCache) {
    const res = await call('getAgentCard', { agentNo: getAgentNo(), self: true }).catch(() => null)
    if (res?.success) ownCache = res.card
  }
  return ownCache
}

export function ownCardFromState(state, server = null) {
  const p = state?.player || {}
  const c = p.card || {}
  const d = state?.activeDistrict
  return {
    self: true,
    cardKey: c.cardKey || null,
    codename: p.codename || '',
    title: p.level?.name || '',
    level: p.level?.level ?? null,
    mode: p.mode,
    streak: p.streak?.current ?? null,
    rank: server?.rank ?? null,
    restored: server?.restored ?? null,
    social: server?.social || null,
    bio: c.bioHidden ? null : (c.bio || null),
    favBadge: server?.favBadge || null,
    creator: server?.creator || null,
    tags: server?.tags || null,
    shown: server?.shown || [],
    own: server?.own || null,
    skin: c.skin || 'holo',
    photo: p.equippedBadgeArtwork?.artworkUrl
      ? { artworkUrl: p.equippedBadgeArtwork.artworkUrl, artFrame: p.equippedBadgeArtwork.artFrame || null, crop: p.avatarCrop || null }
      : null,
    district: d?.name ? { name: d.name, pct: districtPercent(d) } : null,
    between: !d,
  }
}

/** The card + Edit Card for the Pack. onAdjust opens the existing photo
 *  framing sheet (screen-resources.js keeps it). */
export function packAgentCard(state, { onAdjust } = {}) {
  const wrap = el('div', 'ac-pack')
  const paint = () => {
    const s = getState() || state
    wrap.innerHTML = `${agentCardHtml(ownCardFromState(s, ownCache), { adjustable: !!onAdjust })}
      ${s?.player?.card?.bioHidden ? `<p class="ac-own-note">${rcIcon('flag')}Your bio is hidden while the HT team reviews reports.</p>` : ''}
      ${makerNudgeHtml(ownCache?.own?.creator)}
      ${ownActionsHtml()}`
    settle(wrap)
    wireCreatorTags(wrap, ownCardFromState(s, ownCache), null)
    wireOwnActions(wrap)
    const adj = wrap.querySelector('.ac-photo-adjust')
    if (adj) adj.onclick = (e) => { e.stopPropagation(); onAdjust?.() }
  }
  paint()
  repaintPack = () => { if (wrap.isConnected) paint() }
  // After paint, never blocking the Pack.
  if (!ownCache) {
    queueMicrotask(async () => {
      const res = await call('getAgentCard', { agentNo: getAgentNo(), self: true }).catch(() => null)
      if (!res?.success) return
      ownCache = res.card
      if (wrap.isConnected) paint()
    })
  }
  return wrap
}

/* ── Another agent's card ──────────────────────────────────────────────── */

function sheetShell(cls = '') {
  const sheet = el('div', `sheet ac-sheet ${cls}`)
  // showOverlay adds the game's standard close button to every sheet.
  sheet.innerHTML = '<div class="ac-sheet-body"></div>'
  return sheet
}

export async function openAgentCard(cardKey) {
  const key = cleanCardKey(cardKey)
  if (!key) return
  const mine = getState()?.player?.card?.cardKey
  const sheet = sheetShell()
  sheet.setAttribute('aria-label', 'Agent Card')
  const body = sheet.querySelector('.ac-sheet-body')
  body.innerHTML = '<div class="ac-loading" role="status">Opening card…</div>'
  showOverlay(sheet)
  const res = await call('getAgentCard', key === mine ? { agentNo: getAgentNo(), self: true } : { agentNo: getAgentNo(), cardKey: key }).catch(() => null)
  if (!sheet.isConnected) return
  if (!res?.success) { body.innerHTML = `<p class="ac-note">${esc(errText(res?.error))}</p>`; return }
  paintOther(body, res.card)
}

function paintOther(body, card) {
  if (card.blocked) {
    body.innerHTML = `<div class="eyebrow">Blocked</div><p class="ac-note">You blocked <b>${esc(card.codename)}</b>. You won’t see their card and they can’t invite you.</p>
      <div class="ac-actions is-one"><button class="btn btn-ghost ac-act" type="button" data-unblock>Unblock</button></div>`
    body.querySelector('[data-unblock]').onclick = () => unblock(card, body)
    return
  }
  if (card.self) {
    body.innerHTML = `${agentCardHtml(card)}${makerNudgeHtml(card.own?.creator)}${ownActionsHtml(true)}`
    settle(body)
    wireCreatorTags(body, card, () => openAgentCard(card.cardKey))
    wireOwnActions(body, () => openAgentCard(card.cardKey))
    return
  }
  const reported = card.relation?.reportedReasons || []
  const allReported = REPORT_REASONS.every((r) => reported.includes(r) || (r === 'bio' && !card.bio))
  body.innerHTML = `${agentCardHtml(card)}
    ${friendHtml(card)}
    ${signalsHtml(card)}
    ${inviteHtml(card.invite)}
    <div class="ac-more">
      <button type="button" data-report ${allReported ? 'disabled' : ''}>${rcIcon('flag')}${allReported ? 'Reported' : 'Report'}</button>
      <button type="button" data-block>${rcIcon('lock')}Block</button>
    </div>`
  settle(body)
  wireCreatorTags(body, card, () => openAgentCard(card.cardKey))
  const inv = body.querySelector('[data-invite]')
  if (inv) {
    inv.onclick = async () => {
      inv.disabled = true
      const res = await call('inviteByCard', { agentNo: getAgentNo(), cardKey: card.cardKey }).catch(() => null)
      if (!res?.success) { toast(inviteErrText(res?.error)); inv.disabled = false; return }
      toast(`Invited ${res.inviteeCodename || card.codename}`)
      inv.innerHTML = `${rcIcon('check')}Invited`
    }
  }
  wireFriend(body, card)
  // Friend Signals: every one that fits them now, each through the confirm.
  for (const b of body.querySelectorAll('[data-card-sig]')) {
    b.onclick = () => {
      const s = (card.signals || []).find((x) => x.kind === b.dataset.cardSig)
      if (!s) return
      confirmSignal({ cardKey: card.cardKey, codename: card.codename, kind: s.kind, districtName: s.d || null }, {
        back: () => openAgentCard(card.cardKey),
        onDone: () => forgetFriends(),
      })
    }
  }
  const rep = body.querySelector('[data-report]')
  if (rep && !rep.disabled) rep.onclick = () => openReport(card)
  body.querySelector('[data-block]').onclick = () => confirmBlock(card)
}

/** Invite to Quest, worded from what the card knows (server inviteOption):
 *  ready / starts → the button; busy → a disabled one that says why. The
 *  tap still runs every real check on the server. */
function inviteHtml(invite) {
  if (!invite) return ''
  const where = invite.districtName ? `<b>${esc(invite.districtName)}</b> ` : ''
  if (invite.state === 'busy') {
    return `<div class="ac-actions is-one"><button class="btn btn-ghost ac-act" type="button" disabled>${rcIcon('mapPin')}Restoring another district</button></div>
      <p class="ac-note">They can join your ${where}quest once they have no active district.</p>`
  }
  const note = `Invite this agent to your ${where}quest.`
  return `<div class="ac-actions is-one"><button class="btn btn-primary ac-act" type="button" data-invite>${rcIcon('handshake')}Invite to Quest</button></div>
    <p class="ac-note">${note}</p>`
}

/* ── Friends (Phase 2) ─────────────────────────────────────────────────── */

/** Friend Signals on a friend's card: all that fit right now (the Friends
 *  row shows one, after Invite). Sent ones show as done. */
function signalsHtml(card) {
  if (card.relation?.friend !== 'friends') return ''
  const list = (card.signals || []).filter((s) => signalLabel[s.kind] && s.state !== 'reminded')
  if (!list.length) return ''
  return `<div class="ac-sigs" role="group" aria-label="Friend signals">${list.map((s) => (s.state === 'ready'
    ? `<button type="button" class="ac-sig is-${s.kind}" data-card-sig="${s.kind}">${signalIcon(s.kind)}<span>${esc(signalLabel[s.kind])}</span></button>`
    : `<button type="button" class="ac-sig is-${s.kind} is-sent" disabled>${rcIcon('check')}<span>${esc(signalLabel[s.kind])} · sent</span></button>`)).join('')}</div>`
}

/** The friend control above Invite to Quest: Add Friend, Request Sent,
 *  an Accept / Decline box when they asked first, or Friends (tap to remove). */
function friendHtml(card) {
  const f = card.relation?.friend || 'none'
  if (f === 'received') {
    return `<div class="ac-req"><p>${esc(card.codename)} sent you a friend request.</p><div class="ac-actions">
      <button class="btn btn-primary ac-act" type="button" data-friend="accept">${rcIcon('check')}Accept</button>
      <button class="btn btn-ghost ac-act" type="button" data-friend="decline">${rcIcon('x')}Decline</button></div></div>`
  }
  const btn = f === 'friends' ? `<button class="btn btn-ghost ac-act is-friends" type="button" data-friend="remove-ask">${rcIcon('check')}Friends</button>`
    : f === 'sent' ? `<button class="btn btn-ghost ac-act is-sent" type="button" disabled>${rcIcon('clock')}Request Sent</button>`
      : `<button class="btn btn-ghost ac-act" type="button" data-friend="request">${rcIcon('userPlus')}Add Friend</button>`
  return `<div class="ac-actions is-one ac-friend">${btn}</div>`
}

function wireFriend(body, card) {
  const repaint = (state) => {
    card.relation = { ...(card.relation || {}), friend: state }
    const box = body.querySelector('.ac-friend, .ac-req')
    if (!box) return
    const tmp = document.createElement('div')
    tmp.innerHTML = friendHtml(card)
    box.replaceWith(tmp.firstElementChild)
    wireFriend(body, card)
  }
  for (const b of body.querySelectorAll('[data-friend]')) {
    b.onclick = async () => {
      const action = b.dataset.friend
      if (action === 'remove-ask') return confirmRemoveFriend(card, () => repaint('none'))
      b.disabled = true
      const res = await friendAct(card.cardKey, action)
      if (!res?.success) {
        toast(friendErrText(res?.error))
        if (res?.state && res.state !== card.relation?.friend) repaint(res.state)
        else b.disabled = false
        return
      }
      if (res.state === 'friends') toast(`You and ${card.codename} are now friends`)
      repaint(res.state)
    }
  }
}

function confirmRemoveFriend(card, done) {
  const sheet = sheetShell()
  sheet.setAttribute('aria-label', 'Remove friend')
  sheet.querySelector('.ac-sheet-body').innerHTML = `<div class="eyebrow">Friends</div>
    <p class="ac-note ac-confirm">Remove <b>${esc(card.codename)}</b> from your friends? They won't be notified, and you can add them again later.</p>
    <div class="ac-actions"><button class="btn btn-ghost ac-act" type="button" data-cancel>Cancel</button><button class="btn btn-ghost ac-act is-danger" type="button" data-remove>Remove friend</button></div>`
  const back = () => openAgentCard(card.cardKey)
  sheet.querySelector('[data-cancel]').onclick = back
  const rm = sheet.querySelector('[data-remove]')
  rm.onclick = async () => {
    rm.disabled = true
    const res = await friendAct(card.cardKey, 'remove')
    if (!res?.success) { toast(friendErrText(res?.error)); rm.disabled = false; return }
    toast(`Removed ${card.codename} from your friends`)
    done()
    back()
  }
  showOverlay(sheet)
}

/* ── Report / block ────────────────────────────────────────────────────── */

const REASON_TEXT = { bio: 'Their bio', name: 'Their codename', photo: 'Their photo', harassment: 'Harassment or bullying', other: 'Something else' }

function openReport(card) {
  const done = card.relation?.reportedReasons || []
  const reasons = REPORT_REASONS
  const first = reasons.find((r) => !done.includes(r) && !(r === 'bio' && !card.bio))
  const sheet = sheetShell('ac-report')
  const body = sheet.querySelector('.ac-sheet-body')
  body.innerHTML = `<div class="eyebrow">Report ${esc(card.codename)}</div>
    <p class="ac-note">Reports go to the HT team. ${esc(card.codename)} isn’t told who reported them.</p>
    <div class="ac-reasons" role="radiogroup">${reasons.map((r) => {
      const off = done.includes(r) || (r === 'bio' && !card.bio)
      const on = !off && r === first
      return `<label class="ac-reason${off ? ' is-off' : ''}"><input type="radio" name="acr" value="${r}" ${on ? 'checked' : ''} ${off ? 'disabled' : ''}><span>${esc(REASON_TEXT[r])}</span>${done.includes(r) ? '<small>Reported</small>' : ''}</label>`
    }).join('')}</div>
    <label class="ed-label" for="acrNote">Anything else <small>optional</small></label>
    <div class="ed-field"><textarea id="acrNote" rows="2" maxlength="200"></textarea></div>
    <div class="ed-actions"><button class="btn btn-ghost" type="button" data-cancel>Cancel</button><button class="btn btn-primary" type="button" data-send>Send report</button></div>`
  showOverlay(sheet)
  body.querySelector('[data-cancel]').onclick = hideOverlay
  body.querySelector('[data-send]').onclick = async (e) => {
    e.target.disabled = true
    const reason = body.querySelector('input[name="acr"]:checked')?.value
    const res = await call('reportAgentCard', { agentNo: getAgentNo(), cardKey: card.cardKey, reason, note: body.querySelector('#acrNote').value }).catch(() => null)
    if (!res?.success) { toast(errText(res?.error)); e.target.disabled = false; return }
    card.relation = { ...(card.relation || {}), reportedReasons: [...done, reason] }
    hideOverlay()
    toast('Thanks. The HT team will take a look.')
  }
}

/** Also used by City Bulletin (onDone: refresh the board after a block). */
export function confirmBlock(card, onDone = null) {
  const sheet = sheetShell('ac-report')
  const body = sheet.querySelector('.ac-sheet-body')
  body.innerHTML = `<div class="eyebrow">Block ${esc(card.codename)}?</div>
    <p class="ac-note">You won’t see each other’s Agent Cards and neither of you can invite the other to a quest. They aren’t told. You can unblock in Settings → Privacy.</p>
    <div class="ed-actions"><button class="btn btn-ghost" type="button" data-cancel>Cancel</button><button class="btn btn-alert" type="button" data-go>Block</button></div>`
  showOverlay(sheet)
  body.querySelector('[data-cancel]').onclick = hideOverlay
  body.querySelector('[data-go]').onclick = async (e) => {
    e.target.disabled = true
    const res = await call('blockAgent', { agentNo: getAgentNo(), cardKey: card.cardKey }).catch(() => null)
    if (!res?.success) { toast(errText(res?.error)); e.target.disabled = false; return }
    hideOverlay()
    forgetFriends()
    toast(`${card.codename} blocked`)
    onDone?.()
  }
}

async function unblock(card, body) {
  const res = await call('unblockAgent', { agentNo: getAgentNo(), cardKey: card.cardKey }).catch(() => null)
  if (!res?.success) { toast(errText(res?.error)); return }
  toast(`${card.codename} unblocked`)
  body.innerHTML = '<div class="ac-loading" role="status">Opening card…</div>'
  const again = await call('getAgentCard', { agentNo: getAgentNo(), cardKey: card.cardKey }).catch(() => null)
  if (again?.success && body.isConnected) paintOther(body, again.card)
}

/** Settings → Privacy → Blocked agents. */
export async function openBlockedAgents() {
  const sheet = sheetShell('ac-report')
  const body = sheet.querySelector('.ac-sheet-body')
  body.innerHTML = '<div class="eyebrow">Blocked agents</div><div class="ac-loading" role="status">Loading…</div>'
  showOverlay(sheet)
  const res = await call('listBlockedAgents', { agentNo: getAgentNo() }).catch(() => null)
  if (!sheet.isConnected) return
  const list = res?.success ? res.blocked : null
  body.innerHTML = `<div class="eyebrow">Blocked agents</div>${
    !list ? `<p class="ac-note">${esc(errText(res?.error))}</p>`
      : !list.length ? '<p class="ac-note">You haven’t blocked anyone.</p>'
        : `<ul class="ac-blocked">${list.map((b) => `<li><span>${esc(b.codename)}</span><button class="btn btn-ghost btn-sm" type="button" data-key="${esc(b.cardKey)}">Unblock</button></li>`).join('')}</ul>`}`
  for (const b of body.querySelectorAll('[data-key]')) {
    b.onclick = async () => {
      b.disabled = true
      const r = await call('unblockAgent', { agentNo: getAgentNo(), cardKey: b.dataset.key }).catch(() => null)
      if (!r?.success) { toast(errText(r?.error)); b.disabled = false; return }
      b.closest('li').remove()
    }
  }
}

/* ── Edit Card ─────────────────────────────────────────────────────────── */

/** Edit Card's style picker: the six styles as today, then the era themes in
 *  one sideways row (newest first) with how many are open and what's next.
 *  Locked themes show the restored count they need and can't be picked. */
function skinPickerHtml(skins, current, restored) {
  const styles = skins.filter((s) => s.group !== 'era')
  const eras = skins.filter((s) => s.group === 'era')
  const lock = rcIcon('lock')
  const stylesHtml = `<div class="ed-skins">${styles.map((s) => `<button type="button" class="ed-skin ac-skin-${esc(s.id)}${s.id === current ? ' is-on' : ''}${s.open ? '' : ' is-locked'}" data-skin="${esc(s.id)}" ${s.open ? '' : 'disabled'}><span class="ed-swatch"></span><b>${esc(s.name)}</b>${s.open ? '' : `<small>${lock}${esc(s.hint || '')}</small>`}</button>`).join('')}</div>`
  if (!eras.length) return stylesHtml
  const open = eras.filter((s) => s.open).length
  const next = eras.find((s) => !s.open)
  const need = next ? Number(String(next.hint || '').match(/\d+/)?.[0]) || 0 : 0
  const nextHtml = next
    ? `Next: <b>${esc(next.name)}</b> at ${need} restored${need > restored ? ` (${need - restored} to go)` : ''}`
    : 'Every BTS era theme unlocked.'
  return `${stylesHtml}
    <div class="ep-group"><div class="ep-head"><b>BTS era themes</b><span>${open} of ${eras.length} unlocked</span></div>
      <p class="ep-next">${nextHtml}</p>
      <div class="ep-row">${eras.map((s) => `<button type="button" class="ep-tile${s.id === current ? ' is-on' : ''}${s.open ? '' : ' is-locked'}" data-skin="${esc(s.id)}" ${s.open ? '' : 'disabled'} aria-label="${esc(s.name)}${s.open ? '' : `, locked, ${esc(s.hint || '')}`}"><span class="ep-sw ac-skin-${esc(s.id)}"><span class="ac-foil"></span></span><b>${esc(s.name)}</b><small>${s.open ? `${esc(s.artist || '')}${s.year ? ` · ${esc(s.year)}` : ''}` : `${lock}${esc(s.hint || '')}`}</small></button>`).join('')}</div></div>`
}

export async function openEditCard() {
  const state = getState()
  const c = state?.player?.card || {}
  const sheet = sheetShell('ed-sheet')
  sheet.setAttribute('aria-label', 'Edit Card')
  const body = sheet.querySelector('.ac-sheet-body')
  const draft = { bio: c.bio || '', favBadgeId: c.favBadgeId || null, skin: c.skin || 'holo', showDistrict: c.showDistrict !== false, shareCharge: c.shareCharge === true }
  body.innerHTML = '<div class="eyebrow">Edit Card</div><div class="ac-loading" role="status">Loading your badges…</div>'
  showOverlay(sheet)

  const [own, coll] = await Promise.all([
    ownCache ? Promise.resolve({ success: true, card: ownCache }) : call('getAgentCard', { agentNo: getAgentNo(), self: true }).catch(() => null),
    call('getBadgeCollection', { agentNo: getAgentNo() }).catch(() => null),
  ])
  if (!sheet.isConnected) return
  if (own?.success) ownCache = own.card
  const badges = (coll?.success ? coll.earned : []).filter((b) => b.artworkUrl)
  // Older servers sent only the six styles; anything without a group is one.
  const skins = (ownCache?.own?.skins || skinChoices({})).map((s) => ({ ...s, group: s.group || 'style' }))
  const restored = Number(ownCache?.own?.unlocks?.restored) || 0
  const locked = ownCache?.own?.bioLockedUntil

  const previewCard = () => {
    const fav = badges.find((b) => b.badgeId === draft.favBadgeId)
    const base = ownCardFromState(getState() || state, ownCache)
    const d = normalizeBio(draft.bio)
    return { ...base, bio: d, skin: draft.skin, favBadge: fav ? { name: fav.name, rarity: fav.rarity, artworkUrl: fav.artworkUrl } : null, district: draft.showDistrict ? base.district : null, between: draft.showDistrict ? base.between : null }
  }

  body.innerHTML = `<div class="eyebrow">Edit Card</div>
    <div class="ed-preview"></div>
    <label class="ed-label" for="edBio">Bio <small>optional</small></label>
    <div class="ed-field"><textarea id="edBio" rows="2" maxlength="${BIO_MAX * 2}" ${locked ? 'disabled' : ''} placeholder="One line about you as a streamer">${esc(draft.bio)}</textarea><span class="ed-count"></span></div>
    <p class="ed-err" role="alert" hidden></p>
    <div class="ed-label">Favourite badge <small>${badges.length ? 'earned badges only' : 'earn a badge to show one here'}</small></div>
    <div class="ed-badges">${badges.length ? `<button type="button" class="ed-badge is-none${draft.favBadgeId ? '' : ' is-on'}" data-badge="" aria-label="No favourite badge">${rcIcon('x')}</button>` : ''}${badges.map((b) => `<button type="button" class="ed-badge${b.badgeId === draft.favBadgeId ? ' is-on' : ''}" data-badge="${esc(b.badgeId)}" aria-label="${esc(b.name)}"><img src="${esc(b.artworkUrl)}" alt="" loading="lazy"></button>`).join('')}</div>
    <div class="ed-label">Classic themes</div>
    ${skinPickerHtml(skins, draft.skin, restored)}
    <button type="button" class="ed-toggle" data-district aria-pressed="${draft.showDistrict}"><span><b>Show what I’m restoring</b><small>District and progress on your card</small></span><span class="ed-switch${draft.showDistrict ? ' is-on' : ''}"><i></i></span></button>
    <button type="button" class="ed-toggle" data-charge aria-pressed="${draft.shareCharge}"><span><b>Share my ARMY Bomb charge with friends</b><small>Friends see only when it’s low or dark. Never public</small></span><span class="ed-switch${draft.shareCharge ? ' is-on' : ''}"><i></i></span></button>
    <div class="ed-actions"><button class="btn btn-ghost" type="button" data-cancel>Cancel</button><button class="btn btn-primary" type="button" data-save>Save card</button></div>`

  const preview = body.querySelector('.ed-preview')
  // Start the era row at the theme in use (or the newest one).
  const onTile = body.querySelector('.ep-tile.is-on')
  if (onTile) onTile.parentElement.scrollLeft = Math.max(0, onTile.offsetLeft - onTile.parentElement.offsetLeft - 8)
  const bioEl = body.querySelector('#edBio')
  const count = body.querySelector('.ed-count')
  const err = body.querySelector('.ed-err')
  const save = body.querySelector('[data-save]')
  const refresh = () => {
    preview.innerHTML = agentCardHtml(previewCard())
    settle(preview)
    const n = normalizeBio(draft.bio)
    count.textContent = `${n ? Array.from(n).length : 0}/${BIO_MAX}`
    const problem = locked ? 'locked' : bioProblem(n)
    err.hidden = !problem
    err.textContent = problem ? (BIO_PROBLEM_TEXT[problem] || '') : ''
    save.disabled = !!problem && !locked
  }
  bioEl.oninput = () => { draft.bio = bioEl.value; refresh() }
  for (const b of body.querySelectorAll('[data-badge]')) {
    b.onclick = () => {
      draft.favBadgeId = b.dataset.badge || null
      for (const x of body.querySelectorAll('[data-badge]')) x.classList.toggle('is-on', x === b)
      refresh()
    }
  }
  for (const b of body.querySelectorAll('[data-skin]')) {
    b.onclick = () => {
      draft.skin = b.dataset.skin
      for (const x of body.querySelectorAll('[data-skin]')) x.classList.toggle('is-on', x === b)
      refresh()
    }
  }
  const tog = body.querySelector('[data-district]')
  tog.onclick = () => {
    draft.showDistrict = !draft.showDistrict
    tog.setAttribute('aria-pressed', String(draft.showDistrict))
    tog.querySelector('.ed-switch').classList.toggle('is-on', draft.showDistrict)
    refresh()
  }
  // Friends Phase 1: nothing on the card itself changes, so no preview refresh.
  const chg = body.querySelector('[data-charge]')
  chg.onclick = () => {
    draft.shareCharge = !draft.shareCharge
    chg.setAttribute('aria-pressed', String(draft.shareCharge))
    chg.querySelector('.ed-switch').classList.toggle('is-on', draft.shareCharge)
  }
  body.querySelector('[data-cancel]').onclick = hideOverlay
  save.onclick = async () => {
    save.disabled = true
    const payload = { agentNo: getAgentNo(), favBadgeId: draft.favBadgeId || '', skin: draft.skin, showDistrict: draft.showDistrict, shareCharge: draft.shareCharge }
    if (!locked) payload.bio = normalizeBio(draft.bio) || ''
    const res = await call('saveAgentCard', payload).catch(() => null)
    if (!res?.success) { toast(errText(res?.error)); save.disabled = false; return }
    const cur = getState()
    const bio = 'bio' in payload ? (payload.bio || null) : cur.player.card?.bio
    // Keep rank/Instagram from the cached server card and swap in the new
    // badge, so the Pack repaints (setState below) without a flicker or a
    // second request.
    const fav = badges.find((b) => b.badgeId === draft.favBadgeId)
    if (ownCache) ownCache = { ...ownCache, favBadge: fav ? { name: fav.name, rarity: fav.rarity, artworkUrl: fav.artworkUrl } : null }
    setState({ ...cur, player: { ...cur.player, card: { ...cur.player.card, bio, bioHidden: 'bio' in payload && bio !== cur.player.card?.bio ? false : cur.player.card?.bioHidden, favBadgeId: draft.favBadgeId, skin: draft.skin, showDistrict: draft.showDistrict, shareCharge: draft.shareCharge } } })
    hideOverlay()
    toast('Card saved')
  }
  refresh()
}

/* ── Taps anywhere: [data-card] opens that agent's card ───────────────── */

/** A teammate's name that opens their Agent Card (completed quests, so past
 *  partners are easy to find and add as friends). Plain text without a key. */
export function cardNameHtml(p) {
  const name = esc(p?.codename || '')
  return p?.cardKey ? `<button type="button" class="feed-who rc-who" data-card="${esc(p.cardKey)}">${name}</button>` : name
}

function cardTarget(e) {
  const t = e.target.closest('[data-card]')
  if (!t) return null
  // Links (Instagram / X) and other controls inside keep their own action.
  const inner = e.target.closest('a, button, input, textarea, select')
  if (inner && inner !== t && t.contains(inner)) return null
  return t
}
if (typeof document !== 'undefined' && !window.__agentCardTaps) {
  window.__agentCardTaps = true
  document.addEventListener('click', (e) => {
    const t = cardTarget(e)
    if (!t) return
    e.preventDefault()
    openAgentCard(t.dataset.card)
  })
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    const t = e.target.closest?.('[data-card][role="button"]')
    if (!t || e.target !== t) return
    e.preventDefault()
    openAgentCard(t.dataset.card)
  })
}
