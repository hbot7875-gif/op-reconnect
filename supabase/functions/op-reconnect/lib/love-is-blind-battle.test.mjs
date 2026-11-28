// IS LOVE BLIND? — Streaming Battle rankings + team lists (read-only) and the
// socials opt-in.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createLibService } from './love-is-blind-service.js'
import { memStore } from './love-is-blind-test-store.mjs'
import { rankRows, socialsOf, RANK_LIMIT } from './love-is-blind-battle.js'

const T = (iso) => Date.parse(iso)

async function setup() {
  const names = [['L1', 'Moonlit Comet'], ['L2', 'Golden Hour'], ['L3', 'Spring Day'], ['P1', 'Agent Jin'], ['P2', 'Hope World'], ['P3', 'Moonchild'], ['N1', 'No Side']]
  const store = memStore({ names })
  let now = T('2026-11-28T12:00:00+05:30')
  const svc = createLibService(store, () => now)
  store.s.clockNow = () => now
  store.s.cfg = {}
  for (const [a, team] of [['L1', 'love'], ['L2', 'love'], ['L3', 'love'], ['P1', 'people'], ['P2', 'people'], ['P3', 'people']]) {
    await svc.startChoice({ agentNo: a }); await svc.chooseTeam({ agentNo: a, team })
  }
  store.s.tally = [
    { agent_no: 'L1', team: 'love', lib: 120, rapline: 20, lib_counted: 100, rap_counted: 4, points: 204 },
    { agent_no: 'L2', team: 'love', lib: 160, rapline: 0, lib_counted: 150, rap_counted: 0, points: 300 },
    { agent_no: 'P1', team: 'people', lib: 150, rapline: 0, lib_counted: 150, rap_counted: 0, points: 300 },
    { agent_no: 'P2', team: 'people', lib: 10, rapline: 5, lib_counted: 10, rap_counted: 5, points: 25 },
  ]
  store.s.socials = new Map([
    ['L2', { handle: 'golden.hour.jk', handle_source: 'instagram', x_handle: null }],
    ['P1', { handle: 'agentjin_ww', handle_source: 'x', x_handle: 'agentjin_ww' }],
    ['P2', { handle: 'hopeworld.sunshine', handle_source: 'instagram', x_handle: 'hope_sun' }],
    ['L1', { handle: 'moonlit.c', handle_source: 'instagram', x_handle: null }],
  ])
  return { store, svc, setNow: (iso) => { now = T(iso) } }
}

test('rank ties share a place; points first, then streams', () => {
  const r = rankRows([{ agent_no: 'A', points: 10, streams: 5 }, { agent_no: 'B', points: 30, streams: 1 }, { agent_no: 'C', points: 10, streams: 9 }, { agent_no: 'D', points: 30, streams: 1 }])
  assert.deepEqual(r.map((x) => [x.agent_no, x.rank]), [['B', 1], ['D', 1], ['C', 3], ['A', 3]])
})

test('rankings: locked before release; streaming points only; own place always; no agent numbers', async () => {
  const { svc, setNow } = await setup()
  assert.equal((await svc.ranks({ agentNo: 'L1' })).error, 'locked')
  setNow('2026-12-03T16:00:00+05:30')
  assert.equal((await svc.ranks({ agentNo: 'N1' })).error, 'team_required')
  const all = await svc.ranks({ agentNo: 'L1' })
  assert.deepEqual(all.items.map((i) => [i.codename, i.rank, i.points, i.streams]), [['Golden Hour', 1, 300, 150], ['Agent Jin', 1, 300, 150], ['Moonlit Comet', 3, 204, 104], ['Hope World', 4, 25, 15]])
  assert.equal(all.me.rank, 3)
  assert.equal(all.me.streams, 104, 'streams = counted Love Is Blind + Rap Line streams')
  const love = await svc.ranks({ agentNo: 'L1', team: 'love' })
  assert.deepEqual(love.items.map((i) => i.codename), ['Golden Hour', 'Moonlit Comet'])
  assert.equal(love.me.rank, 2)
  assert.equal((await svc.ranks({ agentNo: 'L1', team: 'people' })).me, null, 'not on that side')
  // No streams yet: still shown your own (empty) place.
  const none = await svc.ranks({ agentNo: 'L3' })
  assert.deepEqual([none.me.rank, none.me.points, none.me.streams], [null, 0, 0])
  assert.ok(!none.items.some((i) => i.codename === 'Spring Day'), 'zero-point agents are not ranked')
  assert.ok(!/L1|L2|P1|P2|agent_?no/i.test(JSON.stringify(all)), 'no agent numbers')
  assert.ok(!/debate|invite/i.test(JSON.stringify(all.items)))
  assert.equal(RANK_LIMIT, 50)
})

