// IS LOVE BLIND? — the venue's shared bits: the City map venue opens the
// venue screen (screen-lib-venue.js); the "At the venue" feed lines; and
// the Event Pass kept in the Agent Pack.
import { el, esc, hideOverlay } from './state.js'
import { goLoveIsBlind, goGda, goLibVenue } from './router.js'
import { loadLib, libView, serverNow, team as teamOf } from './love-is-blind-data.js'
import { qrSvg } from './lib-qr.js'
import { libInviteUrl } from './lib-invite.js'
import { LIB_INVITE } from '../supabase/functions/op-reconnect/lib/love-is-blind-rules.js'

/** Go to one of the event page's tabs. */
function goTab(tab) {
  try { sessionStorage.setItem('rc_lib_tab', tab) } catch { /* ok */ }
  hideOverlay()
  goLoveIsBlind()
}

/** "4m ago" style, from the server's clock. */
export function agoShort(iso) {
  const m = Math.max(0, Math.round((serverNow() - Date.parse(iso)) / 60000))
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`
}

// ── "At the venue": the Walkway ──────────────────────────────────────
// Moments placed along a dotted path that leaves the venue drawing: ivory
// ticket stubs for arrivals, overlapping initials for GDA / invites, soft
// lilac pills for the venue's own announcements. Same rows, same wording.
const SVG = {
  ticket: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M15 7v10" stroke="currentColor" stroke-width="1.3" stroke-dasharray="1.6 1.8"/></svg>',
  note: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 17V6l10-2v11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><circle cx="7" cy="17" r="2.2" fill="currentColor"/><circle cx="17" cy="15" r="2.2" fill="currentColor"/></svg>',
  spark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.8 6.2L20 12l-6.2 1.8L12 21l-1.8-7.2L4 12l6.2-2.8z" fill="currentColor"/></svg>',
}
const SAYS = { stage: 'spark', doors: 'note', playlists: 'note' }
const initial = (name) => esc((String(name || '').trim()[0] || '?').toUpperCase())

function faces(l) {
  if (l.count) return `<span class="lv-w-tix" aria-hidden="true">${SVG.ticket}${SVG.ticket}<b>${esc(l.count)}</b></span>`
  const face = l.who ? `<i>${initial(l.who)}</i>` : '<i class="is-anon">?</i>'
  if (l.kind === 'pass') return `<span class="lv-w-ava" aria-hidden="true">${face}<em class="lv-w-tk">${SVG.ticket}</em></span>`
  return `<span class="lv-w-ava is-pair" aria-hidden="true">${face}<i class="is-mark">${l.kind === 'invite' ? '+' : '♡'}</i></span>`
}

/** The walkway. `fresh(l)` says whether a line is new since the last paint
 *  (only those slide in). */
export function feedHtml(feed, fresh = () => true) {
  if (!feed?.length) return '<p class="lib-venue-empty">Quiet so far. Be the first one here.</p>'
  let k = 0
  return `<ul class="lib-venue-feed lv-walk">${feed.map((l, i) => {
    const anim = fresh(l) ? ` is-in" style="--i:${k++}` : ''
    const pin = `<span class="lv-w-pin${i === 0 ? ' is-new' : ''}" aria-hidden="true"></span>`
    const time = `<time>${esc(agoShort(l.at))}</time>`
    if (SAYS[l.kind]) {
      return `<li class="lv-w is-${esc(l.kind)} is-say${anim}">${pin}<span class="lv-w-say"><span class="lv-w-sym" aria-hidden="true">${SVG[SAYS[l.kind]]}</span><span class="lib-venue-feed-t">${esc(l.text)}</span></span>${time}</li>`
    }
    if (l.kind === 'pass') {
      return `<li class="lv-w is-pass${anim}">${pin}<span class="lv-w-stub">${faces(l)}<span class="lib-venue-feed-t">${esc(l.text)}</span></span>${time}</li>`
    }
    return `<li class="lv-w is-${esc(l.kind)}${anim}">${pin}<span class="lv-w-plain">${faces(l)}<span class="lv-w-tx"><span class="lib-venue-feed-t">${esc(l.text)}</span>${l.find ? `<button type="button" class="lib-venue-find" data-find="${esc(l.find)}">Find in GDA ›</button>` : ''}</span></span>${time}</li>`
  }).join('')}</ul>`
}

/** "Why these songs? ♡" — shown once, in the event rules (owner's wording). */
export const WHY_SONGS_HTML = `<div class="lv-why" id="lib-why-songs">
    <p class="lv-why-h">Why these songs? ♡</p>
    <p>This is a one-day event to celebrate Jungkook's <i>Love Is Blind</i> release, with a small Rap Line side quest.</p>
    <p>ARMYs can absolutely include ARIRANG and other BTS songs in their playlists! Event points are just for the featured tracks, not a restriction on what to stream. 💜</p>
    <p>An ARMY-only event. We support all seven members here.</p>
  </div>`

/** "Find in GDA" opens the Friend Exchange searching for that username. */
export function wireFeed(box) {
  for (const b of box.querySelectorAll('[data-find]')) b.onclick = () => {
    try { sessionStorage.setItem('rc_gda_q', b.dataset.find) } catch { /* ok */ }
    hideOverlay()
    goGda()
  }
}

/** The map venue's tap: the venue screen, before, during and after. */
export async function openLibVenue() {
  const v = libView() || await loadLib()
  if (!v?.enabled) return
  goLibVenue()
}

/* ── Agent Pack keepsake ─────────────────────────────────────────────────
   The Event Pass kept in the Pack, under Event Keepsakes (next to
   ARIRANG's). Only for an agent who has a side — no locked placeholder. */
export function libKeepsake() {
  const slot = el('div', 'lib-keepsake-slot')
  const render = () => {
    slot.innerHTML = ''
    const v = libView()
    const t = v?.enabled && v.me?.team ? teamOf(v.me.team) : null
    if (!t) return
    // Share ARIRANG's "Event Keepsakes" heading when it's there.
    const arc = document.querySelector('.arc-keepsake-slot .pack-section')
    if (arc) { const c = arc.querySelector('.ps-count'); if (c) c.textContent = '2' } else {
      slot.appendChild(el('div', 'pack-section', '<span class="ps-title">Event Keepsakes</span><span class="ps-count">1</span>'))
    }
    // A mini Event Pass: the same ticket as the shared one — who and which
    // side, the invitation (short), then the inviter's code + QR on the stub.
    // No CHOEAEDOL username on any pass.
    const me = v.me
    const card = el('button', `lib-keepsake lib-keepsake--${t.id}`, `
      <span class="lib-keepsake-main">
        <span class="lib-keepsake-eyebrow"><span>Event pass</span><span>Admit one</span></span>
        <span class="lib-keepsake-name">Is Love <em>Blind?</em></span>
        <span class="lib-keepsake-who"><b>${esc(me.codename || 'Agent')}</b><span class="lib-keepsake-team">${esc(t.mark)} ${esc(t.short)}</span></span>
        <span class="lib-keepsake-foot"><span>Thu, Dec 3, 2026</span>${v.result ? '<span>Results in ✦</span>' : ''}</span>
        <span class="lib-keepsake-join">
          <span class="lib-keepsake-join-t">${esc(LIB_INVITE.title)}</span>
          <span class="lib-keepsake-join-a">${esc(LIB_INVITE.short.lead)}</span>
          <span class="lib-keepsake-join-b">${esc(LIB_INVITE.short.body).replace(esc(LIB_INVITE.short.highlight), `<b>${esc(LIB_INVITE.short.highlight)}</b>`)}</span>
        </span>
      </span>
      <span class="lib-keepsake-stub">
        <span class="lib-keepsake-rows">
          <span><small>Join me · invite code</small><b class="lib-keepsake-code">${esc(me.inviteCode || '—')}</b></span>
          <span class="lib-keepsake-cta">${esc(LIB_INVITE.short.cta)}</span>
        </span>
        ${me.inviteCode ? `<span class="lib-keepsake-qr" aria-label="Invite QR code">${qrSvg(libInviteUrl(me.inviteCode))}</span>` : ''}
      </span>`)
    card.type = 'button'
    card.onclick = () => goTab('pass')
    slot.appendChild(card)
  }
  render()
  loadLib().then(render)
  // ARIRANG's keepsake loads on its own; follow it so there's one heading.
  const onArc = () => { if (!slot.isConnected) { window.removeEventListener('rc-arc-pass', onArc); return } setTimeout(render, 0) }
  window.addEventListener('rc-arc-pass', onArc)
  return slot
}
