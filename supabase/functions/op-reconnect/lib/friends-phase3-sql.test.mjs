// Friends Phase 3: migration 20261215120000 on a real Postgres engine
// (PGlite), on top of Phases 1 and 2. Covers War of Cards invites, Backup
// Pass asks (normal public request, no reservation), their limits, the
// bell dropping stale invites, and the block fix in rc_backup_join.
//
//   PGLITE_MODULE=/path/to/node_modules/@electric-sql/pglite/dist/index.js node --test <this file>
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const mig = (f) => readFileSync(new URL(`../../../migrations/${f}`, import.meta.url), 'utf8')
const P1 = mig('20261213120000_rc_friends_phase1.sql')
const P2 = mig('20261214120000_rc_friend_signals.sql')
const P3 = mig('20261215120000_rc_friends_phase3.sql')
const P4 = mig('20261217120000_rc_friends_help.sql')
const mod = process.env.PGLITE_MODULE
const skip = mod ? false : 'PGLITE_MODULE not set'

const STANDIN = `
  create role anon; create role authenticated; create role service_role;
  create schema cron; create table cron.job (jobname text primary key, schedule text, command text);
  create function cron.schedule(n text, s text, c text) returns bigint language sql as
    $$ insert into cron.job values (n, s, c) on conflict (jobname) do update set schedule = excluded.schedule; select 1::bigint $$;
  create table rc_players (agent_no text primary key, codename text, card_key uuid default gen_random_uuid(), equipped_badge_id text,
    avatar_crop jsonb, card_show_district boolean, card_live jsonb, last_seen_at timestamptz default now(),
    mode text default 'easy', appear_offline boolean not null default false, charge_cells integer default 0, friend_signal jsonb);
  create table rc_friends (agent_no text, friend_no text, primary key (agent_no, friend_no));
  create table rc_friend_requests (from_no text, to_no text, status text, created_at timestamptz default now(), updated_at timestamptz default now());
  create table rc_player_districts (agent_no text, district_id text, status text, activated_at timestamptz, completed_at timestamptz,
    deadline_extended boolean default false, deadline_extension_hours integer default 0, primary key (agent_no, district_id));
  create table rc_player_leaves (id bigserial primary key, agent_no text, starts_at timestamptz, ends_at timestamptz, ended_at timestamptz);
  create table rc_scrobbles (id bigserial primary key, agent_no text, listened_at bigint);
  create table rc_agent_charge (agent_no text primary key, charged_until timestamptz, auto_feed boolean default false);
  create table rc_bulletin_posts (id uuid primary key default gen_random_uuid(), agent_no text, kind text, status text default 'open',
    hidden_at timestamptz, expires_at timestamptz default now() + interval '2 days', created_at timestamptz default now());
  create table rc_social_blocks (agent_no text, blocked_no text, created_at timestamptz default now(), primary key (agent_no, blocked_no));
  create table rc_backup_requests (id uuid primary key default gen_random_uuid(), owner_agent_no text, district_id text, goal_kind text, goal_ref text,
    original_target integer, boosted_target integer, status text default 'open', helper_agent_no text, spent_player_item_id uuid,
    banked_credit integer default 0, opened_at timestamptz default now(), joined_at timestamptz, expires_at timestamptz default now() + interval '5 days',
    completed_at timestamptz, closed_at timestamptz);
  create table rc_run_ami_rooms (id uuid primary key default gen_random_uuid(), code text, status text default 'waiting', current_match_id uuid, last_match_id uuid);
  create table rc_run_ami_seats (id bigserial primary key, room_id uuid references rc_run_ami_rooms(id) on delete cascade, agent_no text, seat smallint, left_at timestamptz);
  create table rc_run_ami_matches (id uuid primary key default gen_random_uuid(), room_id uuid, started_at timestamptz default now());
`

