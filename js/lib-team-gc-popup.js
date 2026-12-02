// IS LOVE BLIND? — the one-time "Your team GC is now open" announcement.
//
// Order (owner, 2026-12-02): the social identity announcement first; this
// one only after that has been seen (closed, or a username chosen), and
// never stacked on another sheet. The Closer to You letter (Dec 3, 05:30
// IST) is checked before both in main.js, so it always wins. Event
// participants only (a team on their pass), while the team chats are open.
// Dismissal is per device in its own localStorage key; it never blocks the
// event or the chat.
import { getAgentNo } from './session.js'
import { el, esc, hideOverlay, showOverlay } from './state.js'
import { getScreen, goLibBattle } from './router.js'
import { libView, loadLib } from './love-is-blind-data.js'
import { openLibBattleAt } from './screen-lib-battle.js'
import { socialNoticeShownThisSession } from './social-identity-sheet.js'

const KEY = 'rc_lib_team_gc_seen:'
const LINES = ['Chat with your teammates', 'Check your team’s progress', 'View individual contributions', 'Help teammates set up their streaming sources', 'Plan and coordinate for the battle']

/** Pure: is it this agent's turn for the announcement? */
export function teamGcDue({ state, view, seen }) {
  if (seen || !state?.joined) return false
  // The social identity announcement goes first: wait until it has started…
  if (!state.socialPhase || state.socialPhase.phase === 'off') return false
  // …and until this agent has seen it (the server stops sending it then).
  if (state.socialNotice && !state.socialNotice.noticeSeen) return false
  return !!(view?.enabled && view.me?.team && view.teamChat?.open)
}

let busy = false
export async function checkForTeamGcAnnounce(state) {
  const agentNo = getAgentNo()
  if (!agentNo || busy || getScreen()?.name !== 'world') return
  let storage
  try { storage = localStorage } catch { return }
  const seen = (() => { try { return !!storage.getItem(KEY + agentNo) } catch { return true } })()
  if (seen) return
  // The social notice shown this session but not stamped yet: the server
  // may still send it pending in this state; its own close calls us again.
  if (state?.socialNotice && !state.socialNotice.noticeSeen && !socialNoticeShownThisSession()) return
  busy = true
  try {
    const view = libView() || await loadLib()
    const st = state?.socialNotice && socialNoticeShownThisSession() ? { ...state, socialNotice: null } : state
    if (!teamGcDue({ state: st, view, seen })) return
    const overlay = document.getElementById('overlay')
    if (overlay && !overlay.hidden) return
    if (getScreen()?.name !== 'world') return
    try { storage.setItem(KEY + agentNo, new Date().toISOString()) } catch { /* once this session */ }
    const sheet = el('div', 'sheet vt-pop lib-gc-pop', `
      <p class="vt-pop-eyebrow">Is Love Blind?</p>
      <h3 class="vt-pop-title">YOUR TEAM GC IS NOW OPEN! 💌</h3>
      <p class="vt-pop-body">It’s time to get to know your teammates!</p>
      <p class="vt-pop-body">Head over to Streaming Battle → Team to:</p>
      <ul class="lib-gc-list">${LINES.map((l) => `<li>♡ ${esc(l)}</li>`).join('')}</ul>
      <p class="vt-pop-body">Get your side ready. Let’s see which team wins!</p>
      <div class="vt-pop-acts">
        <button type="button" class="vt-pop-btn is-primary" data-gc="go" data-autofocus="true">Go to My Team</button>
        <button type="button" class="vt-pop-btn is-quiet" data-gc="close">Later</button>
      </div>`)
    sheet.querySelector('[data-gc="go"]').onclick = () => { hideOverlay(); openLibBattleAt('team', 'chat'); goLibBattle() }
    sheet.querySelector('[data-gc="close"]').onclick = () => hideOverlay()
    showOverlay(sheet)
  } finally { busy = false }
}
