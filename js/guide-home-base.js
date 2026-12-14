// HT Guide · Home Base support, inside the Helping Zone.
//
// Eligible Guides see new agents still on Home Base who could use a hand,
// most urgent first: a short block in the Zone (3 rows + chip counts, from
// the Zone's own call), the full list (guideHomeBaseList, 30 at a time,
// only when See all or a chip is opened), and one agent's detail with the
// streams they still need (guideHomeBaseAgent, when opened). No polling.
//
// The server already left out anything an agent keeps private, so this file
// only draws what it was given. Actions are existing features: Backup Pass
// "Help", the Bulletin post (its own Ask-to-join / reply rules apply there),
// the Agent Card viewer and the Guide Kit.

import { socialLineHtml } from './social-line.js'
import { el, esc } from './state.js'
import { ASK_TOPICS } from '../supabase/functions/op-reconnect/lib/bulletin-rules.js'
import { HB_FILTERS, shownReason } from '../supabase/functions/op-reconnect/lib/guide-home-base-rules.js'

const FILTER_LABEL = { all: 'Most urgent', soon: 'Ending soon', team: 'Need a teammate', almost: 'Almost there', stuck: 'Stuck', asked: 'Asked for help' }
const QUALIFYING = 'Only qualifying help counts toward your Guide stars: a Backup Pass you complete for them, streaming together in their Home Base team, or a reply they mark helpful — and only if they restore Home Base within 14 days.'
/** The credit rule, folded behind a small link. */
const creditsEl = () => el('details', 'hb-credits', `<summary>How Guide credits work</summary><p>${esc(QUALIFYING)}</p>`)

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

/** The coloured line under a name: the agent's most urgent reason, or
 *  under a chip, their most urgent reason for that chip. */
