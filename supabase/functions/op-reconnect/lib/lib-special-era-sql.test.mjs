// rc_claim_lib_special_day against a real Postgres (PGlite). Skips without
// PGLITE_MODULE, like the other *-sql tests.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const modulePath = process.env.PGLITE_MODULE
const sql = readFileSync(new URL('../../../migrations/20261204090000_rc_jin_birthday_lib_special.sql', import.meta.url), 'utf8')

test('one Love Is Blind reward per agent per KST day, full 48h charge never lowered', { skip: !modulePath }, async () => {
  const { PGlite } = await import(pathToFileURL(modulePath).href)
  const db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table rc_players (agent_no text primary key);
    create table rc_badge_catalog (id text primary key, section text, rarity text, name text, unlock_hint text, sort_order int, active boolean);
    create table rc_agent_lit_eras (agent_no text references rc_players on delete cascade, era_id text not null, week_key text not null,
      lit_at timestamptz not null default now(), used_at timestamptz, primary key (agent_no, era_id, week_key));
    create table rc_xp_ledger (id bigserial, agent_no text, amount int, source text, kind text default 'earn', dedup_key text unique, meta jsonb);
    create table rc_agent_charge (agent_no text primary key, charged_until timestamptz, auto_feed boolean default false,
      blackout_started_at timestamptz, soft_reset_at timestamptz, full_reset_at timestamptz, last_fed_at timestamptz, updated_at timestamptz);
    create table rc_feed_events (agent_no text, event_type text, payload jsonb, dedup_key text unique);
    insert into rc_players values ('A1'), ('A2'), ('A3');
    insert into rc_agent_charge (agent_no, charged_until) values ('A2', now() + interval '60 hours'), ('A3', now() + interval '3 hours');
  `)
  await db.exec(sql)
  const today = (await db.query(`select ((now() at time zone 'Asia/Seoul')::date)::text d`)).rows[0].d
  const claim = async (agent, day = today, start = today, end = today) =>
    (await db.query('select rc_claim_lib_special_day($1, $2::date, $3::date, $4::date, 20, 48) ok', [agent, day, start, end])).rows[0].ok

  assert.equal(await claim('A1'), true, 'first claim today pays')
  assert.equal(await claim('A1'), false, 'second claim the same day pays nothing (mode switch, second device, repoll)')
  assert.equal(await claim('A2'), true)
  assert.equal(await claim('A3'), true)
  assert.equal(await claim('NOPE'), false, 'unknown agent')
  assert.equal(await claim('A1', '2020-01-01', '2020-01-01', '2099-01-01'), false, 'only today\'s KST date')
  assert.equal(await claim('A2', today, '2020-01-01', '2020-01-02'), false, 'only inside the event window')

  const xp = (await db.query(`select agent_no, sum(amount)::int xp, count(*)::int n from rc_xp_ledger group by 1 order by 1`)).rows
  assert.deepEqual(xp, [{ agent_no: 'A1', xp: 20, n: 1 }, { agent_no: 'A2', xp: 20, n: 1 }, { agent_no: 'A3', xp: 20, n: 1 }])
  const hours = Object.fromEntries((await db.query(
    `select agent_no, round(extract(epoch from charged_until - now()) / 3600)::int h from rc_agent_charge`)).rows.map((r) => [r.agent_no, r.h]))
  assert.equal(hours.A1, 48, 'never-fed agent gets a fresh 48h charge')
  assert.equal(hours.A2, 60, 'already above full: never lowered')
  assert.equal(hours.A3, 48, 'topped up to full, not +48 on top')
  const claims = (await db.query(`select count(*)::int n from rc_agent_lit_eras where era_id = 'lib-special'`)).rows[0].n
  assert.equal(claims, 3)
  const feed = (await db.query(`select count(*)::int n from rc_feed_events`)).rows[0].n
  assert.equal(feed, 3)
  const badge = (await db.query(`select name, active from rc_badge_catalog where id = 'event_jin_birthday_2026'`)).rows[0]
  assert.deepEqual(badge, { name: 'Jin Birthday Badge', active: true })
})
