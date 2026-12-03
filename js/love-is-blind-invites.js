// IS LOVE BLIND? — "Your invites" in detail (Event Pass → Invite): one row
// per ARMY the agent invited, compact by default, details on tap, in the
// Team Members style. One call (getLibInvites) when the Invite tab paints,
// kept for 2 minutes; never polled. Shows what the invite check already
// uses, and exactly what is still missing; counts nothing itself.
import { esc } from './state.js'
import { libCall, libView } from './love-is-blind-data.js'
import { LIB_TEAMS, teamById } from '../supabase/functions/op-reconnect/lib/love-is-blind-rules.js'

const TTL = 120_000
let cache = null // { at, r }
let filter = 'all'
const open = new Set()

const fmt = (n) => Number(n || 0).toLocaleString('en-US')
const LAST = { now: 'just now', hour: 'under 1h ago' }
const lastLabel = (b) => !b ? null : LAST[b] || `${b.slice(2)}${b[0]} ago`
export const INV_FILTERS = [['all', 'All'], ['qualified', 'Qualified'], ['pending', 'Pending'], ['nosource', 'No source']]
export const INV_TEST = {
  all: () => true,
  qualified: (m) => m.status === 'qualified',
  pending: (m) => m.status === 'pending' || m.status === 'checking' || m.status === 'noside',
  nosource: (m) => m.status !== 'notcounted' && !m.sourceSaved,
}
// Status dot + short line (the reason itself sits in the details).
const STATE = { qualified: 'is-on', checking: 'is-ready', pending: 'is-ready', noside: 'is-quiet', notcounted: 'is-none' }

/** The short status under the codename. Before the release nobody is
 *  "waiting for streams": qualifying hasn't started. */
export function inviteShort(m, pre) {
  if (m.status === 'qualified') return 'Qualified · +1'
  if (m.status === 'notcounted') return 'Not counted'
  if (m.status === 'checking') return 'Being checked'
  if (m.status === 'noside') return 'No side yet'
  if (!m.sourceSaved) return pre ? 'Not ready · No streaming source' : 'No streaming source'
  if (pre) return 'Ready · Counts from 2:30 PM IST'
  const p = m.progress
  return `${fmt(Math.min(p.plays, p.min))}/${fmt(p.min)} streams · ${p.lib >= p.minLib ? 'Love Is Blind ✓' : 'needs Love Is Blind'}`
}

