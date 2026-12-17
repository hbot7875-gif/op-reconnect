import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  POPUP_LIST, BUSY_SCREENS, SESSION_LIMIT, DAY_LIMIT, allowed, interrupting, runQueue, readDayCount, writeDayCount, kstDay,
  readCounts, countAnnouncement, addPendingLevel, nextPendingLevel, removePendingLevel, readPendingLevels,
} from './popup-queue-rules.js'
import { bellNewsIds, markModeReviewSeen, markRedZoneResultSeen, redZoneResultDue, eraBellId, modeReviewCopy } from './bell-news-rules.js'
import { bombNudgeDue, markBombNudgeSeen } from './bomb-nudge-rules.js'
import { birthdayPopupSeen, markBirthdayPopupSeen } from './birthday-era-popup.js'
import { isBeginner } from './beginner-rules.js'

const DAY = 86_400_000
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

class Store {
  constructor() { this.m = new Map() }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null }
  setItem(k, v) { this.m.set(k, String(v)) }
  removeItem(k) { this.m.delete(k) }
}

/** One device + one agent, driven by realistic game states. Every pop-up's
 *  show() uses that pop-up's real "due" rule and real seen record; only the
 *  drawing is left out. Launch notices are "due" because this device has
 *  never stored their seen keys (a new phone). */
function device(agentNo, { local = new Store(), session = new Store() } = {}) {
  let clock = Date.parse('2026-12-17T03:00:00Z')
  const badges = []
  const shown = []
  const show = {
    bomb: (s) => {
      const st = bombNudgeDue(s.agentCharge?.feedHealth, { agentNo, storage: local, now: new Date(clock) })
      if (!st) return false
      markBombNudgeSeen(local, agentNo, s.agentCharge.feedHealth, st, new Date(clock)); return `bomb day ${st}`
    },
    lapse: (s) => !!s.lapsed && !local.getItem('lapse:' + s.lapsed) && (local.setItem('lapse:' + s.lapsed, 1), true),
    certificate: () => false,
    level: () => {
      const n = nextPendingLevel(local, agentNo, clock)
      if (!n) return false
      removePendingLevel(local, agentNo, n.levelUp.level); return `level ${n.levelUp.level}`
    },
    redzone: (s) => redZoneResultDue(local, s.bomb?.resolvedDefuse) && (markRedZoneResultSeen(local, s.bomb.resolvedDefuse), true),
    badges: () => badges.length ? `badge ${badges.shift()}` : false,
    'war-unlock': (s) => !!s.warUnlockDue && !local.getItem('war') && (local.setItem('war', 1), true), // server clears it once seen
    'tag-rewards': () => false,
    'golden-corner': () => false,
    social: (s) => !!s.socialNotice && !local.getItem('social') && (local.setItem('social', 1), true),
    'mama-team': () => false,
    'mama-live': () => false,
    'birthday-era': (s) => {
      const id = eraBellId(s)
      if (!id || birthdayPopupSeen(local, agentNo, id)) return false
      markBirthdayPopupSeen(local, agentNo, id); return true
    },
    'community-tags': (s) => !!s.communityTagsDue && !local.getItem('ct') && (local.setItem('ct', 1), true),
    'war-launch': () => !local.getItem('rc_seen_run_ami_launch:' + agentNo) && (local.setItem('rc_seen_run_ami_launch:' + agentNo, '1'), true),
    'exam-mode': () => !local.getItem('rc_seen_exam_mode_announce:' + agentNo) && (local.setItem('rc_seen_exam_mode_announce:' + agentNo, '1'), true),
  }
  const list = POPUP_LIST.map((p) => ({ ...p, show: (s) => show[p.id](s) }))
  const me = {
    local, session, shown, badges,
    get now() { return clock },
    advance(ms) { clock += ms },
    newSession() { session.m.clear() },
    levelUp(level) { addPendingLevel(local, agentNo, { level, streakFreezeGranted: 1 }, 'Rookie') },
    /** One refresh. `screen`: what is open. Returns what popped up (or null). */
    refresh(state, screen = {}) {
      const c = readCounts(session, local, agentNo, clock)
      const ctx = { ...screen, beginner: isBeginner(state), joinedAt: state.player?.joinedAt, now: clock, ...c }
      let label = null
      const p = runQueue(list.map((x) => ({ ...x, show: (s) => { const r = x.show(s); if (r) label = r === true ? x.id : r; return !!r } })), state, ctx)
      if (p?.tier === 'announcement') countAnnouncement(session, local, agentNo, clock)
      if (p) shown.push(label)
      return p ? label : null
    },
    bell: (state) => bellNewsIds(state, local, agentNo),
  }
  return me
}

