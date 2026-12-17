import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  POPUP_LIST, BUSY_SCREENS, SESSION_LIMIT, DAY_LIMIT, allowed, interrupting, runQueue, readDayCount, writeDayCount, kstDay,
} from './popup-queue-rules.js'

const NOW = Date.parse('2026-12-17T12:00:00Z')
const DAY = 86_400_000
const tierOf = (id) => POPUP_LIST.find((p) => p.id === id).tier

/** A device and an agent: `due` = pop-ups whose own rules say "show me".
 *  Each fake show() behaves like the real ones: it marks itself seen only
 *  when it opens, and never again after. refresh() = one game-state poll;
 *  newSession() = the app opened again; nextDay() = a KST day later. */
function agent({ joinedAt, beginner = false, due = [], now = NOW }) {
  const seen = []
  const pending = new Set(due)
  const store = { day: '' }
  let session = 0
  let clock = now
  const list = POPUP_LIST.map((p) => ({ ...p, show: () => { if (!pending.has(p.id)) return false; pending.delete(p.id); seen.push(p.id); return true } }))
  const me = {
    seen, pending,
    get beginner() { return beginner }, set beginner(v) { beginner = v },
    refresh(screen = {}) {
      const ctx = { ...screen, beginner, joinedAt, now: clock, session, day: readDayCount(store.day, clock) }
      const shown = runQueue(list, {}, ctx)
      if (shown?.tier === 'announcement') { session++; store.day = writeDayCount(ctx.day + 1, clock) }
      return shown?.id || null
    },
    refreshes(n) { const out = []; for (let i = 0; i < n; i++) { const id = me.refresh(); if (id) out.push(id) } return out },
    newSession() { session = 0 },
    nextDay() { clock += DAY; session = 0 },
  }
  return me
}

test('the list: every pop-up has a tier; warnings first, then personal moments, then news', () => {
  const order = POPUP_LIST.map((p) => p.tier)
  assert.deepEqual([...new Set(order)], ['essential', 'achievement', 'announcement'])
  assert.equal(tierOf('bomb'), 'essential')
  assert.equal(tierOf('level'), 'achievement')
  assert.equal(new Set(POPUP_LIST.map((p) => p.id)).size, POPUP_LIST.length)
  // Every id has its show() in popup-queue.js.
  const src = readFileSync(new URL('./popup-queue.js', import.meta.url), 'utf8')
  for (const p of POPUP_LIST) assert.match(src, new RegExp(`(^|\\s)'?${p.id}'?: `, 'm'), p.id)
})

test('brand-new agent (on Home Base): warnings and their own moments only, no game news', () => {
  const a = agent({
    joinedAt: '2026-12-17T08:00:00Z', beginner: true,
    due: ['level', 'bomb', 'redzone', 'birthday-era', 'community-tags', 'collection-xp', 'help-intro', 'war-launch', 'exam-mode', 'social'],
  })
  const shown = a.refreshes(20)
  assert.deepEqual(shown, ['bomb', 'level', 'redzone']) // one per refresh, in priority order
  // The news stays unseen (not marked on their behalf) and waits.
  for (const id of ['birthday-era', 'community-tags', 'collection-xp', 'help-intro', 'war-launch', 'exam-mode', 'social']) assert.ok(a.pending.has(id), id)
})

test('agent restoring Home Base: current news may start; old launch news never comes back', () => {
  const a = agent({
    joinedAt: '2026-12-10T08:00:00Z', beginner: true,
    due: ['level', 'birthday-era', 'collection-xp', 'help-intro', 'war-launch', 'exam-mode'],
  })
  assert.deepEqual(a.refreshes(5), ['level'])
  a.beginner = false // Home Base restored
  const after = a.refreshes(10)
  assert.deepEqual(after, ['birthday-era']) // one announcement this session
  // Joined after those features launched: their launch pop-ups never show,
  // on this device or any other, however many days pass.
  for (let d = 0; d < 40; d++) { a.nextDay(); a.refreshes(3) }
  for (const id of ['collection-xp', 'help-intro', 'war-launch', 'exam-mode']) assert.ok(a.pending.has(id), id)
})

test('returning older agent: current launch news still comes, one a session, two a day', () => {
  const a = agent({
    joinedAt: '2026-09-01T00:00:00Z',
    due: ['birthday-era', 'community-tags', 'collection-xp', 'help-intro', 'war-launch', 'exam-mode', 'social'],
  })
  assert.equal(SESSION_LIMIT, 1); assert.equal(DAY_LIMIT, 2)
  assert.deepEqual(a.refreshes(10), ['social'])          // session 1
  a.newSession()
  assert.deepEqual(a.refreshes(10), ['birthday-era'])    // session 2, same day
  a.newSession()
  assert.deepEqual(a.refreshes(10), [])                  // 2 today already
  a.nextDay()
  assert.deepEqual(a.refreshes(10), ['community-tags'])
  a.newSession()
  assert.deepEqual(a.refreshes(10), ['collection-xp'])   // launched Nov 24: still in its 30 days
  // Launches more than 30 days old (Help Nov 12, War of Cards Oct 25, Exam
  // mode Aug 22) no longer pop up, even on a new device.
  a.nextDay(); assert.deepEqual(a.refreshes(10), [])
  for (const id of ['help-intro', 'war-launch', 'exam-mode']) assert.ok(a.pending.has(id), id)
})

