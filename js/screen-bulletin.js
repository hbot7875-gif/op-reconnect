// City Bulletin (City map → 📌, ?screen=bulletin). A notice board of paper
// notes: All notices (every category mixed, the default), or one of Find
// teammates, Plan ahead, Playlist requests, Ask ARMY. Tapping a note opens
// the full post (team, plan) or its reply thread (playlist, ask).
//
// Nothing here polls. A board loads when it's opened (getBulletin, read
// only), threads load when tapped, and a game poll repainting the screen
// leaves it as it is. The one write the board itself can send is
// resumeBulletinDelivery, once per visit, and only when the server says the
// agent's own plan has invites still to send.
//
// Other agents are named by card key only; [data-card] taps open their
// Agent Card (agent-card.js).
import { el, esc, toast, showOverlay, hideOverlay, getState } from './state.js'
import { call } from './api.js'
import { getAgentNo } from './session.js'
import { rcIcon } from './reconnect-icons.js'
import { goWorld, goBulletin } from './router.js'
import { avatar, settleAvatars } from './friends.js'
import { inviteErrText, confirmBlock } from './agent-card.js'
import { openHelp } from './help.js'
import { bulletinUnseen, markBulletinSeen, markBoardSeen } from './bulletin-signal.js'
import { ambassadorNewsUnseen, markAmbassadorNewsSeen } from './ambassador-news.js'
import {
  BODY_MAX, REPLY_MAX, NOTE_MAX, LINK_NAME_MAX, ASK_TOPICS, PLATFORMS, STALE_TEXT,
  cleanText, textProblem, parsePlaylistLink, looksLikeHelp, errorText,
} from '../supabase/functions/op-reconnect/lib/bulletin-rules.js'
import { teamNeedLine } from '../supabase/functions/op-reconnect/lib/bulletin-rules.js'
import { consentText, myQueueFor, leaderRowAction } from '../supabase/functions/op-reconnect/lib/quest-queue-rules.js'
// A team post with no message shows how many seats are still open.
const seatLine = (p) => (p?.kind === 'team' && p.seats ? teamNeedLine(p.seats.total - p.seats.joined) : null)
const msgOf = (p) => p?.body || seatLine(p)

const CATS = [
  { id: 'team', icon: 'users', label: 'Find teammates', sub: 'Teams with an open seat on a ReConnect Quest' },
  { id: 'plan', icon: 'mapPin', label: 'Plan ahead', sub: 'Agents choosing their next district' },
  { id: 'playlist', icon: 'listMusic', label: 'Playlist requests', sub: 'Ask for a streaming playlist, or share one' },
  { id: 'ask', icon: 'chat', label: 'Ask ARMY', sub: 'Questions about HT, missions and streaming' },
]
const ALL = { id: 'all', icon: 'bookmark', label: 'All notices', sub: 'Everything on the board, newest first' }
const FILTERS = [ALL, ...CATS]
// A tiny wooden notice board with two pinned papers (decorative).
const BOARD_ICON = `<svg class="blt-icon" viewBox="0 0 34 26" aria-hidden="true" focusable="false">
  <rect x="1" y="1" width="32" height="20" rx="3" fill="#6b4a33"/><rect x="3.5" y="3.5" width="27" height="15" rx="1.5" fill="#a87a52"/>
  <path d="M6 23.5 8 21h2l-2 2.5M28 23.5 26 21h-2l2 2.5" fill="#6b4a33"/>
  <rect x="6.5" y="6" width="9" height="10" rx=".8" fill="#ddd2fb" transform="rotate(-5 11 11)"/>
  <rect x="18" y="5.5" width="9.5" height="8" rx=".8" fill="#f6e3b4" transform="rotate(4 22.7 9.5)"/>
  <rect x="20" y="14.5" width="6" height="3" rx=".5" fill="#bfeee4" transform="rotate(-3 23 16)"/>
  <circle cx="11" cy="6.6" r="1.3" fill="#ff8fab"/><circle cx="22.7" cy="6.2" r="1.3" fill="#bba2ff"/>
</svg>`
const EMPTY = {
  all: ['The board is empty', 'Be the first: create a post to find teammates, plan ahead, ask for a playlist or ask ARMY.'],
  team: ['No teams looking right now', 'Open your team on your district, then create a post to find teammates.'],
  plan: ['No plans yet', 'Thinking about your next district? Create a post and see who wants to join you.'],
  playlist: ['No requests yet', 'Looking for a playlist? Ask here and other agents can share one.'],
  ask: ['No questions yet', 'Wondering how something in HT works? Ask ARMY.'],
}
const REASONS = [['spam', 'Spam or advertising'], ['unkind', 'Unkind or hurtful'], ['wrong', 'Wrong or misleading'], ['personal', 'Shares personal details'], ['other', 'Something else']]

let root = null
let kind = 'all'
let boards = {}       // kind → { posts, next, mine }
let counts = {}
let openKinds = []
let token = 0
let resumed = false
let lastState = null

const me = () => getAgentNo()
const api = (action, params = {}) => call(action, { agentNo: me(), ...params }).catch(() => null)

function ago(at) {
  const ms = Date.now() - Date.parse(at || '')
  if (!Number.isFinite(ms)) return ''
  const m = Math.max(1, Math.round(ms / 60000))
  if (m < 60) return `${m}m`
  const h = Math.round(m / 60)
  return h < 24 ? `${h}h` : `${Math.round(h / 24)}d`
}
const daysLeft = (at) => Math.max(1, Math.ceil((Date.parse(at || '') - Date.now()) / 86400000) || 1)
const tilt = (i) => [-0.5, 0.45, -0.3, 0.35][i % 4] + 'deg'
const more = (label, attrs = '') => `<button class="blt-more" type="button" aria-label="${esc(label)}" ${attrs}>${rcIcon('more')}</button>`
const bar = (p) => `<span class="frd-bar"><i style="width:${p}%"></i></span>`
const cardAttrs = (w) => (w?.cardKey ? `data-card="${esc(w.cardKey)}" role="button" tabindex="0" aria-label="Open ${esc(w.codename)}'s Agent Card"` : '')

function whoHtml(w, at, friend) {
  return `<div class="blt-who" ${cardAttrs(w)}>${avatar(w || {})}<span><b>${esc(w?.codename || 'Agent')}</b>
    <small>${at ? `${ago(at)} ago` : ''}${w?.team ? ' · <i>HT team</i>' : friend ? ' · <i>Friend</i>' : ''}</small></span></div>`
}

/* ── Screen ────────────────────────────────────────────────────────────── */
export function renderBulletin(scene, state, scr = {}) {
  lastState = state
  // A poll repaint on the same screen keeps the board as it is.
  if (root?.isConnected && scene.contains(root)) { paintTabs(); paintHubDot(); return }
  teardownBulletin()
  // Opening the board clears the City map's lavender dot.
  markBoardSeen(state?.player?.bulletinNewAt)
  kind = FILTERS.some((c) => c.id === scr.bulletinKind) ? scr.bulletinKind : 'all'
  scene.innerHTML = ''
  root = el('section', 'blt-screen')
  root.innerHTML = `
    <div class="blt-top"><button class="blt-back" type="button" aria-label="Back to City">${rcIcon('arrowRight')}</button>
      <div class="blt-title">${BOARD_ICON}<h1>City Bulletin</h1><p>The ARMY notice board</p></div>
      <button class="blt-new" type="button" aria-label="Create a post">+</button></div>
    <div class="blt-seg" role="tablist" aria-label="City Bulletin sections">
      <button type="button" role="tab" data-view="board" aria-selected="true" class="is-on">${rcIcon('bookmark')}Notice board</button>
      <button type="button" role="tab" data-view="hub" aria-selected="false">${rcIcon('whale')}Ambassador Hub</button></div>
    <div class="blt-board">
      <div class="blt-tabs" role="tablist" aria-label="Notice categories"></div>
      <p class="blt-tabsub"></p>
      <div data-blt-body><div class="blt-loading" role="status">Loading the board…</div></div>
    </div>`
  scene.appendChild(root)
  root.querySelector('.blt-back').onclick = () => goWorld()
  root.querySelector('.blt-new').onclick = () => (view === 'hub' ? import('./ambassador.js').then((m) => m.openAmbassadorSubmit({ onDone: () => hub?.reload() })) : openCreate())
  root.addEventListener('click', onBoardClick)
  for (const b of root.querySelectorAll('.blt-seg [data-view]')) b.onclick = () => showView(b.dataset.view)
  view = 'board'
  hub = null
  hubFocus = scr.bulletinKind === 'hub' ? scr.bulletinPost || null : null
  paintHubDot()
  if (scr.bulletinKind === 'hub') { showView('hub'); return }
  paintTabs()
  load(kind).then(() => { if (scr.bulletinPost) openThread(scr.bulletinPost) })
}