/** A realistic agent state for day `d` after registration. */
function agentState(joinedAt, now, { homeBase = false, fedAt = null, ...extra } = {}) {
  const since = Date.parse(fedAt || joinedAt)
  const daysIn = (now - since) / DAY
  return {
    joined: true,
    player: { joinedAt, beginner: homeBase ? null : { source: true }, rank: { title: 'Rookie' } },
    agentCharge: {
      feedHealth: { daysSinceFeed: Math.floor(daysIn), daysLeft: Math.max(0, Math.ceil(14 - daysIn)), lastFedAt: fedAt || joinedAt },
      chargedUntil: fedAt ? new Date(Date.parse(fedAt) + 2 * DAY).toISOString() : null,
      eraCards: extra.era ? [{ id: 'jk-birthday-2026', isSpecial: true, status: 'dark', member: 'JK' }] : [],
    },
    ...extra,
  }
}

// ── The list ───────────────────────────────────────────────────────────
test('the list: warnings, then personal moments, then news; mode check and old intros are not pop-ups', () => {
  assert.deepEqual([...new Set(POPUP_LIST.map((p) => p.tier))], ['essential', 'achievement', 'announcement'])
  const ids = POPUP_LIST.map((p) => p.id)
  for (const gone of ['mode', 'collection-xp', 'help-intro']) assert.ok(!ids.includes(gone), gone)
  assert.ok(ids.includes('badges'))
  assert.equal(POPUP_LIST.find((p) => p.id === 'redzone').beginners, false)
  const src = read('./popup-queue.js')
  for (const p of POPUP_LIST) assert.match(src, new RegExp(`(^|\\s)'?${p.id}'?: `, 'm'), p.id)
})

// ── 6. New agent, registration to Home Base restored ───────────────────
test('new-agent journey: registration → Home Base restored, with realistic states', () => {
  const agent = 'AGENT480'
  const d = device(agent)
  const joinedAt = new Date(d.now).toISOString()
  const at = (opts = {}) => agentState(joinedAt, d.now, opts)
  const day = (n) => { d.newSession(); d.advance(n * DAY) }

  // Day 0: registered, connecting Spotify in Settings. Old launch notices
  // are "due" on this new device. Nothing pops up over account setup.
  assert.equal(d.refresh(at(), { screen: 'settings' }), null)
  // First plays on Home Base: a level-up and a first badge.
  d.levelUp(2); d.badges.push('First Steps')
  assert.equal(d.refresh(at()), 'level 2')
  assert.equal(d.refresh(at()), 'badge First Steps')
  assert.equal(d.refresh(at()), null) // no news, no launch notices
  // The bell: the group chats (invited) and nothing else.
  assert.deepEqual(d.bell(at()), ['gc'])

  // Day 2: a Red Zone ended (they joined before it ended, so the server
  // sends it), Moon Station flags their mode, JK's Birthday Era is live.
  day(2)
  const resolved = { id: 'rz-77', status: 'defused', yourXpAwarded: 40 }
  const mid = () => at({ bomb: { resolvedDefuse: resolved }, modeReview: { mode: 'easy', highVolumeDays: 3, suggestedMode: 'medium' }, era: true })
  for (let i = 0; i < 4; i++) assert.equal(d.refresh(mid()), null, 'all three go to the bell, not pop-ups')
  assert.deepEqual(d.bell(mid()), ['gc', 'mode', 'redzone', 'era'])
  markRedZoneResultSeen(d.local, resolved) // tapped on the bell
  assert.deepEqual(d.bell(mid()), ['gc', 'mode', 'era'])

  // Days 3–5: no Bomb warning before day 6.
  for (let n = 3; n <= 5; n++) { day(1); assert.equal(d.refresh(at()), null, `day ${n}`) }
  // Day 6 without charging: the real warning (8 days left) — essential.
  day(1)
  assert.equal(d.refresh(at()), 'bomb day 6')
  assert.equal(d.refresh(at()), null, 'once per dark spell')
  // Day 7: they charge. No more warnings.
  day(1)
  const fedAt = new Date(d.now).toISOString()
  assert.equal(d.refresh(at({ fedAt })), null)

  // Day 9: Home Base restored → a level-up. From now on, current news may
  // pop up (one a session); the Birthday Era card they haven't opened yet
  // now pops up. Old launch notices never do.
  day(2)
  d.levelUp(3)
  const after = () => at({ homeBase: true, fedAt, era: true, modeReview: { mode: 'easy', highVolumeDays: 3, suggestedMode: 'medium' } })
  assert.equal(d.refresh(after()), 'level 3')
  assert.equal(d.refresh(after()), 'birthday-era')
  for (let i = 0; i < 5; i++) assert.equal(d.refresh(after()), null)
  assert.deepEqual(d.bell(after()), ['gc', 'mode'], 'Red Zone/Era bell entries are for Home Base agents only; mode stays until checked')
  // 40 more days, charging every 4 (an active agent): old launch notices never appear.
  let lastFed = fedAt
  for (let n = 1; n <= 40; n++) {
    day(1)
    if (n % 4 === 0) lastFed = new Date(d.now).toISOString()
    d.refresh(at({ homeBase: true, fedAt: lastFed, era: true }))
  }
  assert.ok(!d.shown.some((x) => x === 'war-launch' || x === 'exam-mode'), d.shown.join())
  assert.deepEqual(d.shown, ['level 2', 'badge First Steps', 'bomb day 6', 'level 3', 'birthday-era'])
})

