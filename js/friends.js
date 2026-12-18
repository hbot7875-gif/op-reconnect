// Friends (Phase 2 of Agent Card · Friends · City Bulletin).
//
// The Pack's Friends section, right under the Agent Card, plus the small
// pieces the Agent Card and the bell share. Nothing here polls: the header
// counts and the bell come from the agent's own player row on the game poll
// (state.player.friendSignal); the list itself is one call (getFriends), made
// only when the section scrolls into view, then 30 more at a time. Rows open
// that agent's card through agent-card.js's [data-card] taps. Other agents
// are named by card key only.
import { el, esc, getState, toast, showOverlay, hideOverlay } from './state.js'
import { call } from './api.js'
import { getAgentNo } from './session.js'
import { rcIcon } from './reconnect-icons.js'
import { isFramedArt } from './badge-frames.js'
import { photoOnly, photoOnlyCached } from './badge-photo-only.js'
import { goDistrict, goResources, goBulletin, goRunAmi } from './router.js'
import { wantInviteDrawer } from './invite-intent.js'
import { inviteErrText } from './agent-card.js'
import { openAskFriends, openBackupPassFlow } from './backup-pass.js'

/* ── Shared: actions, errors, the poll's counts ────────────────────────── */

const FRIEND_ERRORS = {
  not_available: 'This agent card isn’t available.',
  not_found: 'This agent card isn’t available.',
  resend_later: 'You can resend a request after 7 days if it was cancelled or declined.',
  too_many_friends: 'You’ve reached 300 friends. Remove someone to add more.',
  their_list_full: 'Their friends list is full.',
  too_many_pending: 'You have 50 requests waiting. Cancel some to send more.',
  too_many_today: 'You’ve sent 20 friend requests today. Try again tomorrow.',
  no_request: 'That request isn’t there any more.',
}
export const friendErrText = (code) => FRIEND_ERRORS[code] || 'Something went wrong. Try again.'

/** request | accept | decline | cancel | remove, by card key. Tells any open
 *  Friends section to refresh. Returns the server's answer.
 *  Sent as `op`, never `action`: call() spreads params over { action }, so a
 *  param named action replaces the route name and the server answers
 *  "Action not found" (every friend button failed that way at release). */
export async function friendAct(cardKey, action) {
  const res = await call('friendAction', { agentNo: getAgentNo(), cardKey, op: action }).catch(() => null)
  if (res?.success) {
    cache = null
    window.dispatchEvent(new CustomEvent('rc:friends-changed', { detail: { cardKey, state: res.state } }))
  }
  return res
}

/** Something outside Friends changed them (a block removes the friendship
 *  and requests server-side): drop the cached lists and refresh an open
 *  section. */
export function forgetFriends() {
  cache = null
  window.dispatchEvent(new CustomEvent('rc:friends-changed', { detail: {} }))
}

const WEEK = 7 * 86400000
export function friendSignal(state) {
  const s = state?.player?.friendSignal || {}
  const acc = (Array.isArray(s.acc) ? s.acc : []).filter((a) => a?.k && Date.now() - Date.parse(a.at) < WEEK)
  // Phase 2: signals friends sent (newest first, current friends only).
  const sig = (Array.isArray(s.sig) ? s.sig : []).filter((x) => x?.i && SIGNAL_COPY[x.k] && Date.now() - Date.parse(x.at) < WEEK)
  return { f: Number(s.f) || 0, r: Number(s.r) || 0, rAt: s.rAt || null, s: Number(s.s) || 0, acc, sig }
}

/* Bell "seen" marks live on this device, like ARMY Connect's. */
const REQ_SEEN = 'rc_friend_req_seen:'
const ACC_SEEN = 'rc_friend_acc_seen:'
const seenAt = (k) => { try { return localStorage.getItem(k + getAgentNo()) } catch { return null } }
const markSeen = (k, at) => { try { if (at) localStorage.setItem(k + getAgentNo(), at) } catch { /* no storage */ } }

/** Friend requests waiting that the bell hasn't shown yet: all of them once
 *  a newer one arrives, otherwise none. */
export function unseenFriendRequests(state) {
  const s = friendSignal(state)
  if (!s.r || !s.rAt) return 0
  const seen = seenAt(REQ_SEEN)
  return !seen || Date.parse(s.rAt) > Date.parse(seen) ? s.r : 0
}
/** Accepted requests (last 7 days) not yet seen: [{ k card key, c codename, at }]. */
export function unseenFriendAccepts(state) {
  const seen = Date.parse(seenAt(ACC_SEEN) || '') || 0
  return friendSignal(state).acc.filter((a) => Date.parse(a.at) > seen)
}
/* ── Phase 2: Friend Signals in the bell ─────────────────────────────────
   Same kind (and, for cheers and congrats, same district) arriving close
   together is one card: "EZZY and 2 friends are cheering you on!". */
