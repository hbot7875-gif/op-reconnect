// The in-game side of a shared Quest link: one sheet that answers "what can
// I do with this invite?" for the signed-in agent, live from the server
// (resolveQuestInvite), and joins only after they confirm.
import { el, esc, showOverlay, hideOverlay, toast, setState } from './state.js'
import { call } from './api.js'
import { getAgentNo } from './session.js'
import { goDistrict } from './router.js'
import { rcIcon } from './reconnect-icons.js'
import { asBottomSheet } from './reconnect-lobby.js'
import { districtArtCanvas } from './district-art.js'
import { inviteErrorText, liveLine, stateCopy } from './quest-invite-copy.js'

const node = (tag, cls, html) => el(tag, cls, html)

function hero(res) {
  const box = node('div', 'qi-hero')
  const d = res.district || { id: res.quest?.districtId, name: res.quest?.districtName, wardId: res.quest?.wardId }
  if (d?.id) box.appendChild(districtArtCanvas(d, 360, 108))
  const ward = res.wardName ? ` · ${esc(res.wardName)}` : ''
  box.appendChild(node('div', 'qi-hero-copy', `
    <span class="qi-eyebrow">ReConnect Quest${ward}</span>
    <h3 tabindex="-1" data-autofocus="true">${esc(d?.name || 'ReConnect Quest')}</h3>
    ${res.quest?.title ? `<p>${esc(res.quest.title)}</p>` : ''}`))
  return box
}

/** Progress and the team in one strip: the bar, the count, the seats. */
export function questStrip(live) {
  if (!live) return null
  const pct = Math.min(100, Math.round((live.progress / Math.max(1, live.target)) * 100))
  const done = live.status === 'complete'
  const codesLeft = live.codes?.total ? live.codes.total - live.codes.solved : 0
  const left = live.streamsDone && codesLeft && !done
    ? `Streams done · ${codesLeft} code${codesLeft === 1 ? '' : 's'} left`
    : liveLine({ ...live, status: 'open', streamsDone: false }).split(' · ')[0]
  const right = live.status === 'open' && live.openSpots > 0
    ? `${live.openSpots} spot${live.openSpots === 1 ? '' : 's'} open` : `${live.joined} / ${live.capacity} ARMY`
  const dots = Array.from({ length: live.capacity || 0 }, (_, i) => `<i class="${i < live.joined ? 'on' : ''}"></i>`).join('')
  return node('div', `qi-strip${done ? ' is-done' : ''}`, `<div class="qi-bar"><i style="width:${pct}%"></i></div>
    <div class="qi-strip-row"><span>${esc(left)}</span><span class="qi-team"><span class="qi-dots" aria-hidden="true">${dots}</span>${esc(right)}</span></div>`)
}

function stateRow(kind, icon, title, sub = '') {
  return node('div', `qi-state is-${kind}`, `${rcIcon(icon)}<div><b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div>`)
}

function button(cls, label, icon) {
  const b = node('button', `btn ${cls}`, `${icon ? rcIcon(icon) : ''}<span>${esc(label)}</span>`)
  b.type = 'button'
  return b
}

async function landOn(districtId) {
  const fresh = await call('getGameState', { agentNo: getAgentNo() })
  if (fresh?.success) setState(fresh)
  const d = (fresh?.map?.districts || []).find((x) => x.id === districtId)
  if (d) goDistrict(d.wardId, d.id)
}

/** Open the invite sheet for a share id. */
export function openQuestInvite(id, opts = {}) {
  const sheet = node('div', 'sheet qi-sheet')
  sheet.appendChild(node('p', 'qi-loading', 'Opening invite…'))
  showOverlay(asBottomSheet(sheet, hideOverlay))
  load(sheet, id, opts)
}

async function load(sheet, id, opts) {
  const res = await call('resolveQuestInvite', { agentNo: getAgentNo(), id })
  sheet.querySelectorAll(':scope > :not(.rl-grab):not(.sheet-x)').forEach((n) => n.remove())
  if (!res?.success) {
    sheet.appendChild(stateRow('error', 'refresh', "Couldn't open this invite", 'Check your connection and try again.'))
    const retry = button('qi-btn is-primary', 'Try again', 'refresh')
    retry.onclick = () => { retry.disabled = true; load(sheet, id, opts) }
    sheet.appendChild(retry)
    return
  }
  render(sheet, id, res, opts)
}

