// City Bulletin — migration 20261210120000 against a real Postgres engine
// (PGlite): one open post per category and per team, daily caps, reply caps,
// visibility (stale teams, quiet posters, blocks, pauses, hidden), bell
// counts, reports (anonymous, threshold, account age, restore), block
// trigger, plan delivery claim / mark / finish, cleanup, and that the read
// functions never write. Concurrency runs on real Postgres (scripts in
// scratchpad, see the PR notes): PGlite is a single connection.
//
//   PGLITE_MODULE=/path/to/node_modules/@electric-sql/pglite/dist/index.js node --test <this file>
// Without PGLITE_MODULE the suite is skipped (and says so).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const MIGRATION = readFileSync(new URL('../../../migrations/20261211120000_rc_city_bulletin.sql', import.meta.url), 'utf8')
const MINE_ALL = readFileSync(new URL('../../../migrations/20261215120000_rc_bulletin_mine_all.sql', import.meta.url), 'utf8')
const mod = process.env.PGLITE_MODULE
const skip = mod ? false : 'PGLITE_MODULE not set'

export const STANDIN = `
  create role anon; create role authenticated; create role service_role;
  create schema cron;
  create table cron.job (jobid serial primary key, jobname text unique, schedule text, command text);
  create function cron.schedule(n text, s text, c text) returns bigint language sql as
    $$ insert into cron.job (jobname, schedule, command) values (n, s, c) on conflict (jobname) do update set schedule = excluded.schedule returning jobid $$;
  create function cron.unschedule(n text) returns boolean language sql as $$ delete from cron.job where jobname = n returning true $$;
  create table rc_players (agent_no text primary key, codename text, card_key uuid default gen_random_uuid(), equipped_badge_id text,
    avatar_crop jsonb, card_show_district boolean, card_live jsonb, last_seen_at timestamptz default now(),
    joined_at timestamptz default now() - interval '30 days', friend_signal jsonb);
  create table rc_player_districts (agent_no text, district_id text, status text, primary key (agent_no, district_id));
  create table rc_reconnect_missions (id uuid primary key default gen_random_uuid(), district_id text, required_agents int,
    status text default 'open', expires_at timestamptz default now() + interval '7 days', goal_id text);
  create table rc_reconnect_participants (mission_id uuid references rc_reconnect_missions on delete cascade, agent_no text,
    status text default 'joined', joined_at timestamptz default now(), primary key (mission_id, agent_no));
  create table rc_social_blocks (agent_no text, blocked_no text, created_at timestamptz default now(), primary key (agent_no, blocked_no));
  create table rc_social_audit (id bigint generated always as identity primary key, at timestamptz default now(), actor text, action text, target_no text, detail jsonb);
  create table rc_friends (agent_no text, friend_no text, primary key (agent_no, friend_no));
`

async function setup() {
  const { PGlite } = await import(pathToFileURL(mod).href)
  const db = new PGlite()
  await db.exec(STANDIN)
  for (let i = 1; i <= 12; i++) await db.query('insert into rc_players (agent_no, codename) values ($1, $2)', [`A${i}`, `Agent ${i}`])
  await db.exec(MIGRATION)
  await db.exec(MIGRATION) // re-runnable
  await db.exec(MINE_ALL)
  return db
}
const one = async (db, sql, args) => (await db.query(sql, args)).rows[0]
const val = async (db, sql, args) => Object.values((await db.query(sql, args)).rows[0] || {})[0]
const post = (db, a, kind, opts = {}) => val(db, 'select rc_bulletin_post($1,$2,$3,$4,$5,$6) r',
  [a, kind, opts.district ?? (kind === 'team' || kind === 'plan' ? 'd1' : null), opts.mission ?? null,
    opts.topic ?? (kind === 'ask' ? 'streaming' : kind === 'playlist' ? 'spotify' : null), opts.body ?? 'hello'])
const reply = (db, a, p, body = 'an answer', link = null) => val(db, 'select rc_bulletin_reply($1,$2,$3,$4,$5,$6) r',
  [a, p, body, link, link ? 'spotify' : null, null])
const page = (db, a, kind) => val(db, 'select rc_bulletin_page($1,$2,null,20) r', [a, kind])
async function team(db, owner, district = 'd1', seats = 3) {
  const m = await val(db, 'insert into rc_reconnect_missions (district_id, required_agents) values ($1,$2) returning id', [district, seats])
  await db.query("insert into rc_reconnect_participants (mission_id, agent_no) values ($1,$2)", [m, owner])
  await db.query("insert into rc_player_districts values ($1,$2,'active') on conflict (agent_no, district_id) do update set status = 'active'", [owner, district])
  return m
}

