// HT Guide · Home Base support, inside the Helping Zone.
//
// Eligible Guides see new agents still on Home Base who could use a hand,
// most urgent first: a short block in the Zone (3 rows + "See all"), the
// full list, and one agent's detail with the streams they still need.
// Everything comes from the Zone's own call (getHelpingZone → homeBase);
// the detail sheet adds one read when a Guide opens an agent. No polling.
//
// The server already left out anything an agent keeps private, so this file
// only draws what it was given. Actions are existing features: Backup Pass
// "Help", the Bulletin post (its own Ask-to-join / reply rules apply there),
// the Agent Card viewer and the Guide Kit.

import { socialLineHtml } from './social-line.js'
import { el, esc } from './state.js'
import { ASK_TOPICS } from '../supabase/functions/op-reconnect/lib/bulletin-rules.js'
import { HB_FILTERS, HB_ROWS_MAX } from '../supabase/functions/op-reconnect/lib/guide-home-base-rules.js'

export const HB_BLOCK_ROWS = 3
export const HB_PAGE = 30
const FILTER_LABEL = { all: 'Most urgent', soon: 'Ending soon', team: 'Need a teammate', almost: 'Almost there', stuck: 'Stuck', asked: 'Asked for help' }
const QUALIFYING = 'Only qualifying help counts toward your Guide stars: a Backup Pass you complete for them, streaming together in their Home Base team, or a reply they mark helpful — and only if they restore Home Base within 14 days.'

const H = 3600_000
function left(iso, now = Date.now()) {
  const ms = Date.parse(iso || '') - now
  if (!Number.isFinite(ms) || ms <= 0) return null
  if (ms >= 48 * H) return `${Math.round(ms / (24 * H))} d`
  if (ms >= H) return `${Math.round(ms / H)} h`
  return `${Math.max(1, Math.round(ms / 60_000))} min`
}
function ago(iso, now = Date.now()) {
  const ms = now - Date.parse(iso || '')
  if (!Number.isFinite(ms) || ms < 0) return null
  if (ms >= 48 * H) return `${Math.floor(ms / (24 * H))} d`
  if (ms >= H) return `${Math.floor(ms / H)} h`
  return `${Math.max(1, Math.floor(ms / 60_000))} min`
}
/** 'red' under 24 h, 'gold' under 48 h, else null. */
export function deadlineTone(endsAt, now = Date.now()) {
  const ms = Date.parse(endsAt || '') - now
  if (!Number.isFinite(ms) || ms <= 0) return null
  return ms < 24 * H ? 'red' : ms < 48 * H ? 'gold' : null
}
const seatsHtml = (team) => (team?.total
  ? `<span class="hb-seats" aria-label="${team.joined} of ${team.total} seats">${Array.from({ length: team.total }, (_, i) => `<i class="${i < team.joined ? '' : 'o'}"></i>`).join('')}</span>` : '')
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

/** The coloured line under a name: the agent's most urgent reason. */
export function reasonHtml(r, now = Date.now()) {
  const k = r.reasons?.[0]
  if (k === 'urgent' || k === 'soon') return `<span class="hb-t-${deadlineTone(r.endsAt, now) || 'gold'}">Ends in ${esc(left(r.endsAt, now) || 'soon')}</span>${Number.isFinite(r.pct) ? ` · ${r.pct}%` : ''}`
  if (k === 'backup') return `<span class="hb-t-gold">Backup Pass open</span> · ${esc(r.backup.from)} → ${esc(r.backup.to)}${left(r.backup.expiresAt, now) ? ` · ${esc(left(r.backup.expiresAt, now))} left` : ''}`
  if (k === 'unanswered') return `<span class="hb-t-teal">Asked a question</span> · no replies yet`
  if (k === 'asked') return `<span class="hb-t-teal">Asked a question</span> · ${plural(r.ask.replies, 'reply', 'replies')}`
  if (k === 'teamPost') {
    const need = r.team ? Math.max(0, r.team.total - r.team.joined) : 0
    return `${seatsHtml(r.team)}<span class="hb-t-gold">${need ? `Needs ${plural(need, 'teammate', 'teammates')}` : 'Looking for a teammate'}</span> · posted ${esc(ago(r.teamPost.createdAt, now) || 'now')} ago`
  }
  if (k === 'waiting') {
    const need = Math.max(1, r.team.total - r.team.joined)
    return `${seatsHtml(r.team)}<span class="hb-t-gold">Needs ${plural(need, 'teammate', 'teammates')}</span>${r.team.since && ago(r.team.since, now) ? ` · waiting ${esc(ago(r.team.since, now))}` : ''}`
  }
  if (k === 'noTeam') return '<span class="hb-t-gold">No team yet</span>'
  if (k === 'almost') return `<span class="hb-t-teal">Almost there</span> · ${r.pct}%`
  if (k === 'stuck') return `<span class="hb-t-dim">Little progress so far</span>`
  return ''
}