test('brand-new agents: no Bomb warning before day 6, and the clock follows their charge', () => {
  const joinedAt = '2026-12-01T00:00:00Z'
  const s = new Store()
  for (let n = 0; n < 6; n++) {
    const st = agentState(joinedAt, Date.parse(joinedAt) + n * DAY + 3600e3)
    assert.equal(bombNudgeDue(st.agentCharge.feedHealth, { agentNo: 'AGENT480', storage: s }), null, `day ${n}`)
  }
  const d6 = agentState(joinedAt, Date.parse(joinedAt) + 6 * DAY + 3600e3)
  assert.equal(bombNudgeDue(d6.agentCharge.feedHealth, { agentNo: 'AGENT480', storage: s }), 6)
  const d13 = agentState(joinedAt, Date.parse(joinedAt) + 13 * DAY + 3600e3)
  assert.equal(bombNudgeDue(d13.agentCharge.feedHealth, { agentNo: 'AGENT480', storage: s }), 13)
  // Charged 2 days ago: nothing, whatever their join date.
  const fed = agentState(joinedAt, Date.parse(joinedAt) + 13 * DAY, { fedAt: '2026-12-12T00:00:00Z' })
  assert.equal(bombNudgeDue(fed.agentCharge.feedHealth, { agentNo: 'AGENT480', storage: s }), null)
})

// ── 2. Red Zone results ────────────────────────────────────────────────
test('Red Zone result: pop-up for agents past Home Base, bell for Home Base agents, nothing without a result', () => {
  const resolved = { id: 'rz-9', status: 'failed' }
  const vet = device('AGENT120')
  const v = agentState('2026-09-01T00:00:00Z', vet.now, { homeBase: true, fedAt: new Date(vet.now).toISOString(), bomb: { resolvedDefuse: resolved } })
  assert.equal(vet.refresh(v), 'redzone')
  assert.deepEqual(vet.bell(v), [])
  const rookie = device('AGENT481')
  const r = agentState(new Date(rookie.now - DAY).toISOString(), rookie.now, { bomb: { resolvedDefuse: resolved } })
  assert.equal(rookie.refresh(r), null)
  assert.ok(rookie.bell(r).includes('redzone'))
  // Joined after it ended: the server sends no resolvedDefuse (bomb.ts
  // resultVisibleTo) — so neither pop-up nor bell.
  const late = agentState(new Date(rookie.now).toISOString(), rookie.now, { bomb: { resolvedDefuse: null } })
  assert.ok(!rookie.bell(late).includes('redzone'))
  // One seen record for both ways in (the existing key).
  markRedZoneResultSeen(rookie.local, resolved)
  assert.ok(!rookie.bell(r).includes('redzone'))
  assert.equal(rookie.local.getItem('rc_last_defuse_result_shown'), 'rz-9')
})

