// LOVE IS BLIND? — the live debate room (Debate tab, Phase 2).
//
// One group chat per round with both sides in it. Messages arrive in near
// real time: the database rings a Realtime "doorbell" (rc_lib_ping, topic
// handed out by getLibEvent) after every change, and this room fetches only
// what's new (getLibChat after=<last id>). If the socket is down it polls
// instead, and every reconnect / tab return refetches, so a dropped
// connection never loses messages. Everything shown is escaped text.
import { esc, toast } from './state.js'
import { libCall, serverNow, team as teamOf, at } from './love-is-blind-data.js'
import { subscribeChannel, realtimeAvailable } from './run-ami-realtime.js'
import { splitDuration, REACTIONS, LIB_TEAMS, normWord, isWordForm } from '../supabase/functions/op-reconnect/lib/love-is-blind-rules.js'
import { CHAT_MAX, CHAT_ERRORS } from '../supabase/functions/op-reconnect/lib/battle-text-filter.js'

const REASONS = [['harassment', 'Harassing someone'], ['hate', 'Hate or slurs'], ['sexual', 'Sexual content'], ['personal_info', 'Personal info'], ['spam', 'Spam'], ['other', 'Something else']]
const GROUP_MS = 120_000
const POLL_LIVE_MS = 20_000
const POLL_DOWN_MS = 4_000
const MIN_FETCH_GAP_MS = 5_000

const ERRORS = {
  ...CHAT_ERRORS,
  room_closed: 'This round is closed.',
  room_paused: 'The room is paused by the HT team for a moment.',
  repeat: 'You just sent that.',
  team_required: 'Pick a side first.',
  debate_off: 'The debate room isn’t open yet.',
}

/** "♡ can't say HONESTLY · 🙈 can't say OBVIOUSLY" once a round opens. */
export function wordChips(words, myTeam) {
  if (!words) return ''
  const one = (t) => `<span class="lib-word lib-word--${t.id}${myTeam === t.id ? ' is-mine' : ''}"><small>${myTeam === t.id ? 'You can’t say' : `${t.mark} can’t say`}</small><b>${words[t.id] ? esc(words[t.id]) : '—'}</b></span>`
  return `<div class="lib-words" aria-label="Forbidden words">${one(LIB_TEAMS[0])}${one(LIB_TEAMS[1])}</div>`
}

/** The message text with the forbidden word marked (escaped piece by piece,
 *  so the mark never lands inside an HTML entity). */
function bodyHtml(body, word) {
  const w = word ? normWord(word) : ''
  if (!w) return esc(body)
  const out = []
  const re = /[\p{L}\p{N}]+/gu
  let last = 0
  for (const m of String(body).matchAll(re)) {
    const t = normWord(m[0].normalize('NFKD').replace(/\p{M}+/gu, ''))
    if (isWordForm(t, w)) {
      out.push(esc(body.slice(last, m.index)), `<mark class="lib-msg-word">${esc(m[0])}</mark>`)
      last = m.index + m[0].length
    }
  }
  out.push(esc(body.slice(last)))
  return out.join('')
}

const clock = (ms) => { const d = splitDuration(ms); return `${d.h ? `${d.h}:` : ''}${String(d.m).padStart(d.h ? 2 : 1, '0')}:${String(d.s).padStart(2, '0')}` }
const hhmm = (iso) => { try { return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) } catch { return '' } }

/** Mount the room into `host`. `view` is the getLibEvent result. */
/** `fill`: the room fills a full-screen container (screen-lib-debate.js) that
 *  sizes itself to the keyboard, so the room only compacts its header. */
