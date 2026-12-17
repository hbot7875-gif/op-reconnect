// Bell entries for what used to pop up over the game. Same "seen" keys as
// the pop-ups, so nobody is told twice. No server call: everything is in
// the state already.
//   everyone invited   the group chats
//   everyone           the Moon Station mode check (also in Settings)
//   Home Base agents   Red Zone result, Birthday Era Card, MAMA live
// (Agents past Home Base get the Red Zone and Birthday Era as pop-ups.)
import { el, esc, getState, hideOverlay, setState, showOverlay } from './state.js'
import { getAgentNo } from './session.js'
import { birthdayPopupCard, birthdayPopupCopy, markBirthdayPopupSeen, specialErasPopup } from './birthday-era-popup.js'
import { liveVoteUrl, markMamaPopupSeen, MAMA_POPUP_COPY } from '../supabase/functions/op-reconnect/lib/mama-live-rules.js'
import { markGcInviteDone, GC_INVITE_COPY, GC_LINKS } from './gc-invite-rules.js'
import { markGcBellSeen } from './beginner-rules.js'
import { bellNewsIds, eraBellId, markModeReviewSeen, markRedZoneResultSeen, modeReviewCopy, redZoneResultCopy } from './bell-news-rules.js'

/** [{ key, title, body, seen(), links?, acts? }], in bellNewsIds order. */
export function beginnerNews(state) {
  const agentNo = getAgentNo()
  let store
  try { store = localStorage } catch { return [] }
  const build = {
    gc: () => ({
      title: GC_INVITE_COPY.title, body: 'Other ARMYs answer questions in the Discussion GC. News and updates come in the Main GC.',
      links: [[GC_INVITE_COPY.updates, GC_LINKS.updates], [GC_INVITE_COPY.discussion, GC_LINKS.discussion]],
      joined: () => markGcInviteDone(store, agentNo), seen: () => markGcBellSeen(store, agentNo),
    }),
    mode: () => {
      const review = state.modeReview
      const copy = modeReviewCopy(review)
      return {
        title: copy.title, body: copy.body,
        acts: [['Check mode', () => import('./ui-hud.js').then((m) => m.openModeSheet(getState() || state))]],
        seen: () => markModeReviewSeen(store, agentNo, review),
      }
    },
    redzone: () => {
      const resolved = state.bomb.resolvedDefuse
      const copy = redZoneResultCopy(resolved)
      return {
        title: copy.title, body: copy.body,
        acts: [['See result', () => import('./bomb-sheet.js').then((m) => showOverlay(m.defuseResultSheet(resolved)))]],
        seen: () => markRedZoneResultSeen(store, resolved),
      }
    },
    era: () => {
      const special = specialErasPopup(state)
      const card = special ? null : birthdayPopupCard(state)
      const eraId = eraBellId(state)
      const copy = card ? birthdayPopupCopy(card) : null
      return {
        title: copy?.title || special.heading, body: copy?.body || 'There’s a special Era Card in the City right now.',
        seen: () => markBirthdayPopupSeen(store, agentNo, eraId),
      }
    },
    mama: () => ({
      title: MAMA_POPUP_COPY.heading, body: MAMA_POPUP_COPY.text,
      links: [[MAMA_POPUP_COPY.button, liveVoteUrl(state.mamaLive)]], seen: () => markMamaPopupSeen(state.mamaLive, store),
    }),
  }
  return bellNewsIds(state, store, agentNo).map((key) => ({ key, ...build[key]() }))
}
export const beginnerBellCount = (state) => beginnerNews(state).length

/** Built when the bell sheet opens (ui-hud.js invitesSheet). */
export function beginnerBellBlocks(state) {
  return beginnerNews(state).map((n) => {
    // The Birthday Era entry counts as seen once the bell has shown it, so
    // the pop-up never repeats it after Home Base is restored.
    if (n.key === 'era') n.seen()
    const block = el('div', 'bd-block', `<div class="bd-block-head">${esc(n.title)}</div><p class="muted invite-body">${esc(n.body)}</p>`)
    const actions = el('div', `invite-actions${(n.links || []).length > 1 ? ' is-stack' : ''}`)
    const done = () => { n.seen(); hideOverlay(); setState(getState()) }
    for (const [label, run] of n.acts || []) {
      const b = el('button', 'btn btn-primary', esc(label))
      b.type = 'button'
      b.onclick = () => { n.seen(); hideOverlay(); setState(getState()); run() }
      actions.appendChild(b)
    }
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
