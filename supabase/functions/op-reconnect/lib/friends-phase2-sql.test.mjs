// Friends Phase 2 (Friend Signals): migration 20261214120000 on a real
// Postgres engine (PGlite), on top of the Phase 1 migration. These tests
// cover who can signal whom, the cooldowns and daily cap, leave and Friend
// reminders, Thanks, the bell payload, and what the Friends page offers.
//
//   PGLITE_MODULE=/path/to/node_modules/@electric-sql/pglite/dist/index.js node --test <this file>
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const P1 = readFileSync(new URL('../../../migrations/20261213120000_rc_friends_phase1.sql', import.meta.url), 'utf8')
const P2 = readFileSync(new URL('../../../migrations/20261214120000_rc_friend_signals.sql', import.meta.url), 'utf8')
const mod = process.env.PGLITE_MODULE
const skip = mod ? false : 'PGLITE_MODULE not set'

const STANDIN = `
  create role anon; create role authenticated; create role service_role;
  create schema cron; create table cron.job (jobname text primary key, schedule text, command text);
  create function cron.schedule(n text, s text, c text) returns bigint language sql as
    $$ insert into cron.job values (n, s, c) on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command; select 1::bigint $$;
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
`

async function setup(n = 6) {
  const { PGlite } = await import(pathToFileURL(mod).href)
  const db = new PGlite()
  await db.exec(STANDIN)
  for (let i = 1; i <= n; i++) {
    await db.query('insert into rc_players (agent_no, codename) values ($1, $2)', [`A${i}`, `Agent ${i}`])
  }
  // A1 is friends with everyone; A2 and A3 are friends too.
  for (let i = 2; i <= n; i++) await db.query("insert into rc_friends values ('A1', $1), ($1, 'A1')", [`A${i}`])
  await db.exec("insert into rc_friends values ('A2', 'A3'), ('A3', 'A2')")
  await db.exec(P1)
  await db.exec(P2)
  await db.exec(P2) // re-runnable
  return db
}
const val = async (db, sql, args) => Object.values((await db.query(sql, args)).rows[0] || {})[0]
const send = (db, me, other, kind, ref = null, ctx = null) =>
  val(db, 'select rc_friend_signal_send($1, $2, $3, $4, $5) r', [me, other, kind, ref, ctx ? JSON.stringify(ctx) : null])
const sig = async (db, agent) => (await val(db, 'select friend_signal from rc_players where agent_no = $1', [agent]))?.sig || []

test('send: friends only, bell payload names by card key, never agent numbers', { skip }, async () => {
  const db = await setup()
  await db.exec("insert into rc_players (agent_no, codename) values ('Z9', 'Stranger')")
  assert.deepEqual(await send(db, 'Z9', 'A1', 'checkin'), { ok: false, error: 'not_friends' })
  assert.deepEqual(await send(db, 'A1', 'A1', 'checkin'), { ok: false, error: 'bad_signal' })
  assert.deepEqual(await send(db, 'A1', 'A2', 'thanks'), { ok: false, error: 'bad_signal' })
  assert.deepEqual(await send(db, 'A1', 'A2', 'cheer'), { ok: false, error: 'bad_signal' }) // cheer needs its attempt key
  assert.deepEqual(await send(db, 'A1', 'A2', 'cheer', 'd1|2026-12-10', { d: 'Haegeum', p: 84, h: 6 }), { ok: true })
  const s = await sig(db, 'A2')
  assert.equal(s.length, 1)
  assert.equal(s[0].k, 'cheer')
  assert.equal(s[0].c, 'Agent 1')
  assert.ok(s[0].ck && s[0].i)
  assert.deepEqual(s[0].x, { d: 'Haegeum', p: 84, h: 6 })
  assert.equal(s[0].t, false)
  assert.ok(!JSON.stringify(s).includes('"A1"'), 'no agent number in the bell')
})

