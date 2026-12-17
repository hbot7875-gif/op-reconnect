// Queued to Join: the shared rules, and guards on how they're wired in.
// The full server journeys (approve → restore → join, full/expired/blocked
// teams, approval order) run against the real module in a bundled harness.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { askState } from '../supabase/functions/op-reconnect/lib/bulletin-rules.js'
import {
  leaderRowAction, consentText, myQueueFor, noteCopy, endReasonFor, questFits, wardsAfter, END_TEXT, QUIET_ENDS,
} from '../supabase/functions/op-reconnect/lib/quest-queue-rules.js'
import { openWards } from '../supabase/functions/op-reconnect/lib/quest-invite-rules.js'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
const post = { districtId: 'hope', goalId: 'hope-q' }
const ctx = (over = {}) => ({ activeDistrictId: 'bridge', activeDistrictName: 'Bangtan Seven Bridge', restored: new Set(), finished: new Set(), canStart: () => false, canQueue: () => true, ...over })

test('restoring another district: Ask to join with consent, not a dead button', () => {
  assert.deepEqual(askState(ctx(), post), { state: 'queue', reason: null, after: 'Bangtan Seven Bridge' })
  assert.equal(askState(ctx({ canQueue: () => false }), post).state, 'busy')
  assert.equal(askState(ctx({ canQueue: () => false }), post).reason, 'Finish Bangtan Seven Bridge to join')
  // Nothing else changes: free agents and agents on the same district still just ask.
  assert.equal(askState(ctx({ activeDistrictId: null, canStart: () => true }), post).state, 'ask')
  assert.equal(askState(ctx({ activeDistrictId: 'hope' }), post).state, 'ask')
  assert.equal(askState(ctx({ finished: new Set(['hope']) }), post).state, 'busy')
})

test('consent says what happens, before asking', () => {
  assert.equal(consentText({ leader: 'Tata', after: 'Bangtan Seven Bridge', district: 'Hopesize Station' }),
    'If Tata accepts your request, you’ll automatically join their team after restoring Bangtan Seven Bridge, as long as a spot is available and the quest is still open. Hopesize Station will then become your active district.')
})

test('leader rows: Approve & queue only for agents restoring elsewhere who can be queued', () => {
  assert.equal(leaderRowAction({ status: 'available' }).kind, 'invite')
  assert.equal(leaderRowAction({ status: 'restoring', here: true }).kind, 'invite')
  assert.equal(leaderRowAction({ status: 'restoring', here: false, canQueue: true }).kind, 'queue')
  assert.deepEqual(leaderRowAction({ status: 'restoring', here: false, canQueue: false, queueWhy: 'Queued elsewhere' }), { kind: 'unavailable', why: 'Queued elsewhere' })
  assert.equal(leaderRowAction({ status: 'restoring', queue: 'queued' }).kind, 'queued')
  assert.equal(leaderRowAction({ status: 'restoring', queue: 'needs_ok' }).kind, 'needs_ok')
  assert.equal(leaderRowAction({ seat: 'joined', queue: 'queued' }).kind, 'joined')
  assert.equal(leaderRowAction({ seat: 'invited' }).kind, 'invited')
})

test('the asker’s card: only for this team’s post, hidden once the quest has ended', () => {
  const q = { postId: 'p1', status: 'queued', expiresAt: '2026-12-23T07:22:34Z' }
  assert.equal(myQueueFor(q, { id: 'p1' }, Date.parse('2026-12-20T00:00:00Z')), 'queued')
  assert.equal(myQueueFor({ ...q, status: 'needs_ok' }, { id: 'p1' }, Date.parse('2026-12-20T00:00:00Z')), 'needs_ok')
  assert.equal(myQueueFor(q, { id: 'p2' }), null)
  assert.equal(myQueueFor(q, { id: 'p1' }, Date.parse('2026-12-24T00:00:00Z')), null)
  assert.equal(myQueueFor(null, { id: 'p1' }), null)
})

test('bell copy for both agents, and plain reasons when a queue ends', () => {
  assert.deepEqual(noteCopy({ k: 'joined', role: 'member', who: 'Tata', districtName: 'Hopesize Station' }),
    { title: 'You’ve joined Tata’s team!', body: 'Hopesize Station is now your active district. Plays from the time you joined will count towards your ReConnect quest.' })
  assert.equal(noteCopy({ k: 'joined', role: 'leader', who: 'Itzy', districtName: 'Hopesize Station' }).title, 'Itzy joined your team!')
  assert.match(noteCopy({ k: 'approved', who: 'Tata', districtName: 'Hopesize Station', after: 'Bangtan Seven Bridge' }).body, /automatically join their Hopesize Station team after restoring Bangtan Seven Bridge, if a spot is available/)
  assert.match(noteCopy({ k: 'needs_ok', who: 'Tata', districtName: 'Hopesize Station' }).body, /^Open City Bulletin to confirm/)
  assert.deepEqual(noteCopy({ k: 'ended', reason: 'team_full', districtName: 'Hopesize Station' }),
    { title: 'The team is now full.', body: 'You couldn’t join the Hopesize Station team because all spots have been filled.' })
  assert.equal(noteCopy({ k: 'ended', reason: 'mission_expired', districtName: 'Hopesize Station' }).title, 'The ReConnect quest has ended.')
  assert.deepEqual(noteCopy({ k: 'ended', reason: 'whatever', districtName: 'X' }), END_TEXT.cant_start('X'))
  assert.deepEqual(noteCopy({ k: 'arranged', role: 'leader', who: 'Itzy', districtName: 'Hopesize Station', after: 'Bangtan Seven Bridge' }),
    { title: 'Itzy will join your team', body: 'They’ll automatically join your Hopesize Station team after restoring Bangtan Seven Bridge, if a spot is still available and the quest is open.' })
  assert.equal(noteCopy({ k: 'arranged', who: 'Itzy', districtName: 'H', body: 'Written by hand.' }).body, 'Written by hand.')
  assert.equal(noteCopy({ k: 'nope', body: 'x' }), null)
  assert.equal(noteCopy({ k: 'nope' }), null)
  for (const quiet of ['blocked', 'withdrawn', 'cancelled', 'post_removed']) assert.ok(QUIET_ENDS.has(quiet))
})

