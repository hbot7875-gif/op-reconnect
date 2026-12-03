import test from 'node:test'
import assert from 'node:assert/strict'
import { libEventGoals } from './candy-event-goals.js'
import { libConfig } from './love-is-blind-rules.js'

const CFG = { enabled: true, releaseAt: '2026-12-03T09:00:00Z', trackingEndsAt: '2026-12-03T18:00:00Z' }
const AT = Date.parse('2026-12-03T10:00:00Z')
const SONGS = [
  { key: 'k-solo', name: "Killin' It Girl (Solo Version)", artists: ['j-hope'] },
  { key: 'k-feat', name: "Killin' It Girl (feat. GloRilla)", artists: ['j-hope', 'GloRilla'] },
  { key: 'h', name: 'Haegeum', artists: ['Agust D'] },
  { key: 'w', name: 'Wild Flower (with youjeen)', artists: ['RM', 'Youjeen'] },
  { key: 'x', name: 'Seven (feat. Latto)', artists: ['Jung Kook'] },
]
const keys = (r) => Object.fromEntries(r.goals.map((g) => [g.id, g.catalogKey]))

test('only while the event window is open', () => {
  assert.equal(libEventGoals(null, SONGS, AT), null)
  assert.equal(libEventGoals({ ...CFG, enabled: false }, SONGS, AT), null)
  assert.equal(libEventGoals(CFG, SONGS, Date.parse('2026-12-03T08:59:00Z')), null)
  assert.equal(libEventGoals(CFG, SONGS, Date.parse(libConfig(CFG).trackingEndsAt)), null)
})

test('the versions the event counts; Love Is Blind waits for the catalog', () => {
  assert.deepEqual(keys(libEventGoals(CFG, SONGS, AT)), { lib: null, haegeum: 'h', wildflower: 'w', killin: 'k-feat' })
  // Added from a bare Spotify link (artist only "bts") or with the real credit.
  for (const s of [{ key: 'l', name: 'Love Is Blind (feat. Jung Kook)', artists: ['bts'] }, { key: 'l', name: 'Love Is Blind', artists: ['CODE KUNST', 'Jung Kook'] }])
    assert.equal(keys(libEventGoals(CFG, [...SONGS, s], AT)).lib, 'l')
  assert.equal(keys(libEventGoals(CFG, [...SONGS, { key: 'i', name: 'Love Is Blind (Instrumental)', artists: ['CODE KUNST'] }], AT)).lib, null)
  assert.equal(keys(libEventGoals(CFG, [...SONGS, { key: 'o', name: 'Love Is Blind', artists: ['Someone Else'] }], AT)).lib, null)
})
