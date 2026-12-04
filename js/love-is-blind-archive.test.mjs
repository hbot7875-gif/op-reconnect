// The archived event: frozen final counts add up, and the server rule.
import test from 'node:test'
import assert from 'node:assert/strict'
import { LIB_FINAL, LIB_ARCHIVED } from './love-is-blind-final.js'
import { libArchived, libConfig } from '../supabase/functions/op-reconnect/lib/love-is-blind-rules.js'

test('the archive is on', () => { assert.equal(LIB_ARCHIVED, true) })

test('total streams = the four songs, per column (streams, never points)', () => {
  const [total, ...songs] = LIB_FINAL.rows
  assert.equal(total.id, 'total')
  assert.deepEqual(songs.map((r) => r.id), ['lib', 'wildflower', 'haegeum', 'killin'])
  for (const k of ['love', 'people', 'all']) assert.equal(total[k], songs.reduce((s, r) => s + r[k], 0), k)
  // Every ARMY includes both sides (and those who didn't pick one).
  for (const r of LIB_FINAL.rows) assert.ok(r.all >= r.love + r.people, r.id)
})

test('archived exactly when the result is approved', () => {
  assert.equal(libArchived(libConfig(null)), false)
  assert.equal(libArchived(libConfig({ resultApprovedAt: '2026-12-04T10:00:00Z' })), true)
})
