// IS LOVE BLIND? — the venue builds up with real passes; the party feed.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createLibService } from './love-is-blind-service.js'
import { memStore } from './love-is-blind-test-store.mjs'
import { venueStage, libConfig, libVenueStages } from './love-is-blind-rules.js'

const T = (iso) => Date.parse(iso)

function setup(cfg = {}) {
  const store = memStore({ names: [['A1', 'Moonlit Comet'], ['A2', 'Spring Day'], ['A3', 'Golden Hour']] })
  let now = T('2026-11-28T12:00:00+05:30')
  const svc = createLibService(store, () => now)
  store.s.clockNow = () => now
  store.s.cfg = { venueStages: [2, 4, 6, 8], ...cfg }
  const pick = async (a, team = 'love') => { await svc.startChoice({ agentNo: a }); return svc.chooseTeam({ agentNo: a, team }) }
  return { store, svc, pick, tick: (ms) => { now += ms }, setNow: (iso) => { now = T(iso) } }
}

test('venue stage follows real passes; stage numbers are admin-editable and validated', () => {
  const cfg = libConfig(null)
  assert.deepEqual(cfg.venueStages, [25, 100, 250, 500])
  assert.deepEqual(venueStage(0, cfg), { level: 0, label: 'Setting up', next: { at: 25, label: 'Lights on' } })
  assert.equal(venueStage(100, cfg).label, 'Warming up')
  assert.equal(venueStage(9999, cfg).next, null)
  assert.deepEqual(libVenueStages([10, 5, 20, 30]), [25, 100, 250, 500], 'must go up')
  assert.deepEqual(libVenueStages([1, 2, 3]), [25, 100, 250, 500])
  assert.deepEqual(libVenueStages([10, 40, 90, 200]), [10, 40, 90, 200])
})

test('feed: passes, stages, GDA (public only), invites, playlists — plain words, no teams', async () => {
  const { store, svc, pick, tick } = setup()
  await pick('A1', 'love'); tick(60_000)
  await pick('A2', 'people'); tick(60_000)
  await svc.setChoeaedol({ agentNo: 'A1', username: 'moon_child', public: true }); tick(60_000)
  await svc.setChoeaedol({ agentNo: 'A2', username: 'secret_one', public: false }); tick(60_000)
  await svc.adminSetConfig({ patch: { playlists: [{ title: 'Focus', url: 'https://open.spotify.com/playlist/x' }] } }); tick(60_000)
  const p = await svc.getParty()
  assert.equal(p.passes, 2)
  assert.equal(p.stage.label, 'Lights on', '2 passes reaches stage 1 (2/4/6/8)')
  assert.equal(p.playlists, true)
  assert.equal(p.doors, false)
  const texts = p.feed.map((l) => l.text)
  assert.deepEqual(texts, [
    'Playlists are up',
    'Someone new joined ARMY Connect',
    'Moonlit Comet joined ARMY Connect',
    'The lights are on',
    'Spring Day got their pass',
    'Moonlit Comet got their pass',
  ])
  assert.equal(p.feed[2].find, 'moon_child', 'a public username can be looked up in GDA')
  assert.equal(p.feed[1].find, undefined, 'a private username never shows')
  const all = JSON.stringify(p.feed)
  assert.ok(!/Love Is FR Blind|People Are Blind|love|people/.test(all.replace(/Love Is Blind/g, '')), 'no team named anywhere')
  assert.ok(!/AGENT|A1|A2/.test(all), 'no agent numbers')
  assert.ok(!/!|🔥|OMG/i.test(texts.join(' ')), 'no hype')
  // Going private later hides the username from old lines too.
  await svc.setChoeaedol({ agentNo: 'A1', username: 'moon_child', public: false })
  const again = await svc.getParty()
  assert.ok(again.feed.every((l) => !l.find))
  // Each moment once: picking again / saving again adds nothing.
  await pick('A1', 'love')
  await svc.setChoeaedol({ agentNo: 'A1', username: 'moon_child_2', public: true })
  assert.equal(store.s.libFeed.filter((r) => r.dedup_key === 'pass:A1').length, 1)
  assert.equal(store.s.libFeed.filter((r) => r.dedup_key === 'gda:A1').length, 1)
})

test('feed: a burst of passes becomes one line; auto-assigned sides count too', async () => {
  const { svc, pick, tick } = setup()
  for (const a of ['B1', 'B2', 'B3', 'B4', 'B5']) { await pick(a); tick(30_000) }
  await svc.startChoice({ agentNo: 'B6' }); tick(7_000)
  assert.ok((await svc.autoAssign({ agentNo: 'B6' })).team)
  const p = await svc.getParty()
  assert.equal(p.passes, 6)
  assert.ok(p.feed.some((l) => l.text === '6 ARMYs got their pass' && l.count === 6), 'a burst says how many (stacked tickets)')
  assert.ok(p.feed.some((l) => l.text === 'It’s filling up'), '6 passes = stage 3')
})