const SIG_SEEN = 'rc_friend_sig_seen:'
const SIGNAL_COPY = {
  charge: { one: (n) => `${n} is reminding you to charge your ARMY Bomb! ⚡`, many: (n) => `${n} are reminding you to charge your ARMY Bomb! ⚡` },
  checkin: { one: (n) => `${n} hasn’t seen you around lately and is checking in on you. 💜`, many: (n) => `${n} haven’t seen you around lately and are checking in on you. 💜` },
  cheer: { one: (n) => `${n} is cheering you on! You’ve got this!`, many: (n) => `${n} are cheering you on! You’ve got this!` },
  congrats: { one: (n, d) => `${n} congratulates you on restoring ${d}! 🎉`, many: (n, d) => `${n} congratulate you on restoring ${d}! 🎉` },
  thanks: { one: (n) => `${n} sent you a 💜`, many: (n) => `${n} sent you a 💜` },
  // Phase 3 invites: one card each (never grouped), shown until answered.
  woc: { one: (n) => `${n} is inviting you to a round of War of Cards!` },
  backup: { one: (n, d) => `${n} needs your help with ${d}!` },
}
const INVITE_KINDS = ['woc', 'backup']
/** "EZZY", "EZZY and Mochi", "EZZY and 2 friends". */
const sendersLine = (names) => (names.length <= 1 ? names[0] || 'A friend'
  : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]} and ${names.length - 1} friends`)
/** Unseen signals as bell cards: [{ kind, ids, open (not thanked), names, text, ctx, keys }]. */
export function friendSignalCards(state) {
  const seen = Date.parse(seenAt(SIG_SEEN) || '') || 0
  const groups = new Map()
  for (const s of friendSignal(state).sig) {
    if (INVITE_KINDS.includes(s.k) || Date.parse(s.at) <= seen) continue
    // Charge, check-in and thanks: one card per kind, however many friends
    // sent one (no spam). Cheers / congrats: one card per district.
    const key = s.k === 'cheer' || s.k === 'congrats' ? `${s.k}|${s.x?.d || ''}` : s.k
    const g = groups.get(key) || { kind: s.k, ids: [], open: [], names: [], keys: [], ctx: s.x || null, at: s.at }
    g.ids.push(s.i)
    if (!s.t) g.open.push(s.i)
    if (!g.names.includes(s.c || 'A friend')) { g.names.push(s.c || 'A friend'); g.keys.push(s.ck) }
    groups.set(key, g)
  }
  return [...groups.values()].map((g) => {
    const copy = SIGNAL_COPY[g.kind]
    const who = sendersLine(g.names)
    const text = (g.names.length > 1 ? copy.many : copy.one)(who, g.ctx?.d || 'a district')
    return { ...g, text }
  })
}
/** Cheer context: "RM Gurlie Gallery · 84% · 6h left". */
export function signalContext(card) {
  if (card.kind !== 'cheer' || !card.ctx?.d) return ''
  return [card.ctx.d, card.ctx.p != null ? `${card.ctx.p}%` : null, card.ctx.h ? `${card.ctx.h}h left` : null].filter(Boolean).join(' · ')
}
export function markFriendSignalsSeen(state) {
  const latest = friendSignal(state).sig.filter((s) => !INVITE_KINDS.includes(s.k)).map((s) => s.at).sort().pop()
  markSeen(SIG_SEEN, latest)
}

/* Phase 3: War of Cards invites and Backup Pass asks. Each is its own card
   until it's answered here (Join / Accept / Not now / Decline) or the server
   drops it (room invite older than 30 min; request joined, closed or
   expired). Answered ids are kept on this device; the sender never learns. */
const INV_DONE = 'rc_friend_inv_done:'
function doneIds() { try { return JSON.parse(localStorage.getItem(INV_DONE + getAgentNo()) || '[]') } catch { return [] } }
export function markInviteDone(id) {
  try { localStorage.setItem(INV_DONE + getAgentNo(), JSON.stringify([...doneIds(), id].slice(-40))) } catch { /* no storage */ }
}
/** [{ id, kind, name, cardKey, text, ctx }] newest first. */
export function friendInviteCards(state) {
  const done = new Set(doneIds())
  return friendSignal(state).sig
    .filter((s) => INVITE_KINDS.includes(s.k) && !done.has(s.i) && s.x)
    .filter((s) => s.k !== 'woc' || Date.now() - Date.parse(s.at) < 30 * 60000)
    .map((s) => ({ id: s.i, kind: s.k, name: s.c || 'A friend', cardKey: s.ck, ctx: s.x, text: SIGNAL_COPY[s.k].one(s.c || 'A friend', s.x?.d || 'a goal') }))
}
/** A friend's room invite: open the game screen, which joins with this
 *  code (every normal join check, Bomb included). */
export function joinFriendRoom(code) {
  try { sessionStorage.setItem('rc_runami_join', String(code || '')) } catch { /* no storage */ }
  goRunAmi()
}
/** "Ends Dec 17" / "Ends today" for a Backup Pass card. */
export function endsLine(iso) {
  const t = Date.parse(iso || '')
  if (!Number.isFinite(t)) return ''
  const h = Math.round((t - Date.now()) / 3600000)
  if (h <= 24) return h <= 1 ? 'Ends within the hour' : `Ends in ${h}h`
  return `Ends ${new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
}

/* ── Phase 3: the friend picker (War of Cards room, Backup Pass) ───────── */

/** A sheet listing friends from load(); each ready row has a text button
 *  (Invite / Ask). send(cardKey) returns the server's answer. */
