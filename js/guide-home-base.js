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

import { socialIcon, socialItems, socialLineHtml } from './social-line.js'
import { el, esc, toast } from './state.js'
import { rcIcon } from './reconnect-icons.js'
import { GUIDE_INTRO, HELP_MAX_AGENTS, HELP_TOPIC_SHORT, helpError } from '../supabase/functions/op-reconnect/lib/guide-help-rules.js'
import { ASK_TOPICS } from '../supabase/functions/op-reconnect/lib/bulletin-rules.js'
import { HB_FILTERS, shownReason } from '../supabase/functions/op-reconnect/lib/guide-home-base-rules.js'

const FILTER_LABEL = { all: 'Most urgent', assigned: 'Assigned', soon: 'Ending soon', team: 'Need a teammate', almost: 'Almost there', stuck: 'Stuck', asked: 'Asked for help' }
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

/** Where my own help stands. */
function statusHtml(status, expiresAt, now = Date.now()) {
  if (status === 'offered') return `<span class="hb-t-peach">Offer sent</span>${left(expiresAt, now) ? ` · ends in ${esc(left(expiresAt, now))}` : ''}`
  if (status === 'outside') return `<span class="hb-t-teal">Helping outside HT</span>${left(expiresAt, now) ? ` · ${esc(left(expiresAt, now))} left` : ''}`
  if (status === 'active') return '<span class="hb-t-teal">Helping</span>'
  return '<span class="hb-t-dim">Finished</span>'
}

/** The coloured line under a name: the agent's most urgent reason, or
 *  under a chip, their most urgent reason for that chip. */