// ── 1. Moon Station mode check ─────────────────────────────────────────
test('mode check: never a pop-up; on the bell once per mode + day count; Settings shows it while it stands', () => {
  const d = device('AGENT200')
  const st = agentState('2026-09-01T00:00:00Z', d.now, { homeBase: true, fedAt: new Date(d.now).toISOString(), modeReview: { mode: 'hard', highVolumeDays: 2 } })
  assert.equal(d.refresh(st), null)
  assert.ok(d.bell(st).includes('mode'))
  markModeReviewSeen(d.local, 'AGENT200', st.modeReview)
  assert.ok(!d.bell(st).includes('mode'))
  st.modeReview = { mode: 'hard', highVolumeDays: 4 }
  assert.ok(d.bell(st).includes('mode'), 'a new count comes back once')
  assert.match(modeReviewCopy({ mode: 'easy', highVolumeDays: 3, suggestedMode: 'medium' }).body, /high stream totals on 3 recent days\. You are on Easy\. Medium may fit/)
  const settings = read('./screen-settings.js')
  assert.match(settings, /chip: review \? 'warn' : ''/)
  assert.match(settings, /modeReviewCopy\(review\)\.settingsNote/)
})

// ── 3. Birthday Era ────────────────────────────────────────────────────
test('Birthday Era opened on the bell as a beginner is not shown again after Home Base', () => {
  const rookie = device('AGENT483')
  const joinedAt = new Date(rookie.now).toISOString()
  const before = agentState(joinedAt, rookie.now, { era: true })
  assert.ok(rookie.bell(before).includes('era'))
  // Opening the bell marks it (beginnerBellBlocks): the same seen record as the pop-up.
  markBirthdayPopupSeen(rookie.local, 'AGENT483', eraBellId(before))
  const after = agentState(joinedAt, rookie.now, { era: true, homeBase: true, fedAt: joinedAt })
  assert.equal(rookie.refresh(after), null)
  assert.match(read('./beginner-bell.js'), /if \(n\.key === 'era'\) n\.seen\(\)/)
  // Not opened on the bell: it still pops up once after Home Base.
  const other = device('AGENT484')
  assert.equal(other.refresh(agentState(joinedAt, other.now, { era: true, homeBase: true, fedAt: joinedAt })), 'birthday-era')
})

test('Birthday Era: pop-up for existing agents, bell for beginners, one seen record', () => {
  const vet = device('AGENT050')
  const v = agentState('2026-08-01T00:00:00Z', vet.now, { homeBase: true, fedAt: new Date(vet.now).toISOString(), era: true })
  assert.equal(vet.refresh(v), 'birthday-era')
  const rookie = device('AGENT482')
  const r = agentState(new Date(rookie.now).toISOString(), rookie.now, { era: true })
  assert.equal(rookie.refresh(r), null)
  assert.ok(rookie.bell(r).includes('era'))
})

// ── 4. Feature intros live in Pack and Help ────────────────────────────
test('Collection XP and Help guidance stay in Pack and Help; no launch pop-up', () => {
  const queue = read('./popup-queue.js')
  assert.doesNotMatch(queue, /checkForCollectionXpIntro|checkForHelpIntro/)
  const pack = read('./screen-resources.js')
  assert.match(pack, /function collectionXpStrip\(state\)/)
  assert.match(pack, /box\.onclick = \(\) => showOverlay\(collectionXpSheet\(c\)\)/)
  assert.match(read('./help.js'), /Something not working\? Have a question\?/)
})

