// Friends (Phase 2): pure rules, privacy, and source guards for the server
// route, the migration and the approved wording.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { friendView, requestView, snapshotPercent, cleanAction, cleanState, FRIENDS_PAGE } from './friends-rules.js'
import { inviteAvailability } from './agent-card-rules.js'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const KEY = '3f2a9c1e-5b7d-4e2a-9c1e-5b7d4e2a9c1e'
const quest = { districtId: 'd1', goal: { variant: 'connect', config: {} } }
const names = (id) => ({ d1: 'Harbour Lights', d2: 'Bell Tower' }[id] || null)
const row = (o = {}) => ({ no: 'AGENT0042', cardKey: KEY, codename: 'Golden Hour', badgeId: 'b1', crop: null, districtId: 'd2', hidden: false, live: { d: 'd2', p: 64.4 }, ...o })

test('friend row: card key, district and progress; never the agent number', () => {
  const v = friendView(row(), { districtName: names, viewerQuest: quest })
  assert.equal(v.cardKey, KEY)
  assert.deepEqual(v.district, { name: 'Bell Tower', pct: 64, endsInHours: null })
  assert.equal(v.noDistrict, false)
  assert.equal(v.invite, 'busy')
  assert.ok(!JSON.stringify(v).includes('AGENT0042'))
  assert.ok(!('no' in v))
})

test('friend row: a hidden district shows nothing about where they are', () => {
  const v = friendView(row({ hidden: true }), { districtName: names, viewerQuest: quest })
  assert.equal(v.district, null)
  assert.equal(v.noDistrict, false)
  assert.equal(v.hidden, true)
  // The tap decides; the row offers Invite like the card does.
  assert.equal(v.invite, 'ready')
})

test('friend row: no active district can start the quest district', () => {
  const v = friendView(row({ districtId: null, live: null }), { districtName: names, viewerQuest: quest })
  assert.equal(v.noDistrict, true)
  assert.equal(v.invite, 'starts')
})

test('friend row: progress only from a snapshot about the same district', () => {
  assert.equal(snapshotPercent({ d: 'd1', p: 50 }, 'd2'), null)
  assert.equal(snapshotPercent({ d: 'd2', p: 150 }, 'd2'), 100)
  assert.equal(snapshotPercent(null, 'd2'), null)
})

test('invite: none when the quest is complete or every seat is taken (card and friends)', () => {
  assert.equal(inviteAvailability({ ...quest, closed: true }, { districtId: 'd1', showsDistrict: true }), null)
  const v = friendView(row({ districtId: 'd1', live: null }), { districtName: names, viewerQuest: { ...quest, closed: true } })
  assert.equal(v.invite, null)
  assert.equal(friendView(row({ districtId: 'd1' }), { districtName: names, viewerQuest: quest }).invite, 'ready')
})

test('request row: who and when only', () => {
  const v = requestView({ no: 'AGENT0042', cardKey: KEY, codename: 'Dynamite', at: '2026-12-06T00:00:00Z' })
  assert.deepEqual(Object.keys(v).sort(), ['at', 'cardKey', 'codename', 'photo'])
})

test('actions and states are allow-listed', () => {
  for (const a of ['request', 'accept', 'decline', 'cancel', 'remove']) assert.equal(cleanAction(a), a)
  assert.equal(cleanAction('block'), null)
  assert.equal(cleanState('weird'), 'none')
  assert.equal(FRIENDS_PAGE, 30)
})

test('routes: getFriends and friendAction need an agent session', () => {
  const idx = read('../index.ts')
  assert.match(idx, /getFriends: \{ auth: 'agent'/)
  assert.match(idx, /friendAction: \{ auth: 'agent'/)
})

test('friend buttons send their choice as op, so the route name stays friendAction', () => {
  // call() builds { action: route, ...params }: a param named action would
  // replace the route and the server would answer "Action not found".
  const client = read('../../../../js/friends.js')
  assert.match(client, /call\('friendAction', \{ agentNo: getAgentNo\(\), cardKey, op: action \}\)/)
  const server = read('./friends.ts')
  assert.match(server, /cleanAction\(params\.op\)/)
  assert.ok(!/cleanAction\(params\.action\)/.test(server))
})

test('server: friend responses drop the agent number before leaving', () => {
  const src = read('./friends.ts')
  assert.match(src, /cleanCardKey/)
  assert.ok(!/p_offset/.test(src))
  // Raw rows (which carry `no`) are never spread into a response.
  assert.ok(!/\.\.\.(r|row|data)/.test(src))
  assert.match(src, /friendView\(r,/)
  assert.match(src, /requestView\(r,/)
})

test('migration: service role only, block cleanup, pair lock, limits', () => {
  const sql = read('../../../migrations/20261208120000_rc_friends.sql')
  // Counts are recounted only after both rows are locked in a fixed order.
  assert.match(sql, /order by agent_no for no key update/)
  assert.ok(!/perform public\.rc_friend_signal_refresh\((p_me|new\.)/.test(sql))
  // The block trigger takes the same pair lock as friend actions.
  assert.match(sql.slice(sql.indexOf('rc_friends_on_block() returns trigger')), /pg_advisory_xact_lock/)
  // Later batches by key, frozen order; only the caller's own friends.
  assert.match(sql, /rc_friends_by_keys\(p_me text, p_keys uuid\[\]\)/)
  assert.match(sql, /join public\.rc_friends f on f\.agent_no = p_me/)
  assert.match(sql, /revoke all on public\.rc_friends, public\.rc_friend_requests from public, anon, authenticated/i)
  assert.match(sql, /after insert on public\.rc_social_blocks/i)
  assert.match(sql, /pg_advisory_xact_lock/)
  for (const n of ['300', '50', '20']) assert.ok(sql.includes(n))
  assert.match(sql, /interval '7 days'/)
})

test('wording: the approved Phase 2 strings', () => {
  const fr = read('../../../../js/friends.js')
  const card = read('../../../../js/agent-card.js')
  const hud = read('../../../../js/ui-hud.js')
  const drawer = read('../../../../js/invite-drawer.js')
  for (const s of ["'Requests'", 'District hidden', 'No active district', 'Pending ·', 'Find friends to restore with',
    "Open an agent's card and tap <b>Add Friend</b>. Once they accept, you can easily find them and invite them to quests.",
    'You can resend a request after 7 days if it was cancelled or declined.', "'request')}"]) assert.ok(fr.includes(s), s)
  assert.ok(!fr.includes("'Received'"))
  assert.ok(!fr.includes('Waiting for them'))
  for (const s of ['sent you a friend request.', 'Invite this agent to your ${where}quest.',
    "from your friends? They won't be notified, and you can add them again later.", 'data-cancel>Cancel</button>', 'No active district']) assert.ok(card.includes(s), s)
  assert.ok(!card.includes('Between districts'))
  assert.ok(!card.includes('wants to be friends'))
  assert.ok(hud.includes("'View requests'") && hud.includes("'View card'"))
  assert.ok(drawer.includes('Can start ${districtName}') && drawer.includes("'Friends who can join'"))
})
