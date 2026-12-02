// Keeping a Quest invite through sign-in, sign-up, tracker connection and a
// switch of browser. The id stays in the address (/game?invite=<id>) until
// the agent joins, saves or puts it aside, because the address is the one
// thing "Open in Chrome" carries out of Instagram's or X's browser. Local
// storage is a second copy for this browser; the account keeps a third
// (rc_players.quest_invite) for other browsers and phones.
const ID = /^[A-Za-z0-9_-]{22}$/
const KEY = 'rc_quest_invite'
const DAY = 86400000

/** The invite id in a query string, or null. */
export function inviteFromSearch(search) {
  try {
    const id = new URLSearchParams(search || '').get('invite') || ''
    return ID.test(id) ? id : null
  } catch { return null }
}

/** The address without ?invite, once it has been dealt with. */
export function withoutInvite(href) {
  const u = new URL(href)
  if (!u.searchParams.has('invite')) return null
  u.searchParams.delete('invite')
  return u.pathname + (u.search ? u.search : '') + u.hash
}

export function rememberInvite(id, storage, now = Date.now()) {
  if (!ID.test(String(id || ''))) return
  try { storage.setItem(KEY, JSON.stringify({ id, at: now })) } catch { /* no storage */ }
}

/** This browser's copy, for 7 days. */
export function storedInvite(storage, now = Date.now()) {
  try {
    const v = JSON.parse(storage.getItem(KEY) || 'null')
    return v && ID.test(String(v.id || '')) && now - Number(v.at) <= 7 * DAY ? v.id : null
  } catch { return null }
}

export function forgetInvite(storage) {
  try { storage.removeItem(KEY) } catch { /* no storage */ }
}

/** Which invite to open now: the address first, then this browser, then the
 *  account (another browser or phone). Each id opens once per tab session. */
export function inviteToOpen({ search, local, session, accountInvite }, now = Date.now()) {
  const id = inviteFromSearch(search) || storedInvite(local, now) || (ID.test(String(accountInvite || '')) ? accountInvite : null)
  if (!id) return null
  try { if (session.getItem(`rc_qi_opened:${id}`)) return null; session.setItem(`rc_qi_opened:${id}`, '1') } catch { /* open anyway */ }
  return id
}

/** Inside Instagram's or X's own browser, where a sign-in doesn't carry over
 *  to the phone's normal browser. */
export function inAppBrowser(ua = globalThis.navigator?.userAgent || '') {
  if (/Instagram/i.test(ua)) return 'Instagram'
  if (/FBAN|FBAV/i.test(ua)) return 'Facebook'
  if (/\bTwitter\b|TwitterAndroid/i.test(ua)) return 'X'
  return null
}

/** An Android intent that opens this same address in Chrome. */
export function chromeIntent(href) {
  const u = new URL(href)
  return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=${u.protocol.replace(':', '')};package=com.android.chrome;end`
}