// ── 5. Reliability ─────────────────────────────────────────────────────
test('level-ups held back are kept until shown, survive an app restart, and never play twice', () => {
  const local = new Store()
  addPendingLevel(local, 'A', { level: 5 }, 'Scout', Date.now() + 5000)
  addPendingLevel(local, 'A', { level: 6 }, 'Scout')
  addPendingLevel(local, 'A', { level: 6 }, 'Scout') // the same one again
  assert.equal(readPendingLevels(local, 'A').length, 2)
  assert.equal(nextPendingLevel(local, 'A').levelUp.level, 6, 'held one waits; the other may show')
  // App closed and reopened: same device storage, nothing lost.
  const reopened = local
  assert.equal(nextPendingLevel(reopened, 'A', Date.now() + 6000).levelUp.level, 5)
  removePendingLevel(reopened, 'A', 5); removePendingLevel(reopened, 'A', 6)
  assert.equal(readPendingLevels(reopened, 'A').length, 0)
  addPendingLevel(reopened, 'A', { level: 6 }) // stale copy riding in a later state update
  assert.equal(readPendingLevels(reopened, 'A').length, 0)
  // Per agent.
  addPendingLevel(local, 'B', { level: 3 })
  assert.equal(nextPendingLevel(local, 'A'), null)
  assert.equal(nextPendingLevel(local, 'B').levelUp.level, 3)
})

test('a pop-up blocked by a match, a chat or Settings is never lost or marked', () => {
  const d = device('AGENT300')
  const st = agentState('2026-10-01T00:00:00Z', d.now, { homeBase: true, fedAt: new Date(d.now).toISOString(), lapsed: 'd1', warUnlockDue: true })
  d.levelUp(9); d.badges.push('Bridge Builder')
  for (const screen of [{ playing: true }, { overlayOpen: true }, { screen: 'settings' }, { screen: 'bulletin' }, { hidden: true }]) {
    assert.equal(d.refresh(st, screen), null)
  }
  assert.equal(readPendingLevels(d.local, 'AGENT300').length, 1)
  assert.deepEqual([d.refresh(st), d.refresh(st), d.refresh(st), d.refresh(st), d.refresh(st)], ['lapse', 'level 9', 'badge Bridge Builder', 'war-unlock', null])
})