function rowHtml(m, pre, closerTitle, i) {
  const isOpen = open.has(i)
  const t = m.team ? teamById(m.team) : null
  const initial = esc([...String(m.codename || 'A')][0]?.toUpperCase() || 'A')
  const ava = m.avatar ? `<img src="${esc(m.avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : initial
  const soc = [m.instagram ? `<a href="https://www.instagram.com/${encodeURIComponent(m.instagram)}/" target="_blank" rel="noopener noreferrer" aria-label="${esc(m.codename)} on Instagram"><small>IG</small>@${esc(m.instagram)}</a>` : '',
    m.x ? `<a href="https://x.com/${encodeURIComponent(m.x)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(m.codename)} on X"><small>X</small>@${esc(m.x)}</a>` : ''].join('')
  const p = m.progress
  const pct = pre ? 0 : Math.round(Math.min(1, (Math.min(p.plays, p.min) + Math.min(p.lib, p.minLib)) / (p.min + p.minLib)) * 100)
  const num = m.status === 'qualified' ? '<b>+1</b><small>team point</small>'
    : pre || m.status === 'noside' || m.status === 'notcounted' ? '' : `<b>${fmt(Math.min(p.plays, p.min))}<span>/${fmt(p.min)}</span></b><small>streams</small>`
  return `<li class="th-mem li-mem ${STATE[m.status] || 'is-quiet'}${isOpen ? ' is-open' : ''}" data-inv="${i}">
    <span class="th-ava" aria-hidden="true">${ava}</span>
    <div class="th-who"><b>${esc(m.codename)}</b>${soc ? `<span class="bt-soc th-soc">${soc}</span>` : ''}</div>
    <div class="th-num">${num}</div>
    <button type="button" class="th-tog" aria-expanded="${isOpen}" aria-label="${isOpen ? 'Hide' : 'Show'} details for ${esc(m.codename)}"><span aria-hidden="true">›</span></button>
    <p class="th-st"><i class="th-dot" aria-hidden="true"></i><span>${esc(inviteShort(m, pre))}</span>${m.gda ? '<span class="th-tag" title="CHOEAEDOL username added">CHOEAEDOL ✓</span>' : ''}</p>
    ${isOpen ? `<dl class="th-detail">
      <div class="th-detail-wide li-why"><dt>${m.status === 'qualified' ? 'Invite' : 'What’s missing'}</dt><dd>${esc(m.reason)}</dd>
        ${m.status === 'pending' && !pre ? `<i class="li-bar" role="img" aria-label="${fmt(Math.min(p.plays, p.min))} of ${fmt(p.min)} streams, ${fmt(Math.min(p.lib, p.minLib))} of ${fmt(p.minLib)} Love Is Blind"><span style="width:${pct}%"></span></i>` : ''}</div>
      <div><dt>Team</dt><dd>${t ? `${esc(t.mark)} ${esc(t.short)}` : 'No side yet'}</dd></div>
      <div><dt>Streaming source</dt><dd>${m.sourceSaved ? 'Saved' : 'Not saved'}</dd></div>
      <div><dt>Last stream</dt><dd>${esc(lastLabel(m.lastPlay) || 'No recent streams')}</dd></div>
      <div><dt>CHOEAEDOL</dt><dd>${m.gda ? 'Added' : 'Not added yet'}</dd></div>
      ${m.closerStreams != null ? `<div><dt>${esc(closerTitle || 'Closer to You')}</dt><dd>${fmt(m.closerStreams)} ${m.closerStreams === 1 ? 'stream' : 'streams'}</dd></div>` : ''}
      <div><dt>Love Is Blind streams</dt><dd>${m.libStreams == null ? 'From 2:30 PM IST' : fmt(m.libStreams)}</dd></div>
      <div class="th-detail-wide"><dt>To qualify</dt><dd>${pre ? `From 2:30 PM IST: ${fmt(p.min)} event-song streams, at least ${fmt(p.minLib)} of them Love Is Blind` : `${fmt(Math.min(p.plays, p.min))}/${fmt(p.min)} event-song streams · ${fmt(Math.min(p.lib, p.minLib))}/${fmt(p.minLib)} Love Is Blind`}</dd></div>
    </dl>` : ''}
  </li>`
}

function paint(box, r) {
  const list = r.invites || []
  if (!list.length) { box.innerHTML = '<div class="lib-empty lib-empty--in"><b>No invites yet</b><p>Share your link. New agents who sign up through it show up here.</p></div>'; return }
  if (!INV_FILTERS.some(([k]) => k === filter)) filter = 'all'
  const counts = Object.fromEntries(INV_FILTERS.map(([k]) => [k, list.filter(INV_TEST[k]).length]))
  const shown = list.map((m, i) => [m, i]).filter(([m]) => INV_TEST[filter](m))
  const closerTitle = libView()?.closer?.title || ''
  box.innerHTML = `<div class="th-chips li-chips" role="group" aria-label="Show">${INV_FILTERS.map(([k, l]) => `<button type="button" data-f="${k}" aria-pressed="${k === filter}">${l} <span>${fmt(counts[k])}</span></button>`).join('')}</div>
    <ul class="th-mems li-mems">${shown.length ? shown.map(([m, i]) => rowHtml(m, r.pre, closerTitle, i)).join('') : '<li class="bt-empty">Nobody here.</li>'}</ul>
    ${r.pre ? '<p class="th-more">Qualifying starts when Love Is Blind is out. Until then this shows who’s ready.</p>' : ''}`
  box.querySelector('.li-chips').onclick = (e) => { const b = e.target.closest('[data-f]'); if (b) { filter = b.dataset.f; paint(box, r) } }
  box.querySelector('.li-mems').onclick = (e) => {
    if (e.target.closest('a')) return
    const li = e.target.closest('[data-inv]')
    if (!li) return
    const i = Number(li.dataset.inv)
    open.has(i) ? open.delete(i) : open.add(i)
    paint(box, r)
    box.querySelector(`[data-inv="${i}"] .th-tog`)?.focus()
  }
}

/** Fill the "Your invites" list. The basic list the event view carries
 *  stays in place until (and if) the details arrive. */
export function mountInviteList(box) {
  if (!box) return
  if (cache && Date.now() - cache.at < TTL) { paint(box, cache.r); return }
  Promise.resolve().then(() => libCall('getLibInvites')).then((r) => {
    if (!r?.success) return
    cache = { at: Date.now(), r }
    if (box.isConnected) paint(box, r)
  }, () => {})
}