async function setup(n = 7) {
  const { PGlite } = await import(pathToFileURL(mod).href)
  const db = new PGlite()
  await db.exec(STANDIN)
  for (let i = 1; i <= n; i++) await db.query('insert into rc_players (agent_no, codename) values ($1, $2)', [`A${i}`, `Agent ${i}`])
  for (let i = 2; i <= n; i++) await db.query("insert into rc_friends values ('A1', $1), ($1, 'A1')", [`A${i}`])
  await db.exec(P1); await db.exec(P2); await db.exec(P3); await db.exec(P3); await db.exec(P4)
  return db
}
const val = async (db, sql, args) => Object.values((await db.query(sql, args)).rows[0] || {})[0]
const invite = (db, me, other, kind, ref, ctx = { d: 'Haegeum' }) =>
  val(db, 'select rc_friend_invite($1, $2, $3, $4, $5) r', [me, other, kind, ref, JSON.stringify(ctx)])
const sig = async (db, agent) => (await val(db, 'select friend_signal from rc_players where agent_no = $1', [agent]))?.sig || []
const openReq = async (db, owner = 'A1', goal = 'g1') =>
  val(db, "insert into rc_backup_requests (owner_agent_no, district_id, goal_kind, goal_ref, original_target, boosted_target) values ($1, 'd1', 'track', $2, 10, 12) returning id::text", [owner, goal])

const room = async (db, seated = ['A1']) => {
  const id = await val(db, "insert into rc_run_ami_rooms (code) values ('AMI7K2') returning id::text")
  for (const [i, a] of seated.entries()) await db.query('insert into rc_run_ami_seats (room_id, agent_no, seat) values ($1::uuid, $2, $3)', [id, a, i])
  return id
}

test('War of Cards: friends only, once per 10 minutes, shown 30 minutes', { skip }, async () => {
  const db = await setup()
  const room1 = await room(db)
  await db.exec("insert into rc_players (agent_no, codename) values ('Z9', 'Stranger')")
  assert.deepEqual(await invite(db, 'A1', 'Z9', 'woc', room1, { code: 'AMI7K2' }), { ok: false, error: 'not_friends' })
  assert.deepEqual(await invite(db, 'A1', 'A2', 'woc', room1, { code: 'AMI7K2' }), { ok: true })
  assert.deepEqual(await invite(db, 'A1', 'A2', 'woc', room1, { code: 'AMI7K2' }), { ok: false, error: 'sent_recently' })
  const s = await sig(db, 'A2')
  assert.equal(s[0].k, 'woc')
  assert.equal(s[0].x.code, 'AMI7K2')
  assert.ok(!JSON.stringify(s).includes('"A1"'))
  await db.exec("update rc_friend_signals set created_at = now() - interval '11 minutes'")
  assert.deepEqual(await invite(db, 'A1', 'A2', 'woc', room1, { code: 'AMI7K2' }), { ok: true })
  await db.exec("update rc_friend_signals set created_at = now() - interval '31 minutes'; select rc_friend_signal_refresh('A2')")
  assert.equal((await sig(db, 'A2')).length, 0, 'old room invites drop out of the bell')
})