test('join errors map to reasons', () => {
  assert.equal(endReasonFor('mission_full'), 'team_full')
  assert.equal(endReasonFor('no_local_seat'), 'team_full')
  assert.equal(endReasonFor('mission_expired'), 'mission_expired')
  assert.equal(endReasonFor('goal_mismatch'), 'quest_changed')
  assert.equal(endReasonFor('already_member'), 'already_member')
  assert.equal(endReasonFor('ward_locked'), 'cant_start')
})

test('a queue needs the district’s one quest to be the team’s', () => {
  const goals = [{ id: 'a', kind: 'reconnect', district_id: 'd' }, { id: 't', kind: 'track', district_id: 'd' }]
  assert.equal(questFits(goals, 'd', 'a'), true)
  assert.equal(questFits(goals, 'd', 'b'), false)
  assert.equal(questFits([...goals, { id: 'c', kind: 'reconnect', district_id: 'd' }], 'd', 'a'), false)
})

test('wards count the current district as restored', () => {
  const content = { wards: [{ id: 'w1', sort_order: 0 }, { id: 'w2', sort_order: 1 }], districts: [{ id: 'a', ward_id: 'w1' }, { id: 'b', ward_id: 'w1' }, { id: 'c', ward_id: 'w2' }] }
  assert.equal(wardsAfter(openWards, content, new Set(['a']), null).has('w2'), false)
  assert.equal(wardsAfter(openWards, content, new Set(['a']), 'b').has('w2'), true)
})

test('wiring: restore only, consent required, no seat held, join time is the join', () => {
  const handlers = read('../supabase/functions/op-reconnect/lib/handlers.ts')
  assert.match(handlers, /if \(restoredNow\) \{\s*queueJoin = await timed\('questQueue', runQueueOnRestore\(/)
  assert.doesNotMatch(handlers, /expiredDistrict[^\n]*runQueueOnRestore/)
  const bulletin = read('../supabase/functions/op-reconnect/lib/bulletin.ts')
  assert.match(bulletin, /s\.state === 'queue' && params\.autoJoin !== true\) return fail\('needs_consent'\)/)
  assert.match(bulletin, /if \(data\?\.ok && !on\) await withdrawQueue\(supabase, me, id\)/)
  assert.match(bulletin, /await endPostQueues\(supabase, id\)/)
  const sql = read('../supabase/migrations/20261226120000_rc_quest_queue.sql')
  assert.match(sql, /rc_quest_queue_one_live on public\.rc_quest_queue \(agent_no\) where status = 'queued'/)
  assert.match(sql, /public\.rc_quest_join\(p_agent, p_mission, p_start, true,/)   // pending invites keep their seats
  assert.match(sql, /update public\.rc_reconnect_participants set joined_at = now\(\)/)
  assert.match(sql, /if v_q\.ok_at is null then return jsonb_build_object\('joined', false, 'error', 'needs_ok'\)/)
  const queue = read('../supabase/functions/op-reconnect/lib/quest-queue.ts')
  assert.doesNotMatch(queue, /from\('rc_reconnect_participants'\)\.(insert|upsert)/, 'approval never writes a seat')
})

test('the app: compact states, no pop-ups, one bell block', () => {
  const ui = read('./screen-bulletin.js')
  assert.match(ui, /<span>Approve request<\/span>/)
  assert.match(ui, /Approved · Joining after restoration/)
  assert.match(ui, /Waiting for confirmation/)
  assert.match(ui, /data-act="allow"><span>Confirm auto-join/)
  assert.match(ui, /<span>Request to join later<\/span>/)
  assert.match(ui, /a\.state === 'ask' \? '<button class="rl-act is-accept" type="button" data-act="ask"><span>Ask to join</, 'agents who can join now keep Ask to join')
  assert.match(ui, /p\.action\?\.state === 'queue' \? \{ autoJoin: true \}/)
  assert.doesNotMatch(ui, /data-invite="\$\{esc\(a\.cardKey\)\}" \$\{/, 'no faded, disabled Invite buttons')
  const hud = read('./ui-hud.js')
  assert.match(hud, /queueNotes\(state\)\.length/)
  assert.match(hud, /call\('dismissQueueNotes'/)
})

test('player-facing wording never says queue', async () => {
  const fs = await import('node:fs')
  const screen = fs.readFileSync(new URL('./screen-bulletin.js', import.meta.url), 'utf8')
  const shown = [...screen.matchAll(/(?:toast\(['`]|>)([^<>`'"\n(){}$]*[Qq]ueue[^<>`'"\n(){}$]*)/g)].map((m) => m[1]).filter((t) => /\s/.test(t))
  assert.deepEqual(shown, [])
  const notes = ['joined', 'approved', 'needs_ok'].flatMap((k) => [noteCopy({ k, role: 'leader', who: 'A' }), noteCopy({ k, role: 'member', who: 'A' })])
    .concat(Object.keys(END_TEXT).map((reason) => noteCopy({ k: 'ended', reason })))
  for (const n of notes) assert.doesNotMatch(`${n.title} ${n.body}`, /queue/i)
  assert.doesNotMatch(consentText({ leader: 'A', after: 'B', district: 'C' }), /queue/i)
})
