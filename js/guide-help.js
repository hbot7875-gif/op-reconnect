// HT Guide help in the game: Ask an HT Guide, the offer on the bell, the
// Home Base status card and the private chat. Server: lib/guide-help.ts.
//
// Reads: only when something is opened. The one repeating read is in an OPEN
// and VISIBLE chat ("anything after message N?", 20 s easing to 60 s, then
// stopping after 10 quiet minutes). Closing the chat, hiding the tab or
// leaving the app stops it at once; nothing runs in the background.
import { call } from './api.js'
import { el, esc, getState, hideOverlay, setState, showOverlay, toast } from './state.js'
import { getAgentNo } from './session.js'
import { rcIcon } from './reconnect-icons.js'
import { BEGINNER_QA, GUIDES, guideById, guideSrc } from './visual-guides-rules.js'
import {
  HELP_NOTE_MAX, HELP_TEXT_MAX, HELP_TOPIC, HELP_TOPIC_SHORT, REPORT_REASONS, chatRefreshMs, helpError,
} from '../supabase/functions/op-reconnect/lib/guide-help-rules.js'

const api = (route, params = {}) => call(route, { agentNo: getAgentNo(), ...params }).catch(() => null)
const initial = (name) => esc((name || 'A').trim().charAt(0).toUpperCase())
const ms = (v) => { const n = Date.parse(v || ''); return Number.isFinite(n) ? n : 0 }
const H = 3600_000
export function timeLeft(iso, now = Date.now()) {
  const left = ms(iso) - now
  if (left <= 0) return null
  return left >= 48 * H ? `${Math.round(left / (24 * H))} days` : left >= H ? `${Math.round(left / H)} h` : `${Math.max(1, Math.round(left / 60_000))} min`
}
const agoText = (iso, now = Date.now()) => {
  const a = now - ms(iso)
  return a < 60_000 ? 'just now' : a < H ? `${Math.floor(a / 60_000)} min ago` : a < 48 * H ? `${Math.floor(a / H)} h ago` : `${Math.floor(a / (24 * H))} days ago`
}

/** Put the server's fresh signal into the state we have (no reload). */
export function applySignal(signal) {
  const s = getState()
  if (!s?.player) return
  s.player.guideHelp = signal || null
  setState(s)
}

/* ── what's new (the bell) ─────────────────────────────────────────────── */

// Chats read since the last state load: that load may still say "unread".
const readAt = new Map()
export function helpBellItems(state) {
  const g = state?.player?.guideHelp
  return {
    offer: g?.h?.s === 'offered' && ms(g.h.e) > Date.now() ? g.h : null,
    chats: (g?.m || []).filter((m) => ms(m.e) > Date.now() && ms(m.at) > (readAt.get(m.i) || 0)),
  }
}
export const helpBellCount = (state) => { const b = helpBellItems(state); return (b.offer ? 1 : 0) + b.chats.length }

export const chatLine = (m) => (m.n ? `${m.n} new message${m.n === 1 ? '' : 's'}` : m.r === 'g' ? 'You can chat now.' : 'Here to help you with Home Base.')

/** Bell blocks: the offer with Accept / Not now, and one line per chat. */
export function helpBellBlocks(state) {
  const { offer, chats } = helpBellItems(state)
  const out = []
  if (offer) {
    const block = el('div', 'bd-block gh-offer', `<div class="gh-who"><span class="gh-av" aria-hidden="true">${initial(offer.c)}</span><div><div class="bd-block-head">An HT Guide wants to help you</div>
      <p class="muted invite-body">${esc(offer.c || 'An agent')} has offered to help you with Home Base.</p></div></div>
      <div class="invite-actions"><button type="button" class="btn btn-ghost" data-no>Not now</button><button type="button" class="btn btn-primary" data-yes>Accept help</button></div>
      <p class="gh-small">Accepting opens a private chat about Home Base. You can end it any time.</p>`)
    const both = block.querySelectorAll('button')
    const go = async (op) => {
      both.forEach((b) => { b.disabled = true })
      const res = await api('guideHelpAct', { id: offer.i, op })
      if (!res?.success) { toast(helpError(res?.error)); both.forEach((b) => { b.disabled = false }); return }
      applySignal(res.signal)
      if (op === 'accept') openHelpChat(offer.i)
      else { block.remove(); toast('Okay. You can ask an HT Guide any time.') }
    }
    block.querySelector('[data-yes]').onclick = () => go('accept')
    block.querySelector('[data-no]').onclick = () => go('decline')
    out.push(block)
  }
  if (chats.length) {
    const block = el('div', 'bd-block', '<div class="bd-block-head">Home Base help</div>')
    for (const m of chats) {
      const row = el('div', 'gh-who gh-row', `<span class="gh-av" aria-hidden="true">${initial(m.c)}</span><div><b>${esc(m.c || 'Agent')}</b><p class="muted">${esc(chatLine(m))}</p></div><button type="button" class="btn btn-primary btn-sm">Open chat</button>`)
      row.querySelector('button').onclick = () => openHelpChat(m.i)
      block.appendChild(row)
    }
    out.push(block)
  }
  return out
}