export function reasonHtml(r, now = Date.now(), filter = 'all') {
  const k = shownReason(r.reasons, filter)
  if (r.assigned) {
    const a = r.assigned
    if (!a.mine) return `<span class="hb-t-dim">Guide assigned</span> · ${a.by ? `${esc(a.by)} ${a.waiting ? 'offered to help' : 'is helping'}` : 'someone is helping'}`
    return statusHtml(a.status, a.expiresAt, now)
  }
  if (k === 'guideAsk') return `<span class="hb-t-teal">Asked a Guide</span> · ${esc(HELP_TOPIC_SHORT[r.guideAsk?.topic] || 'Question')}`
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

/** The card's top-right label: the same reason reasonHtml() shows, shorter. */
function tagOf(r, filter, now = Date.now()) {
  const k = shownReason(r.reasons, filter)
  const tone = deadlineTone(r.endsAt, now)
  const ends = tone ? { t: `Ends in ${left(r.endsAt, now)}`, c: tone === 'red' ? 'now' : 'soon', deadline: true } : null
  if (r.assigned) return ends
  if (k === 'urgent' || k === 'soon') return ends
  if (k === 'guideAsk') return { t: 'Asked a Guide', c: 'teal' }
  if (k === 'backup') return { t: 'Backup Pass', c: 'soon' }
  if (k === 'unanswered' || k === 'asked') return { t: 'Question', c: 'teal' }
  if (k === 'teamPost' || k === 'waiting') return { t: `Needs ${Math.max(1, r.team ? r.team.total - r.team.joined : 1)} more`, c: 'lav' }
  if (k === 'noTeam') return { t: 'No team yet', c: 'lav' }
  if (k === 'almost') return { t: 'Almost there', c: 'teal' }
  if (k === 'stuck') return { t: 'Little progress', c: 'lav' }
  return null
}

/** Who is helping, in two short lines. */
function helperOf(a) {
  if (!a.mine) return { icon: a.waiting ? 'mail' : 'heartHandshake', c: a.waiting ? 'offer' : 'help', t: a.waiting ? 'Offer sent' : 'Helping', by: a.by || 'A Guide' }
  if (a.status === 'offered') return { icon: 'mail', c: 'offer', t: 'Offer sent', by: 'You' }
  if (a.status === 'outside') return { icon: 'external', c: 'out', t: 'Helping outside HT', by: 'You' }
  return { icon: 'chat', c: 'help', t: 'Helping', by: 'You · Open chat' }
}

/** Which existing feature the row's button uses. */
export function actionFor(r, { helping = false, filter = 'all' } = {}) {
  const k = shownReason(r.reasons, filter)
  if (r.assigned) return r.assigned.mine && r.assigned.status === 'active' ? { kind: 'chat', label: 'Open chat' } : { kind: 'open', label: 'View' }
  if (k === 'guideAsk') return { kind: 'help', label: 'I’ll help' }
  if (k === 'backup' && r.backup && !helping) return { kind: 'backup', label: 'Help ↗' }
  if ((k === 'unanswered' || k === 'asked') && r.ask) return { kind: 'ask', label: 'Reply ↗' }
  if (k === 'teamPost' && r.teamPost) return { kind: 'team', label: 'Team post ↗' }
  if (r.ask && !r.backup) return { kind: 'ask', label: 'Reply ↗' }
  return { kind: 'help', label: 'I’ll help' }
}

/** "I'll help": one tap reserves the agent and sends one offer (or, when
 *  they asked, opens the chat). The server decides who was first. */
async function startHelp(r, api, btn, { outside = false } = {}) {
  btn.disabled = true
  const res = await api.call('guideHelpStart', { agentNo: api.agentNo(), cardKey: r.cardKey, ...(outside ? { outside: true } : {}) }).catch(() => null)
  if (!res?.success) {
    btn.disabled = false
    toast(helpError(res?.error))
    if (res?.error === 'taken') { r.assigned = { mine: false, by: null }; api.changed = true }
    return
  }
  api.changed = true
  r.assigned = { mine: true, id: res.id, status: res.status }
  if (res.status === 'active') { api.openChat(res.id); return }
  toast(outside ? 'Other Guides can see you’re helping them. This ends after 24 hours.' : `Offer sent. You’ll see it on your bell if ${r.codename} accepts.`)
  api.back()
}

async function endHelp(id, op, api, btn) {
  btn.disabled = true
  const res = await api.call('guideHelpAct', { agentNo: api.agentNo(), id, op }).catch(() => null)
  if (!res?.success) { btn.disabled = false; toast(helpError(res?.error)); return }
  api.changed = true
  toast(op === 'extend' ? 'Okay, 24 more hours.' : 'Done. Other Guides can help them now.')
  api.back()
}

function runAction(act, r, api, btn) {
  if (act.kind === 'help') return startHelp(r, api, btn)
  if (act.kind === 'chat') return api.openChat(r.assigned.id)
  if (act.kind === 'backup') return api.helpBackup(r.backup.requestId, r.codename)
  if (act.kind === 'ask') return api.openPost({ kind: 'ask', id: r.ask.postId })
  if (act.kind === 'team') return api.openPost({ kind: 'team', id: r.teamPost.postId })
  return openHomeBaseAgent(r, api)
}

const initialOf = (name) => esc((name || 'A').trim().charAt(0).toUpperCase())
const barHtml = (pct) => `<span class="hb-bar"><i style="width:${Math.max(2, Math.min(100, pct))}%"></i></span>`

/** One new agent. Tap the card for everything else (usernames, days, goals). */
function cardEl(r, api, filter = 'all') {
  const h = r.assigned ? helperOf(r.assigned) : null
  const tag = tagOf(r, filter)
  const tone = deadlineTone(r.endsAt)
  const card = el('div', `hb-card${h ? ` is-${h.c}` : ''}`)
  card.innerHTML = `<div class="hb-top"><button type="button" class="hb-av" data-card aria-label="${esc(r.codename)}’s Agent Card">${initialOf(r.codename)}</button>${tag ? `<span class="hb-tag is-${tag.c}">${esc(tag.t)}</span>` : h ? `<i class="hb-ico">${rcIcon(h.icon)}</i>` : ''}</div>
    <button type="button" class="hb-who" data-open>${esc(r.codename)}</button>
    <div class="hb-prog">${Number.isFinite(r.pct) ? `${barHtml(r.pct)}<b>${r.pct}%</b>` : '<span>Progress private</span>'}${tone && !tag?.deadline ? `<em class="is-${tone === 'red' ? 'now' : 'soon'}">${esc(left(r.endsAt))} left</em>` : ''}</div>`
  card.querySelector('[data-card]').onclick = (e) => { e.stopPropagation(); api.openCard(r.cardKey) }
  card.onclick = () => openHomeBaseAgent(r, api)
  const act = actionFor(r, { helping: api.helping, filter })
  const b = h
    ? el('button', 'hb-by', `<span><b>${h.t}</b><small>${esc(h.by)}</small></span>`)
    : el('button', `hb-go${act.kind === 'help' ? ' is-help' : ''}`, `${act.kind === 'help' ? rcIcon('heartHandshake') : ''}${esc(act.label.replace(' ↗', ''))}`)
  b.type = 'button'
  b.onclick = (e) => { e.stopPropagation(); runAction(act, r, api, b) }
  card.appendChild(b)
  return card
}

function chipsEl(counts, filter, onPick) {
  const box = el('div', 'hb-chips')
  for (const f of ['all', 'assigned', ...HB_FILTERS.slice(1)]) {
    const n = counts?.[f] || 0
    if (f !== 'all' && f !== 'assigned' && !n) continue
    const b = el('button', `hb-chip${f === filter ? ' on' : ''}`, `${esc(FILTER_LABEL[f])}${n && f !== 'all' ? `<b>${n}</b>` : ''}`)
    b.type = 'button'
    b.setAttribute('aria-pressed', String(f === filter))
    b.onclick = () => onPick(f)
    box.appendChild(b)
  }
  // More filters sit off to the right: fade that edge and offer an arrow.
  const wrap = el('div', 'hb-chipbar')
  const next = el('button', 'hb-chipnext', rcIcon('arrowRight'))
  next.type = 'button'
  next.setAttribute('aria-label', 'More filters')
  next.onclick = () => box.scrollBy({ left: box.clientWidth * 0.7, behavior: 'smooth' })
  const sync = () => wrap.classList.toggle('has-more', box.scrollWidth - box.clientWidth - box.scrollLeft > 4)
  box.onscroll = sync
  wrap.append(box, next)
  requestAnimationFrame(() => {
    const on = box.querySelector('.on')
    if (on) box.scrollLeft = on.offsetLeft - box.offsetLeft - 40
    sync()
  })
  return wrap
}

/** The Zone block: chip counts and the 3 most urgent (sent with the Zone).
 *  A chip or See all opens the full list, loaded only then. */
export function homeBaseBlock(hb, api) {
  const box = el('div', 'hz-block hb-block')
  box.appendChild(el('div', 'hb-sec', `<span>Home Base support</span>${hb.total ? `<b>${esc(plural(hb.total, 'needs help', 'need help'))}</b>` : ''}`))
  if (!hb.total) {
    box.appendChild(el('div', 'hz-quiet', 'Every new agent on Home Base is doing fine right now. Thanks for checking.'))
    return box
  }
  box.appendChild(chipsEl(hb.counts, 'all', (f) => openHomeBaseList(f, api, hb.counts?.all)))
  const rows = el('div', 'hb-grid')
  for (const r of hb.rows || []) rows.appendChild(cardEl(r, api))
  box.appendChild(rows)
  if (hb.total > (hb.rows || []).length) {
    const all = el('button', 'hb-allcard', `See all ${hb.total}${rcIcon('arrowRight')}`)
    all.type = 'button'
    all.onclick = () => openHomeBaseList('all', api, hb.counts?.all)
    rows.appendChild(all)
  }
  return box
}

/** One of my agents: where it stands and the one thing to do next. */
function myRowEl(r, api) {
  const done = r.status === 'done'
  const why = done ? `<span class="hb-t-${r.restored ? 'teal' : 'dim'}">${r.restored ? 'Home Base restored ✓' : 'Finished'}</span>`
    : statusHtml(r.status, r.expiresAt).replace(/ · (?:ends in )?(.+? (?:h|d|min))(?: left)?$/, ' · $1') + (r.restored ? ' · <span class="hb-t-teal">Home Base restored ✓</span>' : '')
  const row = el('div', `hb-my is-${done ? 'done' : helperOf({ mine: true, status: r.status }).c}`, `<button type="button" class="hb-av" data-card aria-label="${esc(r.codename)}’s Agent Card">${initialOf(r.codename)}</button>
    <div class="hb-main"><button type="button" class="hb-who" ${done ? 'data-card' : 'data-detail'} aria-label="${esc(done ? `${r.codename}’s Agent Card` : `${r.codename}’s goals`)}">${esc(r.codename)}</button><span class="hb-why">${why}</span>${socialLineHtml(r.social, { fit: 'tight', codename: r.codename })}</div>
    ${Number.isFinite(r.pct) && !done ? `<button type="button" class="hb-mini" data-detail aria-label="${esc(r.codename)}’s goals"><b>${r.pct}%</b>${barHtml(r.pct)}</button>` : ''}`)
  for (const b of row.querySelectorAll('[data-card]')) b.onclick = () => api.openCard(r.cardKey)
  // Their goals, also while the chat is open (the sheet has Open chat).
  const detail = () => openHomeBaseAgent({
    cardKey: r.cardKey, codename: r.codename, shared: r.shared, pct: r.pct, social: r.social, reasons: [],
    assigned: { mine: true, id: r.id, status: r.status, expiresAt: r.expiresAt, canExtend: r.canExtend },
  }, api)
  for (const b of row.querySelectorAll('[data-detail]')) b.onclick = detail
  const chat = done || r.status === 'active'
  const b = el('button', `hb-go${r.status === 'active' ? ' is-chat' : ''}`, done ? 'Read' : chat ? 'Chat' : 'View')
  b.setAttribute('aria-label', `${done ? 'Read chat with' : chat ? 'Open chat with' : 'View'} ${r.codename}`)
  b.type = 'button'
  b.onclick = () => (chat ? api.openChat(r.id) : detail())
  row.appendChild(b)
  return row
}

const MY_ROWS = 3
/** My Agents: the first few, and See all (already loaded, no new read). */
export function myAgentsBlock(my, api) {
  const box = el('div', 'hz-block hb-mine')
  box.appendChild(el('div', 'hb-sec', `<span>My agents</span><b>${my.live} of ${HELP_MAX_AGENTS}</b>`))
  const rows = el('div', 'hb-mylist')
  for (const r of my.rows.slice(0, MY_ROWS)) rows.appendChild(myRowEl(r, api))
  box.appendChild(rows)
  if (my.rows.length > MY_ROWS) {
    const all = el('button', 'hb-all', `See all ${my.rows.length} ›`)
    all.type = 'button'
    all.onclick = () => api.show(myAgentsSheet(my, api))
    box.appendChild(all)
  }
  return box
}
export function myAgentsSheet(my, api) {
  const sheet = el('div', 'sheet hz-sheet hb-list')
  sheet.append(el('div', 'eyebrow', 'HELPING ZONE'), el('h3', 'hz-title', 'My agents'),
    el('p', 'hz-line', `You can help ${HELP_MAX_AGENTS} agents at a time. Finished chats stay readable for 14 days.`))
  const rows = el('div', 'hb-mylist')
  for (const r of my.rows) rows.appendChild(myRowEl(r, api))
  sheet.appendChild(rows)
  const back = el('button', 'btn btn-ghost hz-leave', 'Back to the Zone')
  back.type = 'button'
  back.onclick = api.back
  sheet.appendChild(back)
  return sheet
}

const LIST_PAGE = 30
/** Everyone, 30 at a time, per chip. Pages come from guideHomeBaseList. */
export function homeBaseListSheet(filter, api, first = null, total = 0) {
  const sheet = el('div', 'sheet hz-sheet hb-list')
  let token = 0
  const paint = async (f, preloaded = null) => {
    const mine = ++token
    sheet.innerHTML = ''
    sheet.append(el('div', 'eyebrow', 'HELPING ZONE'), el('h3', 'hz-title', 'Home Base support'),
      el('p', 'hz-line', 'New agents still restoring Home Base, most urgent first.'))
    const chips = el('div', 'hb-chips-slot')
    const rows = el('div', 'hb-grid')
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
      const res = pre || await api.call('guideHomeBaseList', { agentNo: api.agentNo(), filter: f === 'assigned' ? 'all' : f, offset })
      if (mine !== token) return
      more.disabled = false
      if (!res?.success) { status.textContent = 'Couldn’t load the list just now.'; status.hidden = false; return }
      total = res.counts?.all || total
      if (!chips.children.length) chips.replaceChildren(chipsEl(res.counts, f, (g) => paint(g)))
      const got = f === 'assigned' ? (res.rows || []).filter((r) => r.assigned) : res.rows || []
      for (const r of got) rows.appendChild(cardEl(r, api, res.filter))
      status.hidden = rows.children.length > 0
      if (!rows.children.length) status.textContent = f === 'assigned' ? 'No one has a Guide yet. You could be the first.' : 'Nobody here right now.'
      // Agents with a Guide are sorted last, so Assigned reads the last page
      // first, and goes back a page only while that page was all assigned.
      const next = f === 'assigned' ? (offset && got.length === (res.rows || []).length ? Math.max(0, offset - LIST_PAGE) : null) : res.nextOffset
      more.hidden = next == null
      more.onclick = () => load(next)
    }
    await load(f === 'assigned' ? Math.max(0, total - LIST_PAGE) : 0, preloaded)
  }
  paint(filter, first)
  return sheet
}
export function openHomeBaseList(filter, api, total = 0) { api.show(homeBaseListSheet(filter, api, null, total)) }