export function mountDebateRoom(host, view, { round: startRound, fill = false } = {}) {
  const room = view.debate?.room
  let round = startRound || view.debate.rounds.find((r) => r.status === 'live')?.n || [...view.debate.rounds].reverse().find((r) => r.status === 'closed')?.n || 1
  let state = null // last feed meta
  let messages = []
  let lastId = 0
  let replyTo = null
  let unread = 0
  let fetching = false
  let lastFetch = 0
  let queued = false
  let poll = null
  let ticker = null
  let waitUntil = 0
  let destroyed = false
  let mineCounts = false
  let menuFor = null // message id whose React / Reply / Report menu is open
  let pendingPaint = false
  const qShut = new Set() // rounds whose question the agent folded away
  // Archived event: the rounds are a record. One read, no doorbell, no polling.
  const archived = !!view.archived
  const sub = !archived && room?.topic && realtimeAvailable() ? subscribeChannel(`lib:${room.topic}`, () => refresh()) : null

  host.innerHTML = `
    <div class="lib-room" aria-label="Debate room">
      <nav class="lib-rtabs" role="tablist" aria-label="Rounds">${view.debate.rounds.map((r) => `
        <button type="button" role="tab" data-r="${r.n}" aria-selected="${r.n === round}"${r.status === 'upcoming' ? ' disabled' : ''}>Round ${r.n}${r.status === 'live' ? ' <i class="lib-dot"></i>' : ''}</button>`).join('')}</nav>
      <header class="lib-qcard" aria-live="polite"></header>
      <div class="lib-race"></div>
      <ol class="lib-feed" role="log" aria-live="polite" aria-relevant="additions" tabindex="0"></ol>
      <button type="button" class="lib-newpill" hidden></button>
      ${archived ? '<p class="lib-archived-note">Archived · read only</p>' : ''}
      <form class="lib-compose" autocomplete="off"${archived ? ' hidden' : ''}>
        <div class="lib-replying" hidden></div>
        <div class="lib-compose-row">
          <textarea name="body" rows="1" maxlength="${CHAT_MAX}" enterkeyhint="send" placeholder="Make your case…" aria-label="Your message"></textarea>
          <button type="submit" class="lib-send" aria-label="Send">↑</button>
        </div>
        <p class="lib-compose-note" role="status"></p>
      </form>
    </div>`
  const $ = (s) => host.querySelector(s)
  const feed = $('.lib-feed')
  const form = $('.lib-compose')
  const input = form.querySelector('textarea')
  const note = $('.lib-compose-note')
  const pill = $('.lib-newpill')

  const atBottom = () => feed.scrollHeight - feed.scrollTop - feed.clientHeight < 40
  const toBottom = () => { feed.scrollTop = feed.scrollHeight; unread = 0; pill.hidden = true }

  function msgHtml(m, prev) {
    const t = teamOf(m.team)
    const grouped = prev && prev.team === m.team && prev.codename === m.codename && Date.parse(m.at) - Date.parse(prev.at) < GROUP_MS && !m.replyTo
    const initial = esc([...String(m.codename || 'A')][0]?.toUpperCase() || 'A')
    const ava = m.avatar ? `<img src="${esc(m.avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : initial
    return `<li class="lib-msg lib-msg--${t.id}${m.mine ? ' is-mine' : ''}${grouped ? ' is-grouped' : ''}${m.splash ? ' is-splash' : ''}" data-id="${m.id}">
      ${grouped ? '<span class="lib-msg-ava is-blank" aria-hidden="true"></span>' : `<span class="lib-msg-ava" aria-hidden="true">${ava}</span>`}
      <div class="lib-msg-main">
        ${grouped ? '' : `<p class="lib-msg-meta"><b>${esc(m.mine ? 'You' : m.codename)}</b><span class="lib-msg-team" title="${esc(t.label)}" aria-label="Team ${esc(t.label)}">${t.mark}</span><time datetime="${esc(m.at)}">${esc(hhmm(m.at))}</time></p>`}
        ${m.replyTo ? `<p class="lib-msg-quote lib-msg-quote--${esc(m.replyTo.team)}"><b>${esc(m.replyTo.codename)}</b> ${m.replyTo.body ? esc(m.replyTo.body) : '<i>message removed</i>'}</p>` : ''}
        <p class="lib-msg-body">${m.splash ? bodyHtml(m.body, state?.words?.[m.team]) : esc(m.body)}</p>
        ${m.splash ? `<span class="lib-msg-splash">SPLASH! 💦 ${m.penalty ? `−1 ${t.mark}` : 'no points left to lose'}</span>` : ''}
        ${m.mine && m.counts ? '<span class="lib-msg-counts">✓ your argument counts</span>' : ''}
      </div>
      <div class="lib-msg-tools">${REACTIONS.filter((e) => m.reactions?.[e]).map((e) => `<button type="button" class="lib-react${(m.myReactions || []).includes(e) ? ' is-mine' : ''}" data-react="${e}" data-mid="${m.id}" aria-label="${e} ${m.reactions[e]}">${e} ${m.reactions[e]}</button>`).join('')}<button type="button" class="lib-msg-more" aria-label="React, reply or report" data-more="${m.id}">${state?.status === 'live' ? '+ 😂' : '⋯'}</button></div>
    </li>`
  }

  function paintFeed({ keepPosition = false } = {}) {
    // Never redraw under an open React / Reply / Report menu: a tap landing
    // during the redraw would be lost. The update waits until it closes.
    if (menuFor && messages.some((m) => m.id === menuFor)) { pendingPaint = true; return }
    pendingPaint = false
    const stick = atBottom()
    const open = state?.status === 'live'
    const start = `<li class="lib-announce"><b>Round ${round} · fight!</b><small>${open ? 'Defend your side. Be funny, not mean.' : 'How it went down'}</small></li>`
    const end = state?.status === 'closed' ? `<li class="lib-announce is-end"><b>Time’s up!</b><small>Round ${round} is closed · read only</small></li>` : ''
    feed.innerHTML = start + (messages.length
      ? messages.map((m, i) => msgHtml(m, messages[i - 1])).join('')
      : `<li class="lib-feed-empty">${open ? 'Silence?! Somebody say something.' : 'Nobody said a word this round.'}</li>`) + end
    menuFor = null
    if (stick || !keepPosition) toBottom()
  }

  function paintHeader() {
    const r = view.debate.rounds.find((x) => x.n === round)
    const live = state?.status === 'live' && !state?.paused
    const left = state ? Date.parse(state.closesAt) - serverNow() : 0
    $('.lib-qcard').classList.toggle('is-final', live && left < 60_000)
    host.querySelector('.lib-room').classList.toggle('has-words', !!state?.words)
    $('.lib-qcard').innerHTML = `
      <div class="lib-row-sb"><span class="lib-eyebrow">Round ${round} · ${esc(at(state?.opensAt || r?.opensAt || view.config.releaseAt).ist)}</span>
        ${live ? `<span class="lib-chip lib-chip--live"><i class="lib-dot"></i>Live · <span data-room-left>${clock(left)}</span></span>` : state?.paused ? '<span class="lib-chip">Paused for a sec</span>' : '<span class="lib-chip">Closed · read only</span>'}</div>
      ${state?.question ? `<div class="lib-qwrap${qShut.has(round) ? ' is-shut' : ''}"><p class="lib-q" id="lib-q-${round}">“${esc(state.question)}”</p><button type="button" class="lib-q-toggle" data-q-toggle aria-controls="lib-q-${round}" aria-expanded="${!qShut.has(round)}">${qShut.has(round) ? 'Show question' : 'Hide question'}</button></div>` : ''}
      ${wordChips(state?.words, state?.team)}
      ${state?.words ? `<p class="lib-words-note">Say your side’s word and it’s SPLASH: −1 team debate point (max ${state.penaltyMax || 3} per agent per round). Never your XP.</p>` : ''}`
    const p = r?.participants
    const pen = state?.penalties || r?.penalties || {}
    $('.lib-race').innerHTML = p ? `
      <span class="lib-race-t lib-race-t--love">♡ <b>${p.love}</b>/${r.members.love} arguing · ${Math.round((r.rates?.love || 0) * 100)}%${pen.love ? ` <em class="lib-pen">💦 −${pen.love}</em>` : ''}</span>
      <span class="lib-race-t lib-race-t--people">${LIB_TEAMS[1].mark} <b>${p.people}</b>/${r.members.people} · ${Math.round((r.rates?.people || 0) * 100)}%${pen.people ? ` <em class="lib-pen">💦 −${pen.people}</em>` : ''}</span>
      ${r.winner ? `<span class="lib-race-w">${r.winner === 'tie' ? 'Tie · 5 / 5' : `${teamOf(r.winner).icon} wins this round · +10`}</span>` : ''}` : ''
  }

  function paintComposer() {
    const live = state?.status === 'live'
    const muted = state?.mutedUntil && Date.parse(state.mutedUntil) > serverNow()
    const wait = Math.ceil((waitUntil - Date.now()) / 1000)
    const off = !live || state?.paused || muted || !state?.team
    form.hidden = !live
    input.disabled = off
    form.querySelector('.lib-send').disabled = off || wait > 0 || !input.value.trim()
    note.textContent = !state?.team ? 'Pick a side to join the debate.'
      : muted ? `You’re muted until ${hhmm(state.mutedUntil)}.`
        : state?.paused ? 'The room is paused for a moment.'
          : wait > 0 ? `Slow mode · ${wait}s`
            : mineCounts ? '✓ Your argument counts. Keep the chaos going.'
              : `${CHAT_MAX - [...input.value].length} characters left`
    const re = $('.lib-replying')
    re.hidden = !replyTo
    if (replyTo) re.innerHTML = `<span>Replying to <b>${esc(replyTo.codename)}</b>: ${esc(String(replyTo.body).slice(0, 60))}</span><button type="button" aria-label="Cancel reply">×</button>`
  }

  let splashTimer = null
  /** The big SPLASH! 💦 moment: brief, ignores taps, honours reduced motion. */
  function splash(m) {
    const t = LIB_TEAMS.find((x) => x.id === m.team) || LIB_TEAMS[0]
    host.querySelector('.lib-splash')?.remove()
    const node = document.createElement('div')
    node.className = `lib-splash lib-splash--${t.id}`
    node.setAttribute('aria-hidden', 'true')
    node.innerHTML = `<b>SPLASH! 💦</b><small>${m.mine ? 'You said it' : `${esc(m.codename || 'Someone')} said it`} · ${m.penalty ? `−1 ${t.mark}` : 'no points left to lose'}</small>`
    host.querySelector('.lib-room').appendChild(node)
    clearTimeout(splashTimer)
    splashTimer = setTimeout(() => node.remove(), 1000)
  }

  async function load(reset = false) {
    if (destroyed) return
    if (reset) { messages = []; lastId = 0; mineCounts = false }
    const r = await libCall('getLibChat', { round, after: lastId || undefined })
    if (destroyed) return
    if (!r?.success) { if (reset) feed.innerHTML = `<li class="lib-feed-empty">${esc(ERRORS[r?.error] || 'Couldn’t load the room. Retrying…')}</li>`; return }
    state = r
    const hidden = new Set(r.hidden || [])
    const before = messages.length
    const fresh = (r.messages || []).filter((m) => !messages.some((x) => x.id === m.id))
    const stick = atBottom()
    messages = [...messages.filter((m) => !hidden.has(m.id)), ...fresh].sort((a, b) => a.id - b.id)
    let reactChanged = false
    for (const [id, counts] of Object.entries(r.reactions || {})) {
      const m = messages.find((x) => x.id === Number(id))
      if (m && JSON.stringify(m.reactions || {}) !== JSON.stringify(counts)) { m.reactions = counts; reactChanged = true }
    }
    if (messages.length) lastId = Math.max(lastId, messages[messages.length - 1].id)
    if (messages.some((m) => m.mine && m.counts)) mineCounts = true
    const splashed = !reset && fresh.filter((m) => m.splash).at(-1)
    if (splashed) splash(splashed)
    const others = fresh.filter((m) => !m.mine).length
    if (!reset && !stick && others) { unread += others; pill.textContent = `${unread} new ↓`; pill.hidden = false }
    if (reset || fresh.length || reactChanged || messages.length !== before + fresh.length) paintFeed({ keepPosition: !reset && !stick })
    paintHeader()
    paintComposer()
  }

  /** Doorbell / poll: fetch what's new, at most every MIN_FETCH_GAP_MS. */
  async function refresh() {
    if (fetching) { queued = true; return }
    const gap = Date.now() - lastFetch
    if (gap < MIN_FETCH_GAP_MS) { if (!queued) { queued = true; setTimeout(() => { queued = false; refresh() }, MIN_FETCH_GAP_MS - gap) } return }
    fetching = true
    lastFetch = Date.now()
    try { await load(false) } finally {
      fetching = false
      if (queued) { queued = false; setTimeout(refresh, MIN_FETCH_GAP_MS) }
    }
  }

  function schedulePoll() {
    clearTimeout(poll)
    if (destroyed) return
    if (archived) return
    const liveRoom = state?.status === 'live'
    poll = setTimeout(async () => { if (!document.hidden) await refresh(); schedulePoll() }, liveRoom ? (sub?.isLive() ? POLL_LIVE_MS : POLL_DOWN_MS) : 60_000)
  }

  async function send(e) {
    e?.preventDefault()
    const body = input.value.trim()
    if (!body || Date.now() < waitUntil) return
    const btn = form.querySelector('.lib-send')
    btn.disabled = true
    const r = await libCall('sendLibChat', { round, body, replyTo: replyTo?.id })
    if (r?.success) {
      input.value = ''
      input.style.height = ''
      replyTo = null
      waitUntil = Date.now() + 4000
      // Full-screen room on a shorter phone: once you've argued, fold the
      // question to one line so the chat gets the room ("Show question" opens it).
      if (fill && window.innerHeight < 760 && !qShut.has(round)) { qShut.add(round); paintHeader() }
      // A splash needs no notification: the quick overlay and the −1 tag
      // on the message say it.
      if (!r.splash && r.counts && !mineCounts) { mineCounts = true; toast('✓ That counts for your side this round') }
      await load(false)
      toBottom()
    } else {
      if (r?.wait) waitUntil = Date.now() + r.wait * 1000
      const msg = r?.error === 'chat_text' ? ERRORS[r.reason] || ERRORS.blocked : r?.error === 'slow_down' ? `Slow down a little (${r.wait || 4}s).` : r?.error === 'muted' ? 'You’re muted for now.' : ERRORS[r?.error] || 'Couldn’t send. Check your connection.'
      toast(msg, 4200)
      if (['room_closed', 'room_paused', 'muted'].includes(r?.error)) load(false)
    }
    paintComposer()
  }

  function closeMenu() {
    host.querySelector('.lib-msg-menu')?.remove()
    menuFor = null
    if (pendingPaint) paintFeed({ keepPosition: true })
  }

  function openMore(id, { keepFocus = false } = {}) {
    const m = messages.find((x) => x.id === Number(id))
    if (!m) return
    const li = feed.querySelector(`[data-id="${m.id}"]`)
    host.querySelector('.lib-msg-menu')?.remove()
    menuFor = m.id
    const menu = document.createElement('div')
    menu.className = 'lib-msg-menu'
    menu.setAttribute('role', 'menu')
    const canAct = state?.status === 'live' && state?.team
    menu.innerHTML = `${canAct ? `<div class="lib-msg-menu-reacts">${REACTIONS.map((e) => `<button type="button" data-react="${e}" data-mid="${m.id}" aria-label="React ${e}">${e}</button>`).join('')}</div>` : ''}
      ${canAct ? '<button type="button" role="menuitem" data-a="reply">Reply</button>' : ''}
      ${m.mine ? '' : `<details><summary role="menuitem">Report</summary>${REASONS.map(([k, l]) => `<button type="button" data-report="${k}">${l}</button>`).join('')}</details>`}
      <button type="button" data-a="close">Cancel</button>`
    li.appendChild(menu)
    if (!keepFocus) menu.querySelector('button')?.focus()
    menu.onclick = async (e) => {
      const b = e.target.closest('button')
      if (!b) return
      if (b.dataset.react) { closeMenu(); react(m.id, b.dataset.react); return }
      if (b.dataset.a === 'reply') { replyTo = m; paintComposer(); input.focus() }
      if (b.dataset.report) {
        const r = await libCall('reportLibChat', { messageId: m.id, reason: b.dataset.report })
        toast(r?.success ? 'Reported. Thanks, the HT team will look.' : 'Couldn’t report. Try again.')
        if (r?.hidden) load(false)
      }
      closeMenu()
    }
  }

  /** Toggle a reaction: shown at once, then confirmed by the server. */
  async function react(id, emoji) {
    const m = messages.find((x) => x.id === Number(id))
    if (!m || state?.status !== 'live' || !state?.team) return
    const mineNow = (m.myReactions || []).includes(emoji)
    const before = { reactions: { ...(m.reactions || {}) }, myReactions: [...(m.myReactions || [])] }
    m.reactions = { ...(m.reactions || {}), [emoji]: Math.max(0, (m.reactions?.[emoji] || 0) + (mineNow ? -1 : 1)) }
    if (!m.reactions[emoji]) delete m.reactions[emoji]
    m.myReactions = mineNow ? m.myReactions.filter((e) => e !== emoji) : [...(m.myReactions || []), emoji]
    paintFeed({ keepPosition: true })
    feed.querySelector(`[data-mid="${m.id}"][data-react="${emoji}"]`)?.classList.add('is-pop')
    const r = await libCall('reactLibChat', { round, messageId: m.id, emoji })
    if (!r?.success) { Object.assign(m, before); paintFeed({ keepPosition: true }); toast(r?.error === 'slow_down' ? 'Easy on the reactions 😅' : 'Couldn’t react. Try again.') }
  }

  // ── Wiring ─────────────────────────────────────────────────────────
  // Fold the question away after reading it (the clock and words stay).
  $('.lib-qcard').onclick = (e) => {
    if (!e.target.closest('[data-q-toggle]')) return
    if (qShut.has(round)) qShut.delete(round); else qShut.add(round)
    const stick = atBottom()
    paintHeader()
    if (stick) toBottom()
  }
  $('.lib-rtabs').onclick = (e) => {
    const b = e.target.closest('[data-r]')
    if (!b || b.disabled || Number(b.dataset.r) === round) return
    round = Number(b.dataset.r)
    for (const x of host.querySelectorAll('[data-r]')) x.setAttribute('aria-selected', String(Number(x.dataset.r) === round))
    replyTo = null
    feed.innerHTML = '<li class="lib-fx-i is-skel"></li><li class="lib-fx-i is-skel"></li>'
    load(true).then(schedulePoll)
  }
  feed.onclick = (e) => {
    const rb = e.target.closest('.lib-msg-tools [data-react]')
    if (rb) { react(rb.dataset.mid, rb.dataset.react); return }
    const b = e.target.closest('[data-more]')
    if (b) openMore(b.dataset.more)
  }
  feed.onscroll = () => { if (atBottom()) { unread = 0; pill.hidden = true } }
  pill.onclick = toBottom
  form.onsubmit = send
  input.oninput = () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 120)}px`; paintComposer() }
  input.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }
  form.querySelector('.lib-replying').onclick = (e) => { if (e.target.closest('button')) { replyTo = null; paintComposer() } }
  const onVisible = () => { if (!document.hidden) refresh() }

  // Phone keyboard: when it opens, the visible part of the page shrinks
  // (visualViewport) but the page itself doesn't. Fit the whole room into
  // what's visible — question on top, newest messages, the box at the
  // bottom — instead of letting the keyboard cover the box.
  const vv = window.visualViewport
  let kbFrame = 0
  function fitKeyboard() {
    cancelAnimationFrame(kbFrame)
    kbFrame = requestAnimationFrame(() => {
      if (destroyed || !vv) return
      const open = document.activeElement === input && window.innerHeight - vv.height > 120
      host.classList.toggle('is-kb', open)
      if (fill) { if (atBottom() || open) toBottom(); return }
      if (!open) { feed.style.height = ''; return }
      const roomEl = host.querySelector('.lib-room')
      const other = roomEl.offsetHeight - feed.offsetHeight // question + box + borders
      feed.style.height = `${Math.max(120, Math.floor(vv.height - other - 2))}px`
      const box = host.querySelector('.lib-room').getBoundingClientRect()
      window.scrollBy(0, box.bottom - (vv.offsetTop + vv.height))
      if (atBottom()) toBottom()
    })
  }
  vv?.addEventListener('resize', fitKeyboard)
  vv?.addEventListener('scroll', fitKeyboard)
  input.addEventListener('focus', () => { setTimeout(fitKeyboard, 60); setTimeout(fitKeyboard, 350) })
  input.addEventListener('blur', () => setTimeout(fitKeyboard, 120))
  document.addEventListener('visibilitychange', onVisible)
  window.addEventListener('online', onVisible)
  ticker = setInterval(() => {
    const node = host.querySelector('[data-room-left]')
    if (state?.status === 'live') {
      const left = Date.parse(state.closesAt) - serverNow()
      if (node) node.textContent = clock(left)
      if (left <= 0) load(false)
    }
    if (waitUntil && Date.now() < waitUntil + 1000) paintComposer()
  }, 1000)

  load(true).then(() => {
    schedulePoll()
    // Bring the room into view (the question at the top, the box at the bottom).
    if (state?.status === 'live' && !fill) host.scrollIntoView({ block: 'start', behavior: 'smooth' })
  })

  return {
    destroy() {
      destroyed = true
      clearTimeout(poll); clearInterval(ticker)
      sub?.close()
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onVisible)
      vv?.removeEventListener('resize', fitKeyboard)
      vv?.removeEventListener('scroll', fitKeyboard)
      cancelAnimationFrame(kbFrame)
    },
  }
}
