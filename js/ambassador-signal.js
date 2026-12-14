// Instagram account decisions on the bell: what the HT team decided about an
// account the agent added (verified, or what to add or fix in the bio). Read
// from the player row the game state already carries (no extra call); seen
// marks live on this device, per agent, so nothing is written to the server.
import { getAgentNo } from './session.js'
import { signalEntries, unseenSignals } from './ambassador-signal-rules.js'

const key = () => `rc_amb_sig_seen:${getAgentNo() || ''}`
function readSeen() { try { return JSON.parse(localStorage.getItem(key()) || '{}') || {} } catch { return {} } }

export function ambassadorSignalsUnseen(state) {
  return unseenSignals(signalEntries(state), readSeen())
}

export function markAmbassadorSignalSeen(entries) {
  const seen = readSeen()
  for (const e of entries) seen[e.i] = e.at
  const keys = Object.keys(seen)
  if (keys.length > 20) for (const k of keys.slice(0, keys.length - 20)) delete seen[k]
  try { localStorage.setItem(key(), JSON.stringify(seen)) } catch { /* private mode */ }
}