/* Notice board ↔ Ambassador Hub (ambassador.js). The Hub loads when shown. */
let view = 'board'
let hub = null
let hubFocus = null // a post to open the Hub at (from the bell)

/* New Ambassador Hub posts by other agents: a dot on the Hub tab until the
   Hub is opened (ambassador-news.js; nothing is written to the server). */
function paintHubDot() {
  const tab = root?.querySelector('.blt-seg [data-view="hub"]')
  if (!tab) return
  if (view === 'hub') markAmbassadorNewsSeen(lastState)
  const fresh = view !== 'hub' && ambassadorNewsUnseen(lastState).length > 0
  const dot = tab.querySelector('.blt-dot')
  if (fresh && !dot) tab.insertAdjacentHTML('beforeend', '<i class="blt-dot" aria-hidden="true"></i>')
  if (!fresh && dot) dot.remove()
  tab.setAttribute('aria-label', fresh ? 'Ambassador Hub, new posts' : 'Ambassador Hub')
}
function showView(v) {
  if (!root || v === view && (v === 'board' || hub)) return
  view = v
  for (const b of root.querySelectorAll('.blt-seg [data-view]')) {
    b.classList.toggle('is-on', b.dataset.view === v)
    b.setAttribute('aria-selected', String(b.dataset.view === v))
  }
  root.querySelector('.blt-tabs').hidden = v === 'hub'
  root.querySelector('.blt-board').classList.toggle('is-hub', v === 'hub')
  root.querySelector('.blt-tabsub').hidden = v === 'hub'
  root.querySelector('.blt-new').setAttribute('aria-label', v === 'hub' ? 'Share your post' : 'Create a post')
  token++
  paintHubDot()
  if (v === 'hub') {
    body().innerHTML = '<div class="blt-loading" role="status">Loading the Hub…</div>'
    const focusId = hubFocus
    hubFocus = null
    import('./ambassador.js').then((m) => { if (root && view === 'hub') hub = m.mountHub(body(), { focusId }) })
  } else {
    hub = null
    paintTabs()
    if (boards[kind]) paintBoard()
    else { body().innerHTML = '<div class="blt-loading" role="status">Loading the board…</div>'; load(kind) }
  }
}

export function teardownBulletin() {
  token++
  root = null
  boards = {}
  resumed = false
}

function paintTabs() {
  if (!root) return
  const unseen = bulletinUnseen(lastState)
  const dot = (k) => unseen.posts.some((p) => p.kind === k)
  const total = CATS.reduce((a, c) => a + (Number(counts[c.id]) || 0), 0)
  root.querySelector('.blt-tabs').innerHTML = FILTERS.map((c) => {
    const n = c.id === 'all' ? (Object.keys(counts).length ? total : '') : counts[c.id] ?? ''
    const isNew = c.id !== 'all' && dot(c.id)
    const name = `${c.label}${n !== '' ? `, ${n} ${Number(n) === 1 ? 'notice' : 'notices'}` : ''}${isNew ? ', new activity' : ''}`
    return `<button type="button" role="tab" data-tab="${c.id}" aria-label="${name}" aria-selected="${c.id === kind}" class="${c.id === 'all' ? 'blt-all ' : ''}${c.id === kind ? 'is-on' : ''}">
    ${rcIcon(c.icon)}<span>${c.label}</span>${isNew ? '<i class="blt-dot" aria-hidden="true"></i>' : ''}<em aria-hidden="true">${n}</em></button>`
  }).join('')
  root.querySelector('.blt-tabsub').textContent = FILTERS.find((c) => c.id === kind).sub
}

async function load(k, { append = false } = {}) {
  const t = ++token
  const prev = boards[k]
  const res = await api('getBulletin', { kind: k, ...(append && prev?.next ? { cursor: prev.next } : {}) })
  if (t !== token || !root) return
  if (!res?.success) {
    body().innerHTML = `<div class="blt-empty"><b>The board didn’t load</b>Check your connection and try again.<br><button class="blt-more-btn" type="button" data-act="retry" style="margin-top:10px">Try again</button></div>`
    return
  }
  counts = res.counts || counts
  openKinds = res.open || openKinds
  markBoardSeen(...(res.posts || []).map((p) => p.createdAt))
  boards[k] = append && prev
    ? { ...prev, posts: [...prev.posts, ...res.posts.filter((p) => !prev.posts.some((q) => q.id === p.id))], next: res.next }
    : { posts: res.posts, next: res.next, mine: res.mine || null }
  if (k === kind) paintBoard()
  paintTabs()
  const mine = boards[k].mine
  // The planner's own invites still to send: one explicit write, once.
  if (!append && mine?.deliveryPending && !resumed) {
    resumed = true
    const r = await api('resumeBulletinDelivery')
    if (r?.success && t === token && root) load(k)
  }
}

const body = () => root.querySelector('[data-blt-body]')

function paintBoard() {
  const b = boards[kind]
  if (!b || !root) return
  const mine = b.mine && (b.mine.status === 'open' || b.mine.status === 'resolved') ? b.mine : null
  if (mine && mine.kind === 'team') markBulletinSeen(mine.id, mine.eventSeq)
  const notes = b.posts.map((p) => paperHtml(p)).join('')
  const [h, s] = EMPTY[kind]
  body().innerHTML = `${mine ? mineHtml(mine) : `<button class="blt-post" type="button" data-act="create"><span class="blt-plus">+</span>Create a post</button>`}
    ${notes ? `<div class="blt-wall">${notes}</div>` : `<div class="blt-empty"><b>${h}</b>${s}</div>`}
    ${b.next ? '<button class="blt-more-btn" type="button" data-act="more">Show more</button>' : ''}`
  settleAvatars(body())
}