/* ── Ask an HT Guide ───────────────────────────────────────────────────── */

export function askGuideHtml(topic = null) {
  return `<h3 tabindex="-1" data-autofocus="true">Ask an HT Guide</h3><p class="gh-sub" id="ghq">What do you need help with?</p>
    <div class="gh-topics" role="radiogroup" aria-labelledby="ghq">${Object.entries(HELP_TOPIC).map(([k, v]) => `<button type="button" role="radio" aria-checked="${k === topic}" data-topic="${k}">${esc(v)}</button>`).join('')}</div>
    <textarea class="gh-note" rows="2" maxlength="${HELP_NOTE_MAX}" placeholder="Add a note (optional)" aria-label="Add a note (optional)"></textarea>
    <p class="gh-err" role="alert" hidden></p>
    <button type="button" class="btn btn-primary" data-ask>Ask for help</button>
    <p class="gh-small">Guides see your codename, topic and note. When one accepts, a private chat opens.</p>`
}

export function openAskGuide({ topic = null } = {}) {
  const h = getState()?.player?.guideHelp?.h
  if (h?.s === 'active' && ms(h.e) > Date.now()) { openHelpChat(h.i); return }
  const sheet = el('div', 'sheet gh-ask', askGuideHtml(topic))
  let pick = topic
  const err = sheet.querySelector('.gh-err')
  const say = (t) => { err.textContent = t; err.hidden = !t }
  for (const b of sheet.querySelectorAll('[data-topic]')) {
    b.onclick = () => {
      pick = b.dataset.topic
      for (const x of sheet.querySelectorAll('[data-topic]')) x.setAttribute('aria-checked', String(x === b))
      say('')
    }
  }
  const ask = sheet.querySelector('[data-ask]')
  ask.onclick = async () => {
    if (!pick) { say('Pick what you need help with.'); return }
    ask.disabled = true
    const res = await api('guideHelpRequest', { topic: pick, note: sheet.querySelector('textarea').value })
    ask.disabled = false
    if (!res?.success) { say(helpError(res?.error)); return }
    applySignal(res.signal)
    hideOverlay()
    toast('Asked! When a Guide accepts, you’ll see it on your bell.')
  }
  showOverlay(sheet)
}

/* ── the status card (Home Base, and the City while a chat is open) ─────── */

