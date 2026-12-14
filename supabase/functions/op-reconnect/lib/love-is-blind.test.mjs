// LOVE IS BLIND? — rules and Phase 1 service (in-memory store).
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  libConfig, eventPhase, countdownOf, roundsAt, teamPickOpen, choiceInTime, agentStreamPoints, raplineSets,
  streamingScores, debateRound, overallScores, invitePoints, inviteQualifies, isQualifyingArgument,
  checkChoeaedolName, cleanInviteCode, newInviteCode, timeLabels, splitDuration, CHOICE_SECONDS,
} from './love-is-blind-rules.js'
import { createLibService } from './love-is-blind-service.js'
import { memStore } from './love-is-blind-test-store.mjs'

const T = (iso) => Date.parse(iso)
const cfg = libConfig(null)

// ── Times and phases ─────────────────────────────────────────────────

test('phases follow the IST schedule as absolute instants', () => {
  assert.equal(eventPhase(cfg, T('2026-12-03T14:29:59+05:30')), 'pre')
  assert.equal(eventPhase(cfg, T('2026-12-03T14:30:00+05:30')), 'tracking')
  assert.equal(eventPhase(cfg, T('2026-12-04T05:29:59+05:30')), 'tracking')
  assert.equal(eventPhase(cfg, T('2026-12-04T05:30:00+05:30')), 'finalizing')
  // The same instant written in another zone is the same phase.
  assert.equal(eventPhase(cfg, T('2026-12-03T09:00:00Z')), 'tracking')
})

test('final only once the owner approved and the window is over', () => {
  const approved = libConfig({ resultApprovedAt: '2026-12-05T10:00:00+05:30' })
  assert.equal(eventPhase(approved, T('2026-12-03T20:00:00+05:30')), 'tracking')
  assert.equal(eventPhase(approved, T('2026-12-05T11:00:00+05:30')), 'final')
  assert.equal(eventPhase(cfg, T('2026-12-07T00:00:00+05:30')), 'finalizing')
})

test('countdown: release → first-day tracking → complete', () => {
  const a = countdownOf(cfg, T('2026-12-03T14:00:00+05:30'))
  assert.equal(a.kind, 'release'); assert.equal(a.title, 'LOVE IS BLIND — RELEASE COUNTDOWN'); assert.equal(a.leftMs, 30 * 60_000)
  const b = countdownOf(cfg, T('2026-12-03T14:30:00+05:30'))
  assert.equal(b.kind, 'tracking'); assert.equal(b.title, 'FIRST-DAY SPOTIFY TRACKING'); assert.equal(b.leftMs, 15 * 3600_000)
  const c = countdownOf(cfg, T('2026-12-04T06:00:00+05:30'))
  assert.equal(c.kind, 'complete'); assert.equal(c.title, 'FIRST-DAY TRACKING COMPLETE'); assert.equal(c.final, false)
  assert.deepEqual(splitDuration(b.leftMs), { d: 0, h: 15, m: 0, s: 0 })
  assert.deepEqual(splitDuration(-5), { d: 0, h: 0, m: 0, s: 0 })
})

test('three rounds open at 6:00, 8:30 and 10:30 PM IST for 12 minutes each', () => {
  const at = (iso) => roundsAt(cfg, T(iso))
  assert.deepEqual(at('2026-12-03T17:59:00+05:30').list.map((r) => r.status), ['upcoming', 'upcoming', 'upcoming'])
  assert.equal(at('2026-12-03T18:00:00+05:30').live.n, 1)
  assert.equal(at('2026-12-03T18:11:59+05:30').live.n, 1)
  const after1 = at('2026-12-03T18:12:00+05:30')
  assert.equal(after1.live, null); assert.equal(after1.next.n, 2); assert.equal(after1.list[0].status, 'closed')
  assert.equal(at('2026-12-03T20:30:00+05:30').live.n, 2)
  assert.equal(at('2026-12-03T22:41:00+05:30').live.n, 3)
  const done = at('2026-12-03T22:42:00+05:30')
  assert.equal(done.next, null); assert.deepEqual(done.list.map((r) => r.status), ['closed', 'closed', 'closed'])
})

test('team choice stays open until Round 3 closes', () => {
  assert.equal(teamPickOpen(cfg, T('2026-11-28T10:00:00+05:30')), true)
  assert.equal(teamPickOpen(cfg, T('2026-12-03T22:41:59+05:30')), true)
  assert.equal(teamPickOpen(cfg, T('2026-12-03T22:42:00+05:30')), false)
  assert.equal(teamPickOpen(libConfig({ enabled: false }), T('2026-11-28T10:00:00+05:30')), false)
})

test('bad admin values fall back to defaults', () => {
  const c = libConfig({ releaseAt: 'soon', rounds: [{ minutes: 999 }, { opensAt: 'x' }], caps: { lib: -1 }, weights: { lib: 'two' } })
  assert.equal(c.releaseAt, new Date('2026-12-03T14:30:00+05:30').toISOString())
  assert.equal(c.rounds[0].minutes, 12)
  assert.equal(c.rounds[1].opensAt, new Date('2026-12-03T20:30:00+05:30').toISOString())
  assert.equal('caps' in c, false, 'no per-agent stream limit any more'); assert.deepEqual(c.weights, { lib: 3, set: 1 }, 'fixed: a saved value is ignored')
  assert.equal(c.debateEnabled, false, 'the live debate is off unless switched on')
})