export function openFriendPicker({ eyebrow, title, note, actionLabel, sentLabel, stateLabel = {}, load, send, errText, limitNote = null, extra = null }) {
  const sheet = el('div', 'sheet ac-sheet frd-pick')
  sheet.setAttribute('aria-label', title)
  sheet.innerHTML = `<div class="ac-sheet-body"><div class="eyebrow">${esc(eyebrow)}</div><h3 class="frd-pick-title">${esc(title)}</h3>
    <p class="ac-note">${esc(note)}</p><p class="frd-pick-limit" hidden></p>
    <div class="frd-list frd-pick-list" aria-busy="true"><div class="frd-skel"></div><div class="frd-skel"></div></div>
    <div class="ac-actions${extra ? '' : ' is-one'}"><button class="btn btn-ghost ac-act" type="button" data-close>Done</button>${extra ? `<button class="btn btn-primary ac-act" type="button" data-extra>${esc(extra.label)}</button>` : ''}</div></div>`
  sheet.querySelector('[data-close]').onclick = hideOverlay
  if (extra) sheet.querySelector('[data-extra]').onclick = () => { hideOverlay(); extra.onClick() }
  const list = sheet.querySelector('.frd-pick-list')
  const limit = sheet.querySelector('.frd-pick-limit')
  let left = null
  const paint = (friends) => {
    list.removeAttribute('aria-busy')
    if (limitNote && left != null) { limit.hidden = false; limit.textContent = limitNote(left) }
    if (!friends.length) { list.innerHTML = '<div class="frd-empty"><small>No friends can be asked right now.</small></div>'; return }
    list.innerHTML = friends.map((f) => {
      const ready = f.state === 'ready' && (left == null || left > 0)
      const btn = ready
        ? `<button type="button" class="rl-act is-accept" data-ask="${esc(f.cardKey)}"><span>${esc(actionLabel)}</span></button>`
        : `<span class="frd-pick-state">${f.state === 'sent' || f.state === 'asked' ? `${rcIcon('check')}${esc(sentLabel)}` : esc(stateLabel[f.state] || (f.state === 'ready' ? 'Limit reached' : ''))}</span>`
      return `<div class="frd-row is-static">${avatar(f)}<span class="frd-mid"><span class="frd-name">${esc(f.codename)}</span></span>${btn}</div>`
    }).join('')
    settleAvatars(list)
  }
  let friends = []
  ;(async () => {
    const res = await load().catch(() => null)
    if (!res?.success) { list.removeAttribute('aria-busy'); list.innerHTML = `<div class="frd-empty"><small>${esc(errText(res?.error))}</small></div>`; return }
    friends = res.friends || []
    left = res.asksLeft ?? null
    paint(friends)
  })()
  list.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-ask]')
    if (!b) return
    b.disabled = true
    const res = await send(b.dataset.ask).catch(() => null)
    if (!res?.success) { toast(errText(res?.error)); b.disabled = false; return }
    const f = friends.find((x) => x.cardKey === b.dataset.ask)
    if (f) f.state = actionLabel === 'Ask' ? 'asked' : 'sent'
    if (left != null) left -= 1
    toast(`${actionLabel === 'Ask' ? 'Asked' : 'Invited'} ${res.codename || f?.codename || 'your friend'}`)
    paint(friends)
  })
  showOverlay(sheet)
}

export const INVITE_ERR = {
  no_room: 'Open a room first, then invite friends from inside it.',
  room_full: 'All 4 seats are taken.',
  room_started: 'The round has started. Invite friends between rounds.',
  no_access: 'They can’t play War of Cards yet.',
  no_open_request: 'Your Backup Pass isn’t open any more.',
  request_taken: 'Someone already joined your Backup Pass.',
  friend_busy: 'They’re already helping someone.',
  ask_limit: 'You’ve asked 3 friends for this Backup Pass.',
  asked_this_goal: 'You asked them about this goal in the last 7 days.',
  sent_recently: 'You’ve already invited them. Try again in a few minutes.',
  too_many_today: 'You’ve sent 20 friend signals today. Try again tomorrow.',
  not_available: 'They can’t be invited right now.',
  not_friends: 'You’re not friends any more.',
}
export const inviteErr = (code) => INVITE_ERR[code] || 'Something went wrong. Try again.'
const JOIN_ERR = {
  not_open: 'Another agent is already helping with this one.', expired: 'This Backup Pass has ended.', not_found: 'This Backup Pass isn’t available any more.',
  already_helping_elsewhere: 'You’re already helping another agent.', already_paired_this_goal: 'You’ve already helped them with this goal.',
}
/** 💜 Thanks for a bell card's signals. */
export async function thankFriends(ids) {
  return call('thankFriendSignals', { agentNo: getAgentNo(), ids }).catch(() => null)
}

export function markFriendRequestsSeen(state) { markSeen(REQ_SEEN, friendSignal(state).rAt) }
export function markFriendAcceptsSeen(state) {
  const latest = friendSignal(state).acc.map((a) => a.at).sort().pop()
  markSeen(ACC_SEEN, latest)
}

/** "Purple Ocean", "Purple Ocean and Dynamite", "Purple Ocean and 2 others". */
export function namesLine(names) {
  if (names.length <= 1) return names[0] || ''
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  return `${names[0]} and ${names.length - 1} others`
}

/* ── Pack section ──────────────────────────────────────────────────────── */

const BATCH = 30 // friends per Show more
let cache = null // { at, sig, data, tab } for this page life
let wantTab = null // set by the bell's View requests

/** The bell's View requests: open the Pack on the Requests tab. */
export function openFriendRequests() {
  wantTab = 'requests'
  goResources()
  setTimeout(() => document.querySelector('.frd-sec')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 350)
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
function headCount(s) {
  return `${plural(s.f, 'friend')}${s.r ? ` · ${plural(s.r, 'request')}` : ''}`
}

function ago(at) {
  const ms = Date.now() - Date.parse(at || '')
  if (!Number.isFinite(ms)) return ''
  const h = Math.floor(ms / 3600000)
  if (h < 1) return 'just now'
  if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24)
  return d === 1 ? 'yesterday' : `${d}d ago`
}
const age = (at) => {
  const d = Math.floor((Date.now() - Date.parse(at || '')) / 86400000)
  return Number.isFinite(d) ? (d < 1 ? 'today' : `${d}d`) : ''
}