test('one open post per category, four categories at once, 4 a day', { skip }, async () => {
  const db = await setup()
  const m = await team(db, 'A1')
  assert.equal((await post(db, 'A1', 'team', { mission: m })).ok, true)
  assert.equal((await post(db, 'A1', 'team', { mission: m })).error, 'already_posted')
  assert.equal((await post(db, 'A1', 'plan', { district: 'd2' })).ok, true)
  assert.equal((await post(db, 'A1', 'ask')).ok, true)
  assert.equal((await post(db, 'A1', 'playlist')).ok, true)
  // A fifth today, after removing one, is refused by the daily cap.
  const ask = await val(db, "select id from rc_bulletin_posts where agent_no = 'A1' and kind = 'ask'")
  assert.equal((await val(db, 'select rc_bulletin_remove($1,$2) r', ['A1', ask])).ok, true)
  assert.equal((await post(db, 'A1', 'ask')).error, 'too_many_today')
  // Bad topics are refused by the table.
  await assert.rejects(post(db, 'A2', 'ask', { topic: 'gossip' }))
  assert.equal((await post(db, 'A2', 'ask', { topic: 'other' })).ok, true)
  assert.equal((await post(db, 'A2', 'playlist', { topic: 'any' })).ok, true)
})

test('one teammates post per team; a stale one gives way', { skip }, async () => {
  const db = await setup()
  const m = await team(db, 'A1')
  await db.query("insert into rc_reconnect_participants (mission_id, agent_no) values ($1,'A2')", [m])
  await db.query("insert into rc_player_districts values ('A2','d1','active')")
  assert.equal((await post(db, 'A1', 'team', { mission: m })).ok, true)
  assert.equal((await post(db, 'A2', 'team', { mission: m })).error, 'team_already_posted')
  // A1 leaves the team: their post is stale, so A2's goes up and A1's closes.
  await db.query("update rc_reconnect_participants set status = 'left' where agent_no = 'A1'")
  assert.equal((await post(db, 'A2', 'team', { mission: m })).ok, true)
  assert.equal(await val(db, "select close_reason from rc_bulletin_posts where agent_no = 'A1'"), 'left_team')
})

test('board hides stale, quiet, blocked, paused and hidden posts without writing', { skip }, async () => {
  const db = await setup()
  const m1 = await team(db, 'A1', 'd1', 2)
  const m2 = await team(db, 'A2', 'd2', 2)
  const m3 = await team(db, 'A3', 'd3', 2)
  for (const [a, m, d] of [['A1', m1, 'd1'], ['A2', m2, 'd2'], ['A3', m3, 'd3']]) await post(db, a, 'team', { mission: m, district: d })
  await post(db, 'A4', 'ask'); await post(db, 'A5', 'ask'); await post(db, 'A6', 'ask')
  let p = await page(db, 'A9', 'team')
  assert.equal(p.posts.length, 3)
  assert.equal(p.counts.team, 3); assert.equal(p.counts.ask, 3)
  // Team full, quest expired, poster quiet.
  await db.query("insert into rc_reconnect_participants (mission_id, agent_no) values ($1,'A10')", [m1])
  await db.query("update rc_reconnect_missions set expires_at = now() - interval '1 minute' where id = $1", [m2])
  await db.query("update rc_players set last_seen_at = now() - interval '4 days' where agent_no = 'A3'")
  // Block (either way), pause, hide.
  await db.query("insert into rc_social_blocks (agent_no, blocked_no) values ('A9','A4'), ('A5','A9')")
  await db.query("update rc_players set bulletin_paused_until = now() + interval '7 days' where agent_no = 'A6'")
  const before = await one(db, "select count(*)::int n, sum(event_seq)::int e, string_agg(status, ',' order by id) s from rc_bulletin_posts")
  p = await page(db, 'A9', 'team')
  assert.equal(p.posts.length, 0)
  assert.equal((await page(db, 'A9', 'ask')).posts.length, 0)
  assert.equal((await page(db, 'A11', 'ask')).posts.length, 2, 'only the viewer’s own blocks apply (A6 is paused)')
  // Nothing was written by reading: statuses unchanged, all still open.
  const after = await one(db, "select count(*)::int n, sum(event_seq)::int e, string_agg(status, ',' order by id) s from rc_bulletin_posts")
  assert.deepEqual(after, before)
  assert.ok(!after.s.includes('closed'))
  // Own stale post shows to its owner with the reason.
  const mine = (await page(db, 'A1', 'team')).mine
  assert.equal(mine.stale, 'team_full')
  // All notices (the default tab) shows the owner's own post too.
  assert.equal((await page(db, 'A1', 'all')).mine?.id, mine.id)
  assert.equal((await page(db, 'A12', 'all')).mine, null)
  // The cleanup closes them for real (hidden/paused stay open for review).
  const res = await val(db, 'select rc_bulletin_cleanup() r')
  assert.equal(res.closed, 3)
  assert.deepEqual((await db.query("select agent_no, close_reason from rc_bulletin_posts where status = 'closed' order by agent_no")).rows.map((r) => r.close_reason), ['team_full', 'quest_ended', 'quiet'])
})