test('time labels: IST always, plus the viewer’s own time outside India', () => {
  const ist = timeLabels('2026-12-03T18:00:00+05:30', { timeZone: 'Asia/Kolkata', locale: 'en-US' })
  assert.equal(ist.ist, '6:00 PM IST'); assert.equal(ist.local, null)
  const seoul = timeLabels('2026-12-03T18:00:00+05:30', { timeZone: 'Asia/Seoul', locale: 'en-US' })
  assert.match(seoul.local, /9:30\sPM/)
})

test('seven-second window with a short grace', () => {
  const start = T('2026-11-28T10:00:00Z')
  const deadline = new Date(start + CHOICE_SECONDS * 1000).toISOString()
  assert.equal(choiceInTime(deadline, start + 6900), true)
  assert.equal(choiceInTime(deadline, start + 11_900), true)
  assert.equal(choiceInTime(deadline, start + 12_100), false)
  assert.equal(choiceInTime(null, start), false)
})

// ── Scoring ──────────────────────────────────────────────────────────

test('streaming points: Love Is Blind × 3 + 1 per completed Rap Line set, no per-agent limit', () => {
  const bt = (h, w, k) => ({ haegeum: h, wildflower: w, killin: k })
  assert.deepEqual(agentStreamPoints({ lib: 10, byTrack: bt(10, 7, 5) }), { libCounted: 10, rapCounted: 22, sets: 5, points: 35 }, 'owner example')
  assert.deepEqual(agentStreamPoints({ lib: 0, byTrack: bt(9, 9, 0) }), { libCounted: 0, rapCounted: 18, sets: 0, points: 0 }, 'incomplete')
  assert.deepEqual(agentStreamPoints({ lib: 900, byTrack: bt(300, 300, 300) }).points, 2700 + 300, 'no limit')
  assert.equal(agentStreamPoints({ lib: 1000 }).points, 3000)
  assert.equal(agentStreamPoints({ lib: -3, byTrack: bt(-1, 2, 2) }).points, 0)
  assert.equal(agentStreamPoints({ lib: 2.7, byTrack: bt('x', 1, 1) }).points, 6)
  assert.equal(raplineSets(bt(4, 2, 3)), 2); assert.equal(raplineSets(null), 0)
  // Old saved configs can't bring back +2 / +1 per stream, or caps.
  assert.equal(agentStreamPoints({ lib: 400, byTrack: bt(5, 5, 5) }, libConfig({ caps: { lib: 150 }, weights: { lib: 2, rapline: 1 } })).points, 1205)
})

test('streaming: team points as they are (no scaling), leader by points', () => {
  assert.deepEqual(streamingScores({ love: 1000, people: 500 }), { love: 1000, people: 500, leader: 'love' })
  assert.deepEqual(streamingScores({ love: 300, people: 900 }), { love: 300, people: 900, leader: 'people' })
  assert.deepEqual(streamingScores({ love: 0, people: 0 }), { love: 0, people: 0, leader: null })
  assert.deepEqual(streamingScores({ love: 5, people: 5 }), { love: 5, people: 5, leader: 'tie' })
  assert.deepEqual(streamingScores({ love: -3, people: 'x' }), { love: 0, people: 0, leader: null })
})

test('debate: participation rate wins, not message count or raw headcount', () => {
  // 20 of 50 (40%) vs 18 of 30 (60%): the smaller team wins on rate.
  const r = debateRound({ participants: { love: 20, people: 18 }, members: { love: 50, people: 30 } })
  assert.equal(r.winner, 'people'); assert.deepEqual(r.points, { love: 0, people: 10 })
  assert.equal(r.rates.love, 0.4); assert.equal(r.rates.people, 0.6)
})

test('debate: equal rates split 5 / 5 (exact, no float error)', () => {
  const r = debateRound({ participants: { love: 10, people: 20 }, members: { love: 30, people: 60 } })
  assert.equal(r.winner, 'tie'); assert.deepEqual(r.points, { love: 5, people: 5 })
  assert.deepEqual(debateRound({ participants: { love: 0, people: 0 }, members: { love: 10, people: 10 } }).points, { love: 5, people: 5 })
})

test('debate: a tiny team cannot out-rate a big one below the minimum', () => {
  // 2 of 2 (100%) vs 30 of 60 (50%): 2 is under the 3-agent minimum.
  const r = debateRound({ participants: { love: 2, people: 30 }, members: { love: 2, people: 60 } })
  assert.equal(r.winner, 'people')
  // 3 of 3 vs 30 of 60: the minimum is met, rate decides.
  assert.equal(debateRound({ participants: { love: 3, people: 30 }, members: { love: 3, people: 60 } }).winner, 'love')
  // Configurable.
  assert.equal(debateRound({ participants: { love: 2, people: 30 }, members: { love: 2, people: 60 } }, libConfig({ minParticipantsToWin: 1 })).winner, 'love')
})