test('War of Cards invite disappears when the room fills, a round starts, or the room closes', { skip }, async () => {
  const db = await setup()
  const has = async (a) => (await sig(db, a)).some((x) => x.k === 'woc')
  // Fills: four seats taken.
  const r1 = await room(db, ['A1', 'A5', 'A6'])
  await invite(db, 'A1', 'A2', 'woc', r1, { code: 'R1' })
  await invite(db, 'A1', 'A3', 'woc', r1, { code: 'R1' })
  assert.equal(await has('A2'), true)
  await db.query("insert into rc_run_ami_seats (room_id, agent_no, seat) values ($1::uuid, 'A3', 3)", [r1])
  assert.equal(await has('A2'), false, 'room full')
  assert.equal(await has('A3'), false, 'the friend who took the seat')
  // A seat frees up again: still waiting, still within 30 minutes.
  await db.query("update rc_run_ami_seats set left_at = now() where room_id = $1::uuid and agent_no = 'A6'", [r1])
  assert.equal(await has('A2'), true)
  // Starts: a round begins; stays gone even when the room waits again.
  const m = await val(db, "insert into rc_run_ami_matches (room_id) values ($1::uuid) returning id::text", [r1])
  await db.query("update rc_run_ami_rooms set status = 'in_match', current_match_id = $2::uuid where id = $1::uuid", [r1, m])
  assert.equal(await has('A2'), false, 'round started')
  await db.query("update rc_run_ami_rooms set status = 'waiting', current_match_id = null, last_match_id = $2::uuid where id = $1::uuid", [r1, m])
  assert.equal(await has('A2'), false, 'a round started after the invite')
  // Closes / goes away.
  await db.exec("delete from rc_friend_signals")
  const r2 = await room(db)
  await invite(db, 'A1', 'A4', 'woc', r2, { code: 'R2' })
  assert.equal(await has('A4'), true)
  await db.query("update rc_run_ami_rooms set status = 'closed' where id = $1::uuid", [r2])
  assert.equal(await has('A4'), false, 'closed')
  await db.exec("delete from rc_friend_signals where kind = 'woc'")
  const r3 = await room(db)
  await invite(db, 'A1', 'A4', 'woc', r3, { code: 'R3' })
  await db.query('delete from rc_run_ami_rooms where id = $1::uuid', [r3])
  assert.equal(await has('A4'), false, 'deleted')
})

test('Backup Pass: own open request only; 3 friends, each once; 7 days per goal; busy and leave', { skip }, async () => {
  const db = await setup()
  const rq = await openReq(db)
  const other = await openReq(db, 'A7', 'g9')
  assert.deepEqual(await invite(db, 'A1', 'A2', 'backup', other), { ok: false, error: 'no_open_request' }, 'not their request')
  for (const f of ['A2', 'A3', 'A4']) assert.deepEqual(await invite(db, 'A1', f, 'backup', rq), { ok: true })
  assert.deepEqual(await invite(db, 'A1', 'A2', 'backup', rq), { ok: false, error: 'sent_recently' })
  assert.deepEqual(await invite(db, 'A1', 'A5', 'backup', rq), { ok: false, error: 'ask_limit' })
  // A6 is helping someone else now.
  await db.query("update rc_backup_requests set status = 'joined', helper_agent_no = 'A6' where id::text = $1", [other])
  // A new request on the same goal (the first one closed with a refund).
  await db.query("update rc_backup_requests set status = 'refunded' where id::text = $1", [rq])
  const rq2 = await openReq(db)
  assert.deepEqual(await invite(db, 'A1', 'A2', 'backup', rq2), { ok: false, error: 'asked_this_goal' })
  assert.deepEqual(await invite(db, 'A1', 'A6', 'backup', rq2), { ok: false, error: 'friend_busy' })
  await db.exec("insert into rc_player_leaves (agent_no, starts_at, ends_at) values ('A5', now() - interval '1 day', now() + interval '1 day')")
  assert.deepEqual(await invite(db, 'A1', 'A5', 'backup', rq2), { ok: false, error: 'not_available' })
  await db.exec("update rc_friend_signals set created_at = now() - interval '8 days' where kind = 'backup'")
  assert.deepEqual(await invite(db, 'A1', 'A2', 'backup', rq2), { ok: true }, 'after 7 days the same goal can be asked again')
  // Picker flags for the open request.
  const list = Object.fromEntries((await val(db, 'select rc_friend_invite_list($1, $2) r', ['A1', rq2])).map((r) => [r.no, r]))
  assert.equal(list.A2.asked, true)
  assert.equal(list.A6.busy, true)
  assert.equal(list.A5.brk, true)
  assert.equal(list.A3.goal, false, 'older than 7 days')
})

