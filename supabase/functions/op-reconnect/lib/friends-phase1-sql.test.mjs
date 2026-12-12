// Friends Phase 1 — migration 20261213120000 against a real Postgres engine
// (PGlite): what the Friends pages return per friend, and what they leave
// out (Appear Offline, leave, charge not shared, hidden district, Bulletin
// posts that aren't open and visible).
//
//   PGLITE_MODULE=/path/to/node_modules/@electric-sql/pglite/dist/index.js node --test <this file>
// Without PGLITE_MODULE the suite is skipped (and says so).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const MIGRATION = readFileSync(new URL('../../../migrations/20261213120000_rc_friends_phase1.sql', import.meta.url), 'utf8')
const mod = process.env.PGLITE_MODULE
const skip = mod ? false : 'PGLITE_MODULE not set'

const STANDIN = `
  create role anon; create role authenticated; create role service_role;
  create table rc_players (agent_no text primary key, codename text, card_key uuid default gen_random_uuid(), equipped_badge_id text,
    avatar_crop jsonb, card_show_district boolean, card_live jsonb, last_seen_at timestamptz default now(),
    mode text default 'easy', appear_offline boolean not null default false, charge_cells integer default 0);
  create table rc_friends (agent_no text, friend_no text, primary key (agent_no, friend_no));
  create table rc_player_districts (agent_no text, district_id text, status text, activated_at timestamptz,
    deadline_extended boolean default false, deadline_extension_hours integer default 0, primary key (agent_no, district_id));
  create table rc_player_leaves (id bigserial primary key, agent_no text, starts_at timestamptz, ends_at timestamptz, ended_at timestamptz);
  create table rc_scrobbles (id bigserial primary key, agent_no text, listened_at bigint);
  create table rc_agent_charge (agent_no text primary key, charged_until timestamptz, auto_feed boolean default false);
  create table rc_bulletin_posts (id uuid primary key default gen_random_uuid(), agent_no text, kind text, status text default 'open',
    hidden_at timestamptz, expires_at timestamptz default now() + interval '2 days', created_at timestamptz default now());
`

async function setup() {
  const { PGlite } = await import(pathToFileURL(mod).href)
  const db = new PGlite()
  await db.exec(STANDIN)
  for (let i = 1; i <= 8; i++) {
    await db.query('insert into rc_players (agent_no, codename, last_seen_at) values ($1, $2, now() - make_interval(mins => $3))', [`A${i}`, `Agent ${i}`, i])
    if (i > 1) await db.query("insert into rc_friends values ('A1', $1), ($1, 'A1')", [`A${i}`])
  }
  await db.exec(MIGRATION)
  await db.exec(MIGRATION) // re-runnable
  // Everyone streamed just now, has an active district, a shared low charge
  // and an open Bulletin post; each case below takes one thing away.
  for (let i = 2; i <= 8; i++) {
    const a = `A${i}`
    await db.query('insert into rc_scrobbles (agent_no, listened_at) values ($1, extract(epoch from now())::bigint)', [a])
    await db.query("insert into rc_player_districts values ($1, 'd1', 'active', now() - interval '6 days 16 hours', false, 0)", [a])
    await db.query("insert into rc_agent_charge values ($1, now() + interval '5 hours', false)", [a])
    await db.query("update rc_players set card_share_charge = true where agent_no = $1", [a])
    await db.query("insert into rc_bulletin_posts (agent_no, kind) values ($1, 'plan')", [a])
  }
  await db.exec(`
    update rc_players set appear_offline = true where agent_no = 'A3';
    insert into rc_player_leaves (agent_no, starts_at, ends_at) values ('A4', now() - interval '1 day', now() + interval '3 days');
    update rc_players set card_share_charge = false where agent_no = 'A5';
    update rc_players set card_show_district = false where agent_no = 'A6';
    insert into rc_player_leaves (agent_no, starts_at, ends_at, ended_at) values ('A7', now() - interval '2 days', now() + interval '3 days', now() - interval '1 hour');
    update rc_bulletin_posts set hidden_at = now() where agent_no = 'A7';
    delete from rc_scrobbles where agent_no = 'A8';
    insert into rc_scrobbles (agent_no, listened_at) values ('A8', extract(epoch from now() - interval '3 days')::bigint);
    update rc_bulletin_posts set expires_at = now() - interval '1 minute' where agent_no = 'A8';
  `)
  return db
}
const val = async (db, sql, args) => Object.values((await db.query(sql, args)).rows[0] || {})[0]
async function page(db) {
  const rows = await val(db, "select rc_friends_page('A1', 0, 30) r")
  return Object.fromEntries(rows.map((r) => [r.no, r]))
}

