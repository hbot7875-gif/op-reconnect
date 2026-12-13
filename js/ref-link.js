// ARMY Connector links: hopetrackers.org/j/<code> → /game?ref=<code>. The
// code is kept on this device for 30 days (through sign-in pages and an
// "Open in browser" hop from Instagram) and prefilled on the sign-up form.
// Nothing is recorded for the click; only a registration counts.
import { cleanRefCode } from '../supabase/functions/op-reconnect/lib/community-tags-rules.js'

const KEY = 'rc_ref_code'
const KEEP_MS = 30 * 86_400_000

/** At boot: keep a ?ref= from the URL, if there is one. */
export function rememberRef(search = globalThis.location?.search || '', storage = globalThis.localStorage, now = Date.now()) {
  const code = cleanRefCode(new URLSearchParams(search).get('ref'))
  if (!code) return null
  try { storage.setItem(KEY, JSON.stringify({ code, at: now })) } catch { /* private mode: the URL still has it */ }
  return code
}

/** The remembered code (or the one still in the URL), else null. */
export function readRef(storage = globalThis.localStorage, now = Date.now(), search = globalThis.location?.search || '') {
  const inUrl = cleanRefCode(new URLSearchParams(search).get('ref'))
  if (inUrl) return inUrl
  try {
    const v = JSON.parse(storage.getItem(KEY) || 'null')
    return v && cleanRefCode(v.code) && now - Number(v.at) < KEEP_MS ? v.code : null
  } catch { return null }
}