export function avatar(row) {
  const p = row.photo
  const initial = esc([...(row.codename || '?')][0] || '?').toUpperCase()
  if (!p?.artworkUrl) return `<span class="frd-av" aria-hidden="true">${initial}</span>`
  const frame = isFramedArt(p.artFrame) ? p.artFrame : null
  const src = frame ? (photoOnlyCached(p.artworkUrl, frame) || p.artworkUrl) : p.artworkUrl
  const c = p.crop || {}
  const n = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d)
  const style = frame && src === p.artworkUrl ? '' : ` style="object-position:${n(c.x, 50)}% ${n(c.y, 50)}%;transform:scale(${n(c.zoom, 1)})"`
  return `<span class="frd-av" aria-hidden="true"><img src="${esc(src)}" alt="" loading="lazy"${style}${frame && src === p.artworkUrl ? ` data-frame="${esc(frame)}" data-full="${esc(p.artworkUrl)}" data-crop='${esc(JSON.stringify(c))}'` : ''}></span>`
}
/** Polaroid art: swap in the cut photo once it's ready (as the card does). */
export function settleAvatars(root) {
  for (const img of root.querySelectorAll('.frd-av img[data-frame]')) {
    const frame = img.dataset.frame
    if (!frame) continue
    img.dataset.frame = ''
    photoOnly(img.dataset.full, frame).then((src) => {
      if (!src || !img.isConnected) return
      let c = {}
      try { c = JSON.parse(img.dataset.crop || '{}') } catch { /* default crop */ }
      img.src = src
      img.style.objectPosition = `${c.x ?? 50}% ${c.y ?? 50}%`
      img.style.transform = `scale(${c.zoom ?? 1})`
    })
  }
}

function whereHtml(f) {
  if (f.hidden) return '<span class="frd-where is-private"><span>District hidden</span></span>'
  if (!f.district) return '<span class="frd-where is-between"><span>No active district</span></span>'
  const { pct, endsInHours: h } = f.district
  // "8h left" only inside the last day (the server decides; null otherwise).
  const ends = h ? `<em class="frd-ends">${h}h left</em>` : ''
  // Restoring the district you're restoring: say so instead of its name
  // (you know the name; the shorter line keeps the % and deadline visible).
  const label = f.sameDistrict
    ? `<span class="frd-same" title="${esc(f.district.name)}">${rcIcon('mapPin')}<span>Same district</span></span>`
    : `<span>${esc(f.district.name)}</span>`
  return `<span class="frd-where${f.sameDistrict ? ' is-same' : ''}">${label}${pct != null ? `<b>${pct}%</b>` : ''}${ends}</span>${pct != null ? `<span class="frd-bar"><i style="width:${pct}%"></i></span>` : ''}`
}

/* Friends Phase 1: one quiet line under the district, and small marks by the
   name. Each piece shows only when the server sent it (privacy is decided
   there: Appear Offline, leave, a hidden district, charge not shared). */
const MODE_LABEL = { exam: 'School/Exam', easy: 'Easy', steady: 'Easy+', medium: 'Medium', hard: 'Hard' }
export function streamedText(days) {
  if (days === 0) return 'Streamed today'
  if (days === 1) return 'Streamed yesterday'
  if (days < 14) return `Streamed ${days} days ago`
  return 'Streamed 2+ weeks ago'
}
function metaHtml(f) {
  const bits = []
  if (f.activity?.onBreak) bits.push('<span class="is-break">On a break</span>')
  else if (f.activity) bits.push(`<span>${esc(streamedText(f.activity.days))}</span>`)
  if (f.mode && MODE_LABEL[f.mode]) bits.push(`<span class="frd-mode">${esc(MODE_LABEL[f.mode])}</span>`)
  const charge = f.charge === 'dark' ? `<span class="frd-chg is-dark" aria-label="ARMY Bomb dark">${rcIcon('zap')}Bomb dark</span>`
    : f.charge === 'low' ? `<span class="frd-chg is-low" aria-label="ARMY Bomb charge low">${rcIcon('zap')}Low charge</span>` : ''
  if (!bits.length && !charge) return ''
  return `<span class="frd-meta">${bits.join('')}${charge}</span>`
}
function nameHtml(f) {
  const pin = f.bulletin
    ? `<button type="button" class="frd-pin" data-bp="${esc(f.bulletin.id)}" data-bk="${esc(f.bulletin.kind)}" aria-label="Open ${esc(f.codename)}'s City Bulletin post">${rcIcon('pin')}</button>`
    : ''
  return `<span class="frd-nl"><span class="frd-name">${esc(f.codename)}</span>${pin}</span>`
}

const rowAttrs = (r) => `data-card="${esc(r.cardKey)}" role="button" tabindex="0" aria-label="Open ${esc(r.codename)}'s Agent Card"`
const canInvite = (f) => f.invite === 'ready' || f.invite === 'starts'

/* Phase 2: one contextual signal button per row, after Invite, in the
   server's priority order (Charge, Cheer, Congrats, Check in). A signal
   already sent shows as a quiet tick, so the row doesn't change shape. */
