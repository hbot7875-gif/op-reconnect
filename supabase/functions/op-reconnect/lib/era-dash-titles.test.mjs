// Era cards accept the dash spelling Spotify / Musicat / Pano use for a
// version ("DNA - Pedal 2 LA Mix") as well as the bracket one. AGENT118
// (Love Yourself) and AGENT012 / AGENT034 (HYYH) streamed every song and
// still missed their cards (week of 2026-11-23).
import assert from 'node:assert/strict'
import test from 'node:test'
import { dashSpellings, eraTrackKeys, ERA_CATALOG, allocateEraMatches, eraCatalogTrackDone } from './era-timeline.ts'

test('dash spellings of a bracketed version', () => {
  assert.deepEqual(dashSpellings('DNA (Pedal 2 LA Mix)'), ['DNA - Pedal 2 LA Mix'])
  assert.deepEqual(dashSpellings('MIC Drop (Steve Aoki Remix) (Full Length Edition)'),
    ['MIC Drop - Steve Aoki Remix', 'MIC Drop - Full Length Edition', 'MIC Drop - Steve Aoki Remix Full Length Edition'])
  assert.deepEqual(dashSpellings('Tear'), [])
})

test('the bracket and dash spellings both count; plain titles are unchanged', () => {
  assert.deepEqual(eraTrackKeys('FAKE LOVE (Rocking Vibe Mix)'), ['fake love', 'fake love rocking vibe mix'])
  assert.deepEqual(eraTrackKeys('Tear'), ['tear'])
})

const ly = ERA_CATALOG.find((e) => e.id === 'ly')
const hyyh = ERA_CATALOG.find((e) => e.id === 'hyyh')
const done = (totals, era) => {
  const m = allocateEraMatches(ERA_CATALOG, totals, 1)
  return era.tracks.filter((_, i) => eraCatalogTrackDone(m, era.id, i)).length
}
// One play per slot, written the way Spotify / Musicat write it: the dash
// spelling for a bracketed version, the plain title otherwise.
const spotifyStyle = (era) => {
  const totals = new Map()
  for (const t of era.tracks) {
    const title = typeof t === 'string' ? t : t.title
    const sp = dashSpellings(title)[0] || title
    const k = eraTrackKeys(sp)[0]
    totals.set(k, (totals.get(k) || 0) + 1)
  }
  return totals
}

test('a Spotify-style week completes Love Yourself (remixes in dash form)', () => {
  const t = spotifyStyle(ly)
  assert.ok(t.has('dna pedal 2 la mix') && t.has('fake love rocking vibe mix'))
  assert.equal(done(t, ly), ly.tracks.length)
})

test('HYYH: Full Length plays in dash form fill both House Of Cards / Love Is Not Over slots, two plays each', () => {
  const t = spotifyStyle(hyyh)
  // The plain slots have no Spotify version: their play is a Full Length one.
  for (const [plain, fle] of [['house of cards', 'house of cards full length edition'], ['love is not over', 'love is not over full length edition']]) {
    t.set(fle, (t.get(fle) || 0) + (t.get(plain) || 0)); t.delete(plain)
  }
  assert.equal(t.get('house of cards full length edition'), 2)
  assert.equal(done(t, hyyh), hyyh.tracks.length)
  t.set('house of cards full length edition', 1)
  assert.equal(done(t, hyyh), hyyh.tracks.length - 1, 'still one play per slot')
})