test('debate: rate never exceeds 100% and an empty team rates 0', () => {
  const r = debateRound({ participants: { love: 5, people: 4 }, members: { love: 3, people: 0 } })
  assert.equal(r.rates.love, 1); assert.equal(r.rates.people, 0); assert.equal(r.winner, 'love')
})

test('team score = streaming points + debate points − penalties, added up directly', () => {
  const o = overallScores({
    streamPoints: { love: 1000, people: 800 },
    rounds: [
      { participants: { love: 10, people: 12 }, members: { love: 40, people: 40 } }, // people +10
      { participants: { love: 15, people: 10 }, members: { love: 40, people: 40 } }, // love +10
      { participants: { love: 8, people: 8 }, members: { love: 40, people: 40 } }, // tie +5 each
    ],
    penalties: { love: 2, people: 0 },
  })
  assert.deepEqual(o.streaming, { love: 1000, people: 800, leader: 'love' })
  assert.deepEqual(o.earned, { love: 15, people: 15 })
  assert.deepEqual(o.debate, { love: 13, people: 15 }, 'SPLASH comes off debate points')
  assert.deepEqual(o.total, { love: 1013, people: 815 })
  assert.equal(o.winner, 'love')
  // Debate can carry a close race: 500 vs 490 streaming, people win all 3 rounds.
  const close = overallScores({ streamPoints: { love: 500, people: 490 }, rounds: [0, 1, 2].map(() => ({ participants: { love: 3, people: 20 }, members: { love: 40, people: 40 } })) })
  assert.deepEqual(close.total, { love: 500, people: 520 })
  assert.equal(close.winner, 'people')
  // Debate points never go below 0; streaming is never touched by penalties.
  const neg = overallScores({ streamPoints: { love: 50, people: 0 }, rounds: [{ participants: { love: 0, people: 9 }, members: { love: 10, people: 10 } }, null, null], penalties: { love: 9, people: 0 } })
  assert.deepEqual(neg.debate, { love: 0, people: 10 })
  assert.deepEqual(neg.total, { love: 50, people: 10 })
  // No maximum: big streaming totals stay as they are.
  assert.equal(overallScores({ streamPoints: { love: 123456, people: 1 }, rounds: [null, null, null] }).total.love, 123456)
  assert.equal(overallScores({ streamPoints: { love: 0, people: 0 }, rounds: [null, null, null] }).winner, 'tie')
})

test('qualifying arguments: light checks, no emoji-only or "lol"', () => {
  assert.equal(isQualifyingArgument('Love is blind, Jin said so'), true)
  assert.equal(isQualifyingArgument('lol'), false)
  assert.equal(isQualifyingArgument('😂😂😂😂😂😂😂😂😂😂😂😂'), false)
  assert.equal(isQualifyingArgument('!!!!!!!!!!!!!!'), false)
  assert.equal(isQualifyingArgument('사랑은 눈이 멀었어요 진짜로요'), true)
})

test('invite points: +1 each, no maximum; qualification needs 5 streams incl. Love Is Blind', () => {
  assert.equal(invitePoints(0), 0); assert.equal(invitePoints(2), 2); assert.equal(invitePoints(9), 9); assert.equal(invitePoints(250), 250)
  assert.equal(invitePoints(-3), 0)
  // An old saved config can't bring back +5 or a cap.
  assert.equal(invitePoints(30, libConfig({ invite: { pointsEach: 5, cap: 25 } })), 30)
  assert.equal(inviteQualifies({ plays: 5, libPlays: 1 }), true)
  assert.equal(inviteQualifies({ plays: 50, libPlays: 0 }), false)
  assert.equal(inviteQualifies({ plays: 4, libPlays: 4 }), false)
})

test('CHOEAEDOL username: name only, no links or symbols', () => {
  assert.deepEqual(checkChoeaedolName('  purple_ARMY.7 '), { ok: true, value: 'purple_ARMY.7' })
  assert.equal(checkChoeaedolName('보라해 아미').ok, true)
  assert.equal(checkChoeaedolName('').reason, 'empty')
  assert.equal(checkChoeaedolName('a'.repeat(25)).reason, 'too_long')
  assert.equal(checkChoeaedolName('https://x.com').reason, 'chars')
  assert.equal(checkChoeaedolName('@me').reason, 'chars')
})

test('invite codes: 6 unambiguous characters', () => {
  for (let i = 0; i < 50; i++) assert.ok(cleanInviteCode(newInviteCode()))
  assert.equal(cleanInviteCode(' ab2cd3 '), 'AB2CD3')
  assert.equal(cleanInviteCode('AB0CD1'), null, 'no 0/1/O/I')
  assert.equal(cleanInviteCode("x' or 1=1"), null)
})

// ── Service ──────────────────────────────────────────────────────────

function setup(nowIso = '2026-11-28T12:00:00+05:30') {
  const store = memStore()
  let now = T(nowIso)
  const svc = createLibService(store, () => now)
  store.s.clockNow = () => now // the SQL assignment reads the same clock
  return { store, svc, tick: (ms) => { now += ms }, setNow: (iso) => { now = T(iso) } }
}

