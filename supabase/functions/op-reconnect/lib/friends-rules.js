// Friends (Phase 2): the pure parts, shared by the edge function and tests.
// Nothing here reads the database. Rows come from rc_friends_view /
// rc_friends_page (migration 20261208120000) and leave as public views:
// card key, codename, photo, district + progress only when the friend shows
// it — never an agent number.
import { inviteAvailability } from './agent-card-rules.js'

export const FRIEND_ACTIONS = Object.freeze(['request', 'accept', 'decline', 'cancel', 'remove'])
export const FRIEND_STATES = Object.freeze(['none', 'sent', 'received', 'friends'])
export const FRIENDS_PAGE = 30
export const FRIENDS_MAX = 300
export const FRIEND_RESEND_DAYS = 7

/** Progress only from the friend's own card snapshot, and only when it is
 *  about the district they are restoring now. */
export function snapshotPercent(live, districtId) {
  if (!live || !districtId || live.d !== districtId) return null
  const p = Number(live.p)
  return Number.isFinite(p) ? Math.max(0, Math.min(100, Math.round(p))) : null
}

const photoOf = (row, art) => (art?.artworkUrl ? { artworkUrl: art.artworkUrl, artFrame: art.artFrame || null, crop: row.crop || null } : null)

/* ── Phase 1: what a row says about the friend ───────────────────────────
   The database already left out anything the friend keeps private
   (rc_friend_extra, migration 20261213120000); these only shape it. */

export const FRIEND_MODES = Object.freeze(['exam', 'easy', 'steady', 'medium', 'hard'])
export const DEADLINE_SHOW_MS = 24 * 3600_000 // "ends in 8h" only inside the last day
export const CHARGE_LOW_MS = 12 * 3600_000 // Low under 12 hours of charge
export const BULLETIN_KINDS = Object.freeze(['team', 'plan', 'playlist', 'ask'])

/** Streaming activity: { onBreak: true } (leave, no dates or reason),
 *  { days } since their latest play in Korean calendar days (0 = today), or
 *  null when hidden (Appear Offline) or they never streamed. */
export function activityOf(x) {
  if (x?.brk === true) return { onBreak: true }
  const d = Number(x?.sd)
  return x && x.sd != null && Number.isFinite(d) ? { days: Math.max(0, Math.floor(d)) } : null
}

/** low | dark from a friend's shared charge, or null (fine, never charged,
 *  or not shared). Auto Feed spends Charge Cells the moment the Bomb runs
 *  dark, so each banked cell counts as hoursPerCell more charge. Only the
 *  word leaves the server, never hours or cells. */
export function chargeStateOf(ch, { now = Date.now(), hoursPerCell = 2 } = {}) {
  const until = Date.parse(ch?.u || '')
  if (!Number.isFinite(until)) return null
  const cells = ch.af === true ? Math.max(0, Math.floor(Number(ch.cells) || 0)) : 0
  const left = until + cells * hoursPerCell * 3600_000 - now
  if (left <= 0) return 'dark'
  return left <= CHARGE_LOW_MS ? 'low' : null
}

/** Whole hours left when the district ends within a day, else null.
 *  msLeft comes from the game's own districtDeadline(). */
export function deadlineHours(msLeft) {
  const ms = Number(msLeft)
  if (!Number.isFinite(ms) || ms <= 0 || ms > DEADLINE_SHOW_MS) return null
  return Math.max(1, Math.ceil(ms / 3600_000))
}

const bulletinOf = (bp) => (bp?.id && BULLETIN_KINDS.includes(bp.k) ? { id: String(bp.id), kind: bp.k } : null)

/** One friend row as the app sees it. districtName(id) → name | null.
 *  viewerQuest: the viewer's active district + quest goal, or null.
 *  msLeftOf(pd) → ms until the friend's shown district ends (the game's
 *  districtDeadline), or null.
 *  @param {any} row
 *  @param {{ art?: any, districtName?: (id: string) => string | null, viewerQuest?: any,
 *    msLeftOf?: (pd: any) => number | null, now?: number, hoursPerCell?: number }} [opts] */
export function friendView(row, { art = null, districtName = () => null, viewerQuest = null, msLeftOf = () => null, now = Date.now(), hoursPerCell = 2 } = {}) {
  const hidden = row.hidden === true
  const districtId = hidden ? null : row.districtId || null
  const name = districtId ? districtName(districtId) : null
  const inv = inviteAvailability(viewerQuest, { districtId, showsDistrict: !hidden })
  const x = row.x || null
  const activity = activityOf(x)
  const onBreak = activity?.onBreak === true
  // A paused district has no clock to show while its owner is away.
  const endsInHours = name && !onBreak && row.pd ? deadlineHours(msLeftOf(row.pd)) : null
  return {
    cardKey: row.cardKey,
    codename: row.codename,
    photo: photoOf(row, art),
    district: name ? { name, pct: snapshotPercent(row.live, districtId), endsInHours } : null,
    noDistrict: !hidden && !districtId,
    hidden,
    invite: inv ? inv.state : null,
    mode: FRIEND_MODES.includes(row.mode) ? row.mode : null,
    activity,
    charge: onBreak ? null : chargeStateOf(x?.ch, { now, hoursPerCell }),
    sameDistrict: !!(name && viewerQuest?.districtId && viewerQuest.districtId === districtId),
    bulletin: bulletinOf(x?.bp),
  }
}

/** A request row (received or sent): who and when. */
export function requestView(row, art = null) {
  return { cardKey: row.cardKey, codename: row.codename, photo: photoOf(row, art), at: row.at || null }
}

export const cleanAction = (a) => (FRIEND_ACTIONS.includes(String(a)) ? String(a) : null)
export const cleanState = (s) => (FRIEND_STATES.includes(String(s)) ? String(s) : 'none')
