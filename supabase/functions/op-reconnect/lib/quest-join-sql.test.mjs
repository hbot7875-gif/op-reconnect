// ReConnect Quest invitations — migration 20261201120000 against a real
// Postgres engine (PGlite): joining from a link or invite, starting a district
// in the same step, the repeat-completion guard, folded solo teams, invite
// priority and full teams, and that nothing is left behind when a join fails.
//
//   PGLITE_MODULE=/path/to/node_modules/@electric-sql/pglite/dist/index.js node --test <this file>
// Without PGLITE_MODULE the suite is skipped (and says so).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const MIGRATION = readFileSync(new URL('../../../migrations/20261201120000_rc_quest_invitations.sql', import.meta.url), 'utf8')
const modulePath = process.env.PGLITE_MODULE
const skip = modulePath ? false : 'set PGLITE_MODULE to run the SQL suite'
const M1 = '00000000-0000-0000-0000-000000000001'
const M2 = '00000000-0000-0000-0000-000000000002'
const M3 = '00000000-0000-0000-0000-000000000003'
const goals = (id = 'map-q') => JSON.stringify({ reconnect: { id }, tracks: [] })

async function setup() {
  const { PGlite } = await import(pathToFileURL(modulePath).href)
  const db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table rc_districts (id text primary key);
    create table rc_goals (id text primary key);
    create table rc_players (agent_no text primary key, mode text);
    create table rc_reconnect_missions (
      id uuid primary key, district_id text not null references rc_districts(id), required_agents int not null,
      status text not null default 'open' check (status in ('open','complete','expired','cancelled')),
      created_by text not null default 'X', expires_at timestamptz not null default now() + interval '7 days',
      goal_id text references rc_goals(id));
    create table rc_reconnect_participants (
      mission_id uuid not null references rc_reconnect_missions(id) on delete cascade, agent_no text not null,
      status text not null default 'joined' check (status in ('invited','joined','left')),
      invited_by text, joined_at timestamptz not null default now(), joined_mode text, left_at timestamptz,
      primary key (mission_id, agent_no),
      check (status <> 'joined' or joined_mode in ('exam','easy','steady','medium','hard')));
    create table rc_player_districts (
      agent_no text not null, district_id text not null references rc_districts(id),
      status text not null check (status in ('active','restored')), goals jsonb not null, baseline jsonb not null default '{}',
      activated_at timestamptz not null default now(), primary key (agent_no, district_id));
    create unique index rc_player_districts_one_active_per_agent on rc_player_districts (agent_no) where status = 'active';
    create table rc_quest_skips (id bigserial primary key, agent_no text not null, mission_id uuid not null, district_id text,
      waives_requirement boolean not null default false, created_at timestamptz not null default now());
    create table rc_share_snapshots (id text primary key, kind text not null, data jsonb not null,
      created_at timestamptz not null default now(), expires_at timestamptz not null default now() + interval '1 year', created_by text);
    insert into rc_districts values ('map'), ('tae'), ('home');
    insert into rc_goals values ('map-q'), ('map-q-old'), ('tae-q');
    insert into rc_players values ('A','easy'), ('B','hard'), ('C','steady'), ('D','medium'), ('E', null);
  `)
  await db.exec(MIGRATION)
  return db
}

const join = async (db, agent, mission, { start = null, respect = true, by = null, local = null } = {}) =>
  (await db.query(`select rc_quest_join($1, $2, $3::jsonb, $4, $5, $6, null) r`,
    [agent, mission, start ? JSON.stringify(start) : null, respect, by, local])).rows[0].r
const rows = async (db, sql, args = []) => (await db.query(sql, args)).rows
const mission = (db, id, { district = 'map', goal = 'map-q', size = 3, status = 'open' } = {}) =>
  db.query(`insert into rc_reconnect_missions (id, district_id, required_agents, status, goal_id) values ($1,$2,$3,$4,$5)`, [id, district, size, status, goal])
const member = (db, m, agent, status = 'joined', at = 'now()') =>
  db.exec(`insert into rc_reconnect_participants (mission_id, agent_no, status, joined_mode, joined_at)
    values ('${m}', '${agent}', '${status}', ${status === 'joined' ? "'easy'" : 'null'}, ${at})`)
const active = (db, agent, district = 'map', goal = 'map-q') =>
  db.query(`insert into rc_player_districts (agent_no, district_id, status, goals) values ($1,$2,'active',$3::jsonb)`, [agent, district, goals(goal)])

test('an agent restoring the district joins a team with a free spot', { skip }, async () => {
  const db = await setup()
  await mission(db, M1); await member(db, M1, 'A'); await active(db, 'B')
  assert.deepEqual(await join(db, 'B', M1, { by: 'A' }), { joined: true, started: false, folded: 0 })
  const [row] = await rows(db, `select status, joined_mode, invited_by from rc_reconnect_participants where agent_no = 'B'`)
  assert.deepEqual(row, { status: 'joined', joined_mode: 'hard', invited_by: 'A' })
})

test('someone who completed this district quest on any team cannot join or accept again', { skip }, async () => {
  const db = await setup()
  await mission(db, M2, { goal: 'map-q-old', status: 'complete' }); await member(db, M2, 'B')
  await mission(db, M1); await member(db, M1, 'A'); await active(db, 'B')
  assert.equal((await join(db, 'B', M1)).error, 'already_completed')
  await member(db, M1, 'B', 'invited')
  const [accept] = await rows(db, `select * from rc_reconnect_accept_invite('${M1}', 'B')`)
  assert.deepEqual(accept, { joined: false, error: 'already_completed' })
  // History is untouched.
  assert.equal((await rows(db, `select count(*)::int n from rc_reconnect_participants where mission_id = '${M2}' and status = 'joined'`))[0].n, 1)
})

test('accepting an invite still works for everyone else', { skip }, async () => {
  const db = await setup()
  await mission(db, M1); await member(db, M1, 'A'); await member(db, M1, 'B', 'invited')
  const [accept] = await rows(db, `select * from rc_reconnect_accept_invite('${M1}', 'B')`)
  assert.deepEqual(accept, { joined: true, error: null })
})

test('a live invite keeps its spot from link joins for 24 hours; the invitee can still accept', { skip }, async () => {
  const db = await setup()
  await mission(db, M1, { size: 2 }); await member(db, M1, 'A'); await member(db, M1, 'C', 'invited')
  await active(db, 'B')
  assert.equal((await join(db, 'B', M1)).error, 'mission_full')
  // An expired invite holds nothing.
  await db.exec(`update rc_reconnect_participants set joined_at = now() - interval '25 hours' where agent_no = 'C'`)
  assert.equal((await join(db, 'B', M1)).joined, true)
  // The last spot is gone for the next person.
  await active(db, 'D')
  assert.equal((await join(db, 'D', M1)).error, 'mission_full')
})

test('start and join creates the attempt and the seat together', { skip }, async () => {
  const db = await setup()
  await mission(db, M1); await member(db, M1, 'A')
  const r = await join(db, 'B', M1, { start: { goals: JSON.parse(goals()), baseline: { x: 1 } } })
  assert.deepEqual(r, { joined: true, started: true, folded: 0 })
  const [pd] = await rows(db, `select status, baseline from rc_player_districts where agent_no = 'B'`)
  assert.deepEqual(pd, { status: 'active', baseline: { x: 1 } })
})

test('start and join refuses, and starts nothing, when the agent is busy, the version differs or the team is full', { skip }, async () => {
  const db = await setup()
  await mission(db, M1, { size: 2 }); await member(db, M1, 'A')
  await active(db, 'B', 'tae', 'tae-q')
  assert.equal((await join(db, 'B', M1, { start: { goals: JSON.parse(goals()) } })).error, 'district_already_active')
  assert.equal((await join(db, 'C', M1, { start: { goals: JSON.parse(goals('map-q-old')) } })).error, 'goal_mismatch')
  await member(db, M1, 'D')
  assert.equal((await join(db, 'C', M1, { start: { goals: JSON.parse(goals()) } })).error, 'mission_full')
  assert.equal((await rows(db, `select count(*)::int n from rc_player_districts where district_id = 'map'`))[0].n, 0)
})

test('a failure after the district row is written rolls the whole join back', { skip }, async () => {
  const db = await setup()
  await mission(db, M1); await member(db, M1, 'A')
  await db.exec(`create function boom() returns trigger language plpgsql as $$ begin raise exception 'cut off'; end $$;
    create trigger boom before insert on rc_reconnect_participants for each row when (new.agent_no = 'B') execute function boom();`)
  await assert.rejects(join(db, 'B', M1, { start: { goals: JSON.parse(goals()) } }), /cut off/)
  assert.equal((await rows(db, `select count(*)::int n from rc_player_districts where agent_no = 'B'`))[0].n, 0)
  assert.equal((await rows(db, `select count(*)::int n from rc_reconnect_participants where agent_no = 'B'`))[0].n, 0)
})

test('joining folds away a team the agent sat in alone and keeps their earlier join time', { skip }, async () => {
  const db = await setup()
  await mission(db, M1); await member(db, M1, 'A')
  await mission(db, M2); await member(db, M2, 'B', 'joined', "now() - interval '2 days'"); await member(db, M2, 'C', 'invited')
  await active(db, 'B')
  assert.deepEqual(await join(db, 'B', M1), { joined: true, started: false, folded: 1 })
  assert.equal((await rows(db, `select count(*)::int n from rc_reconnect_missions where id = '${M2}'`))[0].n, 0)
  // The invite B had sent from the solo team goes with it.
  assert.equal((await rows(db, `select count(*)::int n from rc_reconnect_participants where agent_no = 'C'`))[0].n, 0)
  const [b] = await rows(db, `select joined_at < now() - interval '1 day' old from rc_reconnect_participants where agent_no = 'B'`)
  assert.equal(b.old, true)
})

test('someone already paired on another team here is refused, and so is a current member', { skip }, async () => {
  const db = await setup()
  await mission(db, M1); await member(db, M1, 'A')
  await mission(db, M2); await member(db, M2, 'B'); await member(db, M2, 'C')
  await active(db, 'B')
  assert.equal((await join(db, 'B', M1)).error, 'on_another_team')
  await active(db, 'A')
  assert.equal((await join(db, 'A', M1)).error, 'already_member')
})

test('Quest Exit on the current attempt, a missing mode and ended teams are refused', { skip }, async () => {
  const db = await setup()
  await mission(db, M1); await member(db, M1, 'A')
  await active(db, 'B')
  await db.exec(`insert into rc_quest_skips (agent_no, mission_id, district_id, waives_requirement) values ('B', '${M1}', 'map', true)`)
  assert.equal((await join(db, 'B', M1)).error, 'requirement_skipped')
  await active(db, 'E')
  assert.equal((await join(db, 'E', M1)).error, 'mode_unavailable')
  await mission(db, M3, { status: 'complete' })
  await active(db, 'C')
  assert.equal((await join(db, 'C', M3)).error, 'mission_complete')
})

test('two joins for the last spot: the second one is refused', { skip }, async () => {
  const db = await setup()
  await mission(db, M1, { size: 2 }); await member(db, M1, 'A')
  await active(db, 'B'); await active(db, 'C')
  const [first, second] = [await join(db, 'B', M1), await join(db, 'C', M1)]
  assert.equal(first.joined, true)
  assert.equal(second.error, 'mission_full')
  assert.equal((await rows(db, `select count(*)::int n from rc_reconnect_participants where mission_id = '${M1}' and status = 'joined'`))[0].n, 2)
})

test('a mixed-district quest keeps its local seat limit', { skip }, async () => {
  const db = await setup()
  await mission(db, M1); await member(db, M1, 'A'); await active(db, 'A')
  await active(db, 'B'); await active(db, 'C')
  assert.equal((await join(db, 'B', M1, { local: 2 })).joined, true)
  assert.equal((await join(db, 'C', M1, { local: 2 })).error, 'no_local_seat')
})