function render(sheet, id, res, opts) {
  const me = getAgentNo()
  const s = res.state
  const copy = stateCopy(res)
  if (s !== 'not_found') sheet.appendChild(hero(res))
  if (res.live && !['completed_self', 'restored', 'skipped'].includes(s)) sheet.appendChild(questStrip(res.live))

  const actions = node('div', 'qi-actions')
  const msg = node('p', 'qi-msg')
  msg.setAttribute('role', 'status')
  const done = (clear = true) => {
    if (clear) call('clearQuestInvite', { agentNo: me }).catch(() => {})
    hideOverlay()
    opts.onDone?.()
  }

  if (s === 'can_join' || s === 'can_start') {
    const list = node('ul', 'qi-confirm')
    for (const [icon, text] of copy.points) list.appendChild(node('li', '', `${rcIcon(icon)}<span>${esc(text)}</span>`))
    sheet.appendChild(node('h4', 'qi-q', esc(copy.title)))
    sheet.appendChild(list)
    const go = button('qi-btn is-primary', s === 'can_start' ? 'Start and join' : 'Join team', 'userPlus')
    go.onclick = async () => {
      go.disabled = true
      msg.textContent = ''
      const r = await call('joinQuestByInvite', { agentNo: me, id, start: s === 'can_start' })
      if (r?.success) {
        hideOverlay()
        toast(r.started ? `Started ${res.district.name} and joined the team` : 'You joined the team')
        opts.onDone?.()
        await landOn(res.district.id)
        return
      }
      msg.textContent = inviteErrorText(r?.error)
      // The team changed while they decided: show what is true now.
      if (['mission_full', 'mission_complete', 'mission_expired', 'invite_ended', 'goal_mismatch', 'on_another_team'].includes(r?.error)) {
        setTimeout(() => { sheet.querySelectorAll(':scope > :not(.rl-grab):not(.sheet-x)').forEach((n) => n.remove()); load(sheet, id, opts) }, 1400)
      } else go.disabled = false
    }
    const later = button('qi-btn is-quiet', 'Not now')
    later.onclick = () => done(true)
    actions.append(go, later)
  } else {
    sheet.appendChild(stateRow(copy.tone, copy.icon, copy.title, copy.sub))
    if (s === 'locked' && res.requirement) {
      const pct = Math.round((res.requirement.done / Math.max(1, res.requirement.total)) * 100)
      sheet.lastElementChild.querySelector('div').appendChild(node('div', 'qi-bar is-small', `<i style="width:${pct}%"></i>`))
    }
    if (['member', 'invited', 'other_team'].includes(s)) {
      const open = button('qi-btn is-primary', s === 'other_team' ? 'Open your team' : 'Open quest', 'arrowRight')
      open.onclick = async () => { done(true); await landOn(res.district.id) }
      actions.appendChild(open)
    }
    if (res.canSave) actions.appendChild(saveButton(id, res, msg))
    if (s === 'busy' && res.busy) {
      const back = button('qi-btn is-quiet', `Go to ${res.busy.name}`, 'arrowRight')
      back.onclick = () => { done(false); goDistrict(res.busy.wardId, res.busy.id) }
      actions.appendChild(back)
    }
    if (s === 'locked' && res.homeBase) {
      const hb = button('qi-btn is-quiet', 'Go to Home Base', 'arrowRight')
      hb.onclick = () => { done(false); goDistrict(res.homeBase.wardId, res.homeBase.id) }
      actions.appendChild(hb)
    }
  }

  if (res.alternatives?.length) {
    sheet.appendChild(node('div', 'rl-sec', `<span>Teams with a spot here</span><span>${res.alternatives.length}</span>`))
    const list = node('div', 'qi-alts')
    for (const alt of res.alternatives) {
      const row = node('div', 'qi-alt')
      row.appendChild(districtArtCanvas(res.district, 44, 44))
      row.appendChild(node('div', 'qi-alt-copy', `<b>${alt.openSpots} spot${alt.openSpots === 1 ? '' : 's'} open</b><span>${esc(`${alt.progress} / ${alt.target} · team of ${alt.joined}`)}</span>`))
      const join = node('button', 'rl-act is-invite', '<span>View</span>')
      join.type = 'button'
      // Each team is joined through its own shared link, never directly.
      join.onclick = () => { sheet.querySelectorAll(':scope > :not(.rl-grab):not(.sheet-x)').forEach((n) => n.remove()); sheet.appendChild(node('p', 'qi-loading', 'Opening…')); load(sheet, alt.shareId, opts) }
      row.appendChild(join)
      list.appendChild(row)
    }
    sheet.appendChild(list)
  }

  // Nothing to do here: the × and the handle close it, no extra button.
  if (actions.childElementCount) sheet.append(actions)
  sheet.append(msg)
}

