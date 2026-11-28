// LOVE IS BLIND? invite links: hopetrackers.org/love-is-blind?inv=AB2CD3.
// The code is kept on this device (through the event page, sign-in and
// onboarding) and sent once with registerAgent, which links the new agent
// to the inviter on the server. Nothing is rewarded for the click itself.
import { cleanInviteCode } from '../supabase/functions/op-reconnect/lib/love-is-blind-rules.js'

const KEY = 'rc_lib_invite'
const KEEP_MS = 21 * 86_400_000

export const LIB_PAGE_URL = 'https://hopetrackers.org/love-is-blind'
export const libInviteUrl = (code) => (cleanInviteCode(code) ? `${LIB_PAGE_URL}?inv=${cleanInviteCode(code)}` : LIB_PAGE_URL)

/** At boot: keep an ?inv= from the URL, if there is one. */
export function rememberLibInvite(search = globalThis.location?.search || '', storage = globalThis.localStorage, now = Date.now()) {
  const code = cleanInviteCode(new URLSearchParams(search).get('inv'))
  if (!code) return null
  try { storage.setItem(KEY, JSON.stringify({ code, at: now })) } catch { /* private mode: no invite */ }
  return code
}

/** The remembered code, or null once it is old or unreadable. */
export function readLibInvite(storage = globalThis.localStorage, now = Date.now()) {
  try {
    const v = JSON.parse(storage.getItem(KEY) || 'null')
    return v && cleanInviteCode(v.code) && now - Number(v.at) < KEEP_MS ? v.code : null
  } catch { return null }
}