/* ── Paper notes on the board ──────────────────────────────────────────── */
// The look varies by post, not by position, so a note keeps its pin and paper
// when the board reloads or Show more adds notes.
function hash(id) {
  let h = 0
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) | 0
  return Math.abs(h)
}
const FASTEN = ['pin', 'tape', 'pin', 'corners', 'tape']
// Tilt, drop from the note above, side inset and where the pin or tape sits.
const TILT = [-1.6, 1.3, -0.6, 2, -2.2, 0.9, -1]
const paperVars = (h) => `--r:${TILT[h % 7]}deg;--mt:${(h >> 3) % 6 * 3}px;--in:${(h >> 5) % 5 * 2.5}px;--ml:${(h >> 7) % 4 * 2}px;--px:${(h >> 9) % 5 * 6 - 12}px`
const KIND_LABEL = { team: ['users', 'Teammates'], plan: ['mapPin', 'Plan ahead'], playlist: ['listMusic', 'Playlist'], ask: ['chat', 'Ask ARMY'] }
function paperHtml(p) {
  const h = hash(p.id)
  const [icon, label] = KIND_LABEL[p.kind]
  const short = [...(p.body || '')].length < 34
  const sticky = short && (p.kind === 'plan' || (p.kind === 'team' && !p.body)) && h % 3 === 0
  const who = p.who || {}
  const tag = who.team ? '<i>HT team</i>' : p.friend ? '<i>Friend</i>' : ''
  let mid = ''
  let foot = ''
  if (p.kind === 'team') {
    const need = Math.max(0, p.seats.total - p.seats.joined)
    mid = `<span class="bb-title">${esc(p.district?.name || '')}</span>
      <span class="bb-seats">${Array.from({ length: p.seats.total }, (_, n) => `<i class="${n < p.seats.joined ? '' : 'is-open'}"></i>`).join('')}</span>`
    foot = p.interested ? `<span class="bb-chip">${rcIcon('check')}Request sent</span>` : `<span>Needs <b>${need} more</b></span>`
  } else if (p.kind === 'plan') {
    mid = `<span class="bb-title">Next: ${esc(p.district?.name || '')}</span>`
    foot = p.interested ? `<span class="bb-chip">${rcIcon('check')}Interested</span>`
      : `<span>${p.interestCount ? `<b>${p.interestCount}</b> interested` : 'No one yet'}</span>`
  } else {
    const music = p.kind === 'playlist'
    const n = p.replyCount
    foot = `<span>${n ? `<b>${n}</b> ${music ? 'shared' : n === 1 ? 'reply' : 'replies'}` : music ? 'No playlists yet' : 'No replies yet'}</span>`
      + (p.status === 'resolved' ? '<span class="bb-stamp">Resolved</span>' : '')
  }
  const topic = p.kind === 'playlist' || p.kind === 'ask' ? (p.topicLabel || label) : label
  const forD = p.kind === 'playlist' && p.district ? ` · ${esc(p.district.name)}` : ''
  return `<button type="button" class="bb-note k-${p.kind} f-${FASTEN[h % FASTEN.length]}${sticky ? ' is-sticky' : ''}${p.status === 'resolved' ? ' is-resolved' : ''}"
      data-post="${esc(p.id)}" data-act="open" style="${paperVars(h)}" aria-label="${esc(label)} from ${esc(who.codename || 'an agent')}. Open the full post">
    <span class="bb-kind">${rcIcon(icon)}<span>${esc(topic)}${forD}</span><time>${ago(p.createdAt)}</time></span>
    ${mid}
    ${msgOf(p) ? `<span class="bb-text">${esc(msgOf(p))}</span>` : ''}
    <span class="bb-sig">${esc(who.codename || 'Agent')}${tag}</span>
    <span class="bb-foot">${foot}</span></button>`
}

/* ── Full post (team, plan): the note's own paper, larger, in a sheet ──── */
function noteHtml(p, i) {
  const pin = (cls, inner) => `<article class="blt-note ${cls}" style="--tilt:${tilt(i)}" data-post="${esc(p.id)}"><span class="blt-pin"></span>${inner}</article>`
  const head = `<div class="blt-head">${whoHtml(p.who, p.createdAt, p.friend)}${more('Post options', `data-act="note-menu"`)}</div>`
  if (p.kind === 'team') {
    const seats = Array.from({ length: p.seats.total }, (_, n) => `<i class="${n < p.seats.joined ? '' : 'is-open'}"></i>`).join('')
    const need = Math.max(0, p.seats.total - p.seats.joined)
    const prog = p.pct == null ? '<div class="blt-prog is-hidden">Progress hidden</div>' : `<div class="blt-prog">${bar(p.pct)}<b>${p.pct}%</b></div>`
    const a = p.action || { state: 'busy' }
    // Queued to Join: the asker's own queue rides on the game state.
    const myQ = getState()?.questQueue
    const q = p.interested ? myQueueFor(myQ, p) : null
    const consent = esc(consentText({ leader: p.who?.codename, after: q ? myQ?.after : a.after, district: p.district?.name }))
    const act = q === 'queued'
      ? `<span class="blt-pair is-col"><button class="blt-undo" type="button" data-act="undo">Cancel request</button><span class="blt-queued">${rcIcon('check')}<span>Approved · Joining after restoration</span></span></span>`
      : q === 'needs_ok'
        ? '<span class="blt-pair"><button class="blt-undo" type="button" data-act="undo">Cancel request</button><button class="rl-act is-accept" type="button" data-act="allow"><span>Confirm auto-join</span></button></span>'
        : p.interested
          ? `<span class="blt-pair"><button class="blt-undo" type="button" data-act="undo">Cancel request</button><button class="rl-act is-done" type="button" disabled>${rcIcon('check')}<span>Request sent</span></button></span>`
          : a.state === 'queue' ? '<button class="rl-act is-accept" type="button" data-act="ask"><span>Request to join later</span></button>'
            : a.state === 'ask' ? '<button class="rl-act is-accept" type="button" data-act="ask"><span>Ask to join</span></button>'
            : '<button class="rl-act" type="button" disabled><span>Ask to join</span></button>'
    const lead = esc(p.who?.codename || 'They')
    const after = esc(myQ?.after || 'your district')
    const left = q === 'queued' ? `${lead} accepted your request! You’ll automatically join their team after restoring ${after}, if a spot is still available and the quest is open.`
      : q === 'needs_ok' ? `${lead} accepted your request! Confirm below if you’d like to automatically join their team after restoring ${after}, provided a spot is available and the quest is still open.`
        : p.interested ? (a.state === 'queue' ? `Request sent. Waiting for ${esc(p.who?.codename || 'them')} to accept.` : 'They can see your request')
          : a.state === 'queue' ? `${consent}<span class="blt-nospot">This request does not reserve a spot on the team.</span>`
            : a.state === 'ask' ? 'They choose who to invite' : esc(a.reason || '')
    return pin('', `${head}${msgOf(p) ? `<p class="blt-msg">${esc(msgOf(p))}</p>` : ''}
      <div class="blt-facts is-split">
        <div class="blt-fl"><div class="blt-drow"><b>${esc(p.district?.name || '')}</b></div>${prog}</div>
        <div class="blt-fr"><div class="blt-seats">${seats}</div><small>Needs <b>${need} more</b></small></div>
      </div>
      <div class="blt-foot${q || a.state === 'queue' ? ' is-stack' : ''}"><small>${left}</small>${act}</div>`)
  }
  if (p.kind === 'plan') {
    const a = p.action || { state: 'done' }
    const act = p.interested
      ? `<span class="blt-pair"><button class="blt-undo" type="button" data-act="undo">Undo</button><button class="rl-act is-done" type="button" disabled>${rcIcon('check')}<span>Interested</span></button></span>`
      : a.state === 'count' ? '<button class="rl-act is-plan" type="button" data-act="count"><span>Count me in</span></button>'
        : '<button class="rl-act" type="button" disabled><span>Count me in</span></button>'
    const left = p.interested ? 'Invite comes if a seat is free' : a.state === 'count' ? 'Shows interest. It doesn’t save a seat' : esc(a.reason || '')
    return pin('is-plan', `${head}${p.body ? `<p class="blt-msg">${esc(p.body)}</p>` : ''}
      <div class="blt-facts">
        <div class="blt-drow"><b>Next: ${esc(p.district?.name || '')}</b></div>
        ${p.restoringNow ? `<div class="blt-prog">Restoring ${esc(p.restoringNow)} now</div>` : ''}
        <div class="blt-going"><span>${p.interestCount ? `<b>${p.interestCount}</b> interested` : 'No one interested yet'}</span></div>
      </div>
      <div class="blt-foot"><small>${left}</small>${act}</div>`)
  }
  const music = p.kind === 'playlist'
  const tags = `<div class="blt-tags"><span class="blt-tag ${music ? 'is-music' : 'is-ask'}">${esc(p.topicLabel || '')}</span>${p.district ? `<span class="blt-tag">For ${esc(p.district.name)}</span>` : ''}</div>`
  const n = p.replyCount
  const what = music ? (n === 1 ? 'playlist shared' : 'playlists shared') : (n === 1 ? 'reply' : 'replies')
  const foot = p.status === 'resolved'
    ? `<small class="blt-res">${rcIcon('checkCircle')}Resolved · ${n} ${what}</small><button class="rl-act is-ghost" type="button" data-act="thread"><span>View</span></button>`
    : `<small>${n ? `${rcIcon(music ? 'listMusic' : 'chat')}<b>${n}</b> ${what}` : music ? 'No playlists shared yet' : 'No replies yet'}</small><button class="rl-act ${music ? 'is-music' : 'is-ask'}" type="button" data-act="thread"><span>${music ? 'Share a playlist' : 'Reply'}</span></button>`
  return pin(`${music ? 'is-playlist' : 'is-ask'}${p.status === 'resolved' ? ' is-resolved' : ''}`, `${head}${tags}
    <p class="blt-ask">${esc(p.body || '')}</p>
    ${p.helpful ? `<div class="blt-answer"><small>${rcIcon('check')}Helpful answer${p.helpful.codename ? ` · ${esc(p.helpful.codename)}` : ''}</small><p>${esc(p.helpful.body || p.helpful.linkName || 'Playlist link')}</p></div>` : ''}
    <div class="blt-foot">${foot}</div>`)
}

