// Agent Card reports (admin.html → Reviews → Agent Cards).
//
// One row per reported agent: codename, agent number (admins only), the
// current bio, whether it is hidden or paused, and each open report with the
// bio as it was when reported. Every action is server-checked and logged in
// rc_social_audit; three open reports already hid the bio automatically.

import { agentRef } from './admin-v2-rules.js'
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const when = (iso) => {
  const t = Date.parse(iso || '')
  return Number.isFinite(t) ? `${new Date(t).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} IST` : ''
}
const ERR = { codename_invalid: 'That codename isn’t allowed (3–24 letters/numbers, not numbers only, not their agent number or Instagram).', codename_taken: 'Another agent already has that codename.' }
const REASON = { bio: 'Bio', name: 'Codename', photo: 'Photo', harassment: 'Harassment', other: 'Other' }

// One button set per kind of report: each closes only that kind.
const ACTIONS = {
  dismiss: { label: 'Dismiss', title: 'Dismiss these reports?', body: 'Nothing on the card changes (a bio hidden by these reports shows again).' },
  handled: { label: 'Mark handled', title: 'Mark these reports handled?', body: 'Use when you dealt with it another way. Nothing on the card changes.' },
  restore_bio: { label: 'Show bio', title: 'Show this bio again?', body: 'Closes the bio reports and shows the bio on the card.' },
  clear_bio: { label: 'Clear bio', title: 'Clear this bio?', body: 'Removes the bio. The agent can write a new one.', danger: true },
  lock_bio: { label: 'Clear + pause 7 days', title: 'Clear the bio and pause bio edits for 7 days?', body: 'The agent sees “Your bio is paused by the HT team for now.”', danger: true, days: 7 },
  unlock_bio: { label: 'Unpause bio', title: 'Let this agent edit their bio again?', body: '' },
  rename_codename: { label: 'Rename', title: 'Rename this agent?', body: 'Same rules as Settings. Everyone sees the new codename.', danger: true },
  reset_photo: { label: 'Reset photo', title: 'Reset this card photo?', body: 'Unequips the badge photo and its framing. The agent can pick another badge.', danger: true },
}
const GROUPS = [
  { key: 'bio', title: 'Bio', reasons: ['bio'] },
  { key: 'name', title: 'Codename', reasons: ['name'] },
  { key: 'photo', title: 'Photo', reasons: ['photo'] },
  { key: 'conduct', title: 'Harassment / other', reasons: ['harassment', 'other'] },
]