test('badge reveals only open through the queue', () => {
  const badge = read('./badge-reveal.js')
  assert.doesNotMatch(badge, /pumpRevealQueue|MutationObserver|setTimeout/)
  assert.equal((badge.match(/showOverlay\(unlockSheet/g) || []).length, 1)
  assert.ok(badge.indexOf('export function showNextBadgeReveal') < badge.indexOf('showOverlay(unlockSheet'))
  assert.ok(badge.indexOf('showOverlay(unlockSheet') < badge.indexOf('seenNow.add(id)'), 'seen only once on screen')
  const queue = read('./popup-queue.js')
  assert.match(queue, /badges: \(\) => showNextBadgeReveal\(getAgentNo\(\)\)/)
  // A run between refreshes (badges loaded, held level-up) only if this refresh showed nothing.
  assert.match(queue, /else if \(shownInRefresh === refreshSeq\) return null/)
})

test('session and daily limits are counted per agent', () => {
  const local = new Store()
  const session = new Store()
  const now = Date.parse('2026-12-17T12:00:00Z')
  countAnnouncement(session, local, 'AGENT010', now)
  assert.deepEqual(readCounts(session, local, 'AGENT010', now), { session: 1, day: 1 })
  assert.deepEqual(readCounts(session, local, 'AGENT020', now), { session: 0, day: 0 }, 'another agent on the same phone starts fresh')
  countAnnouncement(session, local, 'AGENT010', now)
  assert.equal(allowed({ id: 'x', tier: 'announcement' }, { ...readCounts(session, local, 'AGENT010', now) }), false)
  assert.equal(allowed({ id: 'x', tier: 'announcement' }, { ...readCounts(session, local, 'AGENT020', now) }), true)
  assert.deepEqual(readCounts(session, local, 'AGENT010', now + 86_400_000), { session: 2, day: 0 }, 'day resets at KST midnight')
  const broken = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') } }
  assert.deepEqual(readCounts(broken, broken, 'AGENT010', now), { session: SESSION_LIMIT, day: DAY_LIMIT }, 'no storage: no news')
})

test('existing acknowledgement records are the same keys as before', () => {
  const keys = {
    './bomb-nudge-rules.js': "rc_seen_bomb_nudge:",
    './bell-news-rules.js': "rc_last_defuse_result_shown",
    './birthday-era-popup.js': "rc_seen_birthday_era_popup:",
    './badge-reveal.js': "rc_seen_collection_badges:",
    './run-army.js': "rc_seen_run_ami_launch:",
    './exam-mode-announce.js': "rc_seen_exam_mode_announce:",
    './war-unlock.js': "rc_seen_war_unlock:",
    './tag-rewards.js': "rc_tag_reward_seen:",
  }
  for (const [f, k] of Object.entries(keys)) assert.ok(read(f).includes(k), `${f} ${k}`)
  assert.match(read('./bell-news-rules.js'), /MODE_REVIEW_KEY = 'rc_mode_review_seen:'/)
})

// ── Earlier behaviour still holds ──────────────────────────────────────
test('returning older agent: one news pop-up a session, two a day; old launch notices stay off', () => {
  const d = device('AGENT100')
  const st = agentState('2026-09-01T00:00:00Z', d.now, { homeBase: true, fedAt: new Date(d.now).toISOString(), era: true, socialNotice: true, communityTagsDue: true })
  assert.equal(d.refresh(st), 'social'); assert.equal(d.refresh(st), null)
  d.newSession(); assert.equal(d.refresh(st), 'birthday-era')
  d.newSession(); assert.equal(d.refresh(st), null, 'two today already')
  d.advance(DAY); d.newSession(); assert.equal(d.refresh(st), 'community-tags')
  for (let i = 0; i < 5; i++) { d.advance(DAY); d.newSession(); d.refresh(st) }
  assert.deepEqual(d.shown, ['social', 'birthday-era', 'community-tags'])
})

test('rules: caps, launch window, beginners flag, busy screens, day counter', () => {
  const ann = { id: 'x', tier: 'announcement' }
  assert.equal(allowed(ann, { session: 0, day: 0 }), true)
  assert.equal(allowed(ann, { session: 1, day: 0 }), false)
  assert.equal(allowed(ann, { session: 0, day: 2 }), false)
  assert.equal(allowed(ann, { beginner: true }), false)
  assert.equal(allowed({ id: 'b', tier: 'essential' }, { beginner: true, session: 9, day: 9 }), true)
  assert.equal(allowed({ id: 'r', tier: 'achievement', beginners: false }, { beginner: true }), false)
  assert.equal(allowed({ id: 'r', tier: 'achievement', beginners: false }, { beginner: false }), true)
  const NOW = Date.parse('2026-12-17T12:00:00Z')
  const launch = { id: 'l', tier: 'announcement', launchAt: '2026-12-01T00:00:00Z' }
  assert.equal(allowed(launch, { joinedAt: null, now: NOW }), false)
  assert.equal(allowed(launch, { joinedAt: '2026-12-02T00:00:00Z', now: NOW }), false)
  assert.equal(allowed(launch, { joinedAt: '2026-11-02T00:00:00Z', now: NOW }), true)
  assert.equal(allowed(launch, { joinedAt: '2026-11-02T00:00:00Z', now: Date.parse('2027-01-05T00:00:00Z') }), false)
  for (const s of BUSY_SCREENS) assert.equal(interrupting({ screen: s }), true)
  assert.equal(interrupting({ screen: 'world' }), false)
  assert.equal(readDayCount(writeDayCount(2, NOW), NOW), 2)
  assert.equal(readDayCount(writeDayCount(2, NOW), NOW + DAY), 0)
  assert.equal(kstDay(Date.parse('2026-12-17T15:30:00Z')), '2026-12-18')
  assert.equal(runQueue([{ id: 'a', tier: 'essential', show: () => true }], {}, { overlayOpen: true }), null)
})

test('wiring: main.js feeds the queue; obsolete pop-ups stay off the refresh path', () => {
  const main = read('./main.js')
  assert.match(main, /runPopupQueue\(state\)/)
  assert.match(main, /noteLevelUp\(state, onRestoredPage \? 5200 : 0\)/)
  for (const gone of ['checkForSweepAnnounce', 'checkForLibLetter', 'checkForLibPopup', 'checkForTeamGcAnnounce', 'checkForGcInvite', 'playLevelUp(', 'playModeReview', 'lapseChoice']) {
    assert.ok(!main.includes(gone), gone)
  }
  assert.match(main, /if \(LIB_ARCHIVED\) checkForLibThanks\(state\)/)
  assert.match(read('../supabase/functions/op-reconnect/lib/handlers.ts'), /joinedAt: player\.joined_at \|\| null,/)
})
