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

// Helping Zone red dot for Guides with Happy to help on: the server sends
// when a new agent on Home Base last asked for help in public
// (state.player.guideHelpAt); the device keeps when it last opened the Zone.
const zoneKey = () => `rc_guide_zone_seen:${getAgentNo() || ''}`
const ms = (v) => { const t = Date.parse(v || ''); return Number.isFinite(t) ? t : 0 }

export function guideHelpFresh(state) {
  const at = ms(state?.player?.guideHelpAt)
  if (!at) return false
  let seen = 0
  try { seen = ms(localStorage.getItem(zoneKey())) } catch { /* private mode */ }
  return at > seen
}

/** Opening the Zone clears the dot up to the newest ask it knows of. */
export function markGuideZoneSeen(state) {
  const at = ms(state?.player?.guideHelpAt)
  if (!at) return
  try { if (at > ms(localStorage.getItem(zoneKey()))) localStorage.setItem(zoneKey(), new Date(at).toISOString()) } catch { /* private mode */ }
}
