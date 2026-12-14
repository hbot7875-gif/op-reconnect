// City Bulletin moderation (admin.html → Reviews → City Bulletin).
//
// Reported, hidden or recent posts and replies, with their reports, and the
// agents whose posting is paused. Every action is server-checked and logged
// in rc_social_audit. Three reports from established agents already hid an
// item automatically; restoring it starts its report count again. Agent
// numbers show here only.

import { agentRef } from './admin-v2-rules.js'
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const when = (iso) => {
  const t = Date.parse(iso || '')
  return Number.isFinite(t) ? `${new Date(t).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} IST` : ''
}
const KIND = { team: 'Find teammates', plan: 'Plan ahead', playlist: 'Playlist request', ask: 'Ask ARMY' }
const REASON = { spam: 'Spam', unkind: 'Unkind', wrong: 'Wrong', personal: 'Personal details', other: 'Other' }
const ACTIONS = {
  restore: { label: 'Restore', title: 'Show this again?', body: 'Unhides it and closes its reports. New reports count from zero.' },
  dismiss: { label: 'Dismiss reports', title: 'Dismiss these reports?', body: 'Closes the reports. The item stays as it is (hidden stays hidden: use Restore to show it).' },
  remove: { label: 'Remove', title: 'Remove this for good?', body: 'Takes it off the board. The author isn’t told.', danger: true },
  pause: { label: 'Pause author 7 days', title: 'Pause this agent’s posting for 7 days?', body: 'They can still read the board, ask to join and count in, but can’t post or reply. Their posts leave the board while paused.', danger: true },
  unpause: { label: 'Unpause', title: 'Let this agent post again?', body: '' },
}
const VIEWS = [['reported', 'Reported'], ['hidden', 'Hidden'], ['recent', 'Recent'], ['paused', 'Paused agents']]