test('no agent numbers in a page or thread except the stripped "no" field', { skip }, async () => {
  const db = await setup()
  const p = await post(db, 'A1', 'ask', { body: 'How do Era Cards work?' })
  await reply(db, 'A2', p.id, 'Open your district, then Era Card.')
  const pageJson = JSON.stringify(await page(db, 'A3', 'ask'))
  const threadJson = JSON.stringify(await val(db, 'select rc_bulletin_thread($1,$2) r', ['A3', p.id]))
  for (const j of [pageJson, threadJson]) {
    const withoutNo = j.replace(/"no":"A\d+"/g, '')
    assert.ok(!/"A\d+"/.test(withoutNo), 'only the "no" field carries an agent number: ' + withoutNo)
  }
})

test('reply caps: 3 per agent, poster 10, 30 per post, closed after resolve', { skip }, async () => {
  const db = await setup()
  const p = (await post(db, 'A1', 'ask')).id
  for (let i = 0; i < 3; i++) assert.equal((await reply(db, 'A2', p)).ok, true)
  assert.equal((await reply(db, 'A2', p)).error, 'reply_limit')
  for (let i = 0; i < 10; i++) assert.equal((await reply(db, 'A1', p, 'more details')).ok, true)
  assert.equal((await reply(db, 'A1', p)).error, 'reply_limit')
  for (const a of ['A3', 'A4', 'A5', 'A6', 'A7', 'A8']) for (let i = 0; i < 3; i++) await reply(db, a, p)
  assert.equal(await val(db, 'select count(*)::int from rc_bulletin_replies where post_id = $1', [p]), 30)
  assert.equal((await reply(db, 'A9', p)).error, 'replies_full')
  // Ask ARMY replies can't carry a link; playlist replies by others need one.
  const q = (await post(db, 'A10', 'ask')).id
  assert.equal((await reply(db, 'A2', q, 'see this', 'https://open.spotify.com/playlist/abc')).error, 'no_links')
  const pl = (await post(db, 'A10', 'playlist')).id
  assert.equal((await reply(db, 'A2', pl, 'no link here')).error, 'link_required')
  assert.equal((await reply(db, 'A2', pl, null, 'https://open.spotify.com/playlist/abc')).ok, true)
  // Resolve with someone else's reply as helpful; then replies close.
  const helpful = await val(db, "select id from rc_bulletin_replies where post_id = $1 and agent_no = 'A2' limit 1", [q]) // none: refused reply
  assert.equal(helpful, undefined)
  await reply(db, 'A3', q, 'here you go')
  const h = await val(db, "select id from rc_bulletin_replies where post_id = $1", [q])
  assert.equal((await val(db, 'select rc_bulletin_resolve($1,$2,$3) r', ['A10', q, h])).ok, true)
  assert.equal((await reply(db, 'A4', q)).error, 'closed_for_replies')
  const shown = (await page(db, 'A5', 'ask')).posts.find((x) => x.id === q)
  assert.equal(shown.status, 'resolved'); assert.equal(shown.helpful.codename, 'Agent 3')
})

