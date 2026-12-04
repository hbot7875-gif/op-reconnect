import assert from 'node:assert/strict'
import {
  LIB_SPECIAL_TARGETS, isLibSpecialDay, libSpecialDayKey, libSpecialTarget, libStreamsInBucket,
} from './lib-special-era.ts'

assert.deepEqual(LIB_SPECIAL_TARGETS, { exam: 10, easy: 15, steady: 25, medium: 35, hard: 45 })
assert.equal(libSpecialTarget('hard'), 45)
assert.equal(libSpecialTarget(null), 15, 'no mode reads as Easy, the setMode default')
assert.equal(libSpecialTarget('nonsense'), 15)

assert.equal(isLibSpecialDay('2026-12-03'), false)
assert.equal(isLibSpecialDay('2026-12-04'), true, 'starts on Jin Day, counting that day from 00:00 KST')
assert.equal(isLibSpecialDay('2026-12-10'), true, 'seven KST days: Dec 4-10')
assert.equal(isLibSpecialDay('2026-12-11'), false)
assert.equal(libSpecialDayKey('2026-12-04'), 'day:2026-12-04')

// Real rollup shapes seen on Dec 2-3: artist keys are normalised names.
assert.equal(libStreamsInBucket({ 'love is blind': { a: { 'code kunst jung kook': 7 }, n: 7 } }), 7)
assert.equal(libStreamsInBucket({ 'love is blind': { a: { 'jung kook': 2, 'code kunst': 3 }, n: 5 } }), 5)
assert.equal(libStreamsInBucket({ 'love is blind': { a: { '코드 쿤스트 정국': 4 }, n: 4 } }), 4)
assert.equal(libStreamsInBucket({ 'love is blind': { a: { 'some cover band': 9 }, n: 9 } }), 0,
  'another artist\'s "Love Is Blind" is not this song')
assert.equal(libStreamsInBucket({ 'love is blind instrumental': { a: { 'code kunst jung kook': 9 }, n: 9 } }), 0)
assert.equal(libStreamsInBucket({ 'wild flower': { a: { rm: 9 }, n: 9 }, haegeum: { a: { 'agust d': 3 } } }), 0,
  'only Love Is Blind counts, not the other event songs')
assert.equal(libStreamsInBucket(null), 0)

console.log('lib-special-era: 17 tests passed')