test('cooldowns: charge 24 h per friend + 12 h per recipient, check in 3 days, cheer/congrats once per attempt', { skip }, async () => {
  const db = await setup()
  assert.equal((await send(db, 'A1', 'A2', 'charge')).ok, true)
  assert.deepEqual(await send(db, 'A1', 'A2', 'charge'), { ok: false, error: 'sent_recently' })
  // Someone else reminded A2 within 12 h.
  assert.deepEqual(await send(db, 'A3', 'A2', 'charge'), { ok: false, error: 'reminded_recently' })
  await db.exec("update rc_friend_signals set created_at = now() - interval '13 hours' where kind = 'charge'")
  assert.equal((await send(db, 'A3', 'A2', 'charge')).ok, true)
  assert.deepEqual(await send(db, 'A1', 'A2', 'charge'), { ok: false, error: 'sent_recently' }, 'own 24 h first')
  await db.exec("update rc_friend_signals set created_at = now() - interval '25 hours' where kind = 'charge' and from_no = 'A1'")
  assert.deepEqual(await send(db, 'A1', 'A2', 'charge'), { ok: false, error: 'reminded_recently' }, 'A3 reminded A2 just now')
  await db.exec("update rc_friend_signals set created_at = now() - interval '25 hours' where kind = 'charge'")
  assert.equal((await send(db, 'A1', 'A2', 'charge')).ok, true)

  assert.equal((await send(db, 'A1', 'A3', 'checkin')).ok, true)
  assert.deepEqual(await send(db, 'A1', 'A3', 'checkin'), { ok: false, error: 'sent_recently' })
  await db.exec("update rc_friend_signals set created_at = now() - interval '3 days 1 minute' where kind = 'checkin'")
  assert.equal((await send(db, 'A1', 'A3', 'checkin')).ok, true)

  assert.equal((await send(db, 'A1', 'A4', 'cheer', 'd1|2026-12-10')).ok, true)
  assert.deepEqual(await send(db, 'A1', 'A4', 'cheer', 'd1|2026-12-10'), { ok: false, error: 'sent_recently' })
  assert.equal((await send(db, 'A1', 'A4', 'cheer', 'd2|2026-12-12')).ok, true, 'a new attempt can be cheered')
  assert.equal((await send(db, 'A1', 'A4', 'congrats', 'd1|2026-12-12')).ok, true)
  assert.deepEqual(await send(db, 'A1', 'A4', 'congrats', 'd1|2026-12-12'), { ok: false, error: 'sent_recently' })
})

test('20 signals a day per sender', { skip }, async () => {
  const db = await setup(3)
  for (let i = 0; i < 20; i++) assert.equal((await send(db, 'A1', 'A2', 'cheer', `d${i}|2026-12-12`)).ok, true)
  assert.deepEqual(await send(db, 'A1', 'A3', 'checkin'), { ok: false, error: 'too_many_today' })
  // Thanks don't count toward it, and only the sender's own signals do.
  assert.equal((await send(db, 'A2', 'A1', 'checkin')).ok, true)
})

test('leave and Friend reminders off', { skip }, async () => {
  const db = await setup()
  await db.exec("insert into rc_player_leaves (agent_no, starts_at, ends_at) values ('A2', now() - interval '1 day', now() + interval '2 days')")
  for (const k of ['charge', 'checkin']) assert.deepEqual(await send(db, 'A1', 'A2', k), { ok: false, error: 'not_available' })
  assert.deepEqual(await send(db, 'A1', 'A2', 'cheer', 'd1|x'), { ok: false, error: 'not_available' })
  assert.equal((await send(db, 'A1', 'A2', 'congrats', 'd1|x')).ok, true, 'congrats still reach someone on a break')
  // An ended leave doesn't count.
  await db.exec("update rc_player_leaves set ended_at = now() - interval '1 minute' where agent_no = 'A2'")
  assert.equal((await send(db, 'A1', 'A2', 'checkin')).ok, true)

  await db.exec("update rc_players set friend_reminders = false where agent_no = 'A3'")
  for (const k of ['charge', 'checkin']) assert.deepEqual(await send(db, 'A1', 'A3', k), { ok: false, error: 'not_available' })
  assert.equal((await send(db, 'A1', 'A3', 'cheer', 'd1|x')).ok, true, 'cheers still arrive')
  // Friendship untouched.
  assert.equal(await val(db, "select count(*)::int from rc_friends where agent_no = 'A3' and friend_no = 'A1'"), 1)
})