test('no reservation: anyone can still join; once joined the asked friends lose the card', { skip }, async () => {
  const db = await setup()
  const rq = await openReq(db)
  await invite(db, 'A1', 'A2', 'backup', rq)
  await invite(db, 'A1', 'A3', 'backup', rq)
  assert.equal((await sig(db, 'A2'))[0].k, 'backup')
  // A4 was never asked and joins first.
  assert.deepEqual(await val(db, 'select rc_backup_join($1::uuid, $2) r', [rq, 'A4']), { success: true })
  assert.equal((await sig(db, 'A2')).length, 0)
  assert.equal((await sig(db, 'A3')).length, 0)
  assert.deepEqual(await val(db, 'select rc_backup_join($1::uuid, $2) r', [rq, 'A2']), { success: false, error: 'not_open' })
})

test('block fix: a blocked pair cannot join each other’s request', { skip }, async () => {
  const db = await setup()
  const rq = await openReq(db)
  await db.exec("insert into rc_social_blocks (agent_no, blocked_no) values ('A1', 'A2'), ('A3', 'A1')")
  assert.deepEqual(await val(db, 'select rc_backup_join($1::uuid, $2) r', [rq, 'A2']), { success: false, error: 'not_found' })
  assert.deepEqual(await val(db, 'select rc_backup_join($1::uuid, $2) r', [rq, 'A3']), { success: false, error: 'not_found' })
  assert.deepEqual(await val(db, 'select rc_backup_join($1::uuid, $2) r', [rq, 'A4']), { success: true })
})

test('daily cap is shared with Phase 2; invites cannot be thanked; ACL', { skip }, async () => {
  const db = await setup(3)
  for (let i = 0; i < 20; i++) await val(db, "select rc_friend_signal_send('A1', 'A2', 'cheer', $1)", [`d${i}|x`])
  const ra = await room(db), rb = await room(db, ['A2'])
  assert.deepEqual(await invite(db, 'A1', 'A3', 'woc', ra, { code: 'X' }), { ok: false, error: 'too_many_today' })
  await invite(db, 'A2', 'A1', 'woc', rb, { code: 'Y' })
  const id = (await sig(db, 'A1')).find((s) => s.k === 'woc').i
  assert.deepEqual(await val(db, 'select rc_friend_thanks($1, $2) r', ['A1', [id]]), { ok: true, sent: 0 })
  for (const fn of ['rc_friend_invite(text,text,text,text,jsonb)', 'rc_friend_invite_list(text,text)', 'rc_backup_join(uuid,text)']) {
    for (const role of ['anon', 'authenticated']) assert.equal(await val(db, "select has_function_privilege($1, $2, 'execute') r", [role, fn]), false, `${role} ${fn}`)
    assert.equal(await val(db, "select has_function_privilege('service_role', $1, 'execute') r", [fn]), true)
  }
})

test('Help on a friend row: bk only while their request is open to anyone', { skip }, async () => {
  const db = await setup()
  const bk = async () => (await val(db, "select rc_friend_extra('A2', 'A1', false, true, 0, true, true) r"))?.bk ?? null
  assert.equal(await bk(), null)
  const rq = await openReq(db)
  assert.equal(await bk(), true)
  await db.query("update rc_backup_requests set status = 'joined', helper_agent_no = 'A3' where id = $1::uuid", [rq])
  assert.equal(await bk(), null, 'someone joined')
  await db.query("update rc_backup_requests set status = 'open', helper_agent_no = null, expires_at = now() - interval '1 minute' where id = $1::uuid", [rq])
  assert.equal(await bk(), null, 'expired')
  // Everything else rc_friend_extra returned is unchanged, and it stays service-role only.
  const x = await val(db, "select rc_friend_extra('A2', 'A1', false, true, 0, true, true) r")
  for (const k of ['nr', 'rs', 'sent', 'refs', 'rem']) assert.ok(k in x || x[k] === undefined)
  assert.equal(await val(db, "select has_function_privilege('anon', 'rc_friend_extra(text,text,boolean,boolean,integer,boolean,boolean)', 'execute')"), false)
})

