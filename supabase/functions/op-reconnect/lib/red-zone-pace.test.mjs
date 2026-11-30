// Red Zone pace: the hook only observes the count, and pace stays unknown
// rather than guessed when there isn't enough settled data.
import test from 'node:test'
import assert from 'node:assert/strict'
import { countRedZoneRows } from './red-zone.js'
import { currentPace, requiredPace, paceStatus, projection, sharePerArmy } from './red-zone-pace.js'

const rows = [
  { agent_no: 'A', listened_at: 100 }, { agent_no: 'A', listened_at: 200 },
  { agent_no: 'B', listened_at: 300 }, { agent_no: 'A', listened_at: 1000 },
]

test('the pace hook sees exactly what moved the bar, and changes nothing', () => {
  const seen = []
  const withHook = countRedZoneRows(rows, 100, 2, () => true, (row, added) => seen.push([row.listened_at, added]))
  const without = countRedZoneRows(rows, 100, 2)
  assert.deepEqual(seen, [[200, 2], [1000, 1]])
  assert.equal(withHook.progress, without.progress)
  assert.equal(seen.reduce((s, [, a]) => s + a, 0), withHook.progress)
})

test('pace leaves out the newest hour and needs a full settled hour', () => {
  const start = 36000
  const pace = { bucketSec: 900, startSec: start, endSec: start + 10 * 3600, buckets: {} }
  for (let t = start; t < start + 4 * 3600; t += 900) pace.buckets[t] = 25 // 100 / hour
  pace.buckets[start + 4 * 3600 - 900] = 400 // newest hour, still arriving
  assert.equal(currentPace(pace, start + 1800).perHour, null, 'under an hour of settled data')
  assert.equal(currentPace(pace, start + 4 * 3600).perHour, 100, 'last 3 settled hours only')
  assert.equal(currentPace(null, start).perHour, null)
})

test('required pace, status and projection', () => {
  assert.equal(requiredPace(1000, 7777, 7200, 0), 3389)
  assert.equal(requiredPace(7777, 7777, 7200, 0), 0)
  assert.equal(paceStatus(null, 100), null)
  assert.equal(paceStatus(80, 100), 'behind')
  assert.equal(paceStatus(95, 100), 'on_track')
  assert.equal(paceStatus(120, 100), 'ahead')
  assert.deepEqual(projection(500, 1000, 100, 3600 * 10, 0), { finishSec: 18000, endTotal: 1500, endPercent: 150 })
  assert.equal(projection(500, 1000, 10, 3600 * 10, 0).finishSec, null, 'misses the deadline')
  assert.deepEqual(sharePerArmy(900, 1000, 30), { remaining: 100, each: 4, people: 30 })
})
