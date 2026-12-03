// IS LOVE BLIND? venue hall: the drawing follows real numbers only.
import test from 'node:test'
import assert from 'node:assert/strict'
import { hallSvg, HALL_ROOMS, prepLevel } from './love-is-blind-hall.js'

const base = { mood: 'live', stage: 4, teams: { love: 588, people: 616 }, scores: { love: 70, people: 70.6 }, playlists: 3, board: { top: 'ROUND 2', big: '06:56', battle: '2:30 PM' }, gifts: false }
const people = (svg) => (svg.match(/class="hl-p\d"/g) || []).length
const litSeats = (svg) => (svg.match(/class="(lil|iv)-top"/g) || []).length

test('the crowd grows with the venue stage and is empty before anyone has a pass', () => {
  const counts = [0, 1, 2, 3, 4].map((stage) => people(hallSvg({ ...base, stage }).svg))
  assert.equal(counts[0], 0)
  for (let i = 1; i < counts.length; i++) assert.ok(counts[i] >= counts[i - 1], `stage ${i} not fewer than ${i - 1}: ${counts}`)
  assert.ok(counts[4] > counts[1] * 3)
  // Same input, same drawing (seeded): the crowd doesn't jump about on repaint.
  assert.equal(hallSvg(base).svg, hallSvg(base).svg)
})

test('getting ready: a few early arrivals, no one in the debate seats; after: almost empty', () => {
  const live = hallSvg(base).svg
  const pre = hallSvg({ ...base, mood: 'pre', stage: 2, prep: 2, scores: null }).svg
  const after = hallSvg({ ...base, mood: 'after' }).svg
  assert.ok(people(pre) < people(live) / 2)
  assert.ok(people(after) < people(live) / 4)
  assert.ok(litSeats(live) > litSeats(pre))
  assert.match(pre, /STREAMING BATTLE/)
  assert.match(pre, /2:30 PM/)
  assert.doesNotMatch(pre, />70\.6</, 'no scores before the release')
  assert.match(live, /TEAM SCORE · LIVE/)
  assert.match(live, />70\.6</)
  assert.match(after, /FINAL SCORE/)
})

test('every space has a marker and a tap area; gifts only when they exist', () => {
  const { svg, marks } = hallSvg(base)
  const ids = marks.map((m) => m.id)
  assert.deepEqual(ids, HALL_ROOMS.filter((k) => k !== 'gifts'))
  for (const k of ids) assert.match(svg, new RegExp(`data-room="${k}"`))
  for (const m of marks) assert.ok(m.left > 0 && m.left < 100 && m.top > 0 && m.top < 100, m.id)
  assert.ok(!hallSvg({ ...base, mood: 'after', gifts: false }).marks.some((m) => m.id === 'gifts'))
  assert.ok(!hallSvg({ ...base, mood: 'live', gifts: true }).marks.some((m) => m.id === 'gifts'))
  assert.ok(hallSvg({ ...base, mood: 'after', gifts: true }).marks.some((m) => m.id === 'gifts'))
})

test('playlist covers match the playlists added; text is escaped', () => {
  const covers = (svg) => (svg.match(/hl-cover/g) || []).length
  const none = hallSvg({ ...base, playlists: 0 }).svg
  assert.match(none, />COMING SOON</)
  assert.doesNotMatch(hallSvg({ ...base, playlists: 2 }).svg, /COMING SOON/)
  assert.equal(covers(hallSvg({ ...base, playlists: 2 }).svg) - covers(none), 2)
  assert.equal(covers(hallSvg({ ...base, playlists: 6 }).svg) - covers(none), 6)
  assert.equal(covers(hallSvg({ ...base, playlists: 9 }).svg) - covers(none), 6, 'six covers on the wall at most')
  const odd = hallSvg({ ...base, board: { top: '<b>', big: '"x"&' } }).svg
  assert.ok(!odd.includes('<b>') && odd.includes('&lt;b&gt;') && odd.includes('&quot;x&quot;&amp;'))
})

test('screen says what its numbers are; the winner is marked only once the result is in', () => {
  const live = hallSvg({ ...base, scoreTitle: 'STREAMING · OUT OF 70' }).svg
  assert.match(live, />STREAMING · OUT OF 70</)
  assert.doesNotMatch(live, />WINNER</)
  const fin = hallSvg({ ...base, mood: 'after', scoreTitle: 'FINAL · OUT OF 100', winner: 'people' }).svg
  assert.match(fin, />FINAL · OUT OF 100</)
  assert.equal((fin.match(/>WINNER</g) || []).length, 1)
  assert.match(fin, /hl-ban-people is-win/)
  assert.doesNotMatch(fin, /hl-ban-love is-win/)
  assert.equal((hallSvg({ ...base, mood: 'after', winner: 'tie' }).svg.match(/>WINNER</g) || []).length, 0)
})

