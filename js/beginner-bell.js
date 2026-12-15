// For agents still on Home Base: what used to pop up over the game, as quiet
// bell entries instead. Same "seen" keys as the pop-ups, so nobody is told
// twice. No server call: everything is in the state already.
import { el, esc, getState, hideOverlay, setState } from './state.js'
import { getAgentNo } from './session.js'
import { birthdayPopupCard, birthdayPopupCopy, birthdayPopupSeen, markBirthdayPopupSeen, specialErasPopup, SPECIAL_ERAS_POPUP_ID } from './birthday-era-popup.js'
import { liveVoteUrl, mamaPopupDue, markMamaPopupSeen, MAMA_POPUP_COPY } from '../supabase/functions/op-reconnect/lib/mama-live-rules.js'
import { markGcInviteDone, GC_INVITE_COPY, GC_LINKS } from './gc-invite-rules.js'
import { gcBellDue, isBeginner, markGcBellSeen } from './beginner-rules.js'

/** [{ key, title, body, seen(), links? }] */
export function beginnerNews(state) {
  const agentNo = getAgentNo()
  let store
  try { store = localStorage } catch { return [] }
  if (!agentNo || !state?.joined) return []
  const out = []
  if (gcBellDue(store, agentNo)) {
    out.push({
      key: 'gc', title: GC_INVITE_COPY.title, body: 'Other ARMYs answer questions in the Discussion GC. News and updates come in the Main GC.',
      links: [[GC_INVITE_COPY.updates, GC_LINKS.updates], [GC_INVITE_COPY.discussion, GC_LINKS.discussion]],
      joined: () => markGcInviteDone(store, agentNo), seen: () => markGcBellSeen(store, agentNo),
    })
  }
  if (!isBeginner(state)) return out
  const special = specialErasPopup(state)
  const card = special ? null : birthdayPopupCard(state)
  const eraId = special ? SPECIAL_ERAS_POPUP_ID : card?.id
  if (eraId && !birthdayPopupSeen(store, agentNo, eraId)) {
    const copy = card ? birthdayPopupCopy(card) : null
    out.push({
      key: 'era', title: copy?.title || special.heading, body: copy?.body || 'There’s a special Era Card in the City right now.',
      seen: () => markBirthdayPopupSeen(store, agentNo, eraId),
    })
  }
  if (state.mamaLive?.state === 'live' && mamaPopupDue(state.mamaLive, store)) {
    out.push({
      key: 'mama', title: MAMA_POPUP_COPY.heading, body: MAMA_POPUP_COPY.text,
      links: [[MAMA_POPUP_COPY.button, liveVoteUrl(state.mamaLive)]], seen: () => markMamaPopupSeen(state.mamaLive, store),
    })
  }
  return out
}
export const beginnerBellCount = (state) => beginnerNews(state).length

export function beginnerBellBlocks(state) {
  return beginnerNews(state).map((n) => {
    const block = el('div', 'bd-block', `<div class="bd-block-head">${esc(n.title)}</div><p class="muted invite-body">${esc(n.body)}</p>`)
    const actions = el('div', `invite-actions${(n.links || []).length > 1 ? ' is-stack' : ''}`)
    const done = () => { n.seen(); hideOverlay(); setState(getState()) }
    for (const [label, url] of n.links || []) {
      const a = el('a', 'btn btn-primary', esc(label))
      a.href = url
      a.target = '_blank'
      a.rel = 'noopener'
      a.onclick = () => { n.joined?.(); done() }
      actions.appendChild(a)
    }
    const ok = el('button', 'btn btn-ghost', 'Got it')
    ok.onclick = done
    actions.appendChild(ok)
    block.appendChild(actions)
    return block
  })
}
