// The agent's own invite code, remembered on this phone from a reply already
// in hand (Agent Card share, ARMY Connector, Ambassador), so the visual guides
// can stamp it without asking the server again. It's the public code that
// goes in every invite link, nothing private.
import { getAgentNo } from './session.js'
import { cleanRefCode } from '../supabase/functions/op-reconnect/lib/community-tags-rules.js'

const key = () => `rc_ref_code:${getAgentNo() || ''}`

export function rememberRefCode(code) {
  const c = cleanRefCode(code)
  if (!c) return
  try { localStorage.setItem(key(), c) } catch { /* private mode: fine */ }
}

export function knownRefCode() {
  try { return cleanRefCode(localStorage.getItem(key())) } catch { return null }
}