function saveButton(id, res, msg) {
  const wrap = node('div', 'qi-save')
  const paint = (saved) => {
    wrap.replaceChildren()
    if (saved) {
      wrap.appendChild(node('span', 'qi-saved', `${rcIcon('check')}Saved for your next district`))
      const manage = node('button', 'rl-link', 'Manage')
      manage.type = 'button'
      manage.onclick = () => { hideOverlay(); openSavedInvites() }
      wrap.appendChild(manage)
      return
    }
    const save = button('qi-btn is-primary', res.state === 'locked' ? 'Save for when it opens'
      : res.busy ? 'Save for next district' : 'Tell me when a spot opens', 'bookmark')
    save.onclick = async () => {
      save.disabled = true
      const r = await call('saveQuestInvite', { agentNo: getAgentNo(), id })
      if (r?.success) { toast("Saved. We'll tell you if a spot is open when you're free."); paint(true); return }
      save.disabled = false
      msg.textContent = inviteErrorText(r?.error)
    }
    wrap.appendChild(save)
  }
  paint(!!res.saved)
  return wrap
}

/** Saved invites: what is saved, until when, and Remove. */
export function openSavedInvites() {
  const sheet = node('div', 'sheet qi-sheet qi-saved-sheet')
  sheet.appendChild(node('h3', 'qi-title', 'Saved invites'))
  const list = node('div', 'qi-saved-list', '<p class="qi-loading">Loading…</p>')
  sheet.appendChild(list)
  showOverlay(asBottomSheet(sheet, hideOverlay))
  call('listSavedQuestInvites', { agentNo: getAgentNo() }).then((r) => {
    list.replaceChildren()
    if (!r?.success) { list.appendChild(node('p', 'qi-msg', "Couldn't load your saved invites.")); return }
    if (!r.saved.length) { list.appendChild(node('p', 'qi-empty', 'Nothing saved. On an invite you can\'t join yet, tap Save for next district.')); return }
    for (const s of r.saved) {
      const row = node('div', 'qi-alt')
      row.appendChild(districtArtCanvas({ id: s.districtId, name: s.districtName, wardId: s.wardId }, 44, 44))
      const days = Math.max(1, Math.ceil((Date.parse(s.expiresAt) - Date.now()) / 86400000))
      row.appendChild(node('div', 'qi-alt-copy', `<b>${esc(s.districtName)}</b><span>${days} day${days === 1 ? '' : 's'} left</span>`))
      const btns = node('div', 'qi-row-btns')
      if (s.shareId) {
        const open = node('button', 'rl-act is-invite', '<span>Open</span>')
        open.type = 'button'
        open.onclick = () => openQuestInvite(s.shareId)
        btns.appendChild(open)
      }
      const remove = node('button', 'rl-act is-quiet', '<span>Remove</span>')
      remove.type = 'button'
      remove.onclick = async () => {
        remove.disabled = true
        const x = await call('removeSavedQuestInvite', { agentNo: getAgentNo(), districtId: s.districtId })
        if (x?.success) row.remove(); else remove.disabled = false
        if (!list.querySelector('.qi-alt')) list.appendChild(node('p', 'qi-empty', 'Nothing saved.'))
      }
      btns.appendChild(remove)
      row.appendChild(btns)
      list.appendChild(row)
    }
  })
}