test('Phase 1 extras: shown when shared, left out when private', { skip }, async () => {
  const db = await setup()
  const f = await page(db)
  assert.equal(Object.keys(f).length, 7)
  // A2: everything.
  assert.equal(f.A2.mode, 'easy')
  assert.equal(f.A2.x.sd, 0)
  assert.ok(f.A2.x.ch.u && f.A2.x.ch.af === false)
  assert.equal(f.A2.x.bp.k, 'plan')
  assert.ok(f.A2.pd.a)
  assert.equal(f.A2.x.brk, undefined)
  // A3 Appear Offline: no streaming activity; the rest stays.
  assert.equal(f.A3.x.sd, undefined)
  assert.ok(f.A3.x.ch)
  // A4 on leave: On a break, and neither streaming nor charge.
  assert.equal(f.A4.x.brk, true)
  assert.equal(f.A4.x.sd, undefined)
  assert.equal(f.A4.x.ch, undefined)
  // A5 not sharing charge.
  assert.equal(f.A5.x.ch, undefined)
  assert.equal(f.A5.x.sd, 0)
  // A6 hides the district: no district, no deadline fields.
  assert.equal(f.A6.districtId, null)
  assert.equal(f.A6.pd, null)
  assert.equal(f.A6.hidden, true)
  // A7 ended leave early: not on a break; a hidden Bulletin post isn't shown.
  assert.equal(f.A7.x.brk, undefined)
  assert.equal(f.A7.x.sd, 0)
  assert.equal(f.A7.x.bp, undefined)
  // A8 streamed 3 Korean days ago; an expired post isn't shown.
  assert.equal(f.A8.x.sd, 3)
  assert.equal(f.A8.x.bp, undefined)
})

test('Show more (by keys) returns the same extras, in the given order, own friends only', { skip }, async () => {
  const db = await setup()
  const keys = (await db.query("select card_key from rc_players where agent_no in ('A4','A2','A1') order by agent_no desc")).rows.map((r) => r.card_key)
  const rows = await val(db, 'select rc_friends_by_keys($1, $2::uuid[]) r', ['A1', keys])
  assert.deepEqual(rows.map((r) => r.no), ['A4', 'A2']) // A1 isn't their own friend
  assert.equal(rows[0].x.brk, true)
  assert.equal(rows[0].x.ch, undefined)
  assert.equal(rows[1].x.sd, 0)
})

test('a friend who never streamed or never charged sends nothing for those', { skip }, async () => {
  const db = await setup()
  await db.exec("delete from rc_scrobbles where agent_no = 'A2'; delete from rc_agent_charge where agent_no = 'A2'")
  const f = await page(db)
  assert.equal(f.A2.x.sd, undefined)
  assert.equal(f.A2.x.ch, undefined)
})

test('the extras function is for the service role only', { skip }, async () => {
  const db = await setup()
  for (const r of ['anon', 'authenticated']) {
    assert.equal(await val(db, "select has_function_privilege($1, 'public.rc_friend_extra(text, boolean, boolean, integer)', 'execute')", [r]), false)
    assert.equal(await val(db, "select has_function_privilege($1, 'public.rc_friends_page(text, int, int)', 'execute')", [r]), false)
  }
  assert.equal(await val(db, "select has_function_privilege('service_role', 'public.rc_friend_extra(text, boolean, boolean, integer)', 'execute')"), true)
})