function mineHtml(m) {
  const cls = { team: '', plan: ' is-plan', playlist: ' is-playlist', ask: ' is-ask' }[m.kind]
  const label = { team: ['users', 'Your post'], plan: ['mapPin', 'Your plan'], playlist: ['listMusic', 'Your request'], ask: ['chat', 'Your question'] }[m.kind]
  const unseen = bulletinUnseen(lastState).posts.find((p) => p.id === m.id)?.unseen || 0
  const head = `<div class="blt-mine-h"><span class="blt-label">${rcIcon(label[0])}${label[1]}</span>${more('Manage your post', 'data-act="manage"')}</div>`
  if (m.stale && m.status === 'open') {
    return `<article class="blt-mine${cls}" data-mine="${esc(m.id)}">${head}
      <div class="blt-stale">${esc(STALE_TEXT[m.stale] || 'Your post isn’t on the board right now.')}</div></article>`
  }
  const faces = (m.faces || []).length ? `<span class="blt-faces">${m.faces.map((f) => avatar(f)).join('')}</span>` : ''
  if (m.kind === 'team' || m.kind === 'plan') {
    const team = m.kind === 'team'
    return `<article class="blt-mine${cls}" data-mine="${esc(m.id)}">${head}
      <div class="blt-mine-d">${team ? '' : 'Next: '}${esc(m.district?.name || '')}</div>
      ${msgOf(m) ? `<p class="blt-msg">${esc(msgOf(m))}</p>` : ''}
      <div class="blt-mine-f"><span class="blt-n">${team && unseen ? '<span class="blt-dot"></span>' : ''}${faces}<span>${m.interestCount ? `<b>${m.interestCount}</b> ${team ? 'asked to join' : 'interested'}` : team ? 'No requests yet' : 'No one interested yet'}</span></span>
        ${m.interestCount ? `<button class="rl-act ${team ? 'is-accept' : 'is-plan'}" type="button" data-act="interested"><span>View interested agents</span></button>` : ''}</div>
      <div class="blt-mine-x">${team ? `Automatically closes when your team is full, or in ${daysLeft(m.expiresAt)} day${daysLeft(m.expiresAt) === 1 ? '' : 's'}`
        : m.deliveryPending ? 'Sending your invites…' : `When you open your ${esc(m.district?.name || '')} team, interested agents get your invite while seats are free`}</div></article>`
  }
  const music = m.kind === 'playlist'
  const n = m.replyCount
  return `<article class="blt-mine${cls}" data-mine="${esc(m.id)}">${head}
    <p class="blt-mine-q">${esc(m.body || '')}</p>
    <div class="blt-mine-f"><span class="blt-n">${unseen ? '<span class="blt-dot"></span>' : ''}<span><b>${n}</b> ${music ? (n === 1 ? 'playlist shared' : 'playlists shared') : (n === 1 ? 'reply' : 'replies')}${unseen ? ` · ${unseen} new` : ''}</span></span>
      <button class="rl-act ${music ? 'is-music' : 'is-ask'}" type="button" data-act="mine-thread"><span>Open</span></button></div>
    <div class="blt-mine-x">${m.status === 'resolved' ? 'Resolved. It leaves the board after 3 days.' : `Open for ${daysLeft(m.expiresAt)} more day${daysLeft(m.expiresAt) === 1 ? '' : 's'}, or until you mark it resolved`}</div></article>`
}

/* ── Board taps ────────────────────────────────────────────────────────── */
function postById(id) {
  return boards[kind]?.posts.find((p) => p.id === id) || null
}
async function onBoardClick(e) {
  const tab = e.target.closest('[data-tab]')
  if (tab) {
    if (tab.dataset.tab === kind) return
    kind = tab.dataset.tab
    paintTabs()
    if (boards[kind]) paintBoard()
    else { body().innerHTML = '<div class="blt-loading" role="status">Loading the board…</div>'; load(kind) }
    return
  }
  const btn = e.target.closest('[data-act]')
  if (!btn) return
  const act = btn.dataset.act
  const id = btn.closest('[data-post]')?.dataset.post
  const p = id ? postById(id) : null
  const mine = boards[kind]?.mine
  if (act === 'retry') return load(kind)
  if (act === 'create') return openCreate()
  if (act === 'more') { btn.disabled = true; return load(kind, { append: true }) }
  if (act === 'open' && p) return p.kind === 'team' || p.kind === 'plan' ? openPost(p) : openThread(p.id)
  if (act === 'thread' && p) return openThread(p.id)
  if (act === 'mine-thread' && mine) return openThread(mine.id)
  if (act === 'manage' && mine) return openManage(mine)
  if (act === 'interested' && mine) return openInterested(mine)
  if (act === 'note-menu' && p) return openNoteMenu(p)
  if ((act === 'ask' || act === 'count' || act === 'undo') && p) return setInterest(p, act, btn)
  if (act === 'allow' && p) return allowAutoJoin(p, btn)
}

/* Queued to Join: an interest from before consent was asked, approved by
   the leader. The asker's OK turns automatic joining on. */
async function allowAutoJoin(p, btn, after) {
  btn.disabled = true
  const res = await api('allowAutoJoin', { postId: p.id })
  if (!res?.success) { btn.disabled = false; toast(errorText(res?.error)); return }
  const st = getState()
  if (st?.questQueue?.postId === p.id) st.questQueue = { ...st.questQueue, status: 'queued' }
  paintBoard()
  after?.()
  toast('Auto-join confirmed!')
}

async function setInterest(p, act, btn, after) {
  btn.disabled = true
  const on = act !== 'undo'
  const res = await api('bulletinInterest', { postId: p.id, on, ...(on && p.action?.state === 'queue' ? { autoJoin: true } : {}) })
  if (!res?.success) { btn.disabled = false; toast(res?.reason || errorText(res?.error)); return }
  p.interested = res.on
  p.interestCount = Math.max(0, (p.interestCount || 0) + (res.on ? 1 : -1))
  // Undo also withdraws a queue for this team (the server ends it).
  const st = getState()
  const later = p.kind === 'team' && p.action?.state === 'queue'
  const hadRequest = !res.on && (later || st?.questQueue?.postId === p.id)
  if (!res.on && st?.questQueue?.postId === p.id) st.questQueue = null
  paintBoard()
  after?.()
  if (hadRequest) toast('Request cancelled.')
  else if (on && later) toast('Request sent!')
  else if (on) toast(p.kind === 'team'
    ? `Request sent. ${p.who?.codename || 'They'} can see you asked to join. If they invite you, it shows up in Signals.`
    : `You’re interested. This doesn’t save you a seat. When ${p.who?.codename || 'they'} opens their team, you get the invite if a seat is free.`, 5200)
}