test('bell counts: one entry per post, event_seq only grows, undo can’t re-notify', { skip }, async () => {
  const db = await setup()
  const m = await team(db, 'A1')
  const t = (await post(db, 'A1', 'team', { mission: m })).id
  const q = (await post(db, 'A1', 'ask')).id
  const sig = async () => (await val(db, "select bulletin_signal from rc_players where agent_no = 'A1'")) || []
  assert.deepEqual(await sig(), [])
  await val(db, 'select rc_bulletin_interest_set($1,$2,true)', ['A2', t])
  await val(db, 'select rc_bulletin_interest_set($1,$2,true)', ['A3', t])
  let s = (await sig()).find((x) => x.i === t)
  assert.equal(s.n, 2); assert.equal(s.e, 2)
  // Undo then ask again: count back to 2, event_seq still 2 (no new bell).
  await val(db, 'select rc_bulletin_interest_set($1,$2,false)', ['A2', t])
  assert.equal((await sig()).find((x) => x.i === t).n, 1)
  await val(db, 'select rc_bulletin_interest_set($1,$2,true)', ['A2', t])
  s = (await sig()).find((x) => x.i === t)
  assert.equal(s.n, 2); assert.equal(s.e, 2)
  // Replies by others count; the poster's own don't.
  await reply(db, 'A4', q); await reply(db, 'A1', q, 'thanks!')
  s = (await sig()).find((x) => x.i === q)
  assert.equal(s.n, 1); assert.equal(s.e, 1)
  // Poster removes a reply: n drops, e stays.
  const rid = await val(db, "select id from rc_bulletin_replies where agent_no = 'A4'")
  assert.equal((await val(db, 'select rc_bulletin_reply_remove($1,$2) r', ['A1', rid])).ok, true)
  s = (await sig()).find((x) => x.i === q)
  assert.equal(s.n, 0); assert.equal(s.e, 1)
  // Someone else can't remove a reply.
  await reply(db, 'A5', q)
  const r5 = await val(db, "select id from rc_bulletin_replies where agent_no = 'A5'")
  assert.equal((await val(db, 'select rc_bulletin_reply_remove($1,$2) r', ['A6', r5])).error, 'not_found')
  // Resolving removes the post from the bell.
  await val(db, 'select rc_bulletin_resolve($1,$2,null)', ['A1', q])
  assert.equal((await sig()).some((x) => x.i === q), false)
})

test('ask limits: 10 new asks a day, 3 plans at once, not on own post or closed post', { skip }, async () => {
  const db = await setup()
  const posts = []
  for (let i = 1; i <= 11; i++) {
    const a = `A${i === 11 ? 12 : i}`
    if (a === 'A11') continue
    const m = await team(db, a, `d${i}`)
    posts.push((await post(db, a, 'team', { mission: m, district: `d${i}` })).id)
  }
  let ok = 0, last
  for (const p of posts) { last = await val(db, 'select rc_bulletin_interest_set($1,$2,true) r', ['A11', p]); if (last.ok) ok++ }
  assert.equal(ok, 10); assert.equal(last.error, 'too_many_asks')
  assert.equal((await val(db, 'select rc_bulletin_interest_set($1,$2,true) r', ['A1', posts[0]])).error, 'own_post')
  // Plans: at most 3 at once.
  const db2 = await setup()
  const plans = []
  for (const a of ['A1', 'A2', 'A3', 'A4']) plans.push((await post(db2, a, 'plan', { district: 'd' + a })).id)
  for (let i = 0; i < 3; i++) assert.equal((await val(db2, 'select rc_bulletin_interest_set($1,$2,true) r', ['A9', plans[i]])).ok, true)
  assert.equal((await val(db2, 'select rc_bulletin_interest_set($1,$2,true) r', ['A9', plans[3]])).error, 'too_many_plans')
  await db2.query("insert into rc_player_districts values ('A4','dA4','restored')")
  assert.equal((await val(db2, 'select rc_bulletin_interest_set($1,$2,true) r', ['A10', plans[3]])).error, 'post_closed')
})