test('choose inside 7 seconds → team saved and locked', async () => {
  const { svc, tick, store } = setup()
  const a = await svc.startChoice({ agentNo: 'AGENT101' })
  assert.equal(a.secondsLeft, 7)
  tick(4000)
  const r = await svc.chooseTeam({ agentNo: 'AGENT101', team: 'love' })
  assert.equal(r.team, 'love')
  // A second pick (any device) returns the same team; it can't change.
  const again = await svc.chooseTeam({ agentNo: 'AGENT101', team: 'people' })
  assert.equal(again.team, 'love'); assert.equal(again.already, true)
  const restart = await svc.startChoice({ agentNo: 'AGENT101' })
  assert.equal(restart.team, 'love')
  assert.equal(store.s.members.get('AGENT101').team, 'love')
  assert.ok(store.s.members.get('AGENT101').invite_code, 'invite code made on joining')
})

/** Put n agents on a side directly (an already-chosen crowd). */
function crowd(store, team, n, prefix = team) {
  for (let i = 0; i < n; i++) {
    store.s.members.set(`${prefix}${i}`, { agent_no: `${prefix}${i}`, team, chosen_at: '2026-11-27T10:00:00Z', team_assigned_by: 'agent', attempts: 1 })
  }
}

test('time runs out → HT assigns the smaller side, locked for good', async () => {
  const { svc, tick, store } = setup()
  crowd(store, 'love', 5); crowd(store, 'people', 3)
  await svc.startChoice({ agentNo: 'AGENT102' })
  assert.equal((await svc.autoAssign({ agentNo: 'AGENT102' })).error, 'not_yet', 'not before the clock runs out')
  tick(7_000)
  const r = await svc.autoAssign({ agentNo: 'AGENT102' })
  assert.equal(r.team, 'people', 'the side with fewer members')
  assert.equal(r.assignedBy, 'ht')
  assert.equal(store.s.members.get('AGENT102').team, 'people')
  assert.ok(store.s.members.get('AGENT102').invite_code, 'invite code made on joining')
  // Late taps, refreshes, a new window, another device: all the same side.
  assert.equal((await svc.chooseTeam({ agentNo: 'AGENT102', team: 'love' })).team, 'people')
  assert.equal((await svc.startChoice({ agentNo: 'AGENT102' })).team, 'people')
  assert.equal((await svc.autoAssign({ agentNo: 'AGENT102' })).team, 'people')
  assert.equal((await svc.getEvent({ agentNo: 'AGENT102' })).me.team, 'people')
})

test('equal sides → coin flip', async () => {
  for (const [roll, want] of [[0.2, 'love'], [0.8, 'people']]) {
    const { svc, tick, store } = setup()
    crowd(store, 'love', 4); crowd(store, 'people', 4)
    store.s.random = () => roll
    await svc.startChoice({ agentNo: 'AGENT110' })
    tick(7_000)
    assert.equal((await svc.autoAssign({ agentNo: 'AGENT110' })).team, want)
  }
})

test('many agents timing out together: one at a time, the sides stay balanced', async () => {
  const { svc, tick, store } = setup()
  crowd(store, 'love', 2)
  const ids = Array.from({ length: 10 }, (_, i) => `TIMEOUT${i}`)
  for (const a of ids) await svc.startChoice({ agentNo: a })
  tick(7_000)
  // All at once (the SQL version takes one lock for every assignment).
  await Promise.all(ids.map((a) => svc.autoAssign({ agentNo: a })))
  const c = { love: 0, people: 0 }
  for (const m of store.s.members.values()) if (m.team) c[m.team]++
  assert.deepEqual(c, { love: 6, people: 6 }, '2 + 10 split evenly')
})

test('never opened the window (Later / closed before it opened) → never assigned', async () => {
  const { svc, tick, store } = setup()
  assert.equal((await svc.autoAssign({ agentNo: 'AGENT120' })).error, 'not_started')
  tick(3_600_000)
  assert.equal((await svc.getEvent({ agentNo: 'AGENT120' })).me.team, null)
  assert.equal(store.s.members.get('AGENT120')?.team ?? null, null)
})

test('popup closed mid-count → assigned on the next read, after the late-tap grace', async () => {
  const { svc, tick, store } = setup()
  crowd(store, 'people', 2)
  await svc.startChoice({ agentNo: 'AGENT121' })
  tick(9_000) // past 7 s, still inside the 5 s grace for a late tap
  assert.equal((await svc.getEvent({ agentNo: 'AGENT121' })).me.team, null)
  tick(4_000)
  const v = await svc.getEvent({ agentNo: 'AGENT121' })
  assert.equal(v.me.team, 'love')
  assert.equal(v.me.assignedBy, 'ht')
})

test('the window opens once: refreshing or another device keeps the same deadline', async () => {
  const { svc, tick } = setup()
  const a = await svc.startChoice({ agentNo: 'AGENT122' })
  tick(3_000)
  const b = await svc.startChoice({ agentNo: 'AGENT122' })
  assert.equal(b.deadline, a.deadline)
  assert.ok(Math.abs(b.secondsLeft - 4) < 0.01)
  tick(4_000)
  assert.ok((await svc.startChoice({ agentNo: 'AGENT122' })).team, 'a window that ran out is assigned, not restarted')
})