export function mountCardReports(panel, call, { confirm = (o) => Promise.resolve(window.confirm(o.title)), onCount = () => {} } = {}) {
  panel.innerHTML = `<div class="adm-card">
    <div class="adm-card-head">
      <h3>Reported Agent Cards <span class="muted" data-cr-count>—</span></h3>
      <div class="adm-row"><button class="btn btn-ghost btn-sm" type="button" data-cr-load>Reload</button></div>
    </div>
    <p class="muted cr-hint">A bio hides by itself only when three different agents report that bio. Codename, photo and conduct reports wait for you. Agent numbers show here only.</p>
    <div data-cr-list><div class="adm-empty">Not loaded yet.</div></div>
  </div>`
  const list = panel.querySelector('[data-cr-list]')
  const count = panel.querySelector('[data-cr-count]')
  let busy = false

  function actionsFor(g, c, locked) {
    const btn = (a, extra = '') => `<button type="button" class="btn btn-sm ${ACTIONS[a].danger ? 'btn-danger' : 'btn-ghost'}" data-cr-act="${a}" data-cr-group="${g.key}"${extra}>${esc(ACTIONS[a].label)}</button>`
    if (g.key === 'bio') return ['dismiss', c.bioHidden ? 'restore_bio' : null, c.bio ? 'clear_bio' : null, 'lock_bio', locked ? 'unlock_bio' : null].filter(Boolean).map((a) => btn(a)).join('')
    if (g.key === 'name') return `${btn('dismiss')}<input class="ob-input cr-rename" type="text" maxlength="24" placeholder="New codename" aria-label="New codename for ${esc(c.codename)}">${btn('rename_codename')}`
    if (g.key === 'photo') return btn('dismiss') + (c.photo ? btn('reset_photo') : '')
    return btn('dismiss') + btn('handled')
  }

  function photoHtml(photo) {
    if (!photo?.artworkUrl) return '<span class="cr-photo is-empty">No photo</span>'
    const crop = photo.crop || {}
    const pos = Number.isFinite(Number(crop.x)) ? `object-position:${Number(crop.x)}% ${Number(crop.y)}%;transform:scale(${Number(crop.zoom) || 1})` : ''
    return `<span class="cr-photo"><img src="${esc(photo.artworkUrl)}" alt="Card photo" style="${pos}"></span>`
  }

  function row(c) {
    const locked = c.bioLockedUntil && Date.parse(c.bioLockedUntil) > Date.now()
    const state = locked ? '<span class="cr-tag is-err">Bio paused</span>' : c.bioHidden ? '<span class="cr-tag is-warn">Bio hidden</span>' : ''
    const groups = GROUPS.map((g) => {
      const list = c.reports.filter((r) => g.reasons.includes(r.reason))
      if (!list.length) return ''
      const who = new Set(list.map((r) => r.reporter)).size
      const subject = g.key === 'bio' ? `<p class="cr-bio">${c.bio ? `“${esc(c.bio)}”` : '<span class="muted">No bio now</span>'}</p>`
        : g.key === 'name' ? `<p class="cr-bio"><b>${esc(c.codename)}</b></p>`
          : g.key === 'photo' ? photoHtml(c.photo) : ''
      return `<section class="cr-group" data-cr-reasons="${g.reasons.join(',')}">
        <h4>${esc(g.title)} <span class="muted">${list.length} open · ${who} agent${who === 1 ? '' : 's'}</span></h4>
        ${subject}
        <ul class="cr-reports">${list.map((r) => `<li><span class="cr-reason">${esc(REASON[r.reason] || r.reason)}</span> <span class="muted">by ${esc(r.reporter)} · ${esc(when(r.at))}</span>${r.note ? `<div>${esc(r.note)}</div>` : ''}${r.reason === 'bio' && r.bioSnapshot !== c.bio ? `<div class="muted">About an earlier bio: “${esc(r.bioSnapshot || '')}”</div>` : ''}</li>`).join('')}</ul>
        <div class="adm-row">${actionsFor(g, c, locked)}</div>
      </section>`
    }).join('')
    return `<article class="cr-item" data-cr-agent="${esc(c.agentNo)}">
      <div class="cr-head"><strong>${agentRef(c.agentNo, c.codename)}</strong>${state}<span class="cr-n">${c.reports.length} open</span></div>
      ${groups}
    </article>`
  }

  async function load() {
    list.innerHTML = '<div class="adm-empty"><span class="adm-spin"></span>Loading…</div>'
    const r = await call('adminCardReports', {})
    if (!r?.success) { list.innerHTML = `<div class="adm-empty">${esc(r?.error || 'Could not load reports')}</div>`; return }
    count.textContent = String(r.cards.length)
    onCount(r.cards.length)
    list.innerHTML = r.cards.length ? r.cards.map(row).join('') : '<div class="adm-empty">No open reports.</div>'
  }

  list.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-cr-act]')
    if (!btn || busy) return
    const item = btn.closest('[data-cr-agent]')
    const a = ACTIONS[btn.dataset.crAct]
    if (!item || !a) return
    const group = btn.closest('[data-cr-reasons]')
    const params = { targetAgentNo: item.dataset.crAgent, op: btn.dataset.crAct, days: a.days ?? null, reasons: (group?.dataset.crReasons || '').split(',').filter(Boolean) }
    if (params.op === 'rename_codename') {
      params.codename = group.querySelector('.cr-rename')?.value.trim() || ''
      if (params.codename.length < 3) { window.alert('Type the new codename first (3–24 letters, numbers, spaces, . _ -).'); return }
    }
    const ok = await confirm({ title: a.title, body: params.codename ? `${a.body} New codename: ${params.codename}` : a.body, confirmLabel: a.label, danger: !!a.danger })
    if (!ok) return
    busy = true
    btn.disabled = true
    const r = await call('adminModerateCard', params)
    busy = false
    if (!r?.success) { btn.disabled = false; window.alert(ERR[r?.error] || r?.error || 'Could not save'); return }
    load()
  })
  panel.querySelector('[data-cr-load]').onclick = load
  return { load }
}
