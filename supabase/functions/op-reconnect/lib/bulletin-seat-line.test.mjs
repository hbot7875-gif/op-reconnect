// Find teammates: a post with no message shows the team's live open seats.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { teamNeedLine } from './bulletin-rules.js'

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

test('one seat, two seats, more, full', () => {
  assert.equal(teamNeedLine(1), 'Need one more person for our team.')
  assert.equal(teamNeedLine(2), 'Need two more people for our team.')
  assert.equal(teamNeedLine(4), 'Need four more people for our team.')
  assert.equal(teamNeedLine(12), 'Need 12 more people for our team.')
  assert.equal(teamNeedLine(0), null)
  assert.equal(teamNeedLine(-1), null)
  assert.equal(teamNeedLine(undefined), null)
})

test('a written message always wins; the seat line only fills an empty one', () => {
  const ui = read('../../../../js/screen-bulletin.js')
  assert.match(ui, /const msgOf = \(p\) => p\?\.body \|\| seatLine\(p\)/)
  assert.match(ui, /teamNeedLine\(p\.seats\.total - p\.seats\.joined\)/)
  assert.match(ui, /teamNeedLine\(c\.team\.seatsLeft\) \|\| HINTS\.team/)
  // Nothing is written to the post: the line is worked out when it's shown.
  assert.doesNotMatch(ui, /editBulletinPost[^\n]*seatLine/)
})

test('own post gets its seats from two small reads, only for an open team post', () => {
  const b = read('./bulletin.ts')
  assert.match(b, /data\.mine\?\.kind === 'team' && data\.mine\.status === 'open' \? teamSeats\(supabase, data\.mine\.missionId\)/)
  assert.match(b, /from\('rc_reconnect_participants'\)\.select\('agent_no', \{ count: 'exact', head: true \}\)\.eq\('mission_id', missionId\)\.eq\('status', 'joined'\)/)
})
