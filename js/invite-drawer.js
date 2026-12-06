// The ReConnect invite drawer: who can join now, who is already invited, why
// the list is short, and a link to invite anyone else. It always opens, even
// while the list is loading, when nobody is free, or when loading failed.
import { socialLineHtml } from './social-line.js'
import { el, esc, toast, showOverlay, hideOverlay } from './state.js'
import { call } from './api.js'
import { getAgentNo } from './session.js'
import { rcIcon } from './reconnect-icons.js'
import { asBottomSheet, spotsLeftLabel } from './reconnect-lobby.js'
import { streamedLabel, INVITE_ACTIVE_DAYS } from '../supabase/functions/op-reconnect/lib/reconnect-active.js'
import { questShareText } from '../supabase/functions/op-reconnect/lib/quest-invite-rules.js'
import { inviteErrorText } from './quest-invite-copy.js'

// Who to invite: the card key (the only id other agents' clients should
// hold). The agent number is a fallback while it is still sent.
export const inviteeRef = (c) => (c?.cardKey ? { inviteeCardKey: c.cardKey } : { inviteeAgentNo: c?.agentNo })

const node = (tag, cls, html) => el(tag, cls, html)
const HOURS = 3600000
const initial = (name) => esc([...String(name || '?')][0].toUpperCase())

function button(cls, label, icon) {
  const b = node('button', `btn ${cls}`, `${icon ? rcIcon(icon) : ''}<span>${esc(label)}</span>`)
  b.type = 'button'
  return b
}

/** The one small action every row ends with: Invite, Accept, or a state. */
function pill(kind, label, icon) {
  const b = node('button', `rl-act is-${kind}`, `${icon ? rcIcon(icon) : ''}<span>${esc(label)}</span>`)
  b.type = 'button'
  return b
}
function markSent(b) {
  b.className = 'rl-act is-sent'
  b.disabled = true
  b.innerHTML = `${rcIcon('check')}<span>Sent</span>`
}

function activity(c, districtName = '') {
  if (c.online) return 'Online now'
  if (c.startsHere) return districtName ? `Can start ${districtName}` : 'Can start this district'
  if (c.streamedDaysAgo != null) return streamedLabel(c.streamedDaysAgo)
  return 'Waiting for a partner'
}

/** Candidates the server returned, best first: anyone who already invited
 *  you, then online, then the server's own order. */
export function orderCandidates(list = []) {
  return [...list].sort((a, b) => (b.invitedYou ? 1 : 0) - (a.invitedYou ? 1 : 0) || (b.online ? 1 : 0) - (a.online ? 1 : 0))
}

/** Home Base: the two people most worth inviting right now, from those
 *  sitting alone in their own team (they have waitingSince), online first. */
export function homeBaseSuggestions(list = []) {
  // Helpers from other districts can still be invited from the drawer, but
  // the card is for Home Base agents sitting alone in their own team.
  const alone = list.filter((c) => !c.helper && (c.waitingSince || c.invitedYou))
  return orderCandidates(alone).slice(0, 2)
}

/** The "Why?" rows: counts only, never names. */
export function whyRows(res2, extra = {}, helperFrom = 'Home Base') {
  const r = res2?.reasons || {}
  const rows = []
  if (r.onTeam) rows.push([r.onTeam, `playing here ${r.onTeam === 1 ? 'is' : 'are'} on a team or answering an invite`])
  if (r.inactive) rows.push([r.inactive, `haven't opened the app and streamed in ${INVITE_ACTIVE_DAYS} days`])
  if (res2?.stillOnHomeBase && res2.emptyReason === 'agents_still_on_home_base') rows.push([res2.stillOnHomeBase, 'are still restoring Home Base'])
  if (res2?.emptyReason === 'everyone_completed') rows.push([null, 'Everyone else here already finished this quest'])
  if (res2?.emptyReason === 'no_free_helper') rows.push([null, `Your team still needs its ${helperFrom} recruit`])
  if (res2?.emptyReason === 'no_free_local') rows.push([null, 'Your team still needs someone from this district'])
  if (extra.busyElsewhere) rows.push([extra.busyElsewhere, 'are busy with another district. They can save your link for later'])
  return rows
}

/** Create (or reuse) this team's invite link and hand it to the share sheet,
 *  or copy it. The message is facts only. */
