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

/** One friend row as the app sees it. districtName(id) → name | null.
 *  viewerQuest: the viewer's active district + quest goal, or null.
 *  @param {any} row
 *  @param {{ art?: any, districtName?: (id: string) => string | null, viewerQuest?: any }} [opts] */
export function friendView(row, { art = null, districtName = () => null, viewerQuest = null } = {}) {
  const hidden = row.hidden === true
  const districtId = hidden ? null : row.districtId || null
  const name = districtId ? districtName(districtId) : null
  const inv = inviteAvailability(viewerQuest, { districtId, showsDistrict: !hidden })
  return {
    cardKey: row.cardKey,
    codename: row.codename,
    photo: photoOf(row, art),
    district: name ? { name, pct: snapshotPercent(row.live, districtId) } : null,
    noDistrict: !hidden && !districtId,
    hidden,
    invite: inv ? inv.state : null,
  }
}

/** A request row (received or sent): who and when. */
export function requestView(row, art = null) {
  return { cardKey: row.cardKey, codename: row.codename, photo: photoOf(row, art), at: row.at || null }
}

export const cleanAction = (a) => (FRIEND_ACTIONS.includes(String(a)) ? String(a) : null)
export const cleanState = (s) => (FRIEND_STATES.includes(String(s)) ? String(s) : 'none')