const SIGNAL_BTN = {
  charge: { icon: 'zap', label: (n) => `Remind ${n} to charge`, done: 'Reminder sent' },
  cheer: { icon: 'megaphone', label: (n) => `Cheer ${n} on`, done: 'Cheer sent' },
  congrats: { icon: 'partyPopper', label: (n) => `Congratulate ${n}`, done: 'Congrats sent' },
  checkin: { icon: 'hand', label: (n) => `Check in on ${n}`, done: 'Check-in sent' },
}
export function signalPick(f) {
  const list = (f.signals || []).filter((s) => SIGNAL_BTN[s.kind] && s.state !== 'reminded')
  return list.find((s) => s.state === 'ready') || list[0] || null
}
function signalBtn(f, s) {
  const b = SIGNAL_BTN[s.kind]
  if (s.state !== 'ready') {
    return `<button type="button" class="rl-act frd-sig is-${s.kind} is-sent" disabled aria-label="${esc(b.done)}" title="${esc(b.done)}">${rcIcon(b.icon)}<i class="frd-sig-ok">${rcIcon('check')}</i></button>`
  }
  const label = b.label(f.codename)
  return `<button type="button" class="rl-act frd-sig is-${s.kind}" data-sig="${s.kind}" data-k="${esc(f.cardKey)}" aria-label="${esc(label)}" title="${esc(label)}">${rcIcon(b.icon)}</button>`
}

const SIGNAL_ERRORS = {
  sent_recently: 'You’ve already sent this one. Try again later.',
  reminded_recently: 'A friend already reminded them. Try again later.',
  too_many_today: 'You’ve sent 20 signals today. Try again tomorrow.',
  not_available: 'This isn’t available for them right now.',
  not_friends: 'You’re not friends any more.',
}
const SIGNAL_SENT = { charge: 'Charge reminder sent', cheer: 'Cheer sent', congrats: 'Congrats sent', checkin: 'Check-in sent' }
const SIGNAL_ASK = {
  charge: (n) => `Remind ${n} to charge?`,
  cheer: (n) => `Cheer ${n} on?`,
  congrats: (n) => `Congratulate ${n}?`,
  checkin: (n) => `Check in on ${n}?`,
}
/** The exact line the friend will read (the bell's own wording). */
function previewLine(kind, districtName) {
  const me = getState()?.player?.codename || 'You'
  return SIGNAL_COPY[kind].one(me, districtName || 'their district')
}
export const signalIcon = (kind) => rcIcon(SIGNAL_BTN[kind]?.icon || 'heart')
export const signalLabel = { charge: 'Remind to charge', cheer: 'Cheer on', congrats: 'Congratulate', checkin: 'Check in' }

/** Friend Signals confirm: what is sent and the message they'll see, then
 *  Send. Used by the Friends row and the Agent Card. onDone(result) gets
 *  { ok } or { ok: false, error }; back() reopens what was open before. */
export function confirmSignal({ cardKey, codename, kind, districtName = null }, { back = hideOverlay, onDone = () => {} } = {}) {
  if (!SIGNAL_ASK[kind]) return
  const sheet = el('div', 'sheet ac-sheet frd-sig-sheet')
  sheet.setAttribute('aria-label', SIGNAL_ASK[kind](codename))
  sheet.innerHTML = `<div class="ac-sheet-body"><div class="eyebrow">Friend signal</div>
    <h3 class="frd-sig-title"><span class="frd-sig-ic is-${kind}">${signalIcon(kind)}</span>${esc(SIGNAL_ASK[kind](codename))}</h3>
    <p class="frd-sig-say"><small>${esc(codename)} will see</small>${esc(previewLine(kind, districtName))}</p>
    <div class="ac-actions"><button class="btn btn-ghost ac-act" type="button" data-cancel>Cancel</button><button class="btn btn-primary ac-act" type="button" data-send>Send</button></div></div>`
  sheet.querySelector('[data-cancel]').onclick = () => back()
  const send = sheet.querySelector('[data-send]')
  send.onclick = async () => {
    send.disabled = true
    send.textContent = 'Sending…'
    const res = await call('sendFriendSignal', { agentNo: getAgentNo(), cardKey, kind }).catch(() => null)
    if (res?.success) {
      toast(`${SIGNAL_SENT[kind]} to ${codename}`)
      onDone({ ok: true })
    } else {
      toast(SIGNAL_ERRORS[res?.error] || 'Couldn’t send that. Try again.')
      onDone({ ok: false, error: res?.error || 'signal_failed' })
    }
    back()
  }
  showOverlay(sheet)
}