/** The small mono line: day + % when shared, a quiet note when not. */
function metaHtml(r) {
  if (!r.shared) return '<span class="hb-meta">Progress private</span>'
  const bits = [`DAY ${r.day}`]
  if (Number.isFinite(r.pct) && !['urgent', 'soon', 'almost'].includes(r.reasons[0])) bits.push(`${r.pct}%`)
  const tone = deadlineTone(r.endsAt)
  if (tone && !['urgent', 'soon'].includes(r.reasons[0])) bits.push(`<span class="hb-t-${tone}">ENDS IN ${esc(left(r.endsAt).toUpperCase())}</span>`)
  return `<span class="hb-meta">${bits.join(' · ')}</span>`
}

/** Which existing feature the row's button uses. */
export function actionFor(r, { helping = false } = {}) {
  const k = r.reasons?.[0]
  if (k === 'backup' && r.backup && !helping) return { kind: 'backup', label: 'Help ↗' }
  if ((k === 'unanswered' || k === 'asked') && r.ask) return { kind: 'ask', label: 'Reply ↗' }
  if (k === 'teamPost' && r.teamPost) return { kind: 'team', label: 'Team post ↗' }
  if (r.ask && !r.backup) return { kind: 'ask', label: 'Reply ↗' }
  return { kind: 'open', label: 'Open' }
}

function runAction(act, r, api) {
  if (act.kind === 'backup') return api.helpBackup(r.backup.requestId, r.codename)
  if (act.kind === 'ask') return api.openPost({ kind: 'ask', id: r.ask.postId })
  if (act.kind === 'team') return api.openPost({ kind: 'team', id: r.teamPost.postId })
  return openHomeBaseAgent(r, api)
}

function rowEl(r, api) {
  const row = el('div', 'hb-row')
  const initial = esc((r.codename || 'A').trim().charAt(0).toUpperCase())
  row.innerHTML = `<button type="button" class="hb-av" data-card aria-label="${esc(r.codename)}’s Agent Card">${initial}</button>
    <div class="hb-main" role="button" tabindex="0" data-open>
      <button type="button" class="hb-who" data-card>${esc(r.codename)}</button>
      ${socialLineHtml(r.social, { codename: r.codename })}
      <span class="hb-why">${reasonHtml(r)}</span>
      ${Number.isFinite(r.pct) ? `<span class="hb-bar"><i style="width:${Math.max(2, Math.min(100, r.pct))}%"></i></span>` : ''}
      ${metaHtml(r)}
    </div>`
  for (const b of row.querySelectorAll('[data-card]')) b.onclick = (e) => { e.stopPropagation(); api.openCard(r.cardKey) }
  const main = row.querySelector('[data-open]')
  main.onclick = (e) => { if (!e.target.closest('a')) openHomeBaseAgent(r, api) }
  main.onkeydown = (e) => { if (e.key === 'Enter') openHomeBaseAgent(r, api) }
  const act = actionFor(r, { helping: api.helping })
  const b = el('button', 'btn-mini hz-help', esc(act.label))
  b.type = 'button'
  b.onclick = () => runAction(act, r, api)
  row.appendChild(b)
  return row
}

const rowsFor = (hb, filter) => (hb.rows || []).filter((r) => filter === 'all' || r.filters.includes(filter))

