// IS LOVE BLIND? — your side's private group chat (Streaming Battle → Team →
// Chat). "Love Is FR Blind" and "People Are Blind in Love" each have their
// own room; the server decides which one from your pass, so this file never
// names a team in a request.
//
// Same behaviour and look as the debate room (love-is-blind-debate.js):
// the Realtime doorbell for your side only (topic from getLibEvent.teamChat),
// fetches only what's new, polls if the socket is down, replies, reactions,
// reports, slow mode, mute. Plus the admin's pinned message and a "new" line
// at the first message you hadn't read. Everything shown is escaped text.
import { esc, toast } from './state.js'
import { libCall, serverNow, team as teamOf } from './love-is-blind-data.js'
import { subscribeChannel, realtimeAvailable } from './run-ami-realtime.js'
import { TEAM_REACTIONS } from '../supabase/functions/op-reconnect/lib/love-is-blind-rules.js'
import { bodyHtml, textHtml, mentionMatches } from './lib-team-chat-text.js'
import { CHAT_MAX, CHAT_ERRORS } from '../supabase/functions/op-reconnect/lib/battle-text-filter.js'

const REASONS = [['harassment', 'Harassing someone'], ['hate', 'Hate or slurs'], ['sexual', 'Sexual content'], ['personal_info', 'Personal info'], ['spam', 'Spam'], ['other', 'Something else']]
const GROUP_MS = 120_000
const POLL_LIVE_MS = 20_000
const POLL_DOWN_MS = 8_000
const POLL_CLOSED_MS = 60_000
const MIN_FETCH_GAP_MS = 1_200

const ERRORS = {
  ...CHAT_ERRORS,
  room_closed: 'The team chat is read-only now.',
  room_paused: 'Team chats are paused by the HT team for a moment.',
  repeat: 'You just sent that.',
  team_required: 'Get your Event Pass to join your team chat.',
  event_off: 'The event isn’t on right now.',
  // Team GCs allow @mentions picked from the list; typed handles still don't go.
  link: 'Only Spotify and Apple Music links (up to 2) can be shared here. To mention someone, type @ and pick a teammate.',
}
const hhmm = (iso) => { try { return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) } catch { return '' } }

/** Mount the room into `host`. `view` is the getLibEvent result.
 *  onRead(): called once the newest messages are on screen (clears the badge). */