export async function shareInviteLink(d, statusEl) {
  const say = (t) => { if (statusEl) statusEl.textContent = t }
  say('Preparing link…')
  const r = await call('createShareSnapshot', { agentNo: getAgentNo(), kind: 'quest', districtId: d.id, includeChat: false, messageIds: [], invite: true })
  if (!r?.success) { say(r?.error || "Couldn't make the link. Try again."); return false }
  // The link preview is the postcard drawn here on the district's real scene;
  // if that fails the link still works with the server's text card.
  if (r.id && !r.imageReady && r.data?.districtId) {
    import('./quest-share.js').then(async ({ drawQuestCanvas, loadQuestFonts }) => {
      try {
        await loadQuestFonts()
        const { previewPngBase64 } = await import('./share-card-kit.js')
        await call('attachShareImage', { agentNo: getAgentNo(), id: r.id, png: previewPngBase64(drawQuestCanvas(r.data)) })
      } catch { /* the text card covers it */ }
    }).catch(() => {})
  }
  const text = questShareText(r.data || {})
  say('')
  if (typeof navigator.share === 'function') {
    try { await navigator.share({ title: 'ReConnect Quest', text, url: r.url }); return true }
    catch (e) { if (e?.name === 'AbortError') return false }
  }
  try { await navigator.clipboard.writeText(`${text}\n${r.url}`); toast('Invite link copied'); return true }
  catch { say(r.url); return false }
}

/** The team as small dots: joined filled, invited dashed, open hollow. */
function seatDots(mission, pendingCount) {
  const cap = Number(mission?.requiredAgents) || 0
  if (!cap) return ''
  const joined = (mission.participants || []).filter((p) => p.status === 'joined' && !p.leftDistrict).length
  return `<span class="rl-dots" aria-hidden="true">${Array.from({ length: cap }, (_, i) =>
    `<i class="${i < joined ? 'on' : i < joined + pendingCount ? 'wait' : ''}"></i>`).join('')}</span>`
}

