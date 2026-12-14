// Admin: HT Ambassador (Community Tags Phase 3). Four views: the review
// queue (first posts, Instagram, unproven X), reported/hidden posts, the
// last 7 days of auto-approved posts to skim, and Instagram accounts waiting
// for a bio-code check. Agent numbers show here only.
//
// Counts on the tabs (and the panel's Reviews badge, via onCounts) are read
// when the panel loads and after each decision; never on a timer. Turning an
// Instagram account down can carry a short message for the agent, who gets it
// on their bell and can ask for a fresh check after fixing their bio.
import { REJECT_REASONS, REPORT_REASONS } from '../supabase/functions/op-reconnect/lib/ambassador-rules.js'
import { agentRef, socialRef, igMessage } from './admin-v2-rules.js'

const NOTE_MAX = 300
const COUNT_KEY = { queue: 'queue', reported: 'reported', accounts: 'accounts' }

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const when = (iso) => (iso ? `${new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })} IST` : '—')
const VIEWS = [['queue', 'Review queue'], ['reported', 'Reported'], ['auto', 'Auto-approved (7 days)'], ['accounts', 'Instagram accounts']]
const PLAT = { ig: 'Instagram', x: 'X' }

export function mountAmbassadorAdmin(panel, call, { confirm = (o) => Promise.resolve(window.confirm(o.title)), onCounts = () => {}, onDecided = () => {} } = {}) {
  let view = 'queue'
  let token = 0
  panel.innerHTML = `<div class="adm-card">
    <div class="adm-card-head"><h3>HT Ambassador <span class="muted" data-am-count>—</span></h3>
      <div class="adm-row">${VIEWS.map(([v, l]) => `<button class="btn btn-ghost btn-sm" type="button" data-am-view="${v}">${l}${COUNT_KEY[v] ? ` <span class="adm-count" data-am-n="${v}"></span>` : ''}</button>`).join('')}</div></div>
    <details class="adm2-rule"><summary>How Ambassador reviews work</summary><p class="muted cr-hint">Instagram links don’t say who posted them: open the post and check it comes from one of the agent’s accounts (✓ = verified). X posts show the real author from X itself. An agent’s first 3 posts always land here; later X posts from a verified account that mention HT approve themselves.</p></details>
    <div data-am-list><div class="adm-empty">Not loaded yet.</div></div></div>`
  const list = panel.querySelector('[data-am-list]')
  const accLine = (accs) => (accs || []).map((a) => `${socialRef(a.platform, a.handle) || `${PLAT[a.platform]} @${esc(a.handle)}`}${a.status === 'verified' ? ' ✓' : a.status === 'pending' ? ' (unverified)' : ' ✗'}`).join(' · ') || 'No accounts added'
  const postHtml = (p) => `<article class="cr-item">
    <div class="cr-head"><strong>${agentRef(p.agent_no, p.codename)}</strong><span class="muted">${PLAT[p.platform]} · ${esc(when(p.created_at))}</span>
      <span class="cr-tag">${p.approvedCount} approved</span>${p.auto ? '<span class="cr-tag">Auto</span>' : ''}${p.hidden_at ? '<span class="cr-tag is-warn">Hidden</span>' : ''}${p.status !== 'pending' ? `<span class="cr-tag">${esc(p.status)}</span>` : ''}</div>
    <p class="cr-bio"><a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(p.url)}</a></p>
    ${p.caption ? `<p class="cr-bio">“${esc(p.caption)}”</p>` : ''}
    <p class="cr-bio muted">${p.platform === 'x' ? (p.author_handle ? `Posted by ${socialRef('x', p.author_handle, { label: false }) || `@${esc(p.author_handle)}`}${p.owner_checked ? ' — a verified account of this agent' : ' — not one of this agent’s verified accounts'}` : 'X couldn’t say who posted it (private or deleted?)') : 'Instagram: check the author by opening the post'} · Agent’s accounts: ${accLine(p.accounts)}</p>
    ${p.reports?.length ? `<p class="cr-bio">Reports: ${p.reports.map((r) => `${esc(REPORT_REASONS[r.reason] || r.reason)}${r.counted ? '' : ' (not counted)'}`).join(', ')}</p>` : ''}
    <div class="adm-row">
      ${p.status === 'pending' && !p.owner_checked ? verifyBtn(p) : ''}
      ${p.status === 'pending' ? `<button class="btn btn-sm btn-primary" data-act="approve" data-id="${p.id}">Approve</button>
        <select class="adm-select" data-reason="${p.id}">${Object.entries(REJECT_REASONS).map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select>
        <button class="btn btn-sm btn-ghost" data-act="reject" data-id="${p.id}">Reject</button>` : ''}
      ${p.status === 'approved' && p.hidden_at ? `<button class="btn btn-sm btn-ghost" data-act="restore" data-id="${p.id}">Show again</button>` : ''}
      ${p.status === 'approved' && !p.hidden_at ? `<button class="btn btn-sm btn-ghost" data-act="hide" data-id="${p.id}">Hide</button>` : ''}
      ${p.status !== 'removed' ? `<button class="btn btn-sm btn-danger" data-act="remove" data-id="${p.id}">Remove</button>` : ''}
      <button class="btn btn-sm btn-ghost" data-review-all="${esc(p.agent_no)}">Always review this agent</button></div></article>`
  // Verify & approve: X uses the author X reported; Instagram needs the admin
  // to pick which of the agent's accounts posted it (after opening the post).
  const verifyBtn = (p) => {
    if (p.platform === 'x') return p.author_handle ? `<button class="btn btn-sm btn-primary" data-act="verify_approve" data-id="${p.id}">Verify @${esc(p.author_handle)} & approve</button>` : ''
    const igs = (p.accounts || []).filter((a) => a.platform === 'ig' && a.status !== 'rejected')
    if (!igs.length) return ''
    return `<select class="adm-select" data-acc-pick="${p.id}">${igs.map((a) => `<option value="${a.id}" ${String(a.id) === String(p.account_id) ? 'selected' : ''}>@${esc(a.handle)}${a.status === 'verified' ? ' ✓' : ''}</option>`).join('')}</select>
      <button class="btn btn-sm btn-primary" data-act="verify_approve" data-id="${p.id}">Verify account & approve</button>`
  }
  // Instagram bio check: open the profile, look for the referral line, then
  // Verify, or "Not there…" with a prefilled message the admin can edit.
  const accHtml = (a) => `<article class="cr-item adm2-rv"><div class="cr-head"><strong>${agentRef(a.agent_no, a.codename)}</strong>
      ${a.reviewed_at ? '<span class="cr-tag is-warn">Asked again</span>' : '<span class="cr-tag">New</span>'}<span class="muted">${esc(when(a.requested_at || a.created_at))}</span></div>
    <p class="cr-bio">${socialRef('ig', a.handle, { label: false }).replace('</a>', ' ↗</a>') || esc(a.handle)}</p>
    <p class="adm2-look">Look for ${a.ref_code ? `<b>Use my referral code: ${esc(a.ref_code)}</b> <span class="muted">(or ${esc(a.code)})</span>` : `<b>${esc(a.code)}</b>`} in the bio.</p>
    <div class="adm2-bar"><button class="btn btn-sm btn-primary" data-acc="verify" data-id="${a.id}">Verify</button><button class="btn btn-sm btn-ghost" type="button" data-acc-open="${a.id}">Not there…</button></div>
    <div class="am-note" data-acc-box="${a.id}" hidden><span class="muted">Message to ${esc(a.codename || a.agent_no)} (edit if needed, they see it on their bell)</span>
      <textarea class="ob-input" rows="6" maxlength="${NOTE_MAX}" data-acc-note="${a.id}">${esc(igMessage(a.ref_code || a.code))}</textarea>
      <div class="adm2-bar"><button class="btn btn-sm btn-ghost" type="button" data-acc-cancel="${a.id}">Cancel</button><button class="btn btn-sm btn-danger" data-acc="reject" data-id="${a.id}">Send · not verified</button></div></div></article>`
  async function loadCounts() {
    const r = await call('adminAmbassador', { view: 'counts' })
    if (!r?.success) return
    for (const [v, k] of Object.entries(COUNT_KEY)) {
      const n = Number(r.counts[k]) || 0
      const span = panel.querySelector(`[data-am-n="${v}"]`)
      if (span) { span.textContent = n ? String(n) : ''; span.className = `adm-count${n ? ' is-warn' : ''}` }
    }
    onCounts(r.counts)
  }
  async function load() {
    const t = ++token
    for (const b of panel.querySelectorAll('[data-am-view]')) b.classList.toggle('is-active', b.dataset.amView === view)
    list.innerHTML = '<div class="adm-empty"><span class="adm-spin"></span>Loading…</div>'
    loadCounts()
    const res = await call('adminAmbassador', { view })
    if (t !== token) return
    if (!res?.success) { list.innerHTML = `<div class="adm-empty">${esc(res?.error || 'Couldn’t load')}</div>`; return }
    const items = view === 'accounts' ? res.accounts : res.posts
    panel.querySelector('[data-am-count]').textContent = `${items.length} ${view === 'accounts' ? 'account' : 'post'}${items.length === 1 ? '' : 's'}`
    list.innerHTML = items.length ? items.map(view === 'accounts' ? accHtml : postHtml).join('') : '<div class="adm-empty">Nothing here.</div>'
  }
  list.addEventListener('click', async (e) => {
    const opener = e.target.closest('[data-acc-open], [data-acc-cancel]')
    if (opener) {
      const id = opener.dataset.accOpen || opener.dataset.accCancel
      const box = list.querySelector(`[data-acc-box="${id}"]`)
      if (box) box.hidden = !!opener.dataset.accCancel
      if (box && !box.hidden) box.querySelector('textarea')?.focus()
      return
    }
    const b = e.target.closest('[data-act], [data-acc], [data-review-all]')
    if (!b) return
    if (b.dataset.reviewAll) {
      if (!(await confirm({ title: 'Always review this agent’s posts?', body: 'Their posts will wait for review even when they could approve themselves.', confirmLabel: 'Always review' }))) return
      const r = await call('adminAmbassadorReviewAll', { target: b.dataset.reviewAll, on: true })
      alert(r?.success ? 'Done' : (r?.error || 'Failed'))
      return
    }
    if (b.dataset.act === 'remove' && !(await confirm({ title: 'Remove this post?', body: 'It leaves the Hub and stops counting. It can’t be submitted again.', confirmLabel: 'Remove', danger: true }))) return
    b.disabled = true
    const r = b.dataset.acc
      ? await call('adminAmbassadorAccount', { accountId: b.dataset.id, op: b.dataset.acc,
        message: b.dataset.acc === 'reject' ? panel.querySelector(`[data-acc-note="${b.dataset.id}"]`)?.value || '' : undefined })
      : await call('adminAmbassadorDecide', { postId: b.dataset.id, op: b.dataset.act, reason: panel.querySelector(`[data-reason="${b.dataset.id}"]`)?.value,
        accountId: panel.querySelector(`[data-acc-pick="${b.dataset.id}"]`)?.value })
    if (!r?.success) { b.disabled = false; alert(r?.error || 'Failed'); return }
    onDecided(b.dataset.acc ? 'instagram' : 'ambassador', Number(b.dataset.id))
    load()
  })
  for (const b of panel.querySelectorAll('[data-am-view]')) b.onclick = () => { view = b.dataset.amView; load() }
  return { load, show: (v) => { view = v; load() } }
}
