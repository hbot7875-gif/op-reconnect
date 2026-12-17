// The pop-up queue's rules (pure: no DOM, so Node tests can run them).
//
// Every automatic pop-up in the game goes through popup-queue.js, one at a
// time, in the priority order of its list. These rules decide whether one
// may be tried at all right now:
//
//   essential     warnings that can cost the agent something (ARMY Bomb,
//                 a lapsed district, a refused certificate)
//   achievement   their own moments (level-up, badges, rewards, results).
//                 beginners: false = agents on Home Base get it on the bell
//                 instead (beginner-bell.js), e.g. the Red Zone result.
//   announcement  everything else: news about the game. Never for agents
//                 still on Home Base, at most one per session and two per
//                 KST day. A launch announcement (launchAt) is only for
//                 agents who joined before that launch, and only for
//                 LAUNCH_WINDOW_DAYS after it, so a new device or a later
//                 Home Base restore never brings an old one back.
//
// The Moon Station mode check is not a pop-up any more: bell + Settings.
//
// Nothing here marks anything seen: each pop-up keeps its own existing
// "seen" record and writes it only when it is actually put on screen.

export const TIERS = Object.freeze(['essential', 'achievement', 'announcement'])
export const SESSION_LIMIT = 1
export const DAY_LIMIT = 2
export const LAUNCH_WINDOW_DAYS = 30
const DAY_MS = 86_400_000

/** Every automatic pop-up, in priority order. launchAt: the day that
 *  feature went live (its announcement is for agents who joined before it,
 *  for LAUNCH_WINDOW_DAYS). popup-queue.js supplies each one's show(). */
export const POPUP_LIST = Object.freeze([
  // Warnings that can cost the agent something.
  { id: 'bomb', tier: 'essential' },
  { id: 'lapse', tier: 'essential' },
  { id: 'certificate', tier: 'essential' },
  // Their own moments.
  { id: 'level', tier: 'achievement' },
  { id: 'redzone', tier: 'achievement', beginners: false }, // Home Base agents: on the bell
  { id: 'badges', tier: 'achievement' },
  { id: 'war-unlock', tier: 'achievement' },
  { id: 'tag-rewards', tier: 'achievement' },
  { id: 'golden-corner', tier: 'achievement' },
  // News about the game (existing agents; 1 a session, 2 a day).
  { id: 'social', tier: 'announcement' },
  { id: 'mama-team', tier: 'announcement' },
  { id: 'mama-live', tier: 'announcement' },
  { id: 'birthday-era', tier: 'announcement' },
  { id: 'community-tags', tier: 'announcement' },
  { id: 'war-launch', tier: 'announcement', launchAt: '2026-10-25T00:00:00Z' },
  { id: 'exam-mode', tier: 'announcement', launchAt: '2026-08-22T00:00:00Z' },
])

/** Screens where a pop-up would interrupt: a game, a chat-like room,
 *  account setup (Settings holds the streaming connections). */
export const BUSY_SCREENS = Object.freeze(['runami', 'settings', 'recelebrate', 'libvenue', 'libdebate', 'libbattle', 'bulletin'])

/** Is anything on screen that a pop-up must not cover? */
export function interrupting({ overlayOpen = false, playing = false, screen = '', hidden = false } = {}) {
  return !!(overlayOpen || playing || hidden || BUSY_SCREENS.includes(screen))
}

/** May this pop-up be tried now? `ctx`: { beginner, joinedAt, now, session, day }. */
export function allowed(popup, ctx = {}) {
  if (!popup || !TIERS.includes(popup.tier)) return false
  if (popup.beginners === false && ctx.beginner) return false
  if (popup.tier !== 'announcement') return true
  if (ctx.beginner) return false
  if ((ctx.session || 0) >= SESSION_LIMIT || (ctx.day || 0) >= DAY_LIMIT) return false
  if (popup.launchAt) {
    const launch = Date.parse(popup.launchAt)
    const joined = Date.parse(ctx.joinedAt || '')
    const now = Number(ctx.now) || Date.now()
    // Unknown join date: treat as new (no old launch news).
    if (!Number.isFinite(joined) || !(joined < launch)) return false
    if (now > launch + LAUNCH_WINDOW_DAYS * DAY_MS) return false
  }
  return true
}