export function mountTeamChat(host, view, { onRead, members = null, focusId = null } = {}) {
  const myTeam = teamOf(view.me?.team)
  let state = null
  let messages = []
  let lastId = 0
  let readBefore = null // first fetch's marker: where the "new" line goes
  let replyTo = null
  let unread = 0
  let fetching = false
  let lastFetch = 0
  let queued = false
  let poll = null
  let ticker = null
  let waitUntil = 0
  let destroyed = false
  let menuFor = null
  let pendingPaint = false
  let picks = [] // { key, label } chosen from the @ list
  let roster = null
  let mq = null // the open @ query { start, q }
  let focus = focusId ? Number(focusId) : null
  const topic = view.teamChat?.topic
  // Archived event: the chat is a record. One read, no doorbell, no polling.
  const archived = !!view.archived
  const sub = !archived && topic && realtimeAvailable() ? subscribeChannel(`lib:${topic}`, () => refresh()) : null

  host.innerHTML = `
    <div class="th-chathead th-chathead--${esc(myTeam.id)}"><b>${esc(myTeam.mark)} ${esc(myTeam.short)}</b><span>Team chat · only your side can read this</span></div>
    <div class="lib-room th-room" aria-label="${esc(myTeam.short)} team chat">
      <div class="th-pin" hidden></div>
      <ol class="lib-feed th-feed" role="log" aria-live="polite" aria-relevant="additions" tabindex="0"></ol>
      <button type="button" class="lib-newpill" hidden></button>
      ${archived ? '<p class="lib-archived-note">Archived · read only</p>' : ''}
      <form class="lib-compose" autocomplete="off"${archived ? ' hidden' : ''}>
        <div class="lib-replying" hidden></div>
        <ul class="th-mpick" role="listbox" aria-label="Mention a teammate" hidden></ul>
        <div class="lib-compose-row">
          <textarea name="body" rows="1" maxlength="${CHAT_MAX}" enterkeyhint="send" placeholder="Message your side…" aria-label="Message your team"></textarea>
          <button type="submit" class="lib-send" aria-label="Send">↑</button>
        </div>
        <p class="lib-compose-note" role="status"></p>
      </form>
    </div>`
  const $ = (s) => host.querySelector(s)
  const feed = $('.th-feed')
  const form = $('.lib-compose')
  const input = form.querySelector('textarea')
  const note = $('.lib-compose-note')
  const pill = $('.lib-newpill')
  const pinBox = $('.th-pin')

  const atBottom = () => feed.scrollHeight - feed.scrollTop - feed.clientHeight < 40
  const toBottom = () => { feed.scrollTop = feed.scrollHeight; unread = 0; pill.hidden = true }

  function msgHtml(m, prev) {
    const grouped = prev && prev.codename === m.codename && Date.parse(m.at) - Date.parse(prev.at) < GROUP_MS && !m.replyTo
    const initial = esc([...String(m.codename || 'A')][0]?.toUpperCase() || 'A')
    const ava = m.avatar ? `<img src="${esc(m.avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : initial
    return `<li class="lib-msg lib-msg--${esc(myTeam.id)}${m.mine ? ' is-mine' : ''}${grouped ? ' is-grouped' : ''}" data-id="${m.id}">
      ${grouped ? '<span class="lib-msg-ava is-blank" aria-hidden="true"></span>' : `<span class="lib-msg-ava" aria-hidden="true">${ava}</span>`}
      <div class="lib-msg-main">
        ${grouped ? '' : `<p class="lib-msg-meta"><b>${esc(m.mine ? 'You' : m.codename)}</b><time datetime="${esc(m.at)}">${esc(hhmm(m.at))}</time></p>`}
        ${m.replyTo ? `<p class="lib-msg-quote lib-msg-quote--${esc(myTeam.id)}"><b>${esc(m.replyTo.codename)}</b> ${m.replyTo.body ? esc(m.replyTo.body) : '<i>message removed</i>'}</p>` : ''}
        <p class="lib-msg-body">${bodyHtml(m)}</p>
      </div>
      <div class="lib-msg-tools th-qrow">${quickReacts(m)}<button type="button" class="th-qmore" aria-label="Reply or report" data-more="${m.id}">⋯</button></div>
    </li>`
  }

  const canAct = () => !!state?.open && !state?.paused

  /** The five quick reactions in one quiet row: a count only once someone
   *  reacted, yours highlighted. Read-only rooms show only those given. */
  function quickReacts(m) {
    const act = canAct()
    const mineSet = new Set(m.myReactions || [])
    const counts = m.reactions || {}
    const shown = TEAM_REACTIONS.filter((e) => act || counts[e])
    const extra = Object.keys(counts).filter((e) => !TEAM_REACTIONS.includes(e) && counts[e]) // reactions from the earlier set
    return shown.map((e) => {
      const n = counts[e] || 0
      const mine = mineSet.has(e)
      return `<button type="button" class="th-qr${mine ? ' is-mine' : ''}${n ? ' has-n' : ''}" data-react="${e}" data-mid="${m.id}" aria-pressed="${mine}" aria-label="${n ? `${e} ${n}` : `React ${e}`}"${act ? '' : ' disabled'}>${e}${n ? `<small>${n}</small>` : ''}</button>`
    }).join('') + extra.map((e) => `<span class="th-qr has-n is-old" aria-label="${e} ${counts[e]}">${e}<small>${counts[e]}</small></span>`).join('')
  }

  function paintFeed({ keepPosition = false } = {}) {
    if (menuFor && messages.some((m) => m.id === menuFor)) { pendingPaint = true; return }
    pendingPaint = false
    const stick = atBottom()
    const start = `<li class="lib-announce"><b>Team room</b><small>Plan, cheer, nudge. Be kind · Spotify / Apple Music links only · type @ to mention a teammate.</small></li>`
    const end = state && !state.open ? '<li class="lib-announce is-end"><b>That’s a wrap!</b><small>The team chat is read-only now</small></li>' : ''
    const firstNew = readBefore != null ? messages.find((m) => m.id > readBefore && !m.mine)?.id : null
    const newCount = firstNew ? messages.filter((m) => m.id >= firstNew && !m.mine).length : 0
    feed.innerHTML = start + (messages.length
      ? messages.map((m, i) => `${m.id === firstNew ? `<li class="th-unread-line" data-new><span>${newCount} new</span></li>` : ''}${msgHtml(m, messages[i - 1])}`).join('')
      : `<li class="lib-feed-empty">${state?.open === false ? 'Nobody said a word.' : 'Say hi to your side ♡'}</li>`) + end
    menuFor = null
    if (!keepPosition) {
      const line = feed.querySelector('[data-new]')
      if (line && feed.scrollHeight > feed.clientHeight) feed.scrollTop = Math.max(0, line.getBoundingClientRect().top - feed.getBoundingClientRect().top + feed.scrollTop - 60)
      else toBottom()
    } else if (stick) toBottom()
  }

  // Admin pins (newest first): one compact line. Tap the text to open it in
  // full, the counter to see the next pin, Jump to go to the chat message.
  let pinAt = 0
  let pinOpen = false
  function paintPin() {
    const pins = Array.isArray(state?.pins) ? state.pins : state?.pin ? [state.pin] : []
    pinBox.hidden = !pins.length
    if (!pins.length) { pinBox.innerHTML = ''; return }
    if (pinAt >= pins.length) pinAt = 0
    const p = pins[pinAt]
    const sig = `${pins.length}|${pinAt}|${pinOpen}|${p.id}|${p.body}`
    if (pinBox.dataset.sig === sig) return
    pinBox.dataset.sig = sig
    pinBox.classList.toggle('is-open', pinOpen)
    pinBox.innerHTML = `<span class="th-pin-ic" aria-hidden="true">📌</span>
      <div class="th-pin-main" role="button" tabindex="0" aria-expanded="${pinOpen}" aria-label="Pinned message${pins.length > 1 ? ` ${pinAt + 1} of ${pins.length}` : ''}">
        <span class="th-pin-k">${p.by ? `Pinned · ${esc(p.by)}` : 'From the HT team'}</span>
        <p>${textHtml(p.body)}</p>
      </div>
      ${pins.length > 1 ? `<button type="button" class="th-pin-n" data-pnext aria-label="Next pinned message">${pinAt + 1}/${pins.length}</button>` : ''}
      ${p.messageId ? `<button type="button" class="th-pin-jump" data-pjump="${Number(p.messageId)}">Jump</button>` : ''}`
  }
  pinBox.onclick = (e) => {
    if (e.target.closest('a')) return // a playlist link opens as it is
    const j = e.target.closest('[data-pjump]')
    if (j) { pinOpen = false; paintPin(); jumpTo(j.dataset.pjump); return }
    if (e.target.closest('[data-pnext]')) { pinAt += 1; pinOpen = false; paintPin(); return }
    if (e.target.closest('.th-pin-main')) { pinOpen = !pinOpen; paintPin() }
  }
  pinBox.onkeydown = (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('.th-pin-main')) { e.preventDefault(); pinOpen = !pinOpen; paintPin() } }

  function paintComposer() {
    const muted = state?.mutedUntil && Date.parse(state.mutedUntil) > serverNow()
    const wait = Math.ceil((waitUntil - Date.now()) / 1000)
    const off = !state?.open || state?.paused || muted
    form.hidden = !!state && !state.open
    input.disabled = off
    form.querySelector('.lib-send').disabled = off || wait > 0 || !input.value.trim()
    note.textContent = muted ? `You’re muted until ${hhmm(state.mutedUntil)}.`
      : state?.paused ? 'Team chats are paused for a moment.'
        : wait > 0 ? `Slow mode · ${wait}s`
          : `${CHAT_MAX - [...input.value].length} characters left`
    const re = $('.lib-replying')
    re.hidden = !replyTo
    if (replyTo) re.innerHTML = `<span>Replying to <b>${esc(replyTo.codename)}</b>: ${esc(String(replyTo.body).slice(0, 60))}</span><button type="button" aria-label="Cancel reply">×</button>`
  }

  async function load(reset = false) {
    if (destroyed) return
    if (reset) { messages = []; lastId = 0 }
    const r = await libCall('getLibTeamChat', { after: lastId || undefined })
    if (destroyed) return
    if (!r?.success) { if (reset) feed.innerHTML = `<li class="lib-feed-empty">${esc(ERRORS[r?.error] || 'Couldn’t load the team chat. Retrying…')}</li>`; return }
    state = r
    if (readBefore == null) readBefore = Number(r.readBefore) || 0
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
    const others = fresh.filter((m) => !m.mine).length
    if (!reset && !stick && others) { unread += others; pill.textContent = `${unread} new ↓`; pill.hidden = false }
    if (reset || fresh.length || reactChanged || messages.length !== before + fresh.length) paintFeed({ keepPosition: !reset })
    paintPin()
    paintComposer()
    if (focus && reset) jumpTo(focus)
    onRead?.()
  }

  // From the bell: the message you were mentioned in, centred and flashed.
  function jumpTo(id) {
    focus = null
    const li = feed.querySelector(`.lib-msg[data-id="${Number(id)}"]`)
    if (!li) { toast('That message isn’t in the chat any more.'); return }
    feed.scrollTop = Math.max(0, li.offsetTop - feed.clientHeight / 2 + li.offsetHeight / 2)
    li.classList.add('is-flash')
    setTimeout(() => li.classList.remove('is-flash'), 2400)
  }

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
    const ms = state?.open ? (sub?.isLive() ? POLL_LIVE_MS : POLL_DOWN_MS) : POLL_CLOSED_MS
    poll = setTimeout(async () => { if (!document.hidden) await refresh(); schedulePoll() }, ms)
  }

  async function send(e) {
    e?.preventDefault()
    const body = input.value.trim()
    if (!body || Date.now() < waitUntil) return
    const btn = form.querySelector('.lib-send')
    btn.disabled = true
    const used = picks.filter((p, i) => body.includes(p.label) && picks.findIndex((q) => q.key === p.key) === i)
    const r = await libCall('sendLibTeamChat', { body, replyTo: replyTo?.id, ...(used.length ? { mentions: used } : {}) })
    if (r?.success) {
      picks = []
      closePicker()
      input.value = ''
      input.style.height = ''
      replyTo = null
      waitUntil = Date.now() + 4000
      readBefore = Infinity // your own message: everything above it is read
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

  function openMore(id) {
    const m = messages.find((x) => x.id === Number(id))
    if (!m) return
    const li = feed.querySelector(`[data-id="${m.id}"]`)
    host.querySelector('.lib-msg-menu')?.remove()
    menuFor = m.id
    const menu = document.createElement('div')
    menu.className = 'lib-msg-menu'
    menu.setAttribute('role', 'menu')
    const act = canAct()
    menu.innerHTML = `${act ? '<button type="button" role="menuitem" data-a="reply">Reply</button>' : ''}
      ${m.mine ? '' : `<details><summary role="menuitem">Report</summary>${REASONS.map(([k, l]) => `<button type="button" data-report="${k}">${l}</button>`).join('')}</details>`}
      <button type="button" data-a="close">Cancel</button>`
    li.appendChild(menu)
    menu.querySelector('button')?.focus()
    menu.onclick = async (e) => {
      const b = e.target.closest('button')
      if (!b) return
      if (b.dataset.react) { closeMenu(); react(m.id, b.dataset.react); return }
      if (b.dataset.a === 'reply') { replyTo = m; paintComposer(); input.focus() }
      if (b.dataset.report) {
        const r = await libCall('reportLibTeamChat', { messageId: m.id, reason: b.dataset.report })
        toast(r?.success ? 'Reported. Thanks, the HT team will look.' : 'Couldn’t report. Try again.')
        if (r?.hidden) load(false)
      }
      closeMenu()
    }
  }

  async function react(id, emoji) {
    const m = messages.find((x) => x.id === Number(id))
    if (!m || !canAct()) return
    const mineNow = (m.myReactions || []).includes(emoji)
    const before = { reactions: { ...(m.reactions || {}) }, myReactions: [...(m.myReactions || [])] }
    m.reactions = { ...(m.reactions || {}), [emoji]: Math.max(0, (m.reactions?.[emoji] || 0) + (mineNow ? -1 : 1)) }
    if (!m.reactions[emoji]) delete m.reactions[emoji]
    m.myReactions = mineNow ? m.myReactions.filter((e) => e !== emoji) : [...(m.myReactions || []), emoji]
    paintFeed({ keepPosition: true })
    feed.querySelector(`[data-mid="${m.id}"][data-react="${emoji}"]`)?.classList.add('is-pop')
    const r = await libCall('reactLibTeamChat', { messageId: m.id, emoji })
    if (!r?.success) { Object.assign(m, before); paintFeed({ keepPosition: true }); toast(r?.error === 'slow_down' ? 'Easy on the reactions 😅' : 'Couldn’t react. Try again.') }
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
  input.oninput = () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 120)}px`; paintComposer(); checkMention() }
  input.onkeydown = (e) => {
    if (!picker.hidden && (e.key === 'Enter' || e.key === 'Tab')) { const first = picker.querySelector('[data-mk]'); if (first) { e.preventDefault(); pick(first.dataset.mk); return } }
    if (!picker.hidden && e.key === 'Escape') { e.preventDefault(); closePicker(); return }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() }
  }
  input.addEventListener('click', checkMention)

  // ── @mentions: a compact list of your own side (Team Members data) ──
  const picker = form.querySelector('.th-mpick')
  function closePicker() { mq = null; picker.hidden = true; picker.innerHTML = '' }
  async function checkMention() {
    if (!members || input.disabled) return closePicker()
    const c = input.selectionStart ?? input.value.length
    const m = /(^|\s)@([^\s@]{0,24})$/.exec(input.value.slice(0, c))
    if (!m) return closePicker()
    mq = { start: c - m[2].length - 1, q: m[2] }
    if (!roster) { picker.hidden = false; picker.innerHTML = '<li class="th-mpick-empty">Loading teammates…</li>'; roster = await members().catch(() => []) || []; if (destroyed || !mq) return }
    const list = mentionMatches(roster, mq.q)
    picker.hidden = false
    picker.innerHTML = list.length ? list.map((t) => {
      const ini = esc([...String(t.codename || 'A')][0]?.toUpperCase() || 'A')
      const handle = t.instagram ? `@${t.instagram}` : t.x ? `@${t.x} · X` : ''
      return `<li><button type="button" role="option" data-mk="${esc(t.key)}"><span class="th-mpick-ava">${t.avatar ? `<img src="${esc(t.avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ini}</span><b>${esc(t.codename)}</b>${handle ? `<small>${esc(handle)}</small>` : ''}</button></li>`
    }).join('') : '<li class="th-mpick-empty">No teammate by that name</li>'
  }
  function pick(key) {
    const t = (roster || []).find((x) => x.key === key)
    if (!t || !mq) return closePicker()
    const label = `@${t.codename}`
    const v = input.value
    const end = mq.start + 1 + mq.q.length
    input.value = `${v.slice(0, mq.start)}${label} ${v.slice(end)}`
    const caret = mq.start + label.length + 1
    input.setSelectionRange(caret, caret)
    if (!picks.some((p) => p.key === t.key)) picks.push({ key: t.key, label })
    closePicker()
    input.focus()
    paintComposer()
  }
  picker.onmousedown = (e) => e.preventDefault() // keep the keyboard up
  picker.onclick = (e) => { const b = e.target.closest('[data-mk]'); if (b) pick(b.dataset.mk) }
  form.querySelector('.lib-replying').onclick = (e) => { if (e.target.closest('button')) { replyTo = null; paintComposer() } }
  const onVisible = () => { if (!document.hidden) refresh() }

  // Phone keyboard: keep the box above it (same approach as the debate room).
  const vv = window.visualViewport
  let kbFrame = 0
  function fitKeyboard() {
    cancelAnimationFrame(kbFrame)
    kbFrame = requestAnimationFrame(() => {
      if (destroyed || !vv) return
      const open = document.activeElement === input && window.innerHeight - vv.height > 120
      host.classList.toggle('is-kb', open)
      if (!open) { feed.style.height = ''; return }
      const roomEl = host.querySelector('.th-room')
      const other = roomEl.offsetHeight - feed.offsetHeight
      feed.style.height = `${Math.max(120, Math.floor(vv.height - other - 2))}px`
      const box = roomEl.getBoundingClientRect()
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
    if (state?.open && Date.parse(state.closesAt) <= serverNow()) load(false)
    if (waitUntil && Date.now() < waitUntil + 1000) paintComposer()
  }, 1000)

  load(true).then(schedulePoll)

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