function chipsEl(hb, filter, onPick) {
  const box = el('div', 'hb-chips')
  for (const f of HB_FILTERS) {
    const n = hb.counts?.[f] || 0
    if (f !== 'all' && !n) continue
    const b = el('button', `hb-chip${f === filter ? ' on' : ''}`, `${esc(FILTER_LABEL[f])}${f === 'all' ? '' : `<b>${n}</b>`}`)
    b.type = 'button'
    b.setAttribute('aria-pressed', String(f === filter))
    b.onclick = () => onPick(f)
    box.appendChild(b)
  }
  return box
}

/** The Zone block: chips, the 3 most urgent of the chosen chip, See all. */
export function homeBaseBlock(hb, api, filter = 'all') {
  const box = el('div', 'hz-block hb-block')
  const paint = (f) => {
    box.innerHTML = ''
    box.appendChild(el('div', 'hz-sec', `<span>Home Base support</span>${hb.total ? `<b>${esc(plural(hb.total, 'needs help', 'need help'))}</b>` : ''}`))
    if (!hb.total) {
      box.appendChild(el('div', 'hz-quiet', 'Every new agent on Home Base is doing fine right now. Thanks for checking.'))
      return
    }
    box.appendChild(chipsEl(hb, f, paint))
    const list = rowsFor(hb, f)
    const rows = el('div', 'hb-rows')
    for (const r of list.slice(0, HB_BLOCK_ROWS)) rows.appendChild(rowEl(r, api))
    box.appendChild(rows)
    const n = f === 'all' ? hb.total : (hb.counts?.[f] || 0)
    if (n > HB_BLOCK_ROWS) {
      const all = el('button', 'hb-all', `See all ${n} ›`)
      all.type = 'button'
      all.onclick = () => openHomeBaseList(hb, f, api)
      box.appendChild(all)
    }
  }
  paint(filter)
  return box
}

/** Everyone, 30 at a time, with the same chips. */
export function homeBaseListSheet(hb, filter, api) {
  const sheet = el('div', 'sheet hz-sheet hb-list')
  const paint = (f) => {
    sheet.innerHTML = ''
    sheet.append(el('div', 'eyebrow', 'HELPING ZONE'), el('h3', 'hz-title', 'Home Base support'),
      el('p', 'hz-line', 'New agents still restoring Home Base, most urgent first.'))
    sheet.appendChild(chipsEl(hb, f, paint))
    const list = rowsFor(hb, f)
    const rows = el('div', 'hb-rows')
    let shown = 0
    const more = el('button', 'hb-all', '')
    more.type = 'button'
    const page = () => {
      for (const r of list.slice(shown, shown + HB_PAGE)) rows.appendChild(rowEl(r, api))
      shown = Math.min(list.length, shown + HB_PAGE)
      more.hidden = shown >= list.length
      more.textContent = `Show more (${list.length - shown}) ›`
    }
    more.onclick = page
    sheet.append(rows, more)
    page()
    const total = f === 'all' ? hb.total : (hb.counts?.[f] || 0)
    if (total > list.length) sheet.appendChild(el('p', 'hz-hint', `Showing the ${list.length} most urgent of ${total}.`))
    sheet.appendChild(el('p', 'hz-foot', esc(QUALIFYING)))
    const back = el('button', 'btn btn-ghost hz-leave', 'Back to the Zone')
    back.type = 'button'
    back.onclick = api.back
    sheet.appendChild(back)
  }
  paint(filter)
  return sheet
}
export function openHomeBaseList(hb, filter, api) { api.show(homeBaseListSheet(hb, filter, api)) }

function goalsHtml(goals) {
  if (!goals?.length) return '<p class="hz-quiet">Every goal is done; Home Base restores on their next update.</p>'
  return goals.map((g) => {
    const unit = g.kind === 'album' ? 'passes' : 'streams'
    const tracks = g.kind === 'album' && g.tracks?.length
      ? `<span class="hb-goal-sub">${g.tracks.map((t) => `${esc(t.label)} · ${t.left} left`).join(' / ')}</span>` : ''
    const what = g.kind === 'team' ? `${esc(g.label)} <small>(team song)</small>` : esc(g.label)
    return `<div class="hb-goal"><span>${what}${tracks}</span><span>${g.left} ${unit} left<small>${g.have} / ${g.target}</small></span></div>`
  }).join('')
}