function friendRow(f) {
  const help = !canInvite(f) && f.help
  const sig = canInvite(f) || help ? null : signalPick(f)
  const act = canInvite(f)
    ? `<button type="button" class="rl-act is-invite" data-inv="${esc(f.cardKey)}" aria-label="Invite ${esc(f.codename)}">${rcIcon('handshake')}<span>Invite</span></button>`
    : help ? `<button type="button" class="rl-act is-help" data-help="${esc(f.cardKey)}" aria-label="Help ${esc(f.codename)} with their Backup Pass">${rcIcon('heart')}<span>Help</span></button>`
    : sig ? signalBtn(f, sig)
    : rcIcon('chevronDown').replace('class="rl-i', 'class="rl-i frd-go')
  return `<div class="frd-row" ${rowAttrs(f)}>${avatar(f)}<span class="frd-mid">${nameHtml(f)}${whereHtml(f)}${metaHtml(f)}</span>${act}</div>`
}
function requestRow(r) {
  return `<div class="frd-row" ${rowAttrs(r)}>${avatar(r)}<span class="frd-mid"><span class="frd-name">${esc(r.codename)}</span><span class="frd-where"><span>Sent ${esc(ago(r.at))}</span></span></span>
    <span class="frd-pair"><button type="button" class="rl-act is-accept" data-accept="${esc(r.cardKey)}"><span>Accept</span></button><button type="button" class="rl-act is-x" data-decline="${esc(r.cardKey)}" aria-label="Decline ${esc(r.codename)}'s request">${rcIcon('x')}</button></span></div>`
}
function sentRow(r) {
  return `<div class="frd-row" ${rowAttrs(r)}>${avatar(r)}<span class="frd-mid"><span class="frd-name">${esc(r.codename)}</span><span class="frd-where is-between"><span>Pending · ${esc(age(r.at))}</span></span></span>
    <button type="button" class="rl-act is-quiet" data-cancel="${esc(r.cardKey)}"><span>Cancel</span></button></div>`
}

/* ── Shortcuts: War of Cards + Backup Pass, right under the quest strip ──
   Both only start the existing flows (room create, pass open, friend
   picker); every check, limit and privacy rule stays on the server. */
const SHORTCUTS = `<div class="frd-shorts">
  <button type="button" class="frd-short is-woc" data-short="woc">${rcIcon('gamepad')}<b>War of Cards</b><small>Play with friends</small></button>
  <button type="button" class="frd-short is-backup" data-short="backup">${rcIcon('ticket')}<b>Backup Pass</b><small>Ask friends for help</small></button></div>`

function infoSheet(eyebrow, title, text, action = null) {
  const sheet = el('div', 'sheet ac-sheet frd-pick')
  sheet.innerHTML = `<div class="ac-sheet-body"><div class="eyebrow">${esc(eyebrow)}</div><h3 class="frd-pick-title">${esc(title)}</h3>
    <p class="ac-note">${esc(text)}</p><div class="ac-actions${action ? '' : ' is-one'}"><button class="btn btn-ghost ac-act" type="button" data-close>${action ? 'Not now' : 'OK'}</button>${action ? `<button class="btn btn-primary ac-act" type="button" data-go>${esc(action.label)}</button>` : ''}</div></div>`
  sheet.querySelector('[data-close]').onclick = hideOverlay
  if (action) sheet.querySelector('[data-go]').onclick = (e) => action.onClick(e.currentTarget)
  showOverlay(sheet)
}
const wocErr = async (code) => (await import('./run-ami-cards.js')).errorText(code) || inviteErr(code)

/** War of Cards: reuse the room you're seated in, or create one (the
 *  normal create, Bomb and access checks), then pick friends to invite. */
async function wocShortcut() {
  const st = getState()
  if (!st?.runAmiTester && !st?.album?.complete) {
    infoSheet('War of Cards', 'Play with friends', await wocErr('not_invited'))
    return
  }
  const pick = (preloaded) => openFriendPicker({
    eyebrow: 'War of Cards', title: 'Invite friends to your room',
    note: 'Friends who can play War of Cards. They get an invite with your room’s code.',
    actionLabel: 'Invite', sentLabel: 'Invited',
    load: () => (preloaded ? Promise.resolve(preloaded) : call('wocInviteFriends', { agentNo: getAgentNo() })),
    send: (cardKey) => call('wocInviteFriend', { agentNo: getAgentNo(), cardKey }),
    errText: inviteErr,
    extra: { label: 'Open room', onClick: () => goRunAmi() },
  })
  const res = await call('wocInviteFriends', { agentNo: getAgentNo() }).catch(() => null)
  if (res?.success) return pick(res)
  if (res?.error !== 'no_room') { toast(inviteErr(res?.error)); return }
  infoSheet('War of Cards', 'Create a room?', 'You’ll take the first seat, then pick friends to invite. Your ARMY Bomb needs to be active to play.', {
    label: 'Create room',
    onClick: async (btn) => {
      btn.disabled = true
      btn.textContent = 'Creating…'
      const made = await call('runAmiCreateRoom', { agentNo: getAgentNo() }).catch(() => null)
      if (!made?.success) { hideOverlay(); toast(await wocErr(made?.error)); return }
      hideOverlay()
      pick(null)
    },
  })
}

/** Backup Pass: an open request with no helper yet is reused (ask more
 *  friends); one a helper joined shows its status; otherwise an unused pass
 *  opens the normal pick-a-goal flow, which asks friends right after. */
async function backupShortcut() {
  const st = getState()
  if (st?.backupMine) return openBackupPassFlow(null)
  const res = await call('backupAskFriends', { agentNo: getAgentNo() }).catch(() => null)
  if (res?.success) return openAskFriends(res)
  if (res?.error === 'request_taken') return openBackupPassFlow(null)
  if (res && res.error !== 'no_open_request') { toast(inviteErr(res.error)); return }
  const item = (st?.items || []).find((x) => x.itemId === 'backup-pass' && !x.usedAt)
  if (item) return openBackupPassFlow(item)
  infoSheet('Backup Pass', 'No Backup Pass right now', 'Backup Passes sometimes land in your Pack when a district is restored. Open one on an unfinished goal and your friends can help with it.')
}

/** Help on a friend's row: their open Backup Pass (goal, what's left,
 *  deadline), then the normal join (first agent to join helps). */
