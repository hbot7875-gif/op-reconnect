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

export function feedHtml(feed) {
  if (!feed?.length) return '<p class="lib-venue-empty">Quiet so far. Be the first one here.</p>'
  return `<ul class="lib-venue-feed">${feed.map((l) => `
    <li class="is-${esc(l.kind)}"><span class="lib-venue-feed-t">${esc(l.text)}</span><time>${esc(agoShort(l.at))}</time>${l.find ? `<button type="button" class="lib-venue-find" data-find="${esc(l.find)}">Find in GDA</button>` : ''}</li>`).join('')}</ul>`
}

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
          <span class="lib-keepsake-join-b">${esc(LIB_INVITE.short.body)}</span>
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
