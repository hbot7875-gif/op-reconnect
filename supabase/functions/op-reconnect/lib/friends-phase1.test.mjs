// Friends Phase 1: activity, mode, On a break, deadline, shared charge,
// Bulletin pin and Same district — the pure rules, the privacy of what a row
// can say, and source guards for the migration and the client.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { friendView, activityOf, chargeStateOf, deadlineHours, CHARGE_LOW_MS } from './friends-rules.js'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const KEY = '3f2a9c1e-5b7d-4e2a-9c1e-5b7d4e2a9c1e'
const NOW = Date.parse('2026-12-13T06:00:00Z')
const H = 3600_000
const names = (id) => ({ d1: 'Harbour Lights', d2: 'Bell Tower' }[id] || null)
const quest = { districtId: 'd1', goal: { variant: 'connect', config: {} } }
const row = (o = {}) => ({
  no: 'AGENT0042', cardKey: KEY, codename: 'Golden Hour', districtId: 'd1', hidden: false, live: { d: 'd1', p: 84 },
  mode: 'medium', pd: { a: '2026-12-06T12:00:00Z', e: false, h: 0 },
  x: { sd: 0, ch: { u: new Date(NOW + 5 * H).toISOString(), af: false, cells: 3 }, bp: { id: 'b-1', k: 'plan' } },
  ...o,
})
const view = (r, o = {}) => friendView(r, { districtName: names, viewerQuest: quest, msLeftOf: () => 8 * H, now: NOW, ...o })

test('activity: today / days ago by Korean day; On a break; hidden or never streamed → nothing', () => {
  assert.deepEqual(activityOf({ sd: 0 }), { days: 0 })
  assert.deepEqual(activityOf({ sd: 3 }), { days: 3 })
  assert.deepEqual(activityOf({ brk: true, sd: 0 }), { onBreak: true })
  assert.equal(activityOf({}), null) // Appear Offline: the database sent no sd
  assert.equal(activityOf(null), null)
  assert.equal(activityOf({ sd: null }), null)
})

test('charge: low under 12h, dark when out, Auto Feed cells count, never charged → nothing', () => {
  const at = (ms, o = {}) => chargeStateOf({ u: new Date(NOW + ms).toISOString(), af: false, cells: 0, ...o }, { now: NOW })
  assert.equal(at(13 * H), null)
  assert.equal(at(CHARGE_LOW_MS), 'low')
  assert.equal(at(1 * H), 'low')
  assert.equal(at(-1), 'dark')
  // Auto Feed with 4 cells (2 h each) keeps a just-dark Bomb out of "dark"…
  assert.equal(at(-1 * H, { af: true, cells: 4 }), 'low')
  // …and enough cells make it fine; cells without Auto Feed don't count.
  assert.equal(at(1 * H, { af: true, cells: 10 }), null)
  assert.equal(at(-1 * H, { af: false, cells: 10 }), 'dark')
  assert.equal(chargeStateOf({ u: null }, { now: NOW }), null)
  assert.equal(chargeStateOf(undefined, { now: NOW }), null)
})

test('deadline: hours only inside the last day', () => {
  assert.equal(deadlineHours(8 * H), 8)
  assert.equal(deadlineHours(7.2 * H), 8)
  assert.equal(deadlineHours(10 * 60_000), 1)
  assert.equal(deadlineHours(24 * H + 1), null)
  assert.equal(deadlineHours(0), null)
  assert.equal(deadlineHours(null), null)
})

test('row: everything shows for a friend who shares it', () => {
  const v = view(row())
  assert.deepEqual(v.district, { name: 'Harbour Lights', pct: 84, endsInHours: 8 })
  assert.equal(v.mode, 'medium')
  assert.deepEqual(v.activity, { days: 0 })
  assert.equal(v.charge, 'low')
  assert.equal(v.sameDistrict, true)
  assert.deepEqual(v.bulletin, { id: 'b-1', kind: 'plan' })
})

test('row: the wire shape carries no agent number, hours of charge, cells, dates or leave details', () => {
  const s = JSON.stringify(view(row({ x: { brk: true, ch: { u: '2026-12-13T07:00:00Z', af: true, cells: 7 } } })))
  for (const bad of ['AGENT0042', 'cells', '2026-12', '"u"', '"af"', 'ends_at', 'starts_at', '"pd"', '"x"', '"no"']) assert.ok(!s.includes(bad), bad)
  const keys = Object.keys(view(row())).sort()
  assert.deepEqual(keys, ['activity', 'bulletin', 'cardKey', 'charge', 'codename', 'district', 'help', 'hidden', 'invite', 'mode', 'noDistrict', 'photo', 'sameDistrict', 'signals'])
})