test('CHOEAEDOL username: +1 XP the first time only (edit, remove + re-add, private all included)', async () => {
  const { svc, store } = setup()
  const first = await svc.setChoeaedol({ agentNo: 'AGENT130', username: 'moon_child', public: false })
  assert.equal(first.xpAwarded, 1, 'a private username qualifies')
  assert.equal((await svc.setChoeaedol({ agentNo: 'AGENT130', username: 'moon_child_2', public: true })).xpAwarded, 0, 'editing pays nothing')
  await svc.setChoeaedol({ agentNo: 'AGENT130', remove: true })
  assert.equal((await svc.setChoeaedol({ agentNo: 'AGENT130', username: 'moon_child', public: true })).xpAwarded, 0, 'remove + re-add pays nothing')
  const parallel = await Promise.all([1, 2, 3].map(() => svc.setChoeaedol({ agentNo: 'AGENT131', username: 'star_x', public: true })))
  assert.equal(parallel.reduce((n, r) => n + r.xpAwarded, 0), 1, 'simultaneous saves pay once')
  assert.deepEqual([...store.s.xp.keys()].sort(), ['gda-ready:AGENT130', 'gda-ready:AGENT131'])
  assert.equal(store.s.feed.size, 2, 'one activity entry each')
  // Friend marks are unverified: no XP for them.
  const before = store.s.xp.size
  const list = await svc.friendSearch({ agentNo: 'AGENT130', q: 'star' })
  await svc.friendMark({ agentNo: 'AGENT130', memberKey: list.items[0].memberKey, on: true })
  assert.equal(store.s.xp.size, before)
})

test('a pick without pressing Start is refused', async () => {
  const { svc } = setup()
  assert.equal((await svc.chooseTeam({ agentNo: 'AGENT103', team: 'love' })).error, 'time_up')
  assert.equal((await svc.chooseTeam({ agentNo: 'AGENT103', team: 'both' })).error, 'team_invalid')
})

test('the choice persists across devices and sign-ins (server state only)', async () => {
  const { svc, store } = setup()
  await svc.startChoice({ agentNo: 'AGENT104' })
  await svc.chooseTeam({ agentNo: 'AGENT104', team: 'people' })
  // A brand-new service over the same store = another device / a new login.
  const other = createLibService(store, () => T('2026-11-30T09:00:00+05:30'))
  const view = await other.getEvent({ agentNo: 'AGENT104' })
  assert.equal(view.me.team, 'people')
  assert.equal(view.teams.people, 1)
})

test('team choice closes after Round 3', async () => {
  const { svc, setNow } = setup()
  setNow('2026-12-03T22:43:00+05:30')
  assert.equal((await svc.startChoice({ agentNo: 'AGENT105' })).error, 'pick_closed')
})

test('the event view hides questions until each round opens', async () => {
  const { svc, setNow } = setup()
  let v = await svc.getEvent({ agentNo: 'AGENT106' })
  assert.ok(v.config.rounds.every((r) => r.question === null))
  setNow('2026-12-03T18:01:00+05:30')
  v = await svc.getEvent({ agentNo: 'AGENT106' })
  assert.match(v.config.rounds[0].question, /blind people/)
  assert.equal(v.config.rounds[1].question, null)
})

async function joined(svc, agentNo, team) {
  await svc.startChoice({ agentNo })
  await svc.chooseTeam({ agentNo, team })
}

test('invites: attributed once, never to self, never from an unknown code', async () => {
  const { svc, store } = setup()
  await joined(svc, 'AGENT200', 'love')
  const code = store.s.members.get('AGENT200').invite_code
  assert.deepEqual(await svc.attributeInvite('AGENT300', code), { attributed: true, reason: null })
  assert.equal((await svc.attributeInvite('AGENT300', code)).reason, 'already_attributed')
  assert.equal((await svc.attributeInvite('AGENT200', code)).reason, 'self')
  assert.equal((await svc.attributeInvite('AGENT301', 'ZZZZZZ')).reason, 'unknown_code')
  assert.equal((await svc.attributeInvite('AGENT302', 'bad')).reason, 'no_code')
  const view = await svc.getEvent({ agentNo: 'AGENT200' })
  assert.deepEqual([view.invites.invited, view.invites.qualified, view.invites.points], [1, 0, 0])
  assert.equal(view.invites.history[0].status, 'pending')
})

test('invites: no points for a link click, the invitee picks any team', async () => {
  const { svc, store } = setup()
  await joined(svc, 'AGENT201', 'love')
  await svc.attributeInvite('AGENT310', store.s.members.get('AGENT201').invite_code)
  await joined(svc, 'AGENT310', 'people')
  assert.equal(store.s.members.get('AGENT310').team, 'people')
  assert.equal((await svc.getEvent({ agentNo: 'AGENT201' })).invites.points, 0)
})