test('reports: anonymous answer, three established agents hide, restore resets', { skip }, async () => {
  const db = await setup()
  const q = (await post(db, 'A1', 'ask')).id
  const rep = (a, reason = 'spam') => val(db, 'select rc_bulletin_report($1,$2,$3,$4) r', [a, 'post', q, reason])
  // New accounts' reports are recorded but don't count toward hiding.
  await db.query("update rc_players set joined_at = now() where agent_no in ('A2','A3')")
  assert.deepEqual(await rep('A2'), { ok: true })
  assert.deepEqual(await rep('A3'), { ok: true })
  assert.deepEqual(await rep('A4'), { ok: true })
  assert.deepEqual(await rep('A4'), { ok: true }, 'a repeat changes nothing')
  assert.equal(await val(db, 'select hidden_at from rc_bulletin_posts where id = $1', [q]), null)
  assert.deepEqual(await rep('A5'), { ok: true })
  assert.deepEqual(await rep('A6'), { ok: true })
  assert.notEqual(await val(db, 'select hidden_at from rc_bulletin_posts where id = $1', [q]), null)
  assert.equal((await page(db, 'A7', 'ask')).posts.length, 0)
  assert.equal(await val(db, "select count(*)::int from rc_social_audit where action = 'bulletin_auto_hidden'"), 1)
  // Owner can't report their own post; 10 reports a day.
  assert.equal((await rep('A1')).error, 'not_found')
  // Admin restore: older reports no longer count.
  await db.query('update rc_bulletin_posts set hidden_at = null, restored_at = now() where id = $1', [q])
  await db.query("update rc_bulletin_reports set resolved_at = now(), resolution = 'restored'")
  assert.deepEqual(await rep('A7'), { ok: true })
  assert.equal(await val(db, 'select hidden_at from rc_bulletin_posts where id = $1', [q]), null)
  // Daily cap.
  const db2 = await setup()
  const qs = []
  for (const a of ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10', 'A11']) qs.push((await post(db2, a, 'ask')).id)
  let res
  for (const id of qs) res = await val(db2, 'select rc_bulletin_report($1,$2,$3,$4) r', ['A12', 'post', id, 'spam'])
  assert.equal(res.error, 'too_many_reports')
})

test('a hidden reply leaves the thread and the count', { skip }, async () => {
  const db = await setup()
  const q = (await post(db, 'A1', 'ask')).id
  await reply(db, 'A2', q, 'buy followers here')
  const r = await val(db, 'select id from rc_bulletin_replies')
  for (const a of ['A3', 'A4', 'A5']) await val(db, 'select rc_bulletin_report($1,$2,$3,$4)', [a, 'reply', String(r), 'spam'])
  const t = await val(db, 'select rc_bulletin_thread($1,$2) r', ['A6', q])
  assert.equal(t.replies.length, 0)
  assert.equal(t.post.replyCount, 0)
})

test('blocking: no asks, no replies seen either way, interest withdrawn', { skip }, async () => {
  const db = await setup()
  const m = await team(db, 'A1')
  const t = (await post(db, 'A1', 'team', { mission: m })).id
  await val(db, 'select rc_bulletin_interest_set($1,$2,true)', ['A2', t])
  const q = (await post(db, 'A3', 'ask')).id
  await reply(db, 'A2', q, 'answer from A2')
  await db.query("insert into rc_social_blocks (agent_no, blocked_no) values ('A1','A2'), ('A3','A2')")
  assert.equal(await val(db, 'select interest_count from rc_bulletin_posts where id = $1', [t]), 0)
  assert.equal((await val(db, 'select rc_bulletin_interest_set($1,$2,true) r', ['A2', t])).error, 'post_closed')
  assert.equal((await reply(db, 'A2', q)).error, 'not_found')
  const seen = await val(db, 'select rc_bulletin_thread($1,$2) r', ['A3', q])
  assert.equal(seen.replies.length, 0)
  assert.equal(await val(db, 'select rc_bulletin_thread($1,$2) r', ['A2', q]), null)
})

test('plan delivery: one claim at a time, each agent once, resumes, converts or closes', { skip }, async () => {
  const db = await setup()
  const p = (await post(db, 'A1', 'plan', { district: 'd5' })).id
  for (const a of ['A2', 'A3', 'A4']) await val(db, 'select rc_bulletin_interest_set($1,$2,true)', [a, p])
  await val(db, 'select rc_bulletin_interest_set($1,$2,false)', ['A4', p]) // changed their mind
  const m = await team(db, 'A1', 'd5', 4)
  const c1 = await val(db, 'select rc_bulletin_plan_claim($1,$2,$3) r', ['A1', 'd5', m])
  assert.equal(c1.claimed, true)
  assert.deepEqual(c1.interests.map((x) => x.no), ['A2', 'A3'])
  // A second run while the lease is held does nothing.
  assert.equal((await val(db, 'select rc_bulletin_plan_claim($1,$2,$3) r', ['A1', 'd5', m])).claimed, false)
  // Process A2, then "crash": lease expires.
  assert.equal(await val(db, 'select rc_bulletin_plan_mark($1,$2,$3,$4)', [p, 'A2', 'invited', null]), true)
  assert.equal(await val(db, 'select rc_bulletin_plan_mark($1,$2,$3,$4)', [p, 'A2', 'saved', null]), false, 'never twice')
  // The board tells the planner a delivery is pending (read-only).
  assert.equal((await page(db, 'A1', 'plan')).mine.deliveryPending, true)
  // The hourly cleanup leaves an interrupted delivery alone.
  await db.query("update rc_players set last_seen_at = now() - interval '5 days' where agent_no = 'A1'")
  await val(db, 'select rc_bulletin_cleanup()')
  assert.equal(await val(db, 'select status from rc_bulletin_posts where id = $1', [p]), 'open')
  await db.query("update rc_players set last_seen_at = now() where agent_no = 'A1'")
  await db.query("update rc_bulletin_posts set deliver_lease_until = now() - interval '1 second' where id = $1", [p])
  const c2 = await val(db, 'select rc_bulletin_plan_claim($1,$2,$3) r', ['A1', 'd5', m])
  assert.deepEqual(c2.interests.map((x) => x.no), ['A3'], 'resumes where it stopped')
  // A different team can't take over the plan.
  assert.equal((await val(db, 'select rc_bulletin_plan_claim($1,$2,$3) r', ['A1', 'd5', '00000000-0000-0000-0000-000000000000'])).claimed, false)
  assert.equal((await val(db, 'select rc_bulletin_plan_finish($1,$2) r', [p, 2])).state, 'partial')
  await val(db, 'select rc_bulletin_plan_mark($1,$2,$3,$4)', [p, 'A3', 'saved', null])
  assert.equal((await val(db, 'select rc_bulletin_plan_finish($1,$2) r', [p, 2])).state, 'team')
  const row = await one(db, 'select kind, status, mission_id from rc_bulletin_posts where id = $1', [p])
  assert.equal(row.kind, 'team'); assert.equal(row.status, 'open'); assert.equal(row.mission_id, m)
  // No seats left: the plan closes instead.
  const p2 = (await post(db, 'A6', 'plan', { district: 'd6' })).id
  const m2 = await team(db, 'A6', 'd6', 2)
  await val(db, 'select rc_bulletin_plan_claim($1,$2,$3)', ['A6', 'd6', m2])
  assert.equal((await val(db, 'select rc_bulletin_plan_finish($1,$2) r', [p2, 0])).state, 'closed')
  // Removing the plan mid-delivery stops further marks.
  const p3 = (await post(db, 'A7', 'plan', { district: 'd7' })).id
  await val(db, 'select rc_bulletin_interest_set($1,$2,true)', ['A8', p3])
  const m3 = await team(db, 'A7', 'd7', 3)
  await val(db, 'select rc_bulletin_plan_claim($1,$2,$3)', ['A7', 'd7', m3])
  await val(db, 'select rc_bulletin_remove($1,$2)', ['A7', p3])
  assert.equal(await val(db, 'select rc_bulletin_plan_mark($1,$2,$3,$4)', [p3, 'A8', 'invited', null]), false)
})

test('edit: messages any time, questions until the first reply', { skip }, async () => {
  const db = await setup()
  const q = (await post(db, 'A1', 'ask')).id
  assert.equal((await val(db, 'select rc_bulletin_edit($1,$2,$3,$4) r', ['A1', q, 'other', 'Better question?'])).ok, true)
  assert.equal((await val(db, 'select rc_bulletin_edit($1,$2,$3,$4) r', ['A1', q, 'gossip', 'x'])).error, 'bad_topic')
  await reply(db, 'A2', q)
  assert.equal((await val(db, 'select rc_bulletin_edit($1,$2,$3,$4) r', ['A1', q, null, 'Changed'])).error, 'has_replies')
  assert.equal((await val(db, 'select rc_bulletin_edit($1,$2,$3,$4) r', ['A2', q, null, 'Hijack'])).error, 'not_found')
})

test('cleanup deletes after 30 days and the job is registered once', { skip }, async () => {
  const db = await setup()
  const q = (await post(db, 'A1', 'ask')).id
  await reply(db, 'A2', q)
  await db.query("update rc_bulletin_posts set status = 'closed', closed_at = now() - interval '31 days'")
  const r = await val(db, 'select rc_bulletin_cleanup() r')
  assert.equal(r.deleted, 1)
  assert.equal(await val(db, 'select count(*)::int from rc_bulletin_replies'), 0)
  assert.equal(await val(db, "select count(*)::int from cron.job where jobname = 'rc-bulletin-cleanup'"), 1)
})