/** The drawer. `preload` is a getInviteCandidates reply already in hand. */
export function inviteDrawer({ d, res, mission, need, pending = [], preload = null, onChanged }) {
  const me = getAgentNo()
  const sheet = node('div', 'sheet reconnect-picker rl-invite')
  let open = Math.max(0, need - pending.length)
  const spotsText = () => (open > 0 ? spotsLeftLabel(open) : 'Every spot has an invite')
  const head = node('header', 'rl-inv-head', `<h3 tabindex="-1" data-autofocus="true">Invite teammates</h3>
    <div class="rl-inv-sub"><span>${esc(d.name || '')}</span><b>${seatDots(mission, pending.length)}<em>${esc(spotsText())}</em></b></div>`)
  const body = node('div', 'rl-inv-body')
  const foot = node('footer', 'rl-inv-foot')
  const status = node('p', 'rl-inv-msg')
  status.setAttribute('role', 'status')
  sheet.append(head, body, foot)
  const spotsEl = head.querySelector('.rl-inv-sub em')
  const helperFrom = res.config?.seats?.helperFrom || 'Home Base'

  const section = (label, count) => node('div', 'rl-sec', `<span>${esc(label)}</span>${count ? `<span>${count}</span>` : ''}`)

  const pendingRows = () => {
    if (!pending.length) return null
    const wrap = node('div', 'rl-group')
    wrap.appendChild(section('Pending invitations', pending.length))
    for (const p of pending) {
      const left = Math.max(1, 24 - Math.floor((Date.now() - Date.parse(p.joinedAt || '')) / HOURS))
      const row = node('div', 'rl-inv-row is-pending', `<span class="rl-inv-av">${initial(p.codename)}</span><div><b>${esc(p.codename)}</b>${socialLineHtml(p.social, { codename: p.codename })}<span>${Number.isFinite(left) ? `Expires in ${left}h` : 'Waiting for a reply'}</span></div>`)
      const tag = node('span', 'rl-act is-pending', `${rcIcon('clock')}<span>Pending</span>`)
      row.appendChild(tag)
      wrap.appendChild(row)
    }
    return wrap
  }

  const paintFoot = (res2) => {
    foot.replaceChildren()
    const share = button('btn-primary rl-inv-share', 'Share invite link', 'share')
    share.onclick = async () => { share.disabled = true; await shareInviteLink(d, status); share.disabled = false }
    foot.append(share, status)
    if (res2?.success) foot.appendChild(whyBlock(res2, whyRows(res2, {}, helperFrom), !(res2.candidates || []).length))
    if (res2?.success && !(res2.candidates || []).length) foot.appendChild(alertToggle(res2))
  }

  const paint = (res2) => {
    body.replaceChildren()
    if (!res2?.success) {
      const row = node('div', 'rl-inv-error', `${rcIcon('refresh')}<span>Couldn't load who can join</span>`)
      const retry = node('button', 'rl-link', 'Retry')
      retry.type = 'button'
      retry.onclick = () => { body.replaceChildren(node('p', 'rl-inv-loading', 'Checking who can join…')); load() }
      row.appendChild(retry)
      body.appendChild(row)
      const p = pendingRows(); if (p) body.appendChild(p)
      paintFoot(null)
      return
    }
    // Someone already invited is shown once, under Pending.
    // Matched by card key: lobby lists stop carrying agent numbers (Agent Card).
    const pendingKeys = new Set(pending.map((p) => p.cardKey).filter(Boolean))
    const candidates = orderCandidates((res2.candidates || []).filter((c) => !pendingKeys.has(c.cardKey)))
    if (candidates.length) {
      // Friends (Phase 2) first, from the same eligible list: being a friend
      // never makes anyone eligible, it only moves them up.
      const friends = candidates.filter((c) => c.isFriend)
      const others = candidates.filter((c) => !c.isFriend)
      if (friends.length) {
        const fw = node('div', 'rl-group')
        fw.appendChild(section('Friends who can join', friends.length))
        for (const c of friends) fw.appendChild(candidateRow(c))
        body.appendChild(fw)
      }
      if (others.length) {
        const wrap = node('div', 'rl-group')
        wrap.appendChild(section('Available agents', others.length))
        for (const c of others) wrap.appendChild(candidateRow(c))
        body.appendChild(wrap)
      }
    } else {
      body.appendChild(node('div', 'rl-inv-empty', `<span class="rl-empty-ic">${rcIcon('users')}</span><b>Nobody here can join right now</b><small>Share your link. Any ARMY who can play ${esc(d.name || 'here')} can join from it.</small>`))
    }
    const p = pendingRows(); if (p) body.appendChild(p)
    paintFoot(res2)
  }

  const candidateRow = (c) => {
    const row = node('div', `rl-inv-row${c.online ? ' is-online' : ''}`)
    const sub = c.invitedYou ? 'Invited you' : esc(activity(c, d.name || ''))
    const tag = c.isFriend ? `<span class="frd-tag">${rcIcon('users')}Friend</span>` : ''
    row.innerHTML = `<span class="rl-inv-av${c.online ? ' on' : ''}">${initial(c.codename)}</span><div><b>${esc(c.codename)}${tag}</b>${socialLineHtml(c.social, { codename: c.codename })}<span class="${c.online ? 'is-online' : ''}">${sub}</span></div>`
    if (c.invitedYou) {
      const accept = pill('accept', 'Accept')
      accept.onclick = async () => {
        accept.disabled = true
        const r = await call('respondReconnectInvite', { agentNo: me, districtId: d.id, accept: true })
        if (r?.success) { hideOverlay(); toast(`You teamed up with ${c.codename}`); onChanged?.(); return }
        accept.disabled = false
        status.textContent = inviteErrorText(r?.error)
      }
      row.appendChild(accept)
      return row
    }
    const invite = pill('invite', 'Invite')
    invite.disabled = open <= 0
    invite.onclick = async () => {
      invite.disabled = true
      status.textContent = ''
      const r = await call('inviteReconnectMission', { agentNo: me, districtId: d.id, ...inviteeRef(c) })
      if (r?.success) {
        markSent(invite)
        open = Math.max(0, open - 1)
        spotsEl.textContent = spotsText()
        if (open <= 0) for (const b of body.querySelectorAll('.rl-act.is-invite')) b.disabled = true
        onChanged?.({ quiet: true })
        return
      }
      if (r?.error === 'they_invited_you') { status.textContent = `${c.codename} already invited you. Accept it instead.`; return }
      status.textContent = inviteErrorText(r?.error) === "Couldn't do that. Try again." ? (r?.error || "Couldn't send that invite.") : inviteErrorText(r?.error)
      invite.disabled = false
    }
    row.appendChild(invite)
    return row
  }

  const whyBlock = (res2, rows, empty) => {
    const why = node('details', 'rl-why')
    why.open = empty
    why.innerHTML = `<summary><span>${empty ? 'Why is nobody listed?' : 'Why only these agents?'}</span>${rcIcon('chevronDown')}</summary>`
    const list = node('div', 'rl-why-rows')
    const fill = (all) => {
      list.replaceChildren()
      if (!all.length) list.appendChild(node('p', '', 'Everyone who can play here right now is listed.'))
      for (const [n, text] of all) list.appendChild(node('div', '', `<em>${n == null ? '' : n}</em><span>${esc(text)}</span>`))
    }
    fill(rows)
    why.appendChild(list)
    let asked = false
    const more = async () => {
      if (!why.open || asked) return
      asked = true
      const r = await call('getInviteReasons', { agentNo: me, districtId: d.id })
      if (r?.success && r.busyElsewhere) fill(whyRows(res2, { busyElsewhere: r.busyElsewhere }, helperFrom))
    }
    why.addEventListener('toggle', more)
    if (empty) more()
    return why
  }

  const alertToggle = (res2) => {
    const row = node('label', 'rl-inv-toggle')
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.className = 'rl-switch'
    input.id = `rl-alert-${d.id}`
    input.checked = !!res2.alertActive
    row.append(node('span', '', `${rcIcon('clock')}Tell me when someone is free`), input)
    input.onchange = async () => {
      input.disabled = true
      const r = await call('setReconnectMatchAlert', { agentNo: me, districtId: d.id, active: input.checked })
      input.disabled = false
      if (!r?.success) { input.checked = !input.checked; status.textContent = inviteErrorText(r?.error); return }
      toast(input.checked ? "We'll ring the bell when someone is free." : 'Alert off')
    }
    return row
  }

  const load = () => call('getInviteCandidates', { agentNo: me, districtId: d.id }).then(paint, () => paint(null))
  if (preload) paint(preload)
  else {
    body.appendChild(node('p', 'rl-inv-loading', 'Checking who can join…'))
    const p = pendingRows(); if (p) body.appendChild(p)
    paintFoot(null)
    load()
  }
  return asBottomSheet(sheet, hideOverlay)
}