test('every qualified invite +1 (no cap) and rejected invites drop out', async () => {
  const { svc, store } = setup()
  await joined(svc, 'AGENT202', 'people')
  const code = store.s.members.get('AGENT202').invite_code
  for (let i = 0; i < 7; i++) {
    await svc.attributeInvite(`AGENT4${i}0`, code)
    Object.assign(store.s.invites.get(`AGENT4${i}0`), { status: 'qualified', points: 1 })
  }
  let v = await svc.getEvent({ agentNo: 'AGENT202' })
  assert.equal(v.invites.points, 7); assert.equal(v.invites.qualified, 7)
  assert.equal('cap' in v.invites, false)
  await svc.adminInvite({ action: 'adminLibInvite', invitee: 'AGENT400', op: 'reject', note: 'same streams as inviter' })
  v = await svc.getEvent({ agentNo: 'AGENT202' })
  assert.equal(v.invites.invited, 6)
  assert.ok(store.s.audit.some((a) => a.action === 'invite_reject'))
})

test('invites close when first-day tracking ends', async () => {
  const { svc, store, setNow } = setup()
  await joined(svc, 'AGENT203', 'love')
  setNow('2026-12-04T05:31:00+05:30')
  assert.equal((await svc.attributeInvite('AGENT500', store.s.members.get('AGENT203').invite_code)).reason, 'closed')
})

test('CHOEAEDOL: private by default, shown only when opted in, removable', async () => {
  const { svc } = setup()
  await svc.setChoeaedol({ agentNo: 'AGENT601', username: 'jk_lover' })
  await svc.setChoeaedol({ agentNo: 'AGENT602', username: 'borahae7', public: true })
  let list = await svc.friendSearch({ agentNo: 'AGENT603' })
  assert.deepEqual(list.items.map((x) => x.choeaedol), ['borahae7'])
  assert.equal(JSON.stringify(list).includes('AGENT60'), false, 'no agent numbers in the directory')
  // Search by CHOEAEDOL username or codename.
  assert.equal((await svc.friendSearch({ agentNo: 'AGENT603', q: 'BORA' })).total, 1)
  assert.equal((await svc.friendSearch({ agentNo: 'AGENT603', q: 'codename602' })).total, 1)
  assert.equal((await svc.friendSearch({ agentNo: 'AGENT603', q: 'jk_lover' })).total, 0)
  assert.equal((await svc.friendSearch({ agentNo: 'AGENT603', q: 'b' })).error, 'query_short')
  // You don't see yourself.
  assert.equal((await svc.friendSearch({ agentNo: 'AGENT602' })).total, 0)
  await svc.setChoeaedol({ agentNo: 'AGENT602', remove: true })
  list = await svc.friendSearch({ agentNo: 'AGENT603' })
  assert.equal(list.total, 0)
})

test('Friend Exchange checklist is the agent’s own note; private names can’t be marked', async () => {
  const { svc } = setup()
  await svc.setChoeaedol({ agentNo: 'AGENT611', username: 'one', public: true })
  await svc.setChoeaedol({ agentNo: 'AGENT612', username: 'two' })
  const [item] = (await svc.friendSearch({ agentNo: 'AGENT613' })).items
  assert.equal((await svc.friendMark({ agentNo: 'AGENT613', memberKey: item.memberKey })).added, true)
  const after = await svc.friendSearch({ agentNo: 'AGENT613' })
  assert.equal(after.items[0].added, true); assert.equal(after.added, 1)
  assert.equal((await svc.friendMark({ agentNo: 'AGENT613', memberKey: item.memberKey, on: false })).added, false)
  assert.equal((await svc.friendMark({ agentNo: 'AGENT613', memberKey: 'not-a-key' })).error, 'bad_request')
})

test('CHOEAEDOL points: +1 per agent to their team, once ever, private or shared, kept after removal', async () => {
  const { svc, store } = setup()
  const { overallScores } = await import('./love-is-blind-rules.js')
  const o = overallScores({ streamPoints: { love: 100, people: 90 }, rounds: [], penalties: {}, invites: { love: 2, people: 1 }, gda: { love: 3, people: 5 } })
  assert.deepEqual(o.gda, { love: 3, people: 5 })
  assert.deepEqual(o.total, { love: 105, people: 96 }, 'streaming + debate + invites + CHOEAEDOL')
  assert.deepEqual(overallScores({ streamPoints: { love: 1, people: 1 }, rounds: [], penalties: {} }).gda, { love: 0, people: 0 }, 'none given = 0')
  // Members on each side.
  for (const [a, t] of [['AGENT801', 'love'], ['AGENT802', 'love'], ['AGENT803', 'people']]) { await svc.startChoice({ agentNo: a }); await svc.chooseTeam({ agentNo: a, team: t }) }
  await svc.setChoeaedol({ agentNo: 'AGENT801', username: 'lovely', public: true })
  await svc.setChoeaedol({ agentNo: 'AGENT802', username: 'quietone' }) // private still counts
  assert.deepEqual(await store.gdaTeamCounts(), { love: 2, people: 0 })
  const first = store.s.members.get('AGENT801').choeaedol_first_at
  assert.ok(first)
  // Changing it again, or removing it, never adds or takes away.
  await svc.setChoeaedol({ agentNo: 'AGENT801', username: 'lovely2', public: true })
  await svc.setChoeaedol({ agentNo: 'AGENT801', remove: true })
  await svc.setChoeaedol({ agentNo: 'AGENT801', username: 'back', public: false })
  assert.equal(store.s.members.get('AGENT801').choeaedol_first_at, first, 'first save time never moves')
  assert.deepEqual(await store.gdaTeamCounts(), { love: 2, people: 0 }, 'still one point for AGENT801')
  // No side yet: no point until they pick one.
  await svc.setChoeaedol({ agentNo: 'AGENT804', username: 'nosideyet' })
  assert.deepEqual(await store.gdaTeamCounts(), { love: 2, people: 0 })
  await svc.startChoice({ agentNo: 'AGENT804' }); await svc.chooseTeam({ agentNo: 'AGENT804', team: 'people' })
  assert.deepEqual(await store.gdaTeamCounts(), { love: 2, people: 1 }, 'counts once they have a side')
  // A referral code alone earns nothing.
  await svc.setRefCode({ agentNo: 'AGENT803', code: 'CODE123', public: true })
  assert.deepEqual(await store.gdaTeamCounts(), { love: 2, people: 1 })
})