test('several pending at once: one per refresh, priority order, nothing marked until shown', () => {
  const a = agent({
    joinedAt: '2026-10-01T00:00:00Z',
    due: ['collection-xp', 'birthday-era', 'tag-rewards', 'redzone', 'level', 'mode', 'bomb', 'lapse'],
  })
  // An open sheet / chat / game / Settings / hidden tab: nothing shows, nothing is marked.
  for (const screen of [{ overlayOpen: true }, { playing: true }, { screen: 'settings' }, { screen: 'runami' }, { screen: 'bulletin' }, { hidden: true }]) {
    assert.equal(a.refresh(screen), null)
  }
  assert.equal(a.seen.length, 0)
  assert.deepEqual(a.refreshes(20), ['bomb', 'lapse', 'mode', 'level', 'redzone', 'tag-rewards', 'birthday-era'])
  assert.ok(a.pending.has('collection-xp')) // second announcement waits for the next session
  a.newSession()
  assert.deepEqual(a.refreshes(5), ['collection-xp'])
})

test('rules: caps, launch window, unknown join date, busy screens, day counter', () => {
  const ann = { id: 'x', tier: 'announcement' }
  assert.equal(allowed(ann, { session: 0, day: 0 }), true)
  assert.equal(allowed(ann, { session: 1, day: 0 }), false)
  assert.equal(allowed(ann, { session: 0, day: 2 }), false)
  assert.equal(allowed(ann, { beginner: true }), false)
  assert.equal(allowed({ id: 'b', tier: 'essential' }, { beginner: true, session: 9, day: 9 }), true)
  const launch = { id: 'l', tier: 'announcement', launchAt: '2026-12-01T00:00:00Z' }
  assert.equal(allowed(launch, { joinedAt: null, now: NOW }), false)
  assert.equal(allowed(launch, { joinedAt: '2026-12-02T00:00:00Z', now: NOW }), false)
  assert.equal(allowed(launch, { joinedAt: '2026-11-02T00:00:00Z', now: NOW }), true)
  assert.equal(allowed(launch, { joinedAt: '2026-11-02T00:00:00Z', now: Date.parse('2027-01-05T00:00:00Z') }), false)
  for (const s of BUSY_SCREENS) assert.equal(interrupting({ screen: s }), true)
  assert.equal(interrupting({ screen: 'world' }), false)
  assert.equal(interrupting({ screen: 'district' }), false)
  assert.equal(readDayCount(writeDayCount(2, NOW), NOW), 2)
  assert.equal(readDayCount(writeDayCount(2, NOW), NOW + DAY), 0)
  assert.equal(kstDay(Date.parse('2026-12-17T15:30:00Z')), '2026-12-18')
})

test('wiring: main.js only feeds the queue; obsolete event pop-ups are off the refresh path', () => {
  const main = readFileSync(new URL('./main.js', import.meta.url), 'utf8')
  assert.match(main, /runPopupQueue\(state\)/)
  assert.match(main, /noteLevelUp\(state, onRestoredPage \? 5200 : 0\)/)
  for (const gone of ['checkForSweepAnnounce', 'checkForLibLetter', 'checkForLibPopup', 'checkForTeamGcAnnounce', 'checkForGcInvite', 'settleBeginnerAnnouncements', 'playLevelUp(', 'playModeReview', 'lapseChoice', 'checkForExamModeAnnounce']) {
    assert.ok(!main.includes(gone), gone)
  }
  // The archive letter keeps its ?letter link.
  assert.match(main, /if \(LIB_ARCHIVED\) checkForLibThanks\(state\)/)
  // Results are no longer opened by the City render (they could cover other sheets).
  const world = readFileSync(new URL('./screen-world.js', import.meta.url), 'utf8')
  assert.ok(!/^\s+maybeShowDefuseResult\(state/m.test(world))
  // Badge reveal: same gate, and badges are marked seen only when on screen.
  const badge = readFileSync(new URL('./badge-reveal.js', import.meta.url), 'utf8')
  assert.match(badge, /if \(popupBlocked\(\)\) \{/)
  assert.ok(badge.indexOf('showOverlay(sheet)') < badge.indexOf('seenNow.add(id)'))
  // The server sends the join date from the row it already has.
  const handlers = readFileSync(new URL('../supabase/functions/op-reconnect/lib/handlers.ts', import.meta.url), 'utf8')
  assert.match(handlers, /joinedAt: player\.joined_at \|\| null,/)
})