export function reasonHtml(r, now = Date.now(), filter = 'all') {
  const k = shownReason(r.reasons, filter)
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
function metaHtml(r, k) {
  if (!r.shared) return '<span class="hb-meta">Progress private</span>'
  const bits = [`DAY ${r.day}`]
  if (Number.isFinite(r.pct) && !['urgent', 'soon', 'almost'].includes(k)) bits.push(`${r.pct}%`)
  const tone = deadlineTone(r.endsAt)
  if (tone && !['urgent', 'soon'].includes(k)) bits.push(`<span class="hb-t-${tone}">ENDS IN ${esc(left(r.endsAt).toUpperCase())}</span>`)
  return `<span class="hb-meta">${bits.join(' · ')}</span>`
}

/** Which existing feature the row's button uses. */
export function actionFor(r, { helping = false, filter = 'all' } = {}) {
  const k = shownReason(r.reasons, filter)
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

function rowEl(r, api, filter = 'all') {
  const row = el('div', 'hb-row')
  const initial = esc((r.codename || 'A').trim().charAt(0).toUpperCase())
  row.innerHTML = `<button type="button" class="hb-av" data-card aria-label="${esc(r.codename)}’s Agent Card">${initial}</button>
    <div class="hb-main" role="button" tabindex="0" data-open>
      <button type="button" class="hb-who" data-card>${esc(r.codename)}</button>
      ${socialLineHtml(r.social, { codename: r.codename })}
      <span class="hb-why">${reasonHtml(r, Date.now(), filter)}</span>
      ${Number.isFinite(r.pct) ? `<span class="hb-bar"><i style="width:${Math.max(2, Math.min(100, r.pct))}%"></i></span>` : ''}
      ${metaHtml(r, shownReason(r.reasons, filter))}
    </div>`
  for (const b of row.querySelectorAll('[data-card]')) b.onclick = (e) => { e.stopPropagation(); api.openCard(r.cardKey) }
  const main = row.querySelector('[data-open]')
  main.onclick = (e) => { if (!e.target.closest('a')) openHomeBaseAgent(r, api) }
  main.onkeydown = (e) => { if (e.key === 'Enter') openHomeBaseAgent(r, api) }
  const act = actionFor(r, { helping: api.helping, filter })
  const b = el('button', 'btn-mini hz-help', esc(act.label))
  b.type = 'button'
  b.onclick = () => runAction(act, r, api)
  row.appendChild(b)
  return row
}

function chipsEl(counts, filter, onPick) {
  const box = el('div', 'hb-chips')
  for (const f of HB_FILTERS) {
    const n = counts?.[f] || 0
    if (f !== 'all' && !n) continue
    const b = el('button', `hb-chip${f === filter ? ' on' : ''}`, `${esc(FILTER_LABEL[f])}${f === 'all' ? '' : `<b>${n}</b>`}`)
    b.type = 'button'
    b.setAttribute('aria-pressed', String(f === filter))
    b.onclick = () => onPick(f)
    box.appendChild(b)
  }
  return box
}

/** The Zone block: chip counts and the 3 most urgent (sent with the Zone).
 *  A chip or See all opens the full list, loaded only then. */
export function homeBaseBlock(hb, api) {
  const box = el('div', 'hz-block hb-block')
  box.appendChild(el('div', 'hz-sec', `<span>Home Base support</span>${hb.total ? `<b>${esc(plural(hb.total, 'needs help', 'need help'))}</b>` : ''}`))
  if (!hb.total) {
    box.appendChild(el('div', 'hz-quiet', 'Every new agent on Home Base is doing fine right now. Thanks for checking.'))
    return box
  }
  box.appendChild(chipsEl(hb.counts, 'all', (f) => openHomeBaseList(f, api)))
  const rows = el('div', 'hb-rows')
  for (const r of hb.rows || []) rows.appendChild(rowEl(r, api))
  box.appendChild(rows)
  if (hb.total > (hb.rows || []).length) {
    const all = el('button', 'hb-all', `See all ${hb.total} ›`)
    all.type = 'button'
    all.onclick = () => openHomeBaseList('all', api)
    box.appendChild(all)
  }
  return box
}

/** Everyone, 30 at a time, per chip. Pages come from guideHomeBaseList. */
export function homeBaseListSheet(filter, api, first = null) {
  const sheet = el('div', 'sheet hz-sheet hb-list')
  let token = 0
  const paint = async (f, preloaded = null) => {
    const mine = ++token
    sheet.innerHTML = ''
    sheet.append(el('div', 'eyebrow', 'HELPING ZONE'), el('h3', 'hz-title', 'Home Base support'),
      el('p', 'hz-line', 'New agents still restoring Home Base, most urgent first.'))
    const chips = el('div', 'hb-chips-slot')
    const rows = el('div', 'hb-rows')
    const more = el('button', 'hb-all', 'Show more ›')
    more.type = 'button'
    more.hidden = true
    const status = el('p', 'hz-quiet', 'Looking around…')
    sheet.append(chips, rows, status, more, creditsEl())
    const back = el('button', 'btn btn-ghost hz-leave', 'Back to the Zone')
    back.type = 'button'
    back.onclick = api.back
    sheet.appendChild(back)
    const load = async (offset, pre = null) => {
      more.disabled = true
      const res = pre || await api.call('guideHomeBaseList', { agentNo: api.agentNo(), filter: f, offset })
      if (mine !== token) return
      more.disabled = false
      if (!res?.success) { status.textContent = 'Couldn’t load the list just now.'; status.hidden = false; return }
      if (!offset) chips.replaceChildren(chipsEl(res.counts, res.filter, (g) => paint(g)))
      for (const r of res.rows || []) rows.appendChild(rowEl(r, api, res.filter))
      status.hidden = rows.children.length > 0
      if (!rows.children.length) status.textContent = 'Nobody here right now.'
      more.hidden = res.nextOffset == null
      more.onclick = () => load(res.nextOffset)
    }
    await load(0, preloaded)
  }
  paint(filter, first)
  return sheet
}
export function openHomeBaseList(filter, api) { api.show(homeBaseListSheet(filter, api)) }

function goalsHtml(goals) {
  if (!goals?.length) return '<p class="hz-quiet">Every goal is done; Home Base restores on their next update.</p>'
  return goals.map((g) => {
    const unit = g.kind === 'album' ? 'passes' : 'streams'
    const tracks = g.kind === 'album' && g.tracks?.length
      ? `<span class="hb-goal-sub">${g.tracks.map((t) => `${esc(t.label)} · ${t.left} left`).join(' / ')}${g.moreTracks ? ` / +${g.moreTracks} more` : ''}</span>` : ''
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
  sheet.appendChild(creditsEl())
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

