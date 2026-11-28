// LOVE IS BLIND? Phase 3: readiness, approval, frozen archive, withdraw.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createLibService } from './love-is-blind-service.js'
import { memStore } from './love-is-blind-test-store.mjs'

const T = (iso) => Date.parse(iso)
const S = (iso) => Math.floor(Date.parse(iso) / 1000)

async function event() {
  const store = memStore()
  let now = T('2026-11-28T12:00:00+05:30')
  const svc = createLibService(store, () => now)
  store.s.cfg = { debateEnabled: true }
  const join = async (a, team) => { await svc.startChoice({ agentNo: a }); await svc.chooseTeam({ agentNo: a, team }) }
  for (let i = 0; i < 6; i++) await join(`L${i}`, 'love')
  for (let i = 0; i < 4; i++) await join(`P${i}`, 'people')
  const t0 = S('2026-12-03T15:00:00+05:30')
  store.s.scrobbles = [
    ...Array.from({ length: 10 }, (_, i) => ({ agent_no: 'L0', track_name: 'Love Is Blind', artist_name: 'CODE KUNST', listened_at: t0 + i * 200, source: 'musicat' })),
    ...Array.from({ length: 8 }, (_, i) => ({ agent_no: 'P0', track_name: 'Love Is Blind', artist_name: 'CODE KUNST', listened_at: t0 + i * 200, source: 'statsfm' })),
  ]
  // Round 1: People argue more (3 of 4) than Love (2 of 6).
  now = T('2026-12-03T18:02:00+05:30')
  for (let i = 0; i < 3; i++) await svc.chatSend({ agentNo: `P${i}`, round: 1, body: `People choose to look away ${i}` })
  for (let i = 0; i < 2; i++) await svc.chatSend({ agentNo: `L${i}`, round: 1, body: `Love blinds you completely ${i}` })
  return { store, svc, setNow: (iso) => { now = T(iso) } }
}

test('before the window closes: not ready, approval refused, nothing announced', async () => {
  const { svc, setNow } = await event()
  setNow('2026-12-03T23:00:00+05:30')
  const r = await svc.adminResults()
  assert.equal(r.ready, false)
  assert.equal(r.checks.find((c) => c.id === 'window').ok, false)
  assert.equal((await svc.adminApprove({ confirm: 'APPROVE' })).error, 'not_ready')
  assert.equal((await svc.getEvent({ agentNo: 'L0' })).result, null)
})

test('approval needs the typed confirmation', async () => {
  const { svc, setNow } = await event()
  setNow('2026-12-05T06:00:00+05:30')
  assert.equal((await svc.adminApprove({})).error, 'confirm_required')
})

test('after the window: checks, one last count, frozen result + recap, final everywhere', async () => {
  const { svc, store, setNow } = await event()
  setNow('2026-12-04T09:00:00+05:30')
  await svc.runTally({ force: true })
  let r = await svc.adminResults()
  assert.equal(r.ready, true, JSON.stringify(r.checks))
  assert.equal(r.checks.find((c) => c.id === 'late').ok, false, 'only 3.5 h of late plays: a warning, not a block')
  // Streaming: Love 10 LIB × 3 = 30 vs People 8 × 3 = 24 points.
  // Debate: R1 People 3/4 beats Love 2/6 → +10 People; R2, R3 nobody → +5 each.
  // Love 30 + 10 = 40; People 24 + 20 = 44 — added up directly, People win.
  assert.deepEqual(r.preview.scores.streaming, { love: 30, people: 24 })
  assert.deepEqual(r.preview.scores.debate, { love: 10, people: 20 })
  assert.deepEqual(r.preview.scores.total, { love: 40, people: 44 })
  assert.equal(r.preview.winner, 'people')
  // The admin preview matches what players see live, number for number.
  const liveView = await svc.getEvent({ agentNo: 'L0' })
  assert.deepEqual(liveView.overall.total, r.preview.scores.total)
  assert.deepEqual(liveView.overall.invites, r.preview.scores.invites, 'invite points: same source for live and admin')
  assert.deepEqual(liveView.overall.debate, r.preview.scores.debate, 'SPLASH taken off once, the same everywhere')
  setNow('2026-12-05T06:00:00+05:30')
  const ok = await svc.adminApprove({ confirm: 'APPROVE' })
  assert.equal(ok.success, true)
  assert.equal((await svc.adminApprove({ confirm: 'APPROVE' })).error, 'already_approved')
  const v = await svc.getEvent({ agentNo: 'P0' })
  assert.equal(v.phase, 'final')
  assert.equal(v.result.winner, 'people')
  assert.deepEqual(v.result.scores.total, { love: 40, people: 44 }, 'the frozen result = the approved preview')
  for (const t of ['love', 'people']) assert.equal(v.result.scores.total[t], v.result.scores.streaming[t] + v.result.scores.debate[t] + v.result.scores.invites[t], 'total = streaming + debate + invites')
  assert.deepEqual([v.result.me.team, v.result.me.lib, v.result.me.points, v.result.me.argued], ['people', 8, 24, [1]])
  // Late plays after approval don't change the archive (counting has stopped).
  store.s.scrobbles.push(...Array.from({ length: 50 }, (_, i) => ({ agent_no: 'P1', track_name: 'Love Is Blind', artist_name: 'CODE KUNST', listened_at: S('2026-12-03T23:00:00+05:30') + i * 200, source: 'musicat' })))
  assert.equal((await svc.runTally()).skipped, true)
  assert.deepEqual((await svc.getEvent({ agentNo: 'P0' })).result.scores.total, { love: 40, people: 44 }, 'the archive never moves')
  assert.deepEqual((await svc.getEvent({ agentNo: 'L0' })).result.scores, v.result.scores, 'same archive for every agent')
  assert.ok(store.s.audit.some((a) => a.action === 'result_approved'))
})

test('withdraw: back to "finalizing", archive row kept, can approve again', async () => {
  const { svc, store, setNow } = await event()
  setNow('2026-12-05T06:00:00+05:30')
  await svc.adminApprove({ confirm: 'APPROVE' })
  assert.equal((await svc.adminWithdraw({})).error, 'confirm_required')
  assert.equal((await svc.adminWithdraw({ confirm: 'WITHDRAW' })).success, true)
  const v = await svc.getEvent({ agentNo: 'L0' })
  assert.equal(v.phase, 'finalizing'); assert.equal(v.result, null)
  assert.equal(store.s.results.length, 1); assert.ok(store.s.results[0].withdrawn_at)
  assert.equal((await svc.adminApprove({ confirm: 'APPROVE' })).success, true)
  assert.equal(store.s.results.filter((r) => !r.withdrawn_at).length, 1)
})
