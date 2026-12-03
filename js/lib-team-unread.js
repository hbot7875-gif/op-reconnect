// IS LOVE BLIND? — the Team GC count on the main notification bell.
//
// One number: unread messages in your own side's Team GC from other agents
// (the server's capped count, which never includes your own messages). It
// comes from:
//   • the event view (getLibEvent.teamChat.unread), which the app already
//     loads, so a refresh needs no extra request;
//   • the side's Realtime doorbell (the same contentless ping the chat
//     listens to). A ring only means "something changed", so it triggers one
//     small capped read (getLibTeamUnread), at most once every 30 s. A quiet
//     chat costs nothing, and there's no timer.
// While the Team GC is open on screen the count is 0 and rings are ignored;
// opening it clears the bell (the chat moves the server's read marker too).
import { libCall } from './love-is-blind-data.js'
import { subscribeChannel, realtimeAvailable } from './run-ami-realtime.js'

const MIN_GAP_MS = 30_000

let count = 0
let mentions = [] // [{ id, by, snippet }] newest first, unread only
let reading = false
let readEndedAt = 0
let lastFetch = 0
let fetchTimer = null
let sub = null
let subTopic = null
const listeners = new Set()

const clampN = (n) => Math.max(0, Math.floor(Number(n) || 0))
function notify() { for (const fn of listeners) { try { fn(libTeamUnread()) } catch (e) { console.error(e) } } }
function set(n, ms = []) {
  const v = clampN(n)
  const list = Array.isArray(ms) ? ms.filter((m) => Number.isSafeInteger(Number(m?.id))).slice(0, 3) : []
  const same = v === count && JSON.stringify(list) === JSON.stringify(mentions)
  count = v; mentions = list
  if (!same) notify()
}

/** What the bell shows: 0 while the agent is reading the Team GC. */
export const libTeamUnread = () => (reading ? 0 : count)
/** Unread @mentions of this agent (the bell lists them; tapping jumps). */
export const libTeamMentions = () => (reading ? [] : mentions)
export const libTeamUnreadCapped = (n) => n >= 10 ? '10+' : String(n)

export function onLibTeamUnread(fn) { listeners.add(fn); return () => listeners.delete(fn) }

/** From the event view. `startedAt`: when that request was sent, so a reply
 *  that left before the agent last read the chat can't bring an old count
 *  back. Also keeps the doorbell on this agent's side (or closes it). */
export function syncLibTeamUnread(view, startedAt = Date.now()) {
  const tc = view?.enabled && view.me?.team ? view.teamChat : null
  if (!reading && startedAt >= readEndedAt) set(tc ? tc.unread : 0, tc?.mentions)
  const topic = tc?.open && tc.topic && realtimeAvailable() ? tc.topic : null
  if (topic === subTopic) return
  sub?.close(); sub = null; subTopic = topic
  if (topic) sub = subscribeChannel(`lib:${topic}`, (nudge) => { if (nudge) onRing() })
}

/** The Team GC is (or stops being) on screen. Opening clears the bell. */
export function setLibTeamReading(on) {
  if (on === reading) return
  reading = on
  if (on) { count = 0; mentions = []; clearTimeout(fetchTimer); fetchTimer = null } else readEndedAt = Date.now()
  notify()
}

function onRing() {
  if (reading || fetchTimer) return
  // At least a moment after the ring, so a mention saved with the message is there.
  const wait = Math.max(1500, lastFetch + MIN_GAP_MS - Date.now())
  fetchTimer = setTimeout(fetchNow, wait)
}

async function fetchNow() {
  fetchTimer = null
  if (reading) return
  if (typeof document !== 'undefined' && document.hidden) { lastFetch = 0; return } // the next visible refresh brings it
  lastFetch = Date.now()
  const sent = lastFetch
  const r = await libCall('getLibTeamUnread').catch(() => null)
  if (r?.success && !reading && sent >= readEndedAt) set(r.unread, r.mentions)
}

/** Tests only. */
export function _resetLibTeamUnread() {
  sub?.close(); sub = null; subTopic = null
  clearTimeout(fetchTimer); fetchTimer = null
  count = 0; mentions = []; reading = false; readEndedAt = 0; lastFetch = 0
  listeners.clear()
}