test('team list: socials only for those who opted in; search; own switch', async () => {
  const { svc } = await setup()
  let r = await svc.roster({ agentNo: 'L1' })
  assert.equal(r.team, 'love')
  assert.equal(r.size, 3)
  assert.deepEqual(r.items.map((i) => i.codename), ['Moonlit Comet', 'Golden Hour', 'Spring Day'], 'you first, then A→Z')
  assert.ok(r.items.every((i) => !i.instagram && !i.x), 'nobody opted in yet: no usernames at all')
  assert.deepEqual(r.socials, { on: false, has: { instagram: true, x: false } })
  assert.equal((await svc.roster({ agentNo: 'N1' })).error, 'team_required')
  // Opt in (Golden Hour, Agent Jin, Hope World).
  for (const a of ['L2', 'P1', 'P2']) assert.deepEqual(await svc.setSocials({ agentNo: a, on: true }), { success: true, on: true })
  r = await svc.roster({ agentNo: 'L1' })
  assert.equal(r.items.find((i) => i.codename === 'Golden Hour').instagram, 'golden.hour.jk')
  assert.equal(r.items.find((i) => i.codename === 'Moonlit Comet').instagram, undefined, 'mine stays hidden until I switch it on')
  const ppl = await svc.roster({ agentNo: 'L1', team: 'people' })
  const jin = ppl.items.find((i) => i.codename === 'Agent Jin')
  assert.equal(jin.instagram, undefined, 'account name from X is never shown as Instagram')
  assert.equal(jin.x, 'agentjin_ww')
  assert.deepEqual(ppl.items.find((i) => i.codename === 'Moonchild'), { mine: false, codename: 'Moonchild', avatar: null })
  // Search by codename or a public username, never a private one.
  assert.deepEqual((await svc.roster({ agentNo: 'L1', team: 'people', q: 'hope_s' })).items.map((i) => i.codename), ['Hope World'])
  assert.deepEqual((await svc.roster({ agentNo: 'L1', team: 'people', q: 'MOON' })).items.map((i) => i.codename), ['Moonchild'])
  assert.equal((await svc.roster({ agentNo: 'P1', team: 'love', q: 'moonlit.c' })).items.length, 0, 'private username not searchable')
  assert.ok(!/"L\d"|"P\d"|agent_?no/i.test(JSON.stringify(ppl)), 'no agent numbers')
  // Switching off hides it again.
  await svc.setSocials({ agentNo: 'L2', on: false })
  assert.equal((await svc.roster({ agentNo: 'L1' })).items.find((i) => i.codename === 'Golden Hour').instagram, undefined)
  assert.equal((await svc.setSocials({ agentNo: 'L2', on: 'yes' })).on, false, 'only a real true switches it on')
})

test('socialsOf drops anything that is not a plain username', () => {
  assert.deepEqual(socialsOf({ handle: '@good.name_1', handle_source: 'instagram', x_handle: '@x_name' }), { instagram: 'good.name_1', x: 'x_name' })
  assert.deepEqual(socialsOf({ handle: 'bad name', handle_source: 'instagram', x_handle: 'https://evil' }), {})
  assert.deepEqual(socialsOf({ handle: 'xonly', handle_source: 'x', x_handle: 'xonly' }), { x: 'xonly' })
  assert.deepEqual(socialsOf(null), {})
})
