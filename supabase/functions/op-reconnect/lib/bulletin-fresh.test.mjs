// City Bulletin map dot: the newest post another agent may see, from one
// shared cached list (no per-agent query), cleared on the device.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { newestFreshAt } from './bulletin-fresh-rules.js'

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const now = Date.parse('2026-12-12T12:00:00Z')
const later = '2026-12-14T00:00:00Z'
const E = (a, at, extra = {}) => ({ a, at, x: later, bw: [], ...extra })

test('newest post by someone else', () => {
  assert.equal(newestFreshAt([E('B', '2026-12-12T11:00:00Z'), E('C', '2026-12-12T10:00:00Z')], 'A', now), '2026-12-12T11:00:00Z')
})

test('own posts never count; the next one does', () => {
  assert.equal(newestFreshAt([E('A', '2026-12-12T11:30:00Z'), E('B', '2026-12-12T11:00:00Z')], 'A', now), '2026-12-12T11:00:00Z')
  assert.equal(newestFreshAt([E('A', '2026-12-12T11:30:00Z')], 'A', now), null)
})

test('expired posts never count', () => {
  assert.equal(newestFreshAt([E('B', '2026-12-12T11:00:00Z', { x: '2026-12-12T11:59:00Z' })], 'A', now), null)
})

test('blocked either way never counts', () => {
  assert.equal(newestFreshAt([E('B', '2026-12-12T11:00:00Z', { bw: ['A'] }), E('C', '2026-12-12T09:00:00Z')], 'A', now), '2026-12-12T09:00:00Z')
})

test('bad input is quiet', () => {
  assert.equal(newestFreshAt(null, 'A', now), null)
  assert.equal(newestFreshAt([null, {}], 'A', now), null)
})

test('wiring: one shared cached list, timestamp only, no new polling', () => {
  const fresh = read('./bulletin-fresh.ts')
  assert.match(fresh, /cachedJson\(supabase, KEY, TTL_MS/)
  assert.match(fresh, /rpc\('rc_bulletin_live', \{ p_viewer: null \}\)/)
  const h = read('./handlers.ts')
  assert.match(h, /const bulletinFreshP = bulletinFreshAt\(supabase, player\.agent_no\)/)
  assert.match(h, /bulletinNewAt: await bulletinFreshP,/)
  const b = read('./bulletin.ts')
  assert.equal((b.match(/refreshBulletinFresh\(supabase\)/g) || []).length, 4, 'create, own remove, admin pause and admin post moderation')
  const sig = read('../../../../js/bulletin-signal.js')
  assert.match(sig, /export function bulletinFreshNew\(state\)/)
  assert.doesNotMatch(sig, /setInterval|setTimeout|call\(/)
  const scr = read('../../../../js/screen-bulletin.js')
  assert.match(scr, /markBoardSeen\(state\?\.player\?\.bulletinNewAt\)/)
  const map = read('../../../../js/city-map.js')
  assert.match(map, /else if \(opts\.bulletinFresh\)/)
  const css = read('../../../../css/city-bulletin.css')
  assert.match(css, /animation: blt-fresh 2s/)
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \.cm-tool-fresh \{ animation: none; \}/)
})

test('the map reads bulletinNewAt where the poll puts it (inside player)', () => {
  const h = readFileSync(new URL('./handlers.ts', import.meta.url), 'utf8')
  const player = h.slice(h.indexOf('    player: {'), h.indexOf('bulletinNewAt'))
  assert.ok(!/\n    \}/.test(player), 'bulletinNewAt sits inside the player object')
  const sig = readFileSync(new URL('../../../../js/bulletin-signal.js', import.meta.url), 'utf8')
  const ui = readFileSync(new URL('../../../../js/screen-bulletin.js', import.meta.url), 'utf8')
  assert.match(sig, /ms\(state\?\.player\?\.bulletinNewAt\)/)
  assert.match(ui, /markBoardSeen\(state\?\.player\?\.bulletinNewAt\)/)
  assert.doesNotMatch(sig + ui, /state\?\.bulletinNewAt/)
})