/** Home Base while it isn't restored: ask / waiting / offered / helping. */
export function homeBaseHelpCard(state, { onlyChat = false } = {}) {
  const h = state?.player?.guideHelp?.h
  const live = h && ms(h.e) > Date.now() ? h : null
  if (onlyChat && live?.s !== 'active') return null
  if (!live && !state?.player?.beginner) return null
  const card = el('section', `gh-card is-${live?.s || 'ask'}`)
  const act = async (op, b) => {
    b.disabled = true
    const res = await api('guideHelpAct', { id: live.i, op })
    if (!res?.success) { b.disabled = false; toast(helpError(res?.error)); return }
    applySignal(res.signal)
    if (op === 'accept') { openHelpChat(live.i); return }
    // Still here (the Zone sheet isn't redrawn by a state change): redraw it.
    if (card.isConnected) card.replaceWith(homeBaseHelpCard(getState(), { onlyChat }) || '')
  }
  const name = esc(live?.c || 'A Guide')
  if (!live) {
    card.innerHTML = `<div class="gh-who"><span class="gh-ico">${rcIcon('heartHandshake')}</span><div><b>Need help with Home Base?</b><p>HT Guides are here to help you understand the game.</p></div></div>
      <button type="button" class="btn btn-ghost" data-a>Ask an HT Guide</button>`
    card.querySelector('[data-a]').onclick = () => openAskGuide()
  } else if (live.s === 'open') {
    card.innerHTML = `<b class="gh-gold">Waiting for a Guide</b><p>${esc(HELP_TOPIC_SHORT[live.t] || 'Question')} · asked ${esc(agoText(live.a))}. You’ll see it on your bell.</p>
      <button type="button" class="btn btn-ghost" data-a>I don’t need help anymore</button>`
    card.querySelector('[data-a]').onclick = (e) => act('cancel', e.currentTarget)
  } else if (live.s === 'offered') {
    card.innerHTML = `<div class="gh-who"><span class="gh-av" aria-hidden="true">${initial(live.c)}</span><div><b>${name} wants to help you</b><p>An HT Guide offered to help with Home Base.</p></div></div>
      <div class="bj-two"><button type="button" class="btn btn-ghost" data-no>Not now</button><button type="button" class="btn btn-primary" data-a>Accept help</button></div>`
    card.querySelector('[data-a]').onclick = (e) => act('accept', e.currentTarget)
    card.querySelector('[data-no]').onclick = (e) => act('decline', e.currentTarget)
  } else if (live.s === 'outside') {
    card.innerHTML = `<b>${name} says they’re helping you outside HT</b><p>Not right, or want help here instead?</p>
      <div class="bj-two"><button type="button" class="btn btn-ghost" data-no>Not helping me</button><button type="button" class="btn btn-primary" data-a>Ask on HT</button></div>`
    card.querySelector('[data-no]').onclick = (e) => act('decline', e.currentTarget)
    card.querySelector('[data-a]').onclick = () => openAskGuide()
  } else {
    const n = helpBellItems(state).chats.find((m) => m.i === live.i)?.n || 0
    const line = n ? `${n} new message${n === 1 ? '' : 's'}` : live.x ? `Home Base restored. Chat open ${esc(timeLeft(live.e) || 'a little')} more` : 'HT Guide'
    card.innerHTML = `<div class="gh-who"><span class="gh-av" aria-hidden="true">${initial(live.c)}</span><div><b>${name} is helping you</b><p${n ? ' class="gh-teal"' : ''}>${line}</p></div>
      <button type="button" class="btn btn-primary btn-sm" data-a>Open chat</button></div>`
    card.querySelector('[data-a]').onclick = () => openHelpChat(live.i)
  }
  return card
}

/* ── the chat ──────────────────────────────────────────────────────────── */

function kitHtml(kit) {
  const [kind, id] = String(kit || '').split('-')
  if (kind === 'guide') {
    const g = guideById(id)
    if (g) return `<button type="button" class="gh-kit" data-guide="${esc(g.id)}"><img src="${esc(guideSrc(g.slides[0]))}" alt="" loading="lazy"><span><b>${esc(g.title)}</b>Guide · ${g.slides.length} pictures</span></button>`
  }
  const q = kind === 'qa' ? BEGINNER_QA.find((x) => x.id === id) : null
  return q ? `<div class="gh-qa"><b>${esc(q.q)}</b>${esc(q.a)}</div>` : '<div class="gh-qa">A guide that isn’t available any more.</div>'
}
export const messageHtml = (m, role) => `<li class="gh-msg${m.s === role ? ' is-me' : ''}" data-m="${Number(m.i) || 0}">${m.k ? kitHtml(m.k) : `<p>${esc(m.b)}</p>`}</li>`

const END_TEXT = { resolved: 'Help resolved', ended: 'Conversation ended', expired: 'Closed after a few quiet days' }
export function chatSheetHtml(c) {
  const guide = c.role === 'g'
  const keepDays = Math.max(1, Math.ceil((ms(c.closedAt) + 14 * 24 * H - Date.now()) / (24 * H)))
  const sub = c.live ? (guide ? 'Home Base support' : 'HT Guide') : END_TEXT[c.status] || 'Closed'
  return `<div class="gh-head"><button type="button" class="gh-av" data-card aria-label="${esc(c.other?.codename)}’s Agent Card">${initial(c.other?.codename)}</button>
      <div><h3 tabindex="-1" data-autofocus="true">${esc(c.other?.codename || 'Agent')}</h3><small>${esc(sub)}</small></div>
      ${c.live ? `<button type="button" class="gh-ib" data-refresh aria-label="Check for new messages">${rcIcon('refresh')}</button>` : ''}
      <button type="button" class="gh-ib" data-menu aria-expanded="false" aria-label="More options">${rcIcon('more')}</button></div>
    <div class="gh-menu" hidden>${c.live ? '<button type="button" data-op="resolve">Mark help as resolved</button><button type="button" data-op="end">End conversation</button>' : ''}
      <button type="button" class="is-danger" data-report>Report</button><button type="button" class="is-danger" data-block>Block</button></div>
    ${c.topic ? `<p class="gh-topic">${esc(HELP_TOPIC_SHORT[c.topic])}${c.note ? ` · “${esc(c.note)}”` : ''}</p>` : ''}
    ${c.live && c.restored ? `<p class="gh-topic is-done">Home Base is restored 💜 This chat stays open ${esc(timeLeft(c.expiresAt) || 'a little')} more.</p>` : ''}
    <ul class="gh-list" aria-live="polite">${c.messages.map((m) => messageHtml(m, c.role)).join('')}</ul>
    <p class="gh-empty"${c.messages.length ? ' hidden' : ''}>${guide ? 'Say hi and ask how Home Base is going.' : 'Say hi and tell them where you’re stuck.'}</p>
    ${c.live ? `${guide ? `<div class="gh-chips"><button type="button" data-share="guide">${rcIcon('book')}Share a guide</button><button type="button" data-share="qa">${rcIcon('chat')}Quick answers</button></div><div class="gh-pick" hidden></div>` : ''}
      <form class="gh-form"><textarea rows="1" maxlength="${HELP_TEXT_MAX}" placeholder="Write a message…" aria-label="Write a message"></textarea><button type="submit" class="btn btn-primary">Send</button></form>
      <p class="gh-err" role="alert" hidden></p>`
    : `<p class="gh-closed">This chat is closed. You can read it for ${keepDays} more day${keepDays === 1 ? '' : 's'}, then it’s deleted.</p>`}`
}