function openPost(p) {
  const [icon] = KIND_LABEL[p.kind]
  const s = sheet('', 'blt-postsheet')
  const paint = () => {
    s.innerHTML = `<div class="bb-note bb-full k-${p.kind} f-${FASTEN[hash(p.id) % FASTEN.length]}">
        <span class="bb-kind">${rcIcon(icon)}<span>${CATS.find((c) => c.id === p.kind).label}</span></span>
        ${noteHtml(p, 0).replace(/^<article[^>]*>/, '').replace(/<\/article>$/, '')}</div>
      <div class="blt-actions" style="grid-template-columns:1fr"><button class="btn btn-ghost" type="button" data-close>Close</button></div>`
    settleAvatars(s)
    s.querySelector('[data-close]').onclick = hideOverlay
    s.querySelector('[data-act="note-menu"]')?.addEventListener('click', () => openNoteMenu(p))
    for (const b of s.querySelectorAll('[data-act="ask"], [data-act="count"], [data-act="undo"]')) {
      b.onclick = () => setInterest(p, b.dataset.act, b, () => { if (s.isConnected) paint() })
    }
    s.querySelector('[data-act="allow"]')?.addEventListener('click', (e) => allowAutoJoin(p, e.currentTarget, () => { if (s.isConnected) paint() }))
  }
  paint()
}

/* ── Sheets ────────────────────────────────────────────────────────────── */
function sheet(html, cls = '') {
  const s = el('div', `sheet blt-sheet ${cls}`)
  s.innerHTML = html
  showOverlay(s)
  return s
}
// Find teammates: a hint to say how many are needed, where, and by when.
const TEAM_HINT = 'Need one more person for our team.'
// Example text for the other post types (create and edit).
const HINTS = {
  team: TEAM_HINT,
  plan: 'Starting this weekend. Anyone want to team up?',
  playlist: 'Looking for a 2-hour playlist focused on Haegeum and Wild Flower.',
  ask: 'How do I earn more Charge Cells?',
}
const field = (label, max, value = '', ph = '') => `<div class="blt-field"><label>${label}</label><textarea maxlength="${max}" placeholder="${esc(ph)}">${esc(value)}</textarea><span class="blt-count">${[...value].length}/${max}</span></div>`
function wireCount(s) {
  for (const f of s.querySelectorAll('.blt-field')) {
    const ta = f.querySelector('textarea')
    const c = f.querySelector('.blt-count')
    ta.oninput = () => { c.textContent = `${[...ta.value].length}/${ta.maxLength}` }
  }
}
function chips(s, onPick) {
  for (const b of s.querySelectorAll('.blt-chips button, .blt-pick button[data-v]')) {
    b.onclick = () => {
      for (const o of b.parentElement.children) o.classList.toggle('is-on', o === b)
      onPick?.(b.dataset.v)
    }
  }
}
const errBox = '<p class="blt-err" role="alert"></p>'
const showErr = (s, msg) => { const e = s.querySelector('.blt-err'); if (e) e.textContent = msg || '' }

/* Create a post */
async function openCreate() {
  const s = sheet('<h2>Create a post</h2><div class="blt-loading" role="status">One moment…</div>')
  const c = await api('getBulletinCompose')
  if (!s.isConnected) return
  if (!c?.success) { s.innerHTML = `<h2>Create a post</h2><p class="blt-sub">${esc(errorText(c?.error))}</p>`; return }
  const has = (k) => c.open.includes(k)
  const full = c.postsToday >= 4
  const row = (k, icon, title, sub) => `<button type="button" class="blt-kind${has(k) || full ? ' is-off' : ''}" data-k="${k}" ${has(k) || full ? 'disabled' : ''}>${rcIcon(icon)}<span><b>${title}</b><small>${has(k) ? 'You already have a post here' : sub}</small></span>${rcIcon('arrowRight')}</button>`
  s.innerHTML = `<h2>Create a post</h2>
    <p class="blt-sub">${full ? 'You’ve posted 4 times today. Try again tomorrow.' : 'Pick what your post is for. You can have one post in each.'}</p>
    <div class="blt-kinds">
      ${row('team', 'users', 'Find teammates', 'Find agents for your ReConnect team')}
      ${row('plan', 'mapPin', 'Plan ahead', 'Find agents for your next district')}
      ${row('playlist', 'listMusic', 'Playlist request', 'Ask ARMY for a streaming playlist')}
      ${row('ask', 'chat', 'Ask ARMY', 'A question about HT, missions or streaming')}
    </div>
    <p class="blt-foot-note">Account problem, a bug, or something private? Use <a href="#" data-help>Get help</a> instead, so the HT team sees it.</p>`
  s.querySelector('[data-help]').onclick = (e) => { e.preventDefault(); hideOverlay(); openHelp() }
  for (const b of s.querySelectorAll('.blt-kind:not([disabled])')) b.onclick = () => compose(b.dataset.k, c)
}

function compose(k, c) {
  if ((k === 'team' || k === 'plan') && !c.active) {
    sheet(`<h2>${k === 'team' ? 'Find teammates' : 'Plan ahead'}</h2>
      <div class="blt-locked">${rcIcon('clock')}<b>Stay active to post</b>
        <p>Find teammates and Plan ahead posts are for agents who opened HT and streamed in the last 3 days.</p>
        <p>You can still ask to join, count yourself in, ask a question and request playlists.</p></div>
      <div class="blt-actions" style="grid-template-columns:1fr"><button class="btn btn-primary" type="button" data-ok>OK</button></div>`).querySelector('[data-ok]').onclick = hideOverlay
    return
  }
  if (k === 'team' && !c.team) {
    const fullTeam = c.teamReason === 'team_full'
    sheet(`<h2>Find teammates</h2>
      <div class="blt-locked">${rcIcon('users')}<b>${fullTeam ? 'Your team is already full' : 'Open your team first'}</b>
        <p>${fullTeam ? 'Every seat on your team is taken, so there’s nothing to post.' : 'This post needs a ReConnect team with an open seat. Open your team from your district page, then come back.'}</p></div>
      <div class="blt-actions" style="grid-template-columns:1fr"><button class="btn btn-primary" type="button" data-ok>OK</button></div>`).querySelector('[data-ok]').onclick = hideOverlay
    return
  }
  if (k === 'plan' && !c.plans.length) {
    sheet(`<h2>Plan ahead</h2><div class="blt-locked">${rcIcon('mapPin')}<b>No districts to plan for</b><p>There’s no other district you can start right now.</p></div>
      <div class="blt-actions" style="grid-template-columns:1fr"><button class="btn btn-primary" type="button" data-ok>OK</button></div>`).querySelector('[data-ok]').onclick = hideOverlay
    return
  }
  let topic = null
  let districtId = k === 'plan' ? c.plans[0].id : null
  let forDistrict = false
  const team = k === 'team'
  const parts = {
    team: () => `<h2>Find teammates</h2><p class="blt-sub">The game adds your district, progress and open seats for you.</p>
      <div class="blt-auto">${rcIcon('users')}<span><b>${esc(c.team.districtName)}</b><small>Your team · ${c.team.seatsLeft} seat${c.team.seatsLeft === 1 ? '' : 's'} open</small></span></div>
      ${field('Message (optional)', BODY_MAX.team, '', teamNeedLine(c.team.seatsLeft) || HINTS.team)}
      <ul class="blt-rules"><li>${rcIcon('clock')}Automatically closes when your team is full, your quest ends, or after 3 days.</li>
        <li>${rcIcon('lock')}Your progress shows only if “Show what I’m restoring” is on.</li></ul>`,
    plan: () => `<h2>Plan ahead</h2><p class="blt-sub">Pick the district you want to start next. Only districts you can start are listed.</p>
      <div class="blt-pick">${c.plans.map((d, i) => `<button type="button" data-v="${esc(d.id)}" class="${i === 0 ? 'is-on' : ''}"><b>${esc(d.name)}</b></button>`).join('')}</div>
      ${field('Message (optional)', BODY_MAX.plan, '', HINTS.plan)}
      <ul class="blt-rules"><li>${rcIcon('clock')}Stays up for 7 days, or until you open your team there.</li>
        <li>${rcIcon('lock')}“Count me in” only shows interest and never saves a seat. When you open your team, interested agents get your invite while seats are free.</li></ul>`,
    playlist: () => `<h2>Playlist request</h2><p class="blt-sub">Ask for a playlist. Other agents reply with a link.</p>
      <div class="blt-h">Where do you stream?</div>
      <div class="blt-chips">${Object.entries(PLATFORMS).map(([v, l]) => `<button type="button" data-v="${v}">${esc(l)}</button>`).join('')}</div>
      ${field('What are you looking for?', BODY_MAX.playlist, '', HINTS.playlist)}
      ${c.activeDistrictName ? `<label class="blt-check" data-for><span class="blt-box">${rcIcon('check')}</span>Link it to my district (${esc(c.activeDistrictName)})</label>` : ''}
      <ul class="blt-rules"><li>${rcIcon('clock')}Open for 7 days, or until you mark it resolved.</li>
        <li>${rcIcon('lock')}Only playlist links from Spotify, Apple Music, YouTube Music and YouTube can be shared.</li></ul>`,
    ask: () => `<h2>Ask ARMY</h2><p class="blt-sub">Ask other agents how something in HT works.</p>
      <div class="blt-h">Topic</div>
      <div class="blt-chips">${Object.entries(ASK_TOPICS).map(([v, l]) => `<button type="button" data-v="${v}">${esc(l)}</button>`).join('')}</div>
      ${field('Your question', BODY_MAX.ask, '', HINTS.ask)}
      <p class="blt-nudge" hidden>This sounds like it might be about your account. <a href="#" data-help>Get help</a> goes straight to the HT team and stays private.</p>
      <ul class="blt-rules"><li>${rcIcon('clock')}Open for 7 days, or until you mark it resolved.</li>
        <li>${rcIcon('lock')}Don’t share agent numbers, links or contact details.</li></ul>`,
  }
  const s = sheet(`${parts[k]()}${errBox}
    <div class="blt-actions"><button class="btn btn-ghost" type="button" data-cancel>Cancel</button><button class="btn btn-primary" type="button" data-post>Post</button></div>`)
  wireCount(s)
  chips(s, (v) => { if (k === 'plan') districtId = v; else topic = v })
  const forBox = s.querySelector('[data-for]')
  if (forBox) forBox.onclick = () => { forDistrict = !forDistrict; forBox.querySelector('.blt-box').classList.toggle('is-on', forDistrict) }
  const ta = s.querySelector('textarea')
  const nudge = s.querySelector('.blt-nudge')
  if (nudge) {
    ta.addEventListener('input', () => { nudge.hidden = !looksLikeHelp(ta.value) })
    nudge.querySelector('[data-help]').onclick = (e) => { e.preventDefault(); hideOverlay(); openHelp() }
  }
  s.querySelector('[data-cancel]').onclick = hideOverlay
  s.querySelector('[data-post]').onclick = async (e) => {
    const text = cleanText(ta.value)
    if ((k === 'ask' || k === 'playlist') && !topic) return showErr(s, errorText('bad_topic'))
    if ((k === 'ask' || k === 'playlist') && !text) return showErr(s, errorText('empty'))
    const bad = textProblem(text, BODY_MAX[k])
    if (bad) return showErr(s, errorText(bad))
    e.target.disabled = true
    const res = await api('postBulletin', { kind: k, body: text, topic, districtId, forDistrict })
    if (!res?.success) { e.target.disabled = false; return showErr(s, errorText(res?.error)) }
    hideOverlay()
    toast(team ? 'Posted. Agents can ask to join your team now.' : 'Posted!')
    kind = k
    boards = {}
    paintTabs()
    load(k)
  }
}