test('getting ready: some bulbs glow before the release, more with more passes; the party lights wait', () => {
  const warm = (svg) => (svg.match(/hl-bulb is-warm/g) || []).length
  const pre = (stage) => hallSvg({ ...base, mood: 'pre', stage, scores: null }).svg
  assert.deepEqual([0, 1, 2, 3, 4].map((s) => warm(pre(s))), [4, 9, 15, 22, 30])
  assert.equal(warm(hallSvg(base).svg), 0, 'live: every bulb is lit by the party styles instead')
  assert.equal((pre(2).match(/class="hl-welcome"/g) || []).length, 2, 'ticket counter + way in')
  assert.doesNotMatch(hallSvg(base).svg, /hl-welcome/)
})

test('no figures in the Playlist Corner or the score zone, in any phase', () => {
  for (const mood of ['pre', 'live', 'after']) {
    const svg = hallSvg({ ...base, mood }).svg
    const feet = [...svg.matchAll(/<ellipse class="hl-shadow" cx="([\d.]+)" cy="([\d.]+)"/g)].map((m) => [Number(m[1]), Number(m[2])])
    // Back to floor coordinates: x - y = (px - 228) / 18.5, x + y = (py - 62) / 12.4.
    const inCorner = feet.some(([px, py]) => { const a = (px - 228) / 18.5, b = (py - 62) / 12.4, x = (a + b) / 2, y = (b - a) / 2; return y > 4.6 && y < 9.0 && (x < 2.4 || x > 4.6) })
    assert.equal(inCorner, false, mood)
  }
})

test('countdown lighting: adds to the pass stage before release, never less; live is the same at any pass count', () => {
  const R = '2026-12-03T14:30:00+05:30'
  const T = (iso) => Date.parse(iso)
  assert.deepEqual(['2026-11-29T20:00:00+05:30', '2026-11-30T23:59:00+05:30', '2026-12-01T00:00:00+05:30', '2026-12-02T20:00:00+05:30', '2026-12-03T00:00:00+05:30', '2026-12-03T14:29:00+05:30'].map((x) => prepLevel(R, T(x))), [0, 0, 1, 1, 2, 2])
  const warm = (svg) => (svg.match(/hl-bulb is-warm/g) || []).length
  for (const stage of [0, 1, 2, 3, 4]) {
    const w = [0, 1, 2].map((prep) => warm(hallSvg({ ...base, mood: 'pre', stage, prep, scores: null }).svg))
    assert.ok(w[0] <= w[1] && w[1] <= w[2], `stage ${stage}: ${w}`)
  }
  assert.ok(!/hl-tape/.test(hallSvg({ ...base, mood: 'pre', prep: 2, scores: null }).svg), 'ready on the day: no setup tape')
  assert.equal(hallSvg({ ...base, mood: 'live', prep: 2 }).svg, hallSvg({ ...base, mood: 'live', prep: 0 }).svg, 'prep never changes the live hall')
})

test('mission (pre-release Closer to You): every bulb on, a love letter, LIVE NOW on the battle screen, no scores', () => {
  const warm = (svg) => (svg.match(/hl-bulb is-warm/g) || []).length
  const bulbs = (svg) => (svg.match(/class="hl-bulb[ "]/g) || []).length
  const mis = hallSvg({ ...base, mood: 'mission', stage: 2, prep: 2, scores: null }).svg
  assert.match(mis, /class="hl-art is-mission"/)
  assert.equal(warm(mis), bulbs(mis))
  assert.match(mis, /class="hl-letter"/)
  assert.match(mis, /♡ CLOSER TO YOU/)
  assert.match(mis, />LIVE NOW</)
  assert.doesNotMatch(mis, />70\.6</)
  assert.ok((mis.match(/class="hl-amb /g) || []).length >= 6, 'ambient light at the counter, the way in and the battle')
  assert.doesNotMatch(mis, /hl-beam/, 'spotlights wait for the grand opening')
  const pre = hallSvg({ ...base, mood: 'pre', stage: 2, prep: 2, scores: null }).svg
  assert.doesNotMatch(pre, /hl-letter|hl-amb|LIVE NOW/)
  assert.ok(people(mis) > people(pre) && people(mis) <= people(hallSvg({ ...base, stage: 2 }).svg))
})

test('grand opening: spotlights and brighter light; a debate round gets its own spotlight + LIVE', () => {
  const live = hallSvg(base).svg
  assert.equal((live.match(/class="hl-beam /g) || []).length, 3)
  assert.doesNotMatch(live, /hl-letter|LIVE NOW/)
  assert.doesNotMatch(live, /hl-spot-debate/)
  const deb = hallSvg({ ...base, debateLive: true }).svg
  assert.match(deb, /hl-spot-debate/)
  assert.match(deb, /● LIVE · ROUND 2/)
})