export function openInviteDrawer(opts) {
  showOverlay(inviteDrawer(opts))
}

/** The Home Base "Also waiting" card: at most two people, one tap each. */
export function suggestionCard({ d, res2, onChanged }) {
  const picks = homeBaseSuggestions(res2?.candidates || [])
  if (!picks.length) return null
  const invitedMe = picks.find((c) => c.invitedYou)
  const card = node('section', `rl-suggest${invitedMe ? ' is-invited' : ''}`)
  card.appendChild(node('span', 'rl-sec', `<span>${invitedMe ? `${esc(invitedMe.codename)} invited you` : 'Also waiting for a partner'}</span>`))
  const status = node('p', 'rl-inv-msg')
  for (const c of invitedMe ? [invitedMe] : picks) {
    const row = node('div', `rl-inv-row${c.online ? ' is-online' : ''}`)
    row.innerHTML = `<span class="rl-inv-av${c.online ? ' on' : ''}">${initial(c.codename)}</span><div><b>${esc(c.codename)}</b>${socialLineHtml(c.social, { codename: c.codename })}<span class="${c.online ? 'is-online' : ''}">${c.invitedYou ? 'Waiting for your answer' : c.online ? 'Online · waiting for a partner' : 'Waiting for a partner'}</span></div>`
    const b = pill(c.invitedYou ? 'accept' : 'invite', c.invitedYou ? 'Accept' : 'Invite')
    b.onclick = async () => {
      b.disabled = true
      const r = c.invitedYou
        ? await call('respondReconnectInvite', { agentNo: getAgentNo(), districtId: d.id, accept: true })
        : await call('inviteReconnectMission', { agentNo: getAgentNo(), districtId: d.id, ...inviteeRef(c) })
      if (r?.success) {
        if (c.invitedYou) { toast(`You teamed up with ${c.codename}`); onChanged?.(); return }
        markSent(b)
        for (const other of card.querySelectorAll('.rl-act.is-invite')) other.disabled = true
        onChanged?.({ quiet: true })
        return
      }
      b.disabled = false
      status.textContent = r?.error === 'they_invited_you' ? `${c.codename} already invited you.` : inviteErrorText(r?.error)
    }
    row.appendChild(b)
    card.appendChild(row)
  }
  card.appendChild(status)
  return card
}