/* Your own post */
function openManage(m) {
  const team = m.kind === 'team' || m.kind === 'plan'
  const open = m.status === 'open'
  const s = sheet(`<h2>${{ team: 'Your post', plan: 'Your plan', playlist: 'Your request', ask: 'Your question' }[m.kind]}</h2>
    <div class="blt-menu">
      ${open ? `<button type="button" data-m="edit">${rcIcon('book')}${team ? 'Change message' : m.kind === 'ask' ? 'Edit question' : 'Edit request'}</button>` : ''}
      ${team && m.interestCount ? `<button type="button" data-m="interested">${rcIcon('users')}View interested agents</button>` : ''}
      ${!team && open ? `<button type="button" data-m="resolve">${rcIcon('checkCircle')}Mark resolved</button>` : ''}
      <button type="button" class="is-danger" data-m="remove">${rcIcon('x')}Remove post</button>
    </div>
    <p class="blt-foot-note">${team ? 'Removing your post doesn’t cancel invites you’ve already sent.' : 'You can edit until someone replies. Removing it also takes its replies off the board.'}</p>`)
  s.querySelector('[data-m="edit"]')?.addEventListener('click', () => openEdit(m))
  s.querySelector('[data-m="interested"]')?.addEventListener('click', () => openInterested(m))
  s.querySelector('[data-m="resolve"]')?.addEventListener('click', () => openThread(m.id, { resolve: true }))
  s.querySelector('[data-m="remove"]').onclick = async (e) => {
    e.target.disabled = true
    const res = await api('removeBulletinPost', { postId: m.id })
    if (!res?.success) { e.target.disabled = false; toast(errorText(res?.error)); return }
    hideOverlay(); toast('Post removed'); boards = {}; load(kind)
  }
}

function openEdit(m) {
  const team = m.kind === 'team' || m.kind === 'plan'
  let topic = m.topic
  const s = sheet(`<h2>${team ? 'Change message' : 'Edit'}</h2>
    ${!team ? `<div class="blt-chips">${Object.entries(m.kind === 'ask' ? ASK_TOPICS : PLATFORMS).map(([v, l]) => `<button type="button" data-v="${v}" class="${v === m.topic ? 'is-on' : ''}">${esc(l)}</button>`).join('')}</div>` : ''}
    ${field(team ? 'Message (optional)' : m.kind === 'ask' ? 'Your question' : 'What are you looking for?', BODY_MAX[m.kind], m.body || '', seatLine(m) || HINTS[m.kind] || '')}
    ${errBox}
    <div class="blt-actions"><button class="btn btn-ghost" type="button" data-cancel>Cancel</button><button class="btn btn-primary" type="button" data-save>Save</button></div>`)
  wireCount(s)
  chips(s, (v) => { topic = v })
  s.querySelector('[data-cancel]').onclick = hideOverlay
  s.querySelector('[data-save]').onclick = async (e) => {
    const text = cleanText(s.querySelector('textarea').value)
    const bad = textProblem(text, BODY_MAX[m.kind])
    if (bad) return showErr(s, errorText(bad))
    e.target.disabled = true
    const res = await api('editBulletinPost', { postId: m.id, body: text, topic: team ? null : topic })
    if (!res?.success) { e.target.disabled = false; return showErr(s, errorText(res?.error)) }
    hideOverlay(); toast('Saved'); load(kind)
  }
}