export async function openHelpChat(id, { back = null } = {}) {
  const load = el('div', 'sheet gh-chat', '<p class="gh-empty">Opening…</p>')
  showOverlay(load)
  const c = await api('guideHelpChat', { id })
  if (!load.isConnected) return
  if (!c?.success) { hideOverlay(); toast(helpError(c?.error)); return }
  readAt.set(id, Date.now() + 5_000) // the server clock may be slightly ahead
  const s = getState()
  if (s?.joined) setState(s) // the bell count, now that it's read
  if (!load.isConnected) return
  mountChat(c, back)
}

function mountChat(c, back) {
  const sheet = el('div', 'sheet gh-chat', chatSheetHtml(c))
  const $ = (q) => sheet.querySelector(q)
  const list = $('.gh-list')
  const err = $('.gh-err')
  const say = (t) => { if (err) { err.textContent = t; err.hidden = !t } }
  let last = c.messages.at(-1)?.i || 0
  let timer = null
  let lastNews = Date.now()
  let busy = false
  const reopen = () => { stop(); openHelpChat(c.id, { back }) }

  const wireKits = () => {
    for (const b of list.querySelectorAll('[data-guide]')) {
      b.onclick = () => { stop(); import('./visual-guides.js').then((m) => m.openGuideViewer(b.dataset.guide, { back: () => openHelpChat(c.id, { back }) })) }
    }
  }
  const add = (msgs, { mine = false } = {}) => {
    let fresh = 0
    for (const m of msgs) {
      // My own sent message doesn't move `last`: one that arrived just before
      // it still has to come with the next check.
      if (!mine && m.i > last) last = m.i
      if (list.querySelector(`[data-m="${m.i}"]`)) continue
      const html = messageHtml(m, c.role)
      const after = [...list.children].find((x) => Number(x.dataset.m) > m.i)
      if (after) after.insertAdjacentHTML('beforebegin', html)
      else list.insertAdjacentHTML('beforeend', html)
      fresh++
    }
    if (fresh) { $('.gh-empty').hidden = true; wireKits(); list.scrollTop = list.scrollHeight }
    return fresh
  }
  const stop = () => { clearTimeout(timer); timer = null }
  const gone = () => { stop(); document.removeEventListener('visibilitychange', onVis) }
  // One timer at a time, only while this sheet is on screen and the tab visible.
  const plan = () => {
    stop()
    if (!sheet.isConnected) { gone(); return }
    if (!c.live || document.hidden) return
    const wait = chatRefreshMs(Date.now() - lastNews)
    if (wait) timer = setTimeout(check, wait)
  }
  async function check() {
    if (busy) return
    if (!sheet.isConnected || document.hidden) { plan(); return }
    busy = true
    const res = await api('guideHelpChat', { id: c.id, after: last })
    busy = false
    if (!sheet.isConnected) { gone(); return }
    if (res?.success) {
      if (add(res.messages)) { lastNews = Date.now(); readAt.set(c.id, Date.now() + 5_000) }
      // Closed or restored meanwhile: redraw, unless they're mid-message.
      if ((!res.live || res.restored !== c.restored) && !$('.gh-form textarea')?.value) { reopen(); return }
    } else if (res?.error === 'not_found') { stop(); hideOverlay(); toast(helpError('not_found')); return }
    plan()
  }
  function onVis() {
    if (!sheet.isConnected) gone()
    else if (document.hidden) stop()
    else if (c.live) { lastNews = Date.now(); stop(); check() }
  }

  $('[data-card]').onclick = () => { stop(); import('./agent-card.js').then((m) => m.openAgentCard(c.other?.cardKey)) }
  const menu = $('.gh-menu')
  $('[data-menu]').onclick = (e) => { menu.hidden = !menu.hidden; e.currentTarget.setAttribute('aria-expanded', String(!menu.hidden)) }
  if ($('[data-refresh]')) $('[data-refresh]').onclick = () => { lastNews = Date.now(); stop(); check() }
  for (const b of sheet.querySelectorAll('[data-op]')) {
    b.onclick = async () => {
      b.disabled = true
      const res = await api('guideHelpAct', { id: c.id, op: b.dataset.op })
      if (!res?.success) { b.disabled = false; toast(helpError(res?.error)); return }
      applySignal(res.signal)
      reopen()
    }
  }
  $('[data-report]').onclick = () => {
    menu.innerHTML = `<p>What’s wrong?</p>${Object.entries(REPORT_REASONS).map(([k, v]) => `<button type="button" data-r="${k}">${esc(v)}</button>`).join('')}<p>The HT team gets the last messages of this chat to review.</p>`
    for (const b of menu.querySelectorAll('[data-r]')) {
      b.onclick = async () => {
        menu.querySelectorAll('button').forEach((x) => { x.disabled = true })
        const res = await api('guideHelpReport', { id: c.id, reason: b.dataset.r })
        menu.hidden = true
        toast(res?.success ? 'Reported. You can follow it in Get help.' : helpError(res?.error))
      }
    }
  }
  $('[data-block]').onclick = () => {
    menu.innerHTML = `<p>Block ${esc(c.other?.codename || 'this agent')}? This chat closes and you won’t see each other’s offers or requests.</p><button type="button" data-keep>Keep</button><button type="button" class="is-danger" data-yes>Block</button>`
    menu.querySelector('[data-keep]').onclick = reopen
    menu.querySelector('[data-yes]').onclick = async (e) => {
      e.currentTarget.disabled = true
      const res = await api('blockAgent', { cardKey: c.other?.cardKey })
      if (!res?.success) { toast('Couldn’t block them. Try again.'); reopen(); return }
      const g = getState()?.player?.guideHelp
      applySignal(g ? { h: g.h?.i === c.id ? null : g.h, m: (g.m || []).filter((m) => m.i !== c.id) } : null)
      gone()
      hideOverlay()
      toast('Blocked.')
    }
  }
  const send = async (payload, after) => {
    const res = await api('guideHelpSend', { id: c.id, ...payload })
    if (!sheet.isConnected) return
    if (!res?.success) {
      say(res ? helpError(res.error) : 'That didn’t send. Check your connection.')
      after(false)
      return
    }
    say('')
    add([{ i: res.id, s: c.role, b: res.text, k: res.kit }], { mine: true })
    lastNews = Date.now()
    after(true)
    plan()
  }
  const form = $('.gh-form')
  if (form) {
    const ta = form.querySelector('textarea')
    const btn = form.querySelector('button')
    const submit = () => {
      const text = ta.value.trim()
      if (!text || btn.disabled) return
      btn.disabled = true
      send({ text }, (ok) => { btn.disabled = false; if (ok) ta.value = ''; ta.focus() })
    }
    form.onsubmit = (e) => { e.preventDefault(); submit() }
    ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit() } }
  }
  const pick = $('.gh-pick')
  for (const b of sheet.querySelectorAll('[data-share]')) {
    b.onclick = () => {
      const items = b.dataset.share === 'guide' ? GUIDES.map((g) => [`guide-${g.id}`, g.title]) : BEGINNER_QA.map((q) => [`qa-${q.id}`, q.q])
      const same = !pick.hidden && pick.dataset.kind === b.dataset.share
      pick.hidden = same
      pick.dataset.kind = b.dataset.share
      pick.innerHTML = items.map(([k, t]) => `<button type="button" data-kit="${k}">${esc(t)}</button>`).join('')
      for (const x of pick.querySelectorAll('[data-kit]')) x.onclick = () => { pick.hidden = true; send({ kit: x.dataset.kit }, () => {}) }
    }
  }
  if (back) {
    const b = el('button', 'btn btn-ghost', 'Back')
    b.type = 'button'
    b.onclick = () => { gone(); back() }
    sheet.appendChild(b)
  }
  showOverlay(sheet)
  wireKits()
  list.scrollTop = list.scrollHeight
  document.addEventListener('visibilitychange', onVis)
  plan()
}