test('Thanks: once per signal, only for the recipient, back to the sender', { skip }, async () => {
  const db = await setup()
  await send(db, 'A1', 'A2', 'checkin')
  await send(db, 'A3', 'A2', 'cheer', 'd1|x')
  const ids = (await sig(db, 'A2')).map((s) => s.i)
  assert.deepEqual(await val(db, 'select rc_friend_thanks($1, $2) r', ['A3', ids]), { ok: true, sent: 0 }, 'not the recipient')
  assert.deepEqual(await val(db, 'select rc_friend_thanks($1, $2) r', ['A2', ids]), { ok: true, sent: 2 })
  assert.deepEqual(await val(db, 'select rc_friend_thanks($1, $2) r', ['A2', ids]), { ok: true, sent: 0 }, 'once per signal')
  assert.ok((await sig(db, 'A2')).every((s) => s.t === true))
  const back = await sig(db, 'A1')
  assert.equal(back.length, 1)
  assert.equal(back[0].k, 'thanks')
  assert.equal(back[0].c, 'Agent 2')
  // A Thanks can't be thanked.
  assert.deepEqual(await val(db, 'select rc_friend_thanks($1, $2) r', ['A1', [back[0].i]]), { ok: true, sent: 0 })
})

test('removing a friend hides their signals and stops new ones', { skip }, async () => {
  const db = await setup()
  await send(db, 'A3', 'A1', 'checkin')
  assert.equal((await sig(db, 'A1')).length, 1)
  await db.exec("delete from rc_friends where (agent_no, friend_no) in (('A1','A3'),('A3','A1')); select rc_friend_signal_refresh('A1')")
  assert.equal((await sig(db, 'A1')).length, 0)
  assert.deepEqual(await send(db, 'A3', 'A1', 'checkin'), { ok: false, error: 'not_friends' })
})

test('Friends page: what each row needs to offer a signal', { skip }, async () => {
  const db = await setup()
  await db.exec(`
    insert into rc_player_districts (agent_no, district_id, status, completed_at) values ('A4', 'd9', 'restored', now() - interval '3 hours');
    insert into rc_player_districts (agent_no, district_id, status, completed_at) values ('A5', 'd9', 'restored', now() - interval '3 days');
    update rc_players set friend_reminders = false where agent_no = 'A3';
    update rc_players set card_show_district = false, friend_reminders = true where agent_no = 'A6';
    insert into rc_player_districts (agent_no, district_id, status, completed_at) values ('A6', 'd9', 'restored', now() - interval '1 hour');
  `)
  await send(db, 'A1', 'A2', 'checkin')
  await send(db, 'A1', 'A4', 'congrats', 'd9|2026-12-12')
  await send(db, 'A3', 'A2', 'charge') // someone else reminded A2
  const rows = Object.fromEntries((await val(db, "select rc_friends_page('A1', 0, 30) r")).map((r) => [r.no, r]))
  assert.ok(rows.A2.x.sent.checkin, 'my own recent check-in')
  assert.equal(rows.A2.x.sent.charge, undefined, 'only what I sent')
  assert.equal(rows.A2.x.rem, true, 'someone reminded A2 in the last 12 h')
  assert.equal(rows.A3.x.nr, true)
  assert.equal(rows.A2.x.nr, undefined)
  assert.equal(rows.A4.x.rs.d, 'd9')
  assert.deepEqual(rows.A4.x.refs, ['congrats:d9|2026-12-12'])
  assert.equal(rows.A5.x.rs, undefined, 'restores older than 48 h')
  assert.equal(rows.A6.x.rs, undefined, 'a hidden district stays hidden')
  const keyed = await val(db, 'select rc_friends_by_keys($1, $2) r', ['A1', [rows.A4.cardKey]])
  assert.equal(keyed[0].x.rs.d, 'd9')
})

test('ACL: only service_role can run the new functions or read signals', { skip }, async () => {
  const db = await setup(2)
  for (const fn of ['rc_friend_signal_send(text,text,text,text,jsonb)', 'rc_friend_thanks(text,bigint[])', 'rc_friend_extra(text,text,boolean,boolean,integer,boolean,boolean)', 'rc_friends_page(text,integer,integer)']) {
    for (const role of ['anon', 'authenticated']) {
      assert.equal(await val(db, 'select has_function_privilege($1, $2, \'execute\') r', [role, fn]), false, `${role} ${fn}`)
    }
    assert.equal(await val(db, 'select has_function_privilege(\'service_role\', $1, \'execute\') r', [fn]), true)
  }
  assert.equal(await val(db, "select has_table_privilege('anon', 'rc_friend_signals', 'select') r"), false)
  assert.equal(await val(db, "select count(*)::int from cron.job where jobname = 'rc-friend-signals-cleanup'"), 1)
})