async function openInterested(m) {
  const team = m.kind === 'team'
  const s = sheet('<h2>Interested agents</h2><div class="blt-loading" role="status">Loading…</div>')
  const res = await api('getBulletinInterest', { postId: m.id })
  if (!s.isConnected) return
  if (!res?.success) { s.innerHTML = `<h2>Interested agents</h2><p class="blt-sub">${esc(errorText(res?.error))}</p>`; return }
  const n = res.agents.length
  const where = (a) => a.status === 'available' ? '<span class="frd-where is-between"><span>No active district</span></span>'
    : `<span class="frd-where${a.here ? '' : ' is-busy'}"><span>${a.restoring ? esc(a.restoring) : 'Restoring a district'}</span></span>`
  // Why a restoring agent can't be approved: under their name, so the name keeps its room.
  const why = (a) => { const r = team ? leaderRowAction(a) : null; return r?.kind === 'unavailable' ? `<span class="frd-why">${esc(r.why)}</span>` : '' }
  const right = (a) => {
    if (team) {
      const r = leaderRowAction(a)
      if (r.kind === 'joined') return `<span class="frd-ok">${rcIcon('check')}On your team</span>`
      if (r.kind === 'invited') return `<span class="frd-ok">${rcIcon('check')}Invited</span>`
      if (r.kind === 'queued') return `<span class="frd-q"><span class="frd-ok">${rcIcon('check')}Joining after restoration</span><button class="blt-undo" type="button" data-cancel="${esc(a.cardKey)}">Cancel approval</button></span>`
      if (r.kind === 'needs_ok') return `<span class="frd-q"><span class="frd-ok is-busy">Waiting for confirmation</span><button class="blt-undo" type="button" data-cancel="${esc(a.cardKey)}">Cancel approval</button></span>`
      if (r.kind === 'queue') return `<button class="rl-act is-accept" type="button" data-queue="${esc(a.cardKey)}"><span>Approve request</span></button>`
      if (r.kind === 'unavailable') return ''
      return `<button class="rl-act is-accept" type="button" data-invite="${esc(a.cardKey)}"><span>Invite</span></button>`
    }
    if (a.outcome === 'invited') return `<span class="frd-ok">${rcIcon('check')}Invite sent</span>`
    if (a.outcome === 'saved') return `<span class="frd-ok is-busy">Invite saved</span>`
    if (a.outcome === 'skipped') return '<span class="frd-ok is-busy">Not sent</span>'
    return a.status === 'available' ? `<span class="frd-ok">${rcIcon('check')}Available</span>` : '<span class="frd-ok is-busy">Currently restoring</span>'
  }
  s.innerHTML = `<h2>Interested agents</h2>
    <p class="blt-sub">${team ? 'Review requests from agents who want to join your team.' : `${n} interested. Only you see this list. When you open your ${esc(m.district?.name || '')} team, they get your invite while seats are free.`}</p>
    <div class="frd-list">${res.agents.map((a) => `<div class="frd-row" data-card="${esc(a.cardKey)}" role="button" tabindex="0" aria-label="Open ${esc(a.codename)}'s Agent Card">${avatar(a)}<span class="frd-mid"><span class="frd-name">${esc(a.codename)}</span>${where(a)}${why(a)}</span>${right(a)}</div>`).join('') || '<p class="blt-empty">No one yet.</p>'}</div>
    <p class="blt-foot-note">${team ? 'Tap a photo to see their Agent Card or add them as a friend. You can accept requests from agents who are currently restoring another district. They’ll automatically join your team after completing their district, if a spot is still available and your quest is open. Approving a request does not reserve a spot.' : '<b>Available</b> agents get the invite straight away. Agents <b>currently restoring</b> get it saved, and Signals tells them when they’re free and a seat is still open. Interest never holds a seat.'}</p>`
  settleAvatars(s)
  for (const b of s.querySelectorAll('[data-invite]')) {
    b.onclick = async () => {
      b.disabled = true
      const r = await api('inviteByCard', { cardKey: b.dataset.invite })
      if (!r?.success) { b.disabled = false; toast(inviteErrText(r?.error)); return }
      b.outerHTML = `<span class="frd-ok">${rcIcon('check')}Invited</span>`
      toast(`Invited ${r.inviteeCodename || ''}`.trim())
    }
  }
  for (const b of s.querySelectorAll('[data-queue]')) {
    b.onclick = async () => {
      b.disabled = true
      const r = await api('approveQueue', { postId: m.id, cardKey: b.dataset.queue })
      if (!r?.success) { b.disabled = false; toast(queueErrText(r?.error)); return }
      openInterested(m)
      toast(r.queue === 'queued' ? 'Request accepted!' : 'Waiting for the agent to confirm.', 4200)
    }
  }
  for (const b of s.querySelectorAll('[data-cancel]')) {
    b.onclick = async () => {
      b.disabled = true
      const r = await api('cancelQueue', { postId: m.id, cardKey: b.dataset.cancel })
      if (!r?.success) { b.disabled = false; toast(errorText(r?.error)); return }
      openInterested(m)
      toast('Approval cancelled.')
    }
  }
}

const QUEUE_ERR = {
  invite_instead: 'They can be invited now. Open the list again.',
  queued_elsewhere: 'They’re already waiting to join another team.',
  mission_closed: 'Your quest isn’t open anymore.',
  not_on_team: 'You’re not on this team anymore.',
  already_member: 'They’re already on your team.',
  not_interested: 'They took back their request.',
}
const queueErrText = (e) => QUEUE_ERR[e] || errorText(e)

/* Someone else's post */
function openNoteMenu(p) {
  const name = p.who?.codename || 'this agent'
  const s = sheet(`<h2>${esc(name)}’s post</h2>
    <div class="blt-menu">
      ${p.who?.cardKey ? `<button type="button" data-card="${esc(p.who.cardKey)}">${rcIcon('userPlus')}View Agent Card</button>` : ''}
      <button type="button" data-m="report">${rcIcon('flag')}Report post</button>
      ${p.who?.cardKey && !p.who.team ? `<button type="button" data-m="block">${rcIcon('lock')}Block ${esc(name)}</button>` : ''}
    </div>
    <p class="blt-foot-note">Blocking hides each other’s posts, replies and cards, and stops invites both ways. They aren’t told.</p>`)
  s.querySelector('[data-m="report"]').onclick = () => openReport('post', p.id)
  s.querySelector('[data-m="block"]')?.addEventListener('click', () => confirmBlock({ codename: name, cardKey: p.who.cardKey }, () => { boards = {}; load(kind) }))
}

function openReport(type, id) {
  const s = sheet(`<h2>Report ${type === 'post' ? 'post' : 'reply'}</h2>
    <p class="blt-sub">Reports are anonymous and reviewed by the HT team.</p>
    <div class="blt-menu">${REASONS.map(([v, l]) => `<button type="button" data-r="${v}">${l}</button>`).join('')}</div>`)
  for (const b of s.querySelectorAll('[data-r]')) {
    b.onclick = async () => {
      for (const o of s.querySelectorAll('[data-r]')) o.disabled = true
      const res = await api('reportBulletin', { type, id, reason: b.dataset.r })
      hideOverlay()
      toast(res?.success ? 'Thanks. The HT team will take a look.' : errorText(res?.error))
    }
  }
}

/* ── Threads ───────────────────────────────────────────────────────────── */
async function openThread(postId, { resolve = false } = {}) {
  const s = sheet('<div class="blt-loading" role="status">Loading…</div>', 'blt-thread')
  const res = await api('getBulletinThread', { postId })
  if (!s.isConnected) return
  if (!res?.success) { s.innerHTML = `<p class="blt-sub">${esc(errorText(res?.error))}</p>`; return }
  if (res.post.mine) markBulletinSeen(res.post.id, res.post.eventSeq)
  paintTabs()
  if (resolve) return openResolve(res)
  paintThread(s, res)
}

function replyHtml(r, post) {
  const helpful = post.helpfulReplyId === r.id
  return `<div class="blt-reply${helpful ? ' is-helpful' : ''}" data-reply="${esc(r.id)}">
    <span ${cardAttrs(r.who)}>${avatar(r.who || {})}</span><div class="blt-rb"><div class="blt-rh"><b>${esc(r.who?.codename || 'Agent')}</b>${r.who?.team ? '<span class="blt-ht">HT team</span>' : r.guide ? `<span class="blt-ht is-guide">${rcIcon('wand')}Guide</span>` : ''}<small>${ago(r.createdAt)}</small>${more('Reply options', 'data-ract')}</div>
    ${helpful ? `<span class="blt-hl">${rcIcon('check')}Helpful answer</span>` : ''}
    ${r.link && /^https:\/\//.test(r.link.url) ? `<a class="blt-link" href="${esc(r.link.url)}" target="_blank" rel="noopener noreferrer nofollow"><span class="blt-lic is-${esc(r.link.platform)}">${rcIcon('listMusic')}</span><span><b>${esc(r.link.name || 'Playlist')}</b><small>${esc({ spotify: 'Spotify', apple: 'Apple Music', ytmusic: 'YouTube Music', youtube: 'YouTube' }[r.link.platform] || '')} playlist</small></span>${rcIcon('arrowRight')}</a>` : ''}
    ${r.body ? `<p>${esc(r.body)}</p>` : ''}</div></div>`
}