test('doors: at release the feed opens with the doors moment; City card gets the newest line', async () => {
  const { svc, pick, setNow } = setup()
  await pick('A1')
  let v = await svc.getEvent({ agentNo: 'A1' })
  assert.equal(v.party.feed.length, 1)
  assert.equal(v.party.feed[0].text, 'Moonlit Comet got their pass')
  assert.equal(v.party.feed[0].who, 'Moonlit Comet', 'the codename already in the line, for the walkway initial')
  assert.ok(!JSON.stringify(v.party.feed).includes('AGENT'), 'never an agent number')
  setNow('2026-12-03T15:00:00+05:30')
  v = await svc.getEvent({ agentNo: 'A1' })
  assert.equal(v.party.doors, true)
  assert.equal(v.party.feed[0].text, 'Love Is Blind is out. The party’s started.')
})

test('feed: "brought a friend" once the invited friend gets their pass (no points); the team bonus line only when it qualifies', async () => {
  const { store, svc, pick, setNow } = setup()
  await pick('A1')
  const code = store.s.members.get('A1').invite_code
  await svc.attributeInvite('A3', code)
  // Signed up but no pass yet: nothing in the feed.
  let p = await svc.getParty()
  assert.ok(!p.feed.some((l) => l.kind === 'invite'), 'not at sign-up')
  // The friend gets their pass: the join line, no bonus, no points.
  await pick('A3', 'people')
  p = await svc.getParty()
  assert.ok(p.feed.some((l) => l.kind === 'invite' && l.text === 'Moonlit Comet brought a friend to the party' && l.who === 'Moonlit Comet'), JSON.stringify(p.feed))
  assert.ok(!p.feed.some((l) => l.kind === 'invite_bonus'))
  assert.equal(store.s.invites.get('A3').status, 'pending')
  const inviteLines = JSON.stringify(p.feed.filter((l) => l.kind === 'invite' || l.kind === 'invite_bonus'))
  assert.ok(!inviteLines.includes('A3') && !inviteLines.includes('Golden Hour'), 'invite lines say nothing about the invited member')
  assert.ok(!JSON.stringify(p.feed).includes('A3'), 'no agent numbers anywhere')
  // The same signup processed again: still one join line.
  await svc.attributeInvite('A3', code)
  assert.equal(store.s.libFeed.filter((r) => r.payload?.step === 'join').length, 1)
  // 5 valid streams incl. Love Is Blind after release → qualified → bonus line for the INVITER's team.
  setNow('2026-12-03T15:00:00+05:30')
  const t0 = Math.floor(T('2026-12-03T14:40:00+05:30') / 1000)
  store.s.scrobbles = Array.from({ length: 5 }, (_, i) => ({ agent_no: 'A3', track_name: 'Love Is Blind', artist_name: 'CODE KUNST', listened_at: t0 + i * 240, source: 'musicat' }))
  await svc.runTally({ force: true })
  p = await svc.getParty()
  assert.ok(p.feed.some((l) => l.kind === 'invite_bonus' && l.text === '♡ Love Is FR Blind earned +1 invite point!'), JSON.stringify(p.feed))
  assert.equal(p.feed.filter((l) => l.kind === 'invite').length, 1, 'the join line stays, not repeated')
  await svc.runTally({ force: true })
  assert.equal(store.s.libFeed.filter((r) => r.payload?.step === 'bonus').length, 1, 'bonus once')
  // Rejected later: the bonus (and the join line) stop showing.
  store.s.invites.get('A3').status = 'rejected'
  p = await svc.getParty()
  assert.ok(!p.feed.some((l) => l.kind === 'invite_bonus' || l.kind === 'invite'))
})

test('feed: flagged referrals are not promoted', async () => {
  const { store, svc, pick } = setup()
  await pick('A1')
  await svc.attributeInvite('A2', store.s.members.get('A1').invite_code)
  store.s.invites.get('A2').status = 'flagged'
  await pick('A2', 'people')
  const p = await svc.getParty()
  assert.ok(!p.feed.some((l) => l.kind === 'invite' || l.kind === 'invite_bonus'))
})

test('venue: per-side invites (by the inviter, pending/qualified only) and CHOEAEDOL points', async () => {
  const { store, svc, pick } = setup()
  await pick('A1', 'love'); await pick('A2', 'people')
  await svc.attributeInvite('A3', store.s.members.get('A2').invite_code)
  await svc.setChoeaedol({ agentNo: 'A1', username: 'moonlit' })
  let p = await svc.getParty()
  assert.deepEqual(p.teams, { invited: { love: 0, people: 1 }, gda: { love: 1, people: 0 } })
  await pick('A3', 'love') // the friend's side doesn't move the invite
  assert.deepEqual((await svc.getParty()).teams.invited, { love: 0, people: 1 })
  store.s.invites.get('A3').status = 'flagged'
  assert.deepEqual((await svc.getParty()).teams.invited, { love: 0, people: 0 }, 'flagged left out')
})