test('referral code: optional, independent of the username, private by default', async () => {
  const { svc, store } = setup()
  const { checkRefCode } = await import('./love-is-blind-rules.js')
  assert.deepEqual(checkRefCode(' ab 12 cd '), { ok: true, value: 'ab12cd' }, 'spaces dropped, case kept')
  for (const [raw, why] of [['', 'empty'], ['ab', 'too_short'], ['x'.repeat(33), 'too_long'], ['abc!', 'chars'], ['https://x.y', 'chars']]) assert.equal(checkRefCode(raw).reason, why, raw)
  // A code without a username, and the username stays as it was.
  await svc.setChoeaedol({ agentNo: 'AGENT701', username: 'moon', public: true })
  let r = await svc.setRefCode({ agentNo: 'AGENT701', code: 'MOON123' })
  assert.deepEqual([r.success, r.refCode, r.refPublic], [true, 'MOON123', false], 'saved, private unless switched on')
  let me = await svc.gdaMe({ agentNo: 'AGENT701' })
  assert.deepEqual([me.choeaedol, me.choeaedolPublic, me.refCode, me.refPublic], ['moon', true, 'MOON123', false])
  assert.equal((await svc.setRefCode({ agentNo: 'AGENT701', code: 'no way!' })).error, 'ref_invalid')
  assert.equal((await svc.gdaMe({ agentNo: 'AGENT701' })).refCode, 'MOON123', 'a bad edit keeps the saved code')
  // Private code: never in the list, even though the username is listed.
  let row = (await svc.friendSearch({ agentNo: 'AGENT709' })).items.find((x) => x.choeaedol === 'moon')
  assert.equal(row.refCode, null)
  assert.ok(!JSON.stringify(await svc.friendSearch({ agentNo: 'AGENT709' })).includes('MOON123'))
  // Shared: shown with the username.
  await svc.setRefCode({ agentNo: 'AGENT701', code: 'MOON123', public: true })
  row = (await svc.friendSearch({ agentNo: 'AGENT709' })).items.find((x) => x.choeaedol === 'moon')
  assert.equal(row.refCode, 'MOON123')
  // Code shared, username private: listed for the code only, nothing to "Add".
  await svc.setChoeaedol({ agentNo: 'AGENT702', username: 'quiet', public: false })
  await svc.setRefCode({ agentNo: 'AGENT702', code: 'QUIET99', public: true })
  const list = await svc.friendSearch({ agentNo: 'AGENT709' })
  const quiet = list.items.find((x) => x.refCode === 'QUIET99')
  assert.equal(quiet.choeaedol, null, 'the private username never leaks')
  assert.equal(quiet.added, false)
  assert.equal((await svc.friendMark({ agentNo: 'AGENT709', memberKey: quiet.memberKey })).error, 'not_found', 'checklist is for usernames only')
  assert.ok(!JSON.stringify(list).includes('quiet"'), 'no private username anywhere')
  // Search never matches on a code (codes are copied, not searched).
  assert.equal((await svc.friendSearch({ agentNo: 'AGENT709', q: 'QUIET' })).total, 0)
  // An existing member with a code but sharing off is never exposed.
  store.s.members.get('AGENT702').choeaedol_ref_public = false
  assert.ok(!JSON.stringify(await svc.friendSearch({ agentNo: 'AGENT709' })).includes('QUIET99'))
  // Remove: gone, switch off; the username is untouched.
  r = await svc.setRefCode({ agentNo: 'AGENT701', remove: true })
  assert.deepEqual([r.refCode, r.refPublic], [null, false])
  me = await svc.gdaMe({ agentNo: 'AGENT701' })
  assert.deepEqual([me.choeaedol, me.choeaedolPublic, me.refCode], ['moon', true, null])
  // Separate from HT event invites: nothing written there.
  assert.equal(store.s.invites.size, 0)
})

test('Friend Exchange is throttled against bulk scraping', async () => {
  const { svc } = setup()
  let last
  for (let i = 0; i < 41; i++) last = await svc.friendSearch({ agentNo: 'AGENT620' })
  assert.equal(last.error, 'slow_down')
})