export function mountBulletinReview(panel, call, { confirm = (o) => Promise.resolve(window.confirm(o.title)), onCount = () => {} } = {}) {
  let view = 'reported'
  panel.innerHTML = `<div class="adm-card">
    <div class="adm-card-head">
      <h3>City Bulletin <span class="muted" data-br-count>—</span></h3>
      <div class="adm-row">${VIEWS.map(([v, l]) => `<button class="btn btn-ghost btn-sm" type="button" data-br-view="${v}">${l}</button>`).join('')}</div>
    </div>
    <p class="muted cr-hint">An item hides by itself once three agents with accounts older than 3 days report it. Agents only ever see “Reports are anonymous and reviewed by the HT team.” Agent numbers show here only.</p>
    <div data-br-list><div class="adm-empty">Not loaded yet.</div></div>
  </div>`
  const list = panel.querySelector('[data-br-list]')
  const count = panel.querySelector('[data-br-count]')
  let busy = false

  const btn = (a, attrs) => `<button type="button" class="btn btn-sm ${ACTIONS[a].danger ? 'btn-danger' : 'btn-ghost'}" data-br-act="${a}" ${attrs}>${esc(ACTIONS[a].label)}</button>`
  const reportsHtml = (rs) => rs.length ? `<ul class="cr-reports">${rs.map((r) => `<li><span class="cr-reason">${esc(REASON[r.reason] || r.reason)}</span> <span class="muted">by ${esc(r.reporter)} · ${esc(when(r.created_at))}${r.resolved_at ? ' · closed' : ''}</span></li>`).join('')}</ul>` : ''
  const stateTags = (x) => [
    x.hidden_at ? '<span class="cr-tag is-warn">Hidden</span>' : '',
    x.status === 'removed' ? '<span class="cr-tag is-err">Removed</span>' : '',
    x.pausedUntil && Date.parse(x.pausedUntil) > Date.now() ? '<span class="cr-tag is-err">Author paused</span>' : '',
  ].join('')

  function itemHtml(type, x) {
    const id = `data-br-type="${type}" data-br-id="${esc(x.id)}" data-br-agent="${esc(x.agent_no)}"`
    const open = x.reports.filter((r) => !r.resolved_at).length
    const paused = x.pausedUntil && Date.parse(x.pausedUntil) > Date.now()
    const what = type === 'post'
      ? `<p class="cr-bio"><b>${esc(KIND[x.kind] || x.kind)}</b>${x.districtName ? ` · ${esc(x.districtName)}` : ''}${x.topic ? ` · ${esc(x.topic)}` : ''}</p>${x.body ? `<p class="cr-bio">“${esc(x.body)}”</p>` : ''}`
      : `${x.link_url ? `<p class="cr-bio"><a href="${esc(x.link_url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(x.link_name || x.link_url)}</a> <span class="muted">${esc(x.link_platform)}</span></p>` : ''}${x.body ? `<p class="cr-bio">“${esc(x.body)}”</p>` : ''}`
    return `<article class="cr-item" ${id}>
      <div class="cr-head"><strong>${agentRef(x.agent_no, x.codename)}</strong><span class="muted">${type === 'post' ? 'Post' : 'Reply'} · ${esc(when(x.created_at))}</span>${stateTags(x)}<span class="cr-n">${open} open report${open === 1 ? '' : 's'}</span></div>
      ${what}
      ${reportsHtml(x.reports)}
      <div class="adm-row">${x.hidden_at ? btn('restore', id) : ''}${open ? btn('dismiss', id) : ''}${x.status !== 'removed' ? btn('remove', id) : ''}${paused ? btn('unpause', id) : btn('pause', id)}</div>
    </article>`
  }

  async function load() {
    for (const b of panel.querySelectorAll('[data-br-view]')) b.classList.toggle('is-active', b.dataset.brView === view)
    list.innerHTML = '<div class="adm-empty"><span class="adm-spin"></span>Loading…</div>'
    const r = await call('adminBulletin', { view })
    if (!r?.success) { list.innerHTML = `<div class="adm-empty">${esc(r?.error || 'Could not load the Bulletin')}</div>`; return }
    if (view === 'paused') {
      count.textContent = String(r.paused.length)
      list.innerHTML = r.paused.length ? r.paused.map((p) => `<article class="cr-item" data-br-agent="${esc(p.agent_no)}">
        <div class="cr-head"><strong>${agentRef(p.agent_no, p.codename)}</strong><span class="cr-n">until ${esc(when(p.bulletin_paused_until))}</span></div>
        <div class="adm-row">${btn('unpause', `data-br-agent="${esc(p.agent_no)}"`)}</div></article>`).join('') : '<div class="adm-empty">No one is paused.</div>'
      return
    }
    const items = [...r.posts.map((x) => ['post', x]), ...r.replies.map((x) => ['reply', x])]
      .sort((a, b) => Date.parse(b[1].created_at) - Date.parse(a[1].created_at))
    count.textContent = String(items.length)
    // Pending = items with an unresolved report (same rule as adminAttention).
    if (view === 'reported') onCount(items.filter(([, x]) => (x.reports || []).some((rp) => !rp.resolved_at)).length)
    list.innerHTML = items.length ? items.map(([t, x]) => itemHtml(t, x)).join('') : `<div class="adm-empty">${view === 'reported' ? 'No open reports.' : view === 'hidden' ? 'Nothing hidden.' : 'Nothing yet.'}</div>`
  }

  panel.addEventListener('click', async (e) => {
    const v = e.target.closest('[data-br-view]')
    if (v) { view = v.dataset.brView; load(); return }
    const b = e.target.closest('[data-br-act]')
    if (!b || busy) return
    const a = ACTIONS[b.dataset.brAct]
    const ok = await confirm({ title: a.title, body: a.body, confirmLabel: a.label, danger: !!a.danger })
    if (!ok) return
    busy = true
    b.disabled = true
    const pausing = b.dataset.brAct === 'pause' || b.dataset.brAct === 'unpause'
    const r = await call('adminModerateBulletin', pausing
      ? { op: b.dataset.brAct, targetAgentNo: b.dataset.brAgent }
      : { op: b.dataset.brAct, type: b.dataset.brType, id: b.dataset.brId })
    busy = false
    if (!r?.success) { b.disabled = false; window.alert(r?.error || 'Could not save'); return }
    load()
  })
  return { load, show: (v) => { view = v; load() } }
}