function goalsHtml(goals) {
  if (!goals?.length) return '<p class="hz-quiet">Every goal is done; Home Base restores on their next update.</p>'
  return goals.map((g) => {
    const unit = g.kind === 'album' ? (g.left === 1 ? 'pass' : 'passes') : g.left === 1 ? 'stream' : 'streams'
    const tracks = g.kind === 'album' && g.tracks?.length
      ? `<span class="hb-goal-sub">${g.tracks.map((t) => `${esc(t.label)} · ${t.left} left`).join(' / ')}${g.moreTracks ? ` / +${g.moreTracks} more` : ''}</span>` : ''
    const what = g.kind === 'team' ? `${esc(g.label)} <small>(team song)</small>` : esc(g.label)
    return `<div class="hb-goal"><span>${what}${tracks}</span><span>${g.left} ${unit} left<small>${g.have} / ${g.target}</small></span></div>`
  }).join('')
}

/** Contact outside HT (only accounts they chose to show), a guide, the
 *  ready-made hello, and how a Backup Pass starts. */
function otherWaysEl(r, api) {
  const box = el('div', 'hb-ways', '<div class="hb-sec"><span>Other ways to help</span></div>')
  const items = socialItems(r.social)
  for (const it of items) box.insertAdjacentHTML('beforeend', `<a class="hb-way" href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">${socialIcon(it.k)}<span><b>Contact on ${it.net}</b><small>@${esc(it.h)}</small></span>${rcIcon('external')}</a>`)
  const way = (icon, title, sub, end, fn) => {
    const b = el('button', 'hb-way', `${rcIcon(icon)}<span><b>${esc(title)}</b><small>${esc(sub)}</small></span>${rcIcon(end)}`)
    b.type = 'button'
    b.onclick = () => fn(b)
    box.appendChild(b)
  }
  // Never on an agent who asked for help on HT: the chat is what they want.
  if (items.length && !r.assigned && !r.guideAsk) way('hand', `I’m helping them on ${items.map((i) => i.net).join(' or ')}`, 'Lets other Guides know for 24 hours. The agent sees it too.', 'check', (b) => startHelp(r, api, b, { outside: true }))
  way('book', 'Share a guide', 'Walkthroughs and quick answers', 'arrowRight', () => api.openGuideKit())
  way('copy', 'Copy introduction', GUIDE_INTRO, 'copy', async () => {
    try { await navigator.clipboard.writeText(GUIDE_INTRO); toast('Introduction copied') } catch { toast('Couldn’t copy it here.') }
  })
  if (!r.backup) box.insertAdjacentHTML('beforeend', '<p class="hb-note"><b>Want to stream for them?</b> They need to open a Backup Pass first. Only they can do that, in their Helping Zone. Once it’s open, a Help button shows here.</p>')
  return box
}

