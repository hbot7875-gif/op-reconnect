// The ReConnect invite drawer: who can join now, who is already invited, why
// the list is short, and a link to invite anyone else. It always opens, even
// while the list is loading, when nobody is free, or when loading failed.
import { el, esc, toast, showOverlay, hideOverlay } from './state.js'
import { call } from './api.js'
import { getAgentNo } from './session.js'
import { rcIcon } from './reconnect-icons.js'
import { asBottomSheet, spotsLeftLabel } from './reconnect-lobby.js'
import { streamedLabel, INVITE_ACTIVE_DAYS } from '../supabase/functions/op-reconnect/lib/reconnect-active.js'
import { questShareText } from '../supabase/functions/op-reconnect/lib/quest-invite-rules.js'
import { inviteErrorText } from './quest-invite-copy.js'

const node = (tag, cls, html) => el(tag, cls, html)
const HOURS = 3600000

function button(cls, label, icon) {
  const b = node('button', `btn ${cls}`, `${icon ? rcIcon(icon) : ''}<span>${esc(label)}</span>`)
  b.type = 'button'
  return b
}

function activity(c) {
  if (c.online) return 'Online now'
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
  const alone = list.filter((c) => c.waitingSince || c.invitedYou)
  return orderCandidates(alone.length ? alone : list).slice(0, 2)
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

/** The drawer. `preload` is a getInviteCandidates reply already in hand. */
export function inviteDrawer({ d, res, mission, need, pending = [], preload = null, onChanged }) {
  const me = getAgentNo()
  const sheet = node('div', 'sheet reconnect-picker rl-invite')
  let open = Math.max(0, need - pending.length)
  const head = node('div', 'rl-inv-head', `<h3 tabindex="-1" data-autofocus="true">Invite</h3><span class="rl-pill">${esc(open > 0 ? spotsLeftLabel(open) : 'Every spot has an invite')}</span>`)
  const body = node('div', 'rl-inv-body')
  const status = node('p', 'reconnect-row-msg')
  status.setAttribute('role', 'status')
  sheet.append(head, body, status)
  const pill = head.querySelector('.rl-pill')
  const helperFrom = res.config?.seats?.helperFrom || 'Home Base'

  const paint = (res2) => {
    body.replaceChildren()
    if (!res2?.success) {
      const row = node('div', 'rl-inv-error', `${rcIcon('refresh')}<span>Couldn't load the list</span>`)
      const retry = button('btn-link', 'Retry')
      retry.onclick = () => { body.replaceChildren(node('p', 'rl-inv-loading', 'Checking who can join…')); load() }
      row.appendChild(retry)
      body.appendChild(row)
      body.appendChild(linkRow())
      return
    }
    const list = node('div', 'rl-inv-list')
    const candidates = orderCandidates(res2.candidates || [])
    for (const c of candidates) list.appendChild(candidateRow(c))
    for (const p of pending) {
      const left = Math.max(1, 24 - Math.floor((Date.now() - Date.parse(p.joinedAt || '')) / HOURS))
      list.appendChild(node('div', 'rl-inv-row is-pending', `<span class="rl-inv-av">${esc([...String(p.codename || '?')][0].toUpperCase())}</span><div><b>${esc(p.codename)}</b><span>Waiting for reply · ${Number.isFinite(left) ? `${left}h left` : 'pending'}</span></div><em>Pending</em>`))
    }
    if (!candidates.length) {
      body.appendChild(node('div', 'rl-inv-empty', `<span>${rcIcon('users')}</span><div><b>Nobody here can join right now</b><small>Your link works for any ARMY who can play ${esc(d.name || 'here')}.</small></div>`))
      const share = button('btn-primary rl-inv-share', 'Share invite link', 'share')
      share.onclick = async () => { share.disabled = true; await shareInviteLink(d, status); share.disabled = false }
      body.appendChild(share)
      if (list.childElementCount) body.appendChild(list)
    } else {
      body.appendChild(list)
    }
    const rows = whyRows(res2, {}, helperFrom)
    body.appendChild(whyBlock(res2, rows, !candidates.length))
    if (candidates.length) body.appendChild(linkRow())
    else body.appendChild(alertToggle(res2))
  }

  const candidateRow = (c) => {
    const row = node('div', `rl-inv-row${c.online ? ' is-online' : ''}`)
    const sub = c.invitedYou ? 'Invited you' : c.startsHere ? `<i class="rl-tag">Between districts</i> · would start here` : esc(activity(c))
    row.innerHTML = `<span class="rl-inv-av${c.online ? ' on' : ''}">${esc([...String(c.codename || '?')][0].toUpperCase())}</span><div><b>${esc(c.codename)}</b><span>${sub}</span></div>`
    if (c.invitedYou) {
      const accept = button('btn-primary btn-small', 'Accept')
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
    const invite = button(c.online ? 'btn-primary btn-small' : 'btn-ghost btn-small', 'Invite')
    invite.disabled = open <= 0
    invite.onclick = async () => {
      invite.disabled = true
      status.textContent = ''
      const r = await call('inviteReconnectMission', { agentNo: me, districtId: d.id, inviteeAgentNo: c.agentNo })
      if (r?.success) {
        invite.className = 'btn btn-small is-sent'
        invite.innerHTML = `${rcIcon('check')}<span>Sent</span>`
        open = Math.max(0, open - 1)
        pill.textContent = open > 0 ? spotsLeftLabel(open) : 'Every spot has an invite'
        if (open <= 0) for (const b of body.querySelectorAll('.rl-inv-row button:not(.is-sent)')) b.disabled = true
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
    why.innerHTML = `<summary><span>${empty ? 'Why?' : 'Why only these?'}</span>${rcIcon('chevronDown')}</summary>`
    const list = node('div', 'rl-why-rows')
    const fill = (all) => {
      list.replaceChildren()
      if (!all.length) list.appendChild(node('p', '', 'Everyone who can play here right now is listed.'))
      for (const [n, text] of all) list.appendChild(node('div', '', `<em>${n == null ? '' : n}</em><span>${esc(text)}</span>`))
    }
    fill(rows)
    why.appendChild(list)
    let asked = false
    why.addEventListener('toggle', async () => {
      if (!why.open || asked) return
      asked = true
      const r = await call('getInviteReasons', { agentNo: me, districtId: d.id })
      if (r?.success && r.busyElsewhere) fill(whyRows(res2, { busyElsewhere: r.busyElsewhere }, helperFrom))
    })
    return why
  }

  const linkRow = () => {
    const row = node('button', 'rl-inv-link', `<span class="rl-inv-ic">${rcIcon('share')}</span><div><b>Share invite link</b><small>Anyone who can play here can join</small></div>${rcIcon('arrowRight')}`)
    row.type = 'button'
    row.onclick = async () => { row.disabled = true; await shareInviteLink(d, status); row.disabled = false }
    return row
  }

  const alertToggle = (res2) => {
    const row = node('label', 'rl-inv-toggle')
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.id = `rl-alert-${d.id}`
    input.checked = !!res2.alertActive
    row.append(node('span', '', 'Tell me when someone is free'), input)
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
  else { body.appendChild(node('p', 'rl-inv-loading', 'Checking who can join…')); load() }
  void mission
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
  card.appendChild(node('span', 'rl-suggest-h', invitedMe ? `${esc(invitedMe.codename)} invited you` : 'Also waiting for a partner'))
  const status = node('p', 'reconnect-row-msg')
  for (const c of invitedMe ? [invitedMe] : picks) {
    const row = node('div', `rl-inv-row${c.online ? ' is-online' : ''}`)
    row.innerHTML = `<span class="rl-inv-av${c.online ? ' on' : ''}">${esc([...String(c.codename || '?')][0].toUpperCase())}</span><div><b>${esc(c.codename)}</b><span>${c.invitedYou ? 'Waiting for your answer' : c.online ? 'Online · alone in their team' : esc(activity(c))}</span></div>`
    const b = button(c.invitedYou || c.online ? 'btn-primary btn-small' : 'btn-ghost btn-small', c.invitedYou ? 'Accept' : 'Invite')
    b.onclick = async () => {
      b.disabled = true
      const r = c.invitedYou
        ? await call('respondReconnectInvite', { agentNo: getAgentNo(), districtId: d.id, accept: true })
        : await call('inviteReconnectMission', { agentNo: getAgentNo(), districtId: d.id, inviteeAgentNo: c.agentNo })
      if (r?.success) {
        if (c.invitedYou) { toast(`You teamed up with ${c.codename}`); onChanged?.(); return }
        b.className = 'btn btn-small is-sent'
        b.innerHTML = `${rcIcon('check')}<span>Sent</span>`
        for (const other of card.querySelectorAll('button:not(.is-sent)')) other.disabled = true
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