async function openFriendHelp(f, gone) {
  const res = await call('friendBackupDetail', { agentNo: getAgentNo(), cardKey: f.cardKey }).catch(() => null)
  if (!res?.success) { toast(inviteErr(res?.error)); if (res?.error === 'request_taken') gone(); return }
  const x = res.request
  const sheet = el('div', 'sheet ac-sheet frd-pick')
  sheet.innerHTML = `<div class="ac-sheet-body"><div class="eyebrow">Backup Pass</div><h3 class="frd-pick-title">Help ${esc(f.codename)}?</h3>
    <dl class="frd-ask"><div><dt>District</dt><dd>${esc(x.d || '')}</dd></div>
      <div><dt>${x.k === 'album' ? 'Album' : 'Track'}</dt><dd>${esc(x.g || '')}</dd></div>
      <div><dt>Still to go</dt><dd>${esc(String(x.r))} ${x.k === 'album' ? `album pass${x.r === 1 ? '' : 'es'}` : `stream${x.r === 1 ? '' : 's'}`}</dd></div>
      <div><dt>Deadline</dt><dd>${esc(endsLine(x.e))}</dd></div></dl>
    <p class="ac-note">Your streams of this goal count with theirs. The first agent to join helps.</p>
    <div class="ac-actions"><button class="btn btn-ghost ac-act" type="button" data-close>Not now</button><button class="btn btn-primary ac-act" type="button" data-join>Help</button></div></div>`
  sheet.querySelector('[data-close]').onclick = hideOverlay
  const join = sheet.querySelector('[data-join]')
  join.onclick = async () => {
    join.disabled = true
    join.textContent = 'Joining…'
    const r = await call('joinBackupRequest', { agentNo: getAgentNo(), requestId: x.rq }).catch(() => null)
    hideOverlay()
    if (r?.success) { toast(`You’re helping ${f.codename}`); gone(); return }
    toast(JOIN_ERR[r?.error] || 'Couldn’t join that. Try again.')
    if (r?.error === 'not_open' || r?.error === 'not_found' || r?.error === 'expired') gone()
  }
  showOverlay(sheet)
}