test('admin config: only known keys, cleaned, audited; result approval untouched', async () => {
  const { svc, store } = setup()
  const r = await svc.adminSetConfig({ patch: { popup: false, caps: { lib: 120, rapline: 150 }, evil: 1, resultApprovedAt: '2026-12-04T00:00:00Z' } })
  assert.equal(r.config.popup, false)
  assert.equal('caps' in store.s.cfg, false, 'a stream limit can no longer be set')
  assert.equal('evil' in store.s.cfg, false)
  assert.equal(store.s.cfg.resultApprovedAt, undefined, 'approval is its own action (Phase 3)')
  assert.ok(store.s.audit.some((a) => a.action === 'config_changed'))
})

test('admin overview counts teams and flags busy invite codes', async () => {
  const { svc, store } = setup()
  await joined(svc, 'AGENT700', 'love'); await joined(svc, 'AGENT701', 'love'); await joined(svc, 'AGENT702', 'people')
  const code = store.s.members.get('AGENT700').invite_code
  await svc.attributeInvite('AGENT800', code); await svc.attributeInvite('AGENT801', code)
  const o = await svc.adminOverview()
  assert.deepEqual([o.counts.love, o.counts.people], [2, 1])
  assert.equal(o.invites.length, 2); assert.equal(o.invites[0].inviterTotal, 2)
})

test('theme: configurable colours, bad values fall back', async () => {
  const { libTheme } = await import('./love-is-blind-rules.js')
  assert.equal(libConfig(null).theme.bg, '#121212')
  const t = libTheme({ love: '#FF0000', people: 'red', bg: 'url(x)' })
  assert.equal(t.love, '#ff0000'); assert.equal(t.people, '#92918c'); assert.equal(t.bg, '#121212')
  const { svc, store } = setup()
  const r = await svc.adminSetConfig({ patch: { theme: { accent: '#ededed', evil: '#000000' } } })
  assert.equal(r.config.theme.accent, '#ededed')
  assert.equal('evil' in store.s.cfg.theme, false)
  assert.equal((await svc.getEvent({ agentNo: 'AGENT1' })).config.theme.accent, '#ededed')
})

test('CHOEAEDOL: saving again without "show" makes the name private again', async () => {
  const { svc } = setup()
  await svc.setChoeaedol({ agentNo: 'AGENT631', username: 'shown', public: true })
  assert.equal((await svc.friendSearch({ agentNo: 'AGENT632' })).total, 1)
  await svc.setChoeaedol({ agentNo: 'AGENT631', username: 'shown' })
  assert.equal((await svc.friendSearch({ agentNo: 'AGENT632' })).total, 0)
  const me = await svc.getEvent({ agentNo: 'AGENT631' })
  assert.deepEqual([me.me.choeaedol, me.me.choeaedolPublic], ['shown', false])
})

test('team score always = streaming + debate, debate between 0 and 3 × 10 (10,000 random events)', async () => {
  let seed = 7
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n) }
  for (let i = 0; i < 10000; i++) {
    const big = rnd(3) === 0
    const round = () => ({ participants: { love: rnd(big ? 500 : 60), people: rnd(big ? 500 : 60) }, members: { love: rnd(80), people: rnd(80) } })
    const sp = { love: rnd(1e7) - (big ? 1000 : 0), people: rnd(1e7) }
    const pen = { love: rnd(40), people: rnd(40) }
    const o = overallScores({
      streamPoints: sp,
      // Even a malformed call with extra rounds can't add more than 3 rounds.
      rounds: Array.from({ length: big ? 5 : 3 }, () => (rnd(4) ? round() : null)),
      penalties: pen,
    })
    for (const t of ['love', 'people']) {
      assert.equal(o.streaming[t], Math.max(0, sp[t]), 'streaming points as they are')
      assert.ok(o.debate[t] >= 0 && o.debate[t] <= 30, `debate ${o.debate[t]}`)
      assert.equal(o.debate[t], Math.max(0, o.earned[t] - pen[t]))
      assert.equal(o.total[t], o.streaming[t] + o.debate[t], 'total = streaming + debate')
      assert.ok(Number.isInteger(o.total[t]))
    }
    assert.equal(o.winner, o.total.love === o.total.people ? 'tie' : o.total.love > o.total.people ? 'love' : 'people')
  }
})

test('approved pass photo: saved on the account (every device), only from the admin list', async () => {
  const { svc, store } = setup()
  store.s.cfg = { photos: [{ id: 'p1', url: 'https://cdn.example/jk1.jpg' }, { id: 'p2', url: 'https://cdn.example/jk2.jpg' }] }
  assert.equal((await svc.setPhoto({ agentNo: 'AGENT900', photoId: 'p9' })).error, 'photo_unknown')
  assert.equal((await svc.setPhoto({ agentNo: 'AGENT900', photoId: 'p2', onCard: false })).success, true)
  const other = createLibService(store, () => T('2026-11-29T10:00:00+05:30')) // another phone
  const me = (await other.getEvent({ agentNo: 'AGENT900' })).me
  assert.deepEqual([me.photoId, me.photoOnCard], ['p2', false])
  store.s.cfg = { photos: [{ id: 'p1', url: 'https://cdn.example/jk1.jpg' }] } // admin removed p2
  assert.equal((await other.getEvent({ agentNo: 'AGENT900' })).me.photoId, null)
  await svc.setPhoto({ agentNo: 'AGENT900', photoId: null })
  assert.equal(store.s.members.get('AGENT900').photo_id, null)
})