test('row: On a break hides streaming, charge and the deadline; the district stays', () => {
  const v = view(row({ x: { brk: true, sd: 0, ch: { u: new Date(NOW - H).toISOString() } } }))
  assert.deepEqual(v.activity, { onBreak: true })
  assert.equal(v.charge, null)
  assert.equal(v.district.endsInHours, null)
  assert.equal(v.district.name, 'Harbour Lights')
})

test('row: a hidden district hides deadline and Same district too', () => {
  const v = view(row({ hidden: true, districtId: null, live: null, pd: null }))
  assert.equal(v.district, null)
  assert.equal(v.sameDistrict, false)
})

test('row: Same district only for the exact district the viewer is restoring', () => {
  assert.equal(view(row({ districtId: 'd2', live: null })).sameDistrict, false)
  assert.equal(view(row(), { viewerQuest: null }).sameDistrict, false)
  // A viewer with no team quest still has an active district to share.
  assert.equal(view(row(), { viewerQuest: { districtId: 'd1', goal: null } }).sameDistrict, true)
})

test('row: unknown mode or Bulletin board is dropped, not echoed', () => {
  const v = view(row({ mode: '<b>x</b>', x: { bp: { id: 'b', k: 'dm' } } }))
  assert.equal(v.mode, null)
  assert.equal(v.bulletin, null)
})

test('migration: privacy is decided in the database', () => {
  const sql = read('../../../migrations/20261213120000_rc_friends_phase1.sql')
  assert.match(sql, /add column if not exists card_share_charge boolean not null default false/)
  // Appear Offline or leave → no streaming activity at all.
  assert.match(sql, /'sd', case when not lv\.on_break and not coalesce\(p_offline, false\)/)
  // Charge only when shared and not on leave.
  assert.match(sql, /'ch', case when coalesce\(p_share, false\) and not lv\.on_break/)
  // Deadline fields only with a district the friend shows.
  const pd = sql.match(/'pd', case when fr\.card_show_district is not false and d\.district_id is not null/g) || []
  assert.equal(pd.length, 2)
  // Only open, visible, unexpired Bulletin posts.
  assert.match(sql, /b\.status = 'open' and b\.hidden_at is null and b\.expires_at > now\(\)/)
  // Ended-early leaves don't count as a break.
  assert.match(sql, /l\.ended_at is null or l\.ended_at > now\(\)/)
  // Service role only.
  assert.match(sql, /revoke all on function public\.rc_friend_extra\(text, boolean, boolean, integer\) from public, anon, authenticated/)
  // The order and limits of the pages are unchanged.
  assert.match(sql, /order by p\.last_seen_at desc nulls last, p\.agent_no\n\s+offset greatest\(p_offset, 0\) limit least\(greatest\(p_limit, 1\), 50\)/)
  assert.match(sql, /join public\.rc_friends f on f\.agent_no = p_me and f\.friend_no = p\.agent_no/)
})

test('server: the deadline uses the game\'s own rule; the card saves the opt-in', () => {
  const src = read('./friends.ts')
  assert.match(src, /districtDeadline\(pd\.a, days, districtDeadlineExtraDays\(/)
  assert.match(src, /hoursPerCell: HOURS_PER_CHARGE_CELL/)
  const card = read('./agent-card.ts')
  assert.match(card, /patch\.card_share_charge = params\.shareCharge === true/)
  assert.match(read('./handlers.ts'), /shareCharge: player\.card_share_charge === true/)
})

test('client: approved wording, and no new requests', () => {
  const fr = read('../../../../js/friends.js')
  for (const s of ['On a break', 'Streamed today', 'Streamed yesterday', 'Same district', 'Low charge</span>', 'Bomb dark</span>', 'ARMY Bomb dark', '${h}h left']) assert.ok(fr.includes(s), s)
  // Still exactly the two getFriends calls (first load + Show more).
  assert.equal((fr.match(/call\('getFriends'/g) || []).length, 2)
  const card = read('../../../../js/agent-card.js')
  assert.ok(card.includes('Share my ARMY Bomb charge with friends'))
  assert.match(card, /shareCharge: draft\.shareCharge/)
})
