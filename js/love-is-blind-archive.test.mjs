// The archived event: the letter's counts (streams, never points), the
// provisional label, and the archive rule (separate from approval).
import test from 'node:test'
import assert from 'node:assert/strict'
import { LIB_ARCHIVED, thanksTableHtml, thanksStatus } from './love-is-blind-final.js'
import { libArchived, libConfig, thanksRows } from '../supabase/functions/op-reconnect/lib/love-is-blind-rules.js'

const tally = [
  { team: 'love', lib: 0, by_track: { lib: 0, wildflower: 0, haegeum: 0, killin: 0 } },
  { team: 'love', lib: 10, points: 999, by_track: { lib: 10, wildflower: 2, haegeum: 1, killin: 0 } },
  { team: 'people', lib: 4, points: 999, by_track: { lib: 4, wildflower: 0, haegeum: 3, killin: 5 } },
  { team: null, lib: 1, points: 999, by_track: { lib: 1, wildflower: 1, haegeum: 0, killin: 0 } },
]

test('the archive is on', () => { assert.equal(LIB_ARCHIVED, true) })

test('letter rows: streams per song per side + all ARMY; total = the four songs', () => {
  const rows = thanksRows(tally)
  const [total, ...songs] = rows.slice(0, -1)
  assert.deepEqual(rows.map((r) => r.id), ['total', 'lib', 'wildflower', 'haegeum', 'killin', 'agents'])
  // head count: agents with at least one stream (the zero-stream member doesn't count)
  assert.deepEqual(rows.at(-1), { id: 'agents', label: 'ARMYs who streamed', love: 1, people: 1, all: 3 })
  assert.deepEqual(songs[0], { id: 'lib', label: 'Love Is Blind', love: 10, people: 4, all: 15 })
  assert.deepEqual(songs[3], { id: 'killin', label: "Killin' It Girl", love: 0, people: 5, all: 5 })
  assert.deepEqual(total, { id: 'total', label: 'Total streams', love: 13, people: 12, all: 27 })
  // points never leak in
  assert.ok(!JSON.stringify(thanksRows(tally)).includes('999'))
})

test('provisional until approved, then final', () => {
  assert.equal(thanksStatus({ final: false }), '')
  assert.equal(thanksStatus({ final: true }), 'Final count')
  assert.match(thanksTableHtml({ rows: thanksRows(tally) }), /Total streams<\/th><td>13<\/td><td>12<\/td><td>27<\/td>/)
})

test('archived by the owner\'s flag or by approval; the flag survives config parsing', () => {
  assert.equal(libArchived(libConfig(null)), false)
  assert.equal(libArchived(libConfig({ archivedAt: '2026-12-04T08:00:00Z' })), true)
  assert.equal(libConfig({ archivedAt: '2026-12-04T08:00:00Z' }).resultApprovedAt, null)
  assert.equal(libArchived(libConfig({ resultApprovedAt: '2026-12-04T10:00:00Z' })), true)
})