/**
 * Show at most one: the first in `list` (already in priority order) that is
 * allowed and whose show(state) puts it on screen (returns true). show() does
 * its own "is it due / already seen" check and writes its own seen record
 * only when it shows. Returns the popup shown, or null.
 */
export function runQueue(list, state, ctx = {}) {
  if (interrupting(ctx)) return null
  for (const popup of list) {
    if (!allowed(popup, ctx)) continue
    let shown = false
    try { shown = popup.show(state) === true } catch (e) { console.error(`pop-up ${popup.id} failed:`, e) }
    if (shown) return popup
  }
  return null
}

/** The day counter, as stored: "YYYY-MM-DD:n" for the KST day. */
export const kstDay = (now = Date.now()) => new Date(Number(now) + 9 * 3600_000).toISOString().slice(0, 10)
export function readDayCount(raw, now = Date.now()) {
  const [day, n] = String(raw || '').split(':')
  return day === kstDay(now) ? Math.max(0, Number(n) || 0) : 0
}
export const writeDayCount = (count, now = Date.now()) => `${kstDay(now)}:${count}`

// ── Per-agent counters (session + KST day), with the storage passed in ──
export const DAY_KEY = 'rc_popup_day:'
export const SESSION_KEY = 'rc_popup_session:'

/** { session, day } for this agent. A broken store reads as "limit reached". */
export function readCounts(session, local, agentNo, now = Date.now()) {
  let s = 0
  let d = DAY_LIMIT
  try { s = Number(session.getItem(SESSION_KEY + agentNo)) || 0 } catch { s = SESSION_LIMIT }
  try { d = readDayCount(local.getItem(DAY_KEY + agentNo), now) } catch { d = DAY_LIMIT }
  return { session: s, day: d }
}
export function countAnnouncement(session, local, agentNo, now = Date.now()) {
  const c = readCounts(session, local, agentNo, now)
  try { session.setItem(SESSION_KEY + agentNo, String(c.session + 1)) } catch { /* none */ }
  try { local.setItem(DAY_KEY + agentNo, writeDayCount(c.day + 1, now)) } catch { /* none */ }
}

// ── Level-ups waiting to be shown ──────────────────────────────────────
// The server sends a level-up once (its latch moves on), so one held back
// by a match or an open sheet is kept on the device, per agent, until it
// is on screen: closing the app first no longer loses it.
export const LEVEL_KEY = 'rc_pending_level:'
// The highest level already celebrated: a stale copy of an old levelUp
// riding along in a local state update never plays it twice.
export const CELEBRATED_KEY = 'rc_celebrated_level:'
const celebrated = (local, agentNo) => { try { return Number(local.getItem(CELEBRATED_KEY + agentNo)) || 0 } catch { return 0 } }

export function readPendingLevels(local, agentNo) {
  try {
    const list = JSON.parse(local.getItem(LEVEL_KEY + agentNo) || '[]')
    return Array.isArray(list) ? list.filter((x) => Number.isFinite(Number(x?.levelUp?.level))) : []
  } catch { return [] }
}
/** Add one (once per level), oldest first. */
export function addPendingLevel(local, agentNo, levelUp, rankTitle = '', notBefore = 0) {
  const list = readPendingLevels(local, agentNo)
  if (!levelUp || list.some((x) => x.levelUp.level === levelUp.level) || levelUp.level <= celebrated(local, agentNo)) return list
  list.push({ levelUp, rankTitle, notBefore })
  list.sort((a, b) => a.levelUp.level - b.levelUp.level)
  try { local.setItem(LEVEL_KEY + agentNo, JSON.stringify(list)) } catch { /* memory only */ }
  return list
}
/** The next one ready to show (not held), or null. */
export function nextPendingLevel(local, agentNo, now = Date.now()) {
  return readPendingLevels(local, agentNo).find((x) => !(Number(x.notBefore) > now)) || null
}
/** It is on screen: drop it and remember it was celebrated. */
export function removePendingLevel(local, agentNo, level) {
  try { if (level > celebrated(local, agentNo)) local.setItem(CELEBRATED_KEY + agentNo, String(level)) } catch { /* none */ }
  const list = readPendingLevels(local, agentNo).filter((x) => x.levelUp.level !== level)
  try { list.length ? local.setItem(LEVEL_KEY + agentNo, JSON.stringify(list)) : local.removeItem(LEVEL_KEY + agentNo) } catch { /* none */ }
}
