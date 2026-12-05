// Era Explorers roster (ReConnect quest with config.eraCards): each joined
// teammate's count and, on tap, the different Era Cards they completed since
// joining. Kept out of screen-district.js so a preview page can render it.

import { el, esc } from './state.js'

/** Era Explorers: one row per joined teammate — their count, and on tap the
 *  different Era Cards they completed since joining (earliest first) plus
 *  the slots still open. Any teammate can open any row; the counts are
 *  already visible to the whole team. */
export function eraCardsRoster(m) {
  const per = Number(m.eraCards?.perMember) || 0
  const wrap = el('div', 'reconnect-roster reconnect-era-roster')
  const rows = (m.participants || []).filter((p) => p.status === 'joined' && !p.leftDistrict)
  for (const p of rows) {
    const cards = Array.isArray(p.eraCards) ? p.eraCards : []
    const done = Math.min(per, cards.length)
    const row = el('div', 'reconnect-agent has-checklist' + (p.idle ? ' is-idle' : ''))
    const toggle = el('button', 'reconnect-agent-toggle', `
      <span class="reconnect-agent-identity"><b>${esc(p.isMe ? 'You' : p.codename)}${p.isMe ? ' <small>(you)</small>' : ''}</b><small>${done >= per ? 'All cards in' : 'Tap to see their cards'}</small></span>
      <span class="reconnect-agent-progress"><b>${done}<i>/</i>${per}</b><small>cards</small></span>
      <span class="reconnect-agent-chevron" aria-hidden="true">⌄</span>`)
    toggle.type = 'button'
    toggle.setAttribute('aria-expanded', 'false')
    const detail = el('div', 'reconnect-checklist-detail')
    detail.hidden = true
    const open = Math.max(0, per - cards.length)
    const items = cards.map((c, i) => `<li class="${i < per ? 'is-done' : 'is-extra'}"><span>${String(i + 1).padStart(2, '0')}</span><i aria-hidden="true">✓</i><b>${esc(c.name)}</b></li>`)
    if (open) items.push(`<li class="is-open"><span>··</span><i aria-hidden="true">○</i><b>${open} more card${open === 1 ? '' : 's'} to go</b></li>`)
    detail.innerHTML = `<div class="reconnect-checklist-summary"><span>${p.isMe ? 'Your' : `${esc(p.codename)}'s`} Era Cards this quest</span><b>${done} of ${per}</b></div>
      <div class="reconnect-checklist-mini"><i style="width:${Math.round((done / Math.max(1, per)) * 100)}%"></i></div>
      <ul class="reconnect-checklist-list">${items.join('')}</ul>`
    toggle.onclick = () => {
      const opening = detail.hidden
      wrap.querySelectorAll('.reconnect-checklist-detail').forEach((d) => { d.hidden = true })
      wrap.querySelectorAll('.reconnect-agent-toggle').forEach((t) => t.setAttribute('aria-expanded', 'false'))
      detail.hidden = !opening
      toggle.setAttribute('aria-expanded', String(opening))
    }
    const head = el('div', 'reconnect-agent-head')
    head.appendChild(toggle)
    row.append(head, detail)
    wrap.appendChild(row)
  }
  return wrap
}
