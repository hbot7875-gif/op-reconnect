// Admin: HT Guide (Community Tags Phase 2). Top Guides and every assist,
// with "Remove credit" / "Give back". Agent numbers show here only.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const when = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—')
const KIND = { backup: 'Backup Pass', reconnect: 'ReConnect team', bulletin: 'Helpful answer' }

export function mountGuideAdmin(panel, call, { confirm = (o) => Promise.resolve(window.confirm(o.title)) } = {}) {
  panel.innerHTML = `<div class="adm-card">
    <div class="adm-card-head"><h3>HT Guides <span class="muted" data-gd-count>—</span></h3>
      <div class="adm-row"><button class="btn btn-ghost btn-sm" type="button" data-gd-load>Refresh</button></div></div>
    <p class="muted cr-hint">An assist is written when a new agent restores Home Base within 14 days of meaningful help. One per agent per Guide. Removing credit updates the Guide's stars right away.</p>
    <div data-gd-top></div><div data-gd-list><div class="adm-empty">Not loaded yet.</div></div></div>`
  const top = panel.querySelector('[data-gd-top]')
  const list = panel.querySelector('[data-gd-list]')
  async function load() {
    list.innerHTML = '<div class="adm-empty"><span class="adm-spin"></span>Loading…</div>'
    const res = await call('adminGuides')
    if (!res?.success) { list.innerHTML = `<div class="adm-empty">${esc(res?.error || 'Couldn’t load')}</div>`; return }
    panel.querySelector('[data-gd-count]').textContent = `${res.guides.length} Guide${res.guides.length === 1 ? '' : 's'}`
    top.innerHTML = res.guides.length ? `<p class="cr-bio"><b>Top Guides</b> · ${res.guides.slice(0, 15).map((g) => `${esc(g.codename || g.agentNo)} <span class="muted">${esc(g.agentNo)}</span> <b>${g.assists}</b>`).join(' · ')}</p>` : ''
    list.innerHTML = res.assists.length ? res.assists.map((a) => `<article class="cr-item">
      <div class="cr-head"><strong>${esc(a.guideName || '')}</strong><span class="muted">${esc(a.guide)}</span><span class="muted">helped</span><strong>${esc(a.newcomerName || '')}</strong><span class="muted">${esc(a.newcomer)}</span>
        ${a.removed_at ? '<span class="cr-tag is-err">Removed</span>' : ''}${a.backfilled ? '<span class="cr-tag">History</span>' : ''}</div>
      <p class="cr-bio">${esc(KIND[a.kind] || a.kind)} · helped ${esc(when(a.helped_at))} · counted ${esc(when(a.credited_at))}${a.removed_by ? ` · removed by ${esc(a.removed_by)}` : ''}</p>
      <div class="adm-row"><button type="button" class="btn btn-sm ${a.removed_at ? 'btn-ghost' : 'btn-danger'}" data-g="${esc(a.guide)}" data-n="${esc(a.newcomer)}" data-restore="${a.removed_at ? '1' : ''}">${a.removed_at ? 'Give back' : 'Remove credit'}</button></div>
    </article>`).join('') : '<div class="adm-empty">No assists yet.</div>'
    for (const b of list.querySelectorAll('[data-g]')) {
      b.onclick = async () => {
        const restore = b.dataset.restore === '1'
        if (!restore && !(await confirm({ title: 'Remove this Guide credit?', body: 'The Guide’s count and stars go down by one. You can give it back later.', confirmLabel: 'Remove credit', danger: true }))) return
        b.disabled = true
        const r = await call('adminGuideRemove', { guide: b.dataset.g, newcomer: b.dataset.n, restore })
        if (!r?.success) { b.disabled = false; alert(r?.error || 'Failed'); return }
        load()
      }
    }
  }
  panel.querySelector('[data-gd-load]').onclick = load
  return { load }
}
