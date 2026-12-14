// Admin: HT Ambassador (Community Tags Phase 3). Four views: the review
// queue (first posts, Instagram, unproven X), reported/hidden posts, the
// last 7 days of auto-approved posts to skim, and Instagram accounts waiting
// for a bio-code check. Agent numbers show here only.
import { REJECT_REASONS, REPORT_REASONS } from '../supabase/functions/op-reconnect/lib/ambassador-rules.js'

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')
const VIEWS = [['queue', 'Review queue'], ['reported', 'Reported'], ['auto', 'Auto-approved (7 days)'], ['accounts', 'Instagram accounts']]
const PLAT = { ig: 'Instagram', x: 'X' }

export function mountAmbassadorAdmin(panel, call, { confirm = (o) => Promise.resolve(window.confirm(o.title)) } = {}) {
  let view = 'queue'
  panel.innerHTML = `<div class="adm-card">
    <div class="adm-card-head"><h3>HT Ambassador <span class="muted" data-am-count>—</span></h3>
      <div class="adm-row">${VIEWS.map(([v, l]) => `<button class="btn btn-ghost btn-sm" type="button" data-am-view="${v}">${l}</button>`).join('')}</div></div>
    <p class="muted cr-hint">Instagram links don’t say who posted them: open the post and check it comes from one of the agent’s accounts (✓ = verified). X posts show the real author from X itself. An agent’s first 3 posts always land here; later X posts from a verified account that mention HT approve themselves.</p>
    <div data-am-list><div class="adm-empty">Not loaded yet.</div></div></div>`
  const list = panel.querySelector('[data-am-list]')
  const accLine = (accs) => (accs || []).map((a) => `${PLAT[a.platform]} @${esc(a.handle)}${a.status === 'verified' ? ' ✓' : a.status === 'pending' ? ' (unverified)' : ' ✗'}`).join(' · ') || 'No accounts added'
  const postHtml = (p) => `<article class="cr-item">
    <div class="cr-head"><strong>${esc(p.codename || '')}</strong><span class="muted">${esc(p.agent_no)}</span><span class="muted">${PLAT[p.platform]} · ${esc(when(p.created_at))}</span>
      <span class="cr-tag">${p.approvedCount} approved</span>${p.auto ? '<span class="cr-tag">Auto</span>' : ''}${p.hidden_at ? '<span class="cr-tag is-warn">Hidden</span>' : ''}${p.status !== 'pending' ? `<span class="cr-tag">${esc(p.status)}</span>` : ''}</div>
    <p class="cr-bio"><a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(p.url)}</a></p>
    ${p.caption ? `<p class="cr-bio">“${esc(p.caption)}”</p>` : ''}
    <p class="cr-bio muted">${p.platform === 'x' ? (p.author_handle ? `Posted by @${esc(p.author_handle)}${p.owner_checked ? ' — a verified account of this agent' : ' — not one of this agent’s verified accounts'}` : 'X couldn’t say who posted it (private or deleted?)') : 'Instagram: check the author by opening the post'} · Agent’s accounts: ${accLine(p.accounts)}</p>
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
  const accHtml = (a) => `<article class="cr-item"><div class="cr-head"><strong>${esc(a.codename || '')}</strong><span class="muted">${esc(a.agent_no)}</span><span class="muted">${esc(when(a.created_at))}</span></div>
    <p class="cr-bio">Open <a href="https://www.instagram.com/${esc(a.handle)}/" target="_blank" rel="noopener noreferrer nofollow">instagram.com/${esc(a.handle)}</a> and look for <b>${esc(a.code)}</b>${a.ref_code ? ` or their sign-up code <b>${esc(a.ref_code)}</b>` : ''} in the bio.</p>
    <div class="adm-row"><button class="btn btn-sm btn-primary" data-acc="verify" data-id="${a.id}">Code is there — verify</button><button class="btn btn-sm btn-ghost" data-acc="reject" data-id="${a.id}">Not there</button></div></article>`
  async function load() {
    for (const b of panel.querySelectorAll('[data-am-view]')) b.classList.toggle('is-active', b.dataset.amView === view)
    list.innerHTML = '<div class="adm-empty"><span class="adm-spin"></span>Loading…</div>'
    const res = await call('adminAmbassador', { view })
    if (!res?.success) { list.innerHTML = `<div class="adm-empty">${esc(res?.error || 'Couldn’t load')}</div>`; return }
    const items = view === 'accounts' ? res.accounts : res.posts
    panel.querySelector('[data-am-count]').textContent = `${items.length} ${view === 'accounts' ? 'account' : 'post'}${items.length === 1 ? '' : 's'}`
    list.innerHTML = items.length ? items.map(view === 'accounts' ? accHtml : postHtml).join('') : '<div class="adm-empty">Nothing here.</div>'
  }
  list.addEventListener('click', async (e) => {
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
      ? await call('adminAmbassadorAccount', { accountId: b.dataset.id, op: b.dataset.acc })
      : await call('adminAmbassadorDecide', { postId: b.dataset.id, op: b.dataset.act, reason: panel.querySelector(`[data-reason="${b.dataset.id}"]`)?.value,
        accountId: panel.querySelector(`[data-acc-pick="${b.dataset.id}"]`)?.value })
    if (!r?.success) { b.disabled = false; alert(r?.error || 'Failed'); return }
    load()
  })
  for (const b of panel.querySelectorAll('[data-am-view]')) b.onclick = () => { view = b.dataset.amView; load() }
  return { load }
}
