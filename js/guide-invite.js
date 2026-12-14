// HT Guide invite on the bell: shown to agents who meet the Guide rule but
// haven't switched on Happy to help (state.player.guideInvite, from the poll,
// no extra call). "Not now" is remembered on this device only.
import { getAgentNo } from './session.js'

const key = () => `rc_guide_invite_seen:${getAgentNo() || ''}`

export function guideInviteUnseen(state) {
  if (state?.player?.guideInvite !== true) return false
  try { return !localStorage.getItem(key()) } catch { return true }
}

export function markGuideInviteSeen() {
  try { localStorage.setItem(key(), String(Date.now())) } catch { /* private mode */ }
}