/** The section element for renderResources. Header now; list when seen. */
export function friendsSection(state) {
  const sec = el('section', 'frd-sec')
  sec.setAttribute('aria-label', 'Friends')
  const sig = friendSignal(state)
  const sigKey = `${sig.f}|${sig.r}|${sig.s}`
  const head = `<div class="frd-head"><span class="ps-title">${rcIcon('users')}Friends</span><span class="ps-count">${esc(headCount(sig))}</span></div>`
  if (!sig.f && !sig.r && !sig.s) {
    sec.innerHTML = `${head}<div class="frd-empty"><b>Find friends to restore with</b><small>Open an agent's card and tap <b>Add Friend</b>. Once they accept, you can easily find them and invite them to quests.</small></div>`
    return sec
  }
  let tab = wantTab || cache?.tab || (sig.r && !sig.f ? 'requests' : 'friends')
  wantTab = null
  let data = cache && cache.sig === sigKey && Date.now() - cache.at < 5 * 60000 ? cache.data : null
  const counts = () => ({
    friends: data ? data.total : sig.f,
    requests: data ? data.received.length : sig.r,
    sent: data ? data.sent.length : sig.s,
  })

  const paint = () => {
    const c = counts()
    const t = (k, label) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${tab === k}">${label}<i class="${k === 'requests' && c.requests ? 'is-new' : ''}">${c[k]}</i></button>`
    let body
    if (!data) body = '<div class="frd-list" aria-busy="true"><div class="frd-skel"></div><div class="frd-skel"></div><div class="frd-skel"></div></div>'
    else if (data.error) body = `<div class="frd-empty"><b>Couldn’t load your friends</b><small><button type="button" class="rl-link" data-retry>Try again</button></small></div>`
    else if (tab === 'requests') {
      body = data.received.length ? `<div class="frd-list">${data.received.map(requestRow).join('')}</div>`
        : '<div class="frd-empty"><small>No friend requests right now.</small></div>'
    } else if (tab === 'sent') {
      body = `${data.sent.length ? `<div class="frd-list">${data.sent.map(sentRow).join('')}</div>` : '<div class="frd-empty"><small>No pending requests.</small></div>'}
        <p class="frd-limit">You can resend a request after 7 days if it was cancelled or declined.</p>`
    } else if (!data.friends.length) {
      body = `<div class="frd-empty"><b>Find friends to restore with</b><small>Open an agent's card and tap <b>Add Friend</b>. Once they accept, you can easily find them and invite them to quests.</small></div>`
    } else {
      const q = data.quest
      const joinable = data.friends.filter(canInvite).length
      const strip = q && joinable
        ? `<div class="frd-quest"><div><b>Your ${esc(q.districtName || '')} quest${q.spots ? ` · ${plural(q.spots, 'spot')} open` : ''}</b><small>${plural(joinable, 'friend')} can join now</small></div><button type="button" class="rl-act is-accept" data-invite-friends>${rcIcon('userPlus')}<span>Invite friends</span></button></div>`
        : ''
      const more = pendingKeys().length ? `<button type="button" class="frd-more" data-more>Show more</button>` : ''
      body = `${strip}${SHORTCUTS}<div class="frd-list">${data.friends.map(friendRow).join('')}${more}</div>`
    }
    sec.innerHTML = `${head}<div class="frd-tabs" role="tablist" aria-label="Friends lists">${t('friends', 'Friends')}${t('requests', 'Requests')}${t('sent', 'Sent')}</div>${body}`
    settleAvatars(sec)
  }

  const save = () => { cache = { at: Date.now(), sig: sigKey, data, tab } }
  const load = async () => {
    const res = await call('getFriends', { agentNo: getAgentNo() }).catch(() => null)
    data = res?.success ? { ...res, friends: res.friends || [], received: res.received || [], sent: res.sent || [] } : { error: true }
    if (!data.error) save()
    if (sec.isConnected) paint()
  }
  // Later batches by card key, in the order the section opened with (the
  // server's `order`): friends who open the app meanwhile don't move.
  const pendingKeys = () => {
    const have = new Set(data.friends.map((f) => f.cardKey))
    return (data.order || []).filter((k) => !have.has(k))
  }
  const loadMore = async (btn) => {
    const keys = pendingKeys().slice(0, BATCH)
    if (!keys.length) return
    btn.disabled = true
    btn.textContent = 'Loading…'
    const res = await call('getFriends', { agentNo: getAgentNo(), keys }).catch(() => null)
    if (!res?.success) { btn.disabled = false; btn.textContent = 'Show more'; toast('Couldn’t load more friends. Try again.'); return }
    const have = new Set(data.friends.map((f) => f.cardKey))
    data.friends = data.friends.concat((res.friends || []).filter((f) => !have.has(f.cardKey)))
    // Anyone no longer a friend (removed meanwhile) just drops out of the order.
    const back = new Set((res.friends || []).map((f) => f.cardKey))
    data.order = (data.order || []).filter((k) => !keys.includes(k) || back.has(k))
    save()
    paint()
  }

  // Buttons inside a row act; the row itself opens the card (agent-card.js).
  sec.addEventListener('click', async (e) => {
    const b = e.target.closest('button')
    if (!b || !sec.contains(b)) return
    if (b.dataset.tab) { tab = b.dataset.tab; if (data) save(); paint(); return }
    if (b.hasAttribute('data-retry')) { data = null; paint(); load(); return }
    if (b.hasAttribute('data-more')) return loadMore(b)
    // The pin by a name opens that friend's Bulletin post (team posts open
    // their board, as the bell does).
    if (b.dataset.bp) { goBulletin(null, b.dataset.bk || null, b.dataset.bk === 'team' ? null : b.dataset.bp); return }
    if (b.dataset.sig) {
      const kind = b.dataset.sig
      const f = data?.friends?.find((x) => x.cardKey === b.dataset.k)
      if (!f) return
      // Icon-only button: say what will be sent before sending it.
      const pick = (f.signals || []).find((s) => s.kind === kind)
      confirmSignal({ cardKey: f.cardKey, codename: f.codename, kind, districtName: pick?.d || null }, {
        onDone: (r) => {
          // Sent, or already sent / not right now: show the row as the server sees it.
          if (!r.ok && !['sent_recently', 'reminded_recently', 'not_available'].includes(r.error)) return
          f.signals = (f.signals || []).map((s) => (s.kind === kind ? { ...s, state: r.error === 'not_available' ? 'gone' : 'sent' } : s)).filter((s) => s.state !== 'gone')
          save()
          if (sec.isConnected) paint()
        },
      })
      return
    }
    if (b.dataset.short === 'woc') return wocShortcut()
    if (b.dataset.short === 'backup') return backupShortcut()
    if (b.dataset.help) {
      const f = data?.friends?.find((x) => x.cardKey === b.dataset.help)
      if (!f) return
      return openFriendHelp(f, () => { f.help = false; save(); if (sec.isConnected) paint() })
    }
    if (b.hasAttribute('data-invite-friends')) {
      const d = getState()?.activeDistrict
      if (!d?.id) return
      wantInviteDrawer(d.id)
      goDistrict(d.wardId, d.id)
      return
    }
    const key = b.dataset.inv || b.dataset.accept || b.dataset.decline || b.dataset.cancel
    if (!key) return
    b.disabled = true
    if (b.dataset.inv) {
      const res = await call('inviteByCard', { agentNo: getAgentNo(), cardKey: key }).catch(() => null)
      if (!res?.success) { toast(inviteErrText(res?.error)); b.disabled = false; return }
      toast(`Invited ${res.inviteeCodename || ''}`.trim())
      b.innerHTML = `${rcIcon('check')}<span>Invited</span>`
      return
    }
    const action = b.dataset.accept ? 'accept' : b.dataset.decline ? 'decline' : 'cancel'
    const res = await friendAct(key, action)
    if (!res?.success) { toast(friendErrText(res?.error)); b.disabled = false; return }
    if (action === 'accept') toast('You’re now friends')
    // friendAct cleared the cache; reload this section's lists in place.
    data = null
    paint()
    load()
  })

  paint()
  if (data) return sec
  // Load only once the section is actually on screen.
  const io = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver((entries) => {
      if (!entries.some((x) => x.isIntersecting)) return
      io.disconnect()
      load()
    }, { rootMargin: '120px' })
    : null
  if (io) requestAnimationFrame(() => (sec.isConnected ? io.observe(sec) : load()))
  else load()
  return sec
}

// A friend action elsewhere (the Agent Card) refreshes an open section.
if (typeof window !== 'undefined' && !window.__friendsChanged) {
  window.__friendsChanged = true
  window.addEventListener('rc:friends-changed', () => {
    const old = document.querySelector('.frd-sec')
    if (!old) return
    const fresh = friendsSection(getState())
    old.replaceWith(fresh)
  })
}
