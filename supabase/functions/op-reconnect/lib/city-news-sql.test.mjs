// City News migration (20261224120000_rc_city_news.sql) on a real Postgres
// (PGlite; skipped without PGLITE_MODULE, as the other *-sql tests are).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const MOD = process.env.PGLITE_MODULE
const sql = readFileSync(new URL('../../../migrations/20261224120000_rc_city_news.sql', import.meta.url), 'utf8')

const SCHEMA = `
create role anon; create role authenticated;
create table rc_feed_events (id bigint generated always as identity primary key, agent_no text not null, event_type text not null,
  payload jsonb not null default '{}', dedup_key text not null unique, created_at timestamptz not null default now());
create table rc_xp_ledger (agent_no text, amount int, source text, dedup_key text unique, meta jsonb, created_at timestamptz default now());
create table rc_badges (agent_no text, badge_id text, artwork_id text, primary key (agent_no, badge_id));
create table rc_goals (id text primary key, label text);
create table rc_reconnect_missions (id uuid primary key, district_id text, goal_id text, required_agents int, status text, completed_at timestamptz);
create table rc_reconnect_participants (mission_id uuid, agent_no text, status text, joined_at timestamptz, primary key (mission_id, agent_no));
create table rc_player_districts (agent_no text, district_id text, status text, activated_at timestamptz, completed_at timestamptz);
create table rc_district_lapses (agent_no text, district_id text, lapsed_at timestamptz);
`

async function db() {
  const { PGlite } = await import(pathToFileURL(MOD).href)
  const pg = new PGlite()
  await pg.exec(SCHEMA)
  return pg
}
const rows = async (pg, q) => (await pg.query(q)).rows

test('a Community Tag star and Champion Pro each add one news row, nothing else', { skip: !MOD }, async () => {
  const pg = await db()
  await pg.exec(sql)
  await pg.exec(`insert into rc_xp_ledger values ('A1', 10, 'community_tag', 'ctag:A1:connector:3', '{"tag":"connector","stars":3}')`)
  await pg.exec(`insert into rc_xp_ledger values ('A1', 5, 'streams', 'streams:A1:x', '{}')`)
  await pg.exec(`insert into rc_badges values ('A2', 'achievement_card_champion_pro:20', null), ('A2', 'achievement_card_champion:2026-12-16', null)`)
  const r = await rows(pg, `select agent_no, event_type, payload from rc_feed_events order by id`)
  assert.deepEqual(r.map((x) => x.event_type), ['ctag_star', 'war_champion'])
  assert.deepEqual(r[0].payload, { tag: 'connector', stars: 3 })
  assert.deepEqual(r[1].payload, { wins: 20 })
  await pg.close()
})

test('old ReConnect rows merge only when the whole team is certain', { skip: !MOD }, async () => {
  const pg = await db()
  await pg.exec(`
    insert into rc_goals values ('g1', 'Stay Alive: 350 Together');
    -- m1: 3 joined, all still on the district, plus an invite never accepted
    insert into rc_reconnect_missions values ('00000000-0000-0000-0000-000000000001', 'd1', 'g1', 3, 'complete', '2026-12-01 12:00+00');
    insert into rc_reconnect_participants values
      ('00000000-0000-0000-0000-000000000001', 'A1', 'joined', '2026-11-28 10:00+00'),
      ('00000000-0000-0000-0000-000000000001', 'A2', 'joined', '2026-11-28 11:00+00'),
      ('00000000-0000-0000-0000-000000000001', 'A3', 'joined', '2026-11-29 09:00+00'),
      ('00000000-0000-0000-0000-000000000001', 'X9', 'invited', '2026-11-28 09:00+00');
    insert into rc_player_districts values
      ('A1', 'd1', 'restored', '2026-11-27 00:00+00', '2026-12-01 13:00+00'),
      ('A2', 'd1', 'restored', '2026-11-27 00:00+00', '2026-12-01 14:00+00'),
      ('A3', 'h1', 'restored', '2026-11-26 00:00+00', '2026-11-30 00:00+00');
    -- m2: one member lapsed before completion: not certain, left alone
    insert into rc_reconnect_missions values ('00000000-0000-0000-0000-000000000002', 'd2', 'g1', 2, 'complete', '2026-12-02 12:00+00');
    insert into rc_reconnect_participants values
      ('00000000-0000-0000-0000-000000000002', 'B1', 'joined', '2026-11-28 10:00+00'),
      ('00000000-0000-0000-0000-000000000002', 'B2', 'joined', '2026-11-28 10:00+00');
    insert into rc_player_districts values ('B1', 'd2', 'restored', '2026-11-27 00:00+00', '2026-12-02 13:00+00');
    insert into rc_district_lapses values ('B2', 'd2', '2026-11-30 00:00+00');
    insert into rc_feed_events (agent_no, event_type, payload, dedup_key, created_at) values
      ('A1', 'reconnect_completed', '{"partnerCodename":"X9"}', 'feed:reconnect:A1:d1', '2026-12-01 13:00+00'),
      ('A2', 'reconnect_completed', '{"partnerCodename":"Mochi"}', 'feed:reconnect:A2:d1', '2026-12-01 14:00+00'),
      ('B1', 'reconnect_completed', '{"partnerCodename":"B2name"}', 'feed:reconnect:B1:d2', '2026-12-02 13:00+00');
  `)
  await pg.exec(sql)
  await pg.exec(sql) // re-running changes nothing
  const team = await rows(pg, `select agent_no, payload, created_at from rc_feed_events where event_type = 'reconnect_team'`)
  assert.equal(team.length, 1)
  assert.deepEqual(team[0].payload.team, ['A1', 'A2', 'A3'], 'joined members only, in join order; the open invite is not on the team')
  assert.equal(team[0].payload.quest, 'Stay Alive: 350 Together')
  assert.equal(new Date(team[0].created_at).toISOString(), '2026-12-01T13:00:00.000Z')
  const old = await rows(pg, `select agent_no, payload from rc_feed_events where event_type = 'reconnect_completed' order by agent_no`)
  assert.equal(old.length, 3, 'old rows are kept (Dear Diary reads them)')
  assert.ok(old.find((r) => r.agent_no === 'A1').payload.mergedInto)
  assert.ok(old.find((r) => r.agent_no === 'A2').payload.mergedInto)
  assert.equal(old.find((r) => r.agent_no === 'B1').payload.mergedInto, undefined, 'uncertain team left as recorded')
  await pg.close()
})

test('a bulk backfill of stars or Champion Pro badges adds at most 6 news rows an hour; the stars and badges are all kept', { skip: !MOD }, async () => {
  const pg = await db()
  await pg.exec(sql)
  await pg.exec(`insert into rc_xp_ledger (agent_no, amount, source, dedup_key, meta)
    select 'B' || g, 10, 'community_tag', 'ctag:B' || g || ':connector:1', '{"tag":"connector","stars":1}' from generate_series(1, 40) g`)
  await pg.exec(`insert into rc_badges select 'C' || g, 'achievement_card_champion_pro:10', null from generate_series(1, 25) g`)
  const n = await rows(pg, `select event_type, count(*)::int as n from rc_feed_events group by 1 order by 1`)
  assert.deepEqual(n, [{ event_type: 'ctag_star', n: 6 }, { event_type: 'war_champion', n: 6 }])
  assert.equal((await rows(pg, `select count(*)::int as n from rc_xp_ledger`))[0].n, 40)
  assert.equal((await rows(pg, `select count(*)::int as n from rc_badges`))[0].n, 25)
  await pg.close()
})
