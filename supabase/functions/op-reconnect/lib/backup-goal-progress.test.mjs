import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { goalKeyGroups, goalProgressFromTotals } from './backup-goal-progress.js'

const track = { kind: 'track', groups: goalKeyGroups('track', { keys: ['swim', 'swim (live)'] }) }
const album = {
  kind: 'album',
  groups: goalKeyGroups('album', { tracks: [{ keys: ['a'] }, { keys: ['b', 'b (remix)'] }, { keys: ['c'] }] }),
}

test('a Track goal counts every stream of its song', () => {
  assert.equal(goalProgressFromTotals(track, new Map([['swim', 6], ['swim (live)', 2], ['other', 50]])), 8)
  assert.equal(goalProgressFromTotals(track, {}), 0)
})

test('an Album goal counts complete album passes, not streams', () => {
  // 30 streams of one song is still 0 passes: the old bug called that 30.
  assert.equal(goalProgressFromTotals(album, new Map([['a', 30]])), 0)
  assert.equal(goalProgressFromTotals(album, new Map([['a', 3], ['b', 1], ['b (remix)', 1], ['c', 2]])), 2)
  assert.equal(goalProgressFromTotals(album, { a: 1, b: 1, c: 1 }), 1)
})

test('Album: owner and helper passes add up against the raised target', () => {
  const target = 2, boosted = Math.ceil(target * 1.2) // 3, as rc_config backup_pass.target_multiplier
  const owner = goalProgressFromTotals(album, { a: 1, b: 1, c: 1 }) // 1 pass
  const helperPartial = goalProgressFromTotals(album, { a: 5, b: 5 }) // song c missing: 0 passes
  const helperFull = goalProgressFromTotals(album, { a: 2, b: 2, c: 2 }) // 2 passes
  assert.equal(owner + helperPartial >= boosted, false)
  assert.equal(helperPartial, 0) // closes as a refund: nothing contributed
  assert.equal(owner + helperFull >= boosted, true) // complete
  assert.equal(owner >= target, false) // not finished solo
})

test('every Backup Pass progress read goes through the goal-aware helper', () => {
  for (const f of ['backup-pass.ts', 'helping-zone.ts', 'friends-invites.ts', 'guide-home-base-progress.ts']) {
    const src = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8')
    assert.doesNotMatch(src, /(contributionSince|ownerRawProgress)\([^)]*goal\.keys\)/, f)
    assert.doesNotMatch(src, /_keys/, f)
  }
})

// rc_backup_close / rc_backup_complete as written in
// migrations/20260925120000_rc_backup_helper_badge.sql, fed the numbers the
// server now sends (each in the goal's own unit).
function settle(req, { reason, owner, helper }) {
  if (req.status === 'open') return { status: 'expired', refund: true }
  if (reason === 'progress' && owner + helper >= req.boosted) return { status: 'complete', refund: false }
  if (reason === 'progress') return { status: 'joined' }
  if (helper <= 0) return { status: reason === 'expired' ? 'expired' : 'cancelled', refund: true }
  return { status: 'banked', refund: false, banked: helper }
}
const joinedAlbum = { status: 'joined', target: 2, boosted: Math.ceil(2 * 1.2) }
const joinedTrack = { status: 'joined', target: 20, boosted: Math.ceil(20 * 1.2) }
const p = (goal, t) => goalProgressFromTotals(goal, t)

test('Album, partial helper contribution (no full pass): refunded on expiry and on End my pass', () => {
  const helper = p(album, { a: 4, b: 4 })
  assert.deepEqual(settle(joinedAlbum, { reason: 'expired', owner: 1, helper }), { status: 'expired', refund: true })
  assert.deepEqual(settle(joinedAlbum, { reason: 'owner_ended', owner: 1, helper }), { status: 'cancelled', refund: true })
})

test('Album, one complete pass from the helper: pass used, 1 album pass banked', () => {
  const helper = p(album, { a: 1, b: 1, c: 1 })
  assert.deepEqual(settle(joinedAlbum, { reason: 'owner_ended', owner: 0, helper }), { status: 'banked', refund: false, banked: 1 })
  assert.deepEqual(settle(joinedAlbum, { reason: 'progress', owner: 0, helper }), { status: 'joined' })
  assert.deepEqual(settle(joinedAlbum, { reason: 'progress', owner: 1, helper: p(album, { a: 2, b: 2, c: 2 }) }), { status: 'complete', refund: false })
})

test('Track: plays count one by one; refund only at 0', () => {
  assert.deepEqual(settle(joinedTrack, { reason: 'expired', owner: 10, helper: p(track, {}) }), { status: 'expired', refund: true })
  assert.deepEqual(settle(joinedTrack, { reason: 'expired', owner: 10, helper: p(track, { swim: 1 }) }), { status: 'banked', refund: false, banked: 1 })
  assert.deepEqual(settle(joinedTrack, { reason: 'progress', owner: 10, helper: p(track, { swim: 14 }) }), { status: 'complete', refund: false })
  assert.deepEqual(settle({ status: 'open' }, { reason: 'owner_ended', owner: 0, helper: 0 }), { status: 'expired', refund: true })
})

test('the SQL still refunds only when nothing was contributed', () => {
  const sql = readFileSync(new URL('../../../migrations/20260925120000_rc_backup_helper_badge.sql', import.meta.url), 'utf8')
  assert.match(sql, /if v_row\.status = 'open' then[\s\S]{0,200}used_at = null/)
  assert.match(sql, /if coalesce\(p_helper_contribution, 0\) <= 0 then[\s\S]{0,120}used_at = null/)
  assert.match(sql, /status = 'banked', banked_credit = p_helper_contribution/)
})

test('the approved refund wording is in every sheet that explains it', () => {
  const read = (f) => readFileSync(new URL(`../../../../js/${f}`, import.meta.url), 'utf8')
  assert.match(read('backup-pass.js'), /This uses 1 Backup Pass\. \$\{BACKUP_REFUND_LINE\}/)
  assert.match(read('backup-pass.js'), /'Open, waiting for a helper to join\.'\)\)\s+sheet\.appendChild\(el\('p', 'muted', BACKUP_REFUND_LINE\)\)/)
  assert.match(read('helping-zone.js'), /el\('p', 'hz-note', BACKUP_REFUND_LINE\)/)
  assert.doesNotMatch(read('backup-pass.js') + read('helping-zone.js'), /solo first|no loss|pass itself is spent/)
})