/** One agent: what's left (if they share it), what they asked, actions. */
export function homeBaseAgentSheet(r, api, detail = null) {
  const sheet = el('div', 'sheet hz-detail hb-detail')
  sheet.innerHTML = `<div class="eyebrow">HOME BASE SUPPORT</div>
    <h3 class="hz-detail-who"><button type="button" class="hb-who-lg" data-card>${esc(r.codename)}</button></h3>
    <div class="hb-facts">${r.day ? `<span>Day ${r.day} on Home Base</span>` : ''}<button type="button" data-card>Agent Card ›</button></div>
    ${socialLineHtml(r.social, { codename: r.codename })}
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
    prog.innerHTML = `<div class="hz-nums"><b>${detail.percent}%</b><span${tone ? ` class="hb-t-${tone}"` : ''}>${detail.endsAt ? `Ends in ${esc(left(detail.endsAt))}` : 'Home Base'}</span></div>
      <span class="hb-bar hb-bar-lg"><i style="width:${Math.max(2, Math.min(100, detail.percent))}%"></i></span>
      <div class="hb-goals"><div class="hz-play-head">What’s left</div>${goalsHtml(detail.goals)}</div>`
  }
  if (r.backup) {
    sheet.appendChild(el('div', 'hb-q', `<b>Backup Pass · ${esc(left(r.backup.expiresAt) || 'ending')} left</b>They asked for backup: ${esc(r.backup.from)} → ${esc(r.backup.to)} streams.`))
  }
  if (r.ask) {
    const topic = ASK_TOPICS[r.ask.topic] || 'Question'
    sheet.appendChild(el('div', 'hb-q', `<b>${esc(topic)} · ${esc(plural(r.ask.replies, 'reply', 'replies'))}</b>${r.ask.body ? `“${esc(r.ask.body)}”` : 'They asked a question on the Bulletin.'}`))
  }
  if (r.teamPost) sheet.appendChild(el('div', 'hb-q', '<b>Find teammates</b>They posted on the Bulletin. The post shows whether you can join their team.'))

  if (r.guideAsk) sheet.appendChild(el('div', 'hb-q', `<b>Asked a Guide · ${esc(ago(r.guideAsk.at) || 'just now')} ago</b>${esc(HELP_TOPIC_SHORT[r.guideAsk.topic] || 'Question')}${r.guideAsk.note ? `<br>“${esc(r.guideAsk.note)}”` : ''}`))
  const a = r.assigned
  if (a) sheet.appendChild(el('div', `hb-q hb-state is-${helperOf(a).c}`, `${rcIcon(helperOf(a).icon)}<span><b>${helperOf(a).t}</b><small>${a.mine ? `You${left(a.expiresAt) && a.status !== 'active' ? ` · ends in ${esc(left(a.expiresAt))}` : ''}` : esc(a.by || 'A Guide')}</small></span>`))

  const acts = el('div', 'hb-acts')
  const add = (label, cls, fn) => { const b = el('button', `btn ${cls}`, esc(label)); b.type = 'button'; b.onclick = fn; acts.appendChild(b); return b }
  const started = !!a
  if (!a) {
    const go = add('I’ll help this agent', 'btn-primary', () => startHelp(r, api, go))
    acts.appendChild(el('p', 'hb-small', r.guideAsk ? 'Opens a private chat with them.' : 'Sends one offer. You can chat here once they accept.'))
  } else if (a.mine && a.status === 'active') add('Open chat', 'btn-primary', () => api.openChat(a.id))
  else if (a.mine && a.status === 'offered') { const b = add('Take back my offer', 'btn-ghost', () => endHelp(a.id, 'release', api, b)) }
  else if (a.mine && a.status === 'outside') {
    if (a.canExtend) { const b = add('Still helping (24 more hours)', 'btn-ghost', () => endHelp(a.id, 'extend', api, b)) }
    const b = add('I’m not helping them anymore', 'btn-ghost', () => endHelp(a.id, 'release', api, b))
  }
  if (r.backup && !api.helping) add('Help with their Backup Pass', started ? 'btn-primary' : 'btn-ghost', () => api.helpBackup(r.backup.requestId, r.codename))
  if (r.ask) add('Reply on the Bulletin', 'btn-ghost', () => api.openPost({ kind: 'ask', id: r.ask.postId }))
  if (r.teamPost) add('Open their team post', 'btn-ghost', () => api.openPost({ kind: 'team', id: r.teamPost.postId }))
  sheet.appendChild(acts)
  sheet.appendChild(otherWaysEl(r, api))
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