function paintThread(s, t) {
  const p = t.post
  const music = p.kind === 'playlist'
  const open = p.status === 'open'
  const limit = p.mine ? 10 : 3
  const canReply = open && t.myReplies < limit
  const tags = `${p.newAgent ? '<span class="blt-tag is-new">New agent</span>' : ''}<span class="blt-tag ${music ? 'is-music' : 'is-ask'}">${esc(p.topicLabel || '')}</span>${p.district ? `<span class="blt-tag">For ${esc(p.district.name)}</span>` : ''}`
  let footer = ''
  if (!open) footer = `<p class="blt-foot-note">${rcIcon('checkCircle')} Resolved. Replies are closed.</p>`
  else if (!canReply) footer = `<p class="blt-foot-note">You’ve replied ${limit} times here.</p>`
  else if (music && !p.mine) {
    footer = `<div class="blt-linkin"><label>Playlist link</label><input type="url" name="link" inputmode="url" autocomplete="off" placeholder="Paste a playlist link">
      <input type="text" name="name" maxlength="${LINK_NAME_MAX}" placeholder="Playlist name (optional)">
      <textarea maxlength="${NOTE_MAX}" placeholder="Add a note (optional)"></textarea>${errBox}
      <div class="blt-actions" style="grid-template-columns:1fr"><button class="btn btn-primary" type="button" data-send>Share a playlist</button></div></div>
      <p class="blt-foot-note">Spotify, Apple Music, YouTube Music and YouTube playlist links only.</p>`
  } else {
    footer = `<div class="blt-compose"><textarea maxlength="${music ? NOTE_MAX : REPLY_MAX}" placeholder="${p.mine ? 'Add more details or say thanks' : 'Write a helpful reply'}"></textarea><button class="rl-act is-ask" type="button" data-send><span>Reply</span></button></div>${errBox}
      <p class="blt-foot-note">${p.mine ? 'You can remove any reply on your own post with ⋯.' : 'Up to 3 replies per question. Keep it kind and helpful.'}</p>`
  }
  const n = t.replies.length
  s.innerHTML = `<div class="blt-thead">${whoHtml(p.who, p.createdAt, false)}${p.mine ? '' : more('Post options', 'data-pact')}</div>
    <div class="blt-tags">${tags}</div>
    <p class="blt-ask is-big">${esc(p.body || '')}</p>
    ${p.mine && open && t.replies.some((r) => !r.mine) ? `<div class="blt-ownbar"><span>${music ? 'Found your playlist?' : 'Got your answer?'}</span><button class="rl-act is-ok" type="button" data-resolve>${rcIcon('checkCircle')}<span>Mark resolved</span></button></div>` : ''}
    <div class="blt-h">${n} ${music ? (n === 1 ? 'playlist shared' : 'playlists shared') : (n === 1 ? 'reply' : 'replies')}</div>
    <div class="blt-replies">${t.replies.map((r) => replyHtml(r, p)).join('')}</div>
    ${footer}`
  settleAvatars(s)
  s.querySelector('[data-resolve]')?.addEventListener('click', () => openResolve(t))
  s.querySelector('[data-pact]')?.addEventListener('click', () => openNoteMenu({ id: p.id, who: p.who }))
  for (const b of s.querySelectorAll('[data-ract]')) {
    const r = t.replies.find((x) => x.id === b.closest('[data-reply]').dataset.reply)
    b.onclick = () => openReplyMenu(r, t)
  }
  const send = s.querySelector('[data-send]')
  if (send) send.onclick = async () => {
    const ta = s.querySelector('textarea')
    const text = cleanText(ta?.value)
    const linkIn = s.querySelector('input[name="link"]')
    let link = null
    let linkName = null
    if (linkIn) {
      if (!parsePlaylistLink(linkIn.value)) return showErr(s, errorText(linkIn.value.trim() ? 'bad_link' : 'link_required'))
      link = linkIn.value.trim()
      linkName = cleanText(s.querySelector('input[name="name"]').value) || null
      const badName = textProblem(linkName || '', LINK_NAME_MAX)
      if (badName) return showErr(s, errorText(badName))
    } else if (!text) return showErr(s, errorText('empty'))
    const bad = textProblem(text, music ? NOTE_MAX : REPLY_MAX)
    if (bad) return showErr(s, errorText(bad))
    send.disabled = true
    const res = await api('replyBulletin', { postId: p.id, body: text, link, linkName })
    if (!res?.success) { send.disabled = false; return showErr(s, errorText(res?.error)) }
    toast(link ? 'Playlist shared. Thank you!' : 'Reply sent')
    refreshThread(s, p.id)
    bumpReplies(p.id)
  }
}

async function refreshThread(s, postId) {
  const res = await api('getBulletinThread', { postId })
  if (res?.success && s.isConnected) {
    if (res.post.mine) markBulletinSeen(res.post.id, res.post.eventSeq)
    paintThread(s, res)
  }
}
function bumpReplies(postId) {
  const p = postById(postId)
  if (p) { p.replyCount += 1; paintBoard() }
}

function openReplyMenu(r, t) {
  const canRemove = r.mine || t.post.mine
  const name = r.who?.codename || 'this agent'
  const s = sheet(`<h2>${r.mine ? 'Your reply' : `${esc(name)}’s reply`}</h2>
    <div class="blt-menu">
      ${canRemove ? `<button type="button" class="is-danger" data-m="remove">${rcIcon('x')}Remove reply</button>` : ''}
      ${!r.mine ? `<button type="button" data-m="report">${rcIcon('flag')}Report reply</button>` : ''}
      ${!r.mine && r.who?.cardKey && !r.who.team ? `<button type="button" data-m="block">${rcIcon('lock')}Block ${esc(name)}</button>` : ''}
    </div>`)
  s.querySelector('[data-m="remove"]')?.addEventListener('click', async (e) => {
    e.target.disabled = true
    const res = await api('removeBulletinReply', { replyId: r.id })
    if (!res?.success) { e.target.disabled = false; toast(errorText(res?.error)); return }
    toast('Reply removed')
    openThread(t.post.id)
    const p = postById(t.post.id)
    if (p) { p.replyCount = Math.max(0, p.replyCount - 1); paintBoard() }
  })
  s.querySelector('[data-m="report"]')?.addEventListener('click', () => openReport('reply', r.id))
  s.querySelector('[data-m="block"]')?.addEventListener('click', () => confirmBlock({ codename: name, cardKey: r.who.cardKey }, () => { boards = {}; load(kind) }))
}

function openResolve(t) {
  const others = t.replies.filter((r) => !r.mine)
  let pick = null
  const music = t.post.kind === 'playlist'
  const s = sheet(`<h2>Mark resolved</h2>
    <p class="blt-sub">Your ${music ? 'request' : 'question'} stays on the board for 3 days marked Resolved, so others can see the answer. No new replies after this.</p>
    ${others.length ? `<div class="blt-h">Which reply helped most? (optional)</div>
    <div class="blt-pick">${others.map((r) => `<button type="button" data-v="${esc(r.id)}"><b>${esc(r.who?.codename || 'Agent')}</b><small>${esc(r.link?.name || r.body || 'Playlist link')}</small></button>`).join('')}</div>` : ''}
    ${errBox}
    <div class="blt-actions"><button class="btn btn-ghost" type="button" data-cancel>Cancel</button><button class="btn btn-primary" type="button" data-go>Mark resolved</button></div>`)
  for (const b of s.querySelectorAll('.blt-pick button')) {
    b.onclick = () => {
      pick = pick === b.dataset.v ? null : b.dataset.v
      for (const o of s.querySelectorAll('.blt-pick button')) o.classList.toggle('is-on', o.dataset.v === pick)
      for (const o of s.querySelectorAll('.blt-pick button')) o.classList.toggle('is-ok', o.dataset.v === pick)
    }
  }
  s.querySelector('[data-cancel]').onclick = hideOverlay
  s.querySelector('[data-go]').onclick = async (e) => {
    e.target.disabled = true
    const res = await api('resolveBulletinPost', { postId: t.post.id, helpfulReplyId: pick })
    if (!res?.success) { e.target.disabled = false; return showErr(s, errorText(res?.error)) }
    hideOverlay(); toast('Marked resolved. Thanks for letting everyone know!'); load(kind)
  }
}