/** One agent: what's left (if they share it), what they asked, actions. */
export function homeBaseAgentSheet(r, api, detail = null) {
  const sheet = el('div', 'sheet hz-detail hb-detail')
  sheet.innerHTML = `<div class="eyebrow">HOME BASE SUPPORT</div>
    <h3 class="hz-detail-who"><button type="button" class="hb-who-lg" data-card>${esc(r.codename)}</button></h3>
    ${socialLineHtml(r.social, { codename: r.codename })}
    <div><button type="button" class="hb-cardbtn" data-card>View Agent Card ›</button></div>
    <div class="hb-progress" data-progress></div>`
  for (const b of sheet.querySelectorAll('[data-card]')) b.onclick = () => api.openCard(r.cardKey)
  const prog = sheet.querySelector('[data-progress]')
  if (!r.shared || detail?.hidden) {
    prog.innerHTML = '<p class="hz-quiet">They keep their progress private.</p>'
  } else if (!detail) {
    prog.innerHTML = '<p class="hz-quiet">Looking at their goals…</p>'
  } else if (detail.error) {
    prog.innerHTML = '<p class="hz-quiet">Couldn’t load their goals just now.</p>'
  } else {
    const tone = deadlineTone(detail.endsAt)
    prog.innerHTML = `<div class="hz-nums"><b>${detail.percent}%</b><span${tone ? ` class="hb-t-${tone}"` : ''}>${detail.endsAt ? `ENDS IN ${esc(left(detail.endsAt).toUpperCase())}` : 'HOME BASE'}</span></div>
      <span class="hb-bar hb-bar-lg"><i style="width:${Math.max(2, Math.min(100, detail.percent))}%"></i></span>
      <div class="hb-goals"><div class="hz-play-head">WHAT'S LEFT</div>${goalsHtml(detail.goals)}</div>`
  }
  if (r.backup) {
    sheet.appendChild(el('div', 'hb-q', `<b>BACKUP PASS · ${esc(left(r.backup.expiresAt) || 'ending')} LEFT</b>They asked for backup: ${esc(r.backup.from)} → ${esc(r.backup.to)} streams.`))
  }
  if (r.ask) {
    const topic = ASK_TOPICS[r.ask.topic] || 'Question'
    sheet.appendChild(el('div', 'hb-q', `<b>${esc(topic.toUpperCase())} · ${esc(plural(r.ask.replies, 'REPLY', 'REPLIES'))}</b>${r.ask.body ? `“${esc(r.ask.body)}”` : 'They asked a question on the Bulletin.'}`))
  }
  if (r.teamPost) sheet.appendChild(el('div', 'hb-q', '<b>FIND TEAMMATES</b>They posted on the Bulletin. The post shows whether you can join their team.'))

  const acts = el('div', 'hb-acts')
  const add = (label, cls, fn) => { const b = el('button', `btn ${cls}`, esc(label)); b.type = 'button'; b.onclick = fn; acts.appendChild(b); return b }
  if (r.backup && !api.helping) add('Help with their Backup Pass', 'btn-primary', () => api.helpBackup(r.backup.requestId, r.codename))
  if (r.ask) add('Reply on the Bulletin', r.backup && !api.helping ? 'btn-ghost' : 'btn-primary', () => api.openPost({ kind: 'ask', id: r.ask.postId }))
  if (r.teamPost) add('Open their team post', acts.children.length ? 'btn-ghost' : 'btn-primary', () => api.openPost({ kind: 'team', id: r.teamPost.postId }))
  add('Share a guide', 'btn-ghost', () => api.openGuideKit())
  sheet.appendChild(acts)
  sheet.appendChild(el('p', 'hz-note', esc(QUALIFYING)))
  const back = el('button', 'btn btn-ghost hz-leave', 'Back')
  back.type = 'button'
  back.onclick = api.back
  sheet.appendChild(back)
  return sheet
}

export async function openHomeBaseAgent(r, api) {
  api.show(homeBaseAgentSheet(r, api))
  if (!r.shared) return
  const res = await api.call('guideHomeBaseAgent', { agentNo: api.agentNo(), cardKey: r.cardKey })
  api.show(homeBaseAgentSheet(r, api, res?.success ? res : { error: true }))
}

export { HB_ROWS_MAX }
