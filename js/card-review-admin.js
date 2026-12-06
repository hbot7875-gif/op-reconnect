// Agent Card reports (admin.html → Reviews → Agent Cards).
//
// One row per reported agent: codename, agent number (admins only), the
// current bio, whether it is hidden or paused, and each open report with the
// bio as it was when reported. Every action is server-checked and logged in
// rc_social_audit; three open reports already hid the bio automatically.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const when = (iso) => {
  const t = Date.parse(iso || '')
  return Number.isFinite(t) ? new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''
}
const REASON = { bio: 'Bio', name: 'Codename', photo: 'Photo', harassment: 'Harassment', other: 'Other' }

const ACTIONS = {
  dismiss: { label: 'Dismiss', title: 'Dismiss these reports?', body: 'The bio stays (and shows again if reports had hidden it).' },
  restore_bio: { label: 'Show bio', title: 'Show this bio again?', body: 'Closes the open reports and shows the bio on the card.' },
  clear_bio: { label: 'Clear bio', title: 'Clear this bio?', body: 'Removes the bio. The agent can write a new one.', danger: true },
  lock_bio: { label: 'Clear + pause 7 days', title: 'Clear the bio and pause bio edits for 7 days?', body: 'The agent sees “Your bio is paused by the HT team for now.”', danger: true, days: 7 },
  unlock_bio: { label: 'Unpause', title: 'Let this agent edit their bio again?', body: '' },
}

export function mountCardReports(panel, call, { confirm = (o) => Promise.resolve(window.confirm(o.title)) } = {}) {
  panel.innerHTML = `<div class="adm-card">
    <div class="adm-card-head">
      <h3>Reported Agent Cards <span class="muted" data-cr-count>—</span></h3>
      <div class="adm-row"><button class="btn btn-ghost btn-sm" type="button" data-cr-load>Reload</button></div>
    </div>
    <p class="muted cr-hint">Three open reports hide a bio until you decide. Agent numbers show here only.</p>
    <div data-cr-list><div class="adm-empty">Not loaded yet.</div></div>
  </div>`
  const list = panel.querySelector('[data-cr-list]')
  const count = panel.querySelector('[data-cr-count]')
  let busy = false

  function row(c) {
    const locked = c.bioLockedUntil && Date.parse(c.bioLockedUntil) > Date.now()
    const state = locked ? '<span class="cr-tag is-err">Bio paused</span>' : c.bioHidden ? '<span class="cr-tag is-warn">Bio hidden</span>' : ''
    const buttons = ['dismiss', c.bioHidden ? 'restore_bio' : null, 'clear_bio', 'lock_bio', locked ? 'unlock_bio' : null]
      .filter(Boolean)
      .map((a) => `<button type="button" class="btn btn-sm ${ACTIONS[a].danger ? 'btn-danger' : 'btn-ghost'}" data-cr-act="${a}">${esc(ACTIONS[a].label)}</button>`)
      .join('')
    return `<article class="cr-item" data-cr-agent="${esc(c.agentNo)}">
      <div class="cr-head"><strong>${esc(c.codename)}</strong><span class="muted">${esc(c.agentNo)}</span>${state}<span class="cr-n">${c.reports.length} open</span></div>
      <p class="cr-bio">${c.bio ? `“${esc(c.bio)}”` : '<span class="muted">No bio</span>'}</p>
      <ul class="cr-reports">${c.reports.map((r) => `<li><span class="cr-reason">${esc(REASON[r.reason] || r.reason)}</span> <span class="muted">by ${esc(r.reporter)} · ${esc(when(r.at))}</span>${r.note ? `<div>${esc(r.note)}</div>` : ''}${r.bioSnapshot && r.bioSnapshot !== c.bio ? `<div class="muted">Bio then: “${esc(r.bioSnapshot)}”</div>` : ''}</li>`).join('')}</ul>
      <div class="adm-row">${buttons}</div>
    </article>`
  }

  async function load() {
    list.innerHTML = '<div class="adm-empty"><span class="adm-spin"></span>Loading…</div>'
    const r = await call('adminCardReports', {})
    if (!r?.success) { list.innerHTML = `<div class="adm-empty">${esc(r?.error || 'Could not load reports')}</div>`; return }
    count.textContent = String(r.cards.length)
    list.innerHTML = r.cards.length ? r.cards.map(row).join('') : '<div class="adm-empty">No open reports.</div>'
  }

  list.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-cr-act]')
    if (!btn || busy) return
    const item = btn.closest('[data-cr-agent]')
    const a = ACTIONS[btn.dataset.crAct]
    if (!item || !a) return
    const ok = await confirm({ title: a.title, body: a.body, confirmLabel: a.label, danger: !!a.danger })
    if (!ok) return
    busy = true
    btn.disabled = true
    const r = await call('adminModerateCard', { targetAgentNo: item.dataset.crAgent, action: btn.dataset.crAct, days: a.days ?? null })
    busy = false
    if (!r?.success) { btn.disabled = false; window.alert(r?.error || 'Could not save'); return }
    load()
  })
  panel.querySelector('[data-cr-load]').onclick = load
  return { load }
}
