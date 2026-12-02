// IS LOVE BLIND? Closer to You migration (20261202230000) against real
// Postgres (PGlite).
//   PGLITE_MODULE=/path/to/node_modules/@electric-sql/pglite/dist/index.js node --test <this file>
// Without PGLITE_MODULE the suite is skipped (and says so).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const mig = (f) => readFileSync(new URL(`../../../migrations/${f}`, import.meta.url), 'utf8')
const BASE = ['20261126120000_rc_love_is_blind.sql', '20261126130000_rc_love_is_blind_live.sql', '20261126180000_rc_love_is_blind_socials.sql', '20261129120000_rc_love_is_blind_referral.sql', '20261202150000_rc_love_is_blind_team.sql'].map(mig)
const CLOSER = mig('20261202230000_rc_love_is_blind_closer.sql')
const modulePath = process.env.PGLITE_MODULE
const skip = modulePath ? false : 'set PGLITE_MODULE to run the SQL suite'

test('Closer to You: new tally columns, hub returns them, grants kept, cron starts at 05:30 IST', { skip }, async () => {
  const { PGlite } = await import(pathToFileURL(modulePath).href)
  const db = new PGlite()
  await db.exec('create role anon; create role authenticated; create role service_role;')
  await db.exec(`create table public.rc_agents (agent_no text primary key, lb_username text, stream_source_preference text,
      statsfm_username text, musicat_public_id text, scrobble_pin text, email text, handle text, x_handle text);
    create table public.rc_scrobbles (agent_no text, listened_at bigint, track_name text);
    insert into rc_agents (agent_no) values ('L1'), ('L2'), ('P1');`)
  for (const sql of BASE) await db.exec(sql)
  await db.exec(`insert into rc_lib_members (agent_no, team, chosen_at) values ('L1', 'love', now()), ('L2', 'love', now()), ('P1', 'people', now());
    insert into rc_lib_tally (agent_no, team, lib, rapline, lib_counted, rap_counted, points) values ('L1', 'love', 12, 3, 10, 3, 31);`)
  await db.exec(CLOSER)
  await db.exec(CLOSER) // re-runnable
  const old = (await db.query(`select closer, closer_points, points from rc_lib_tally where agent_no = 'L1'`)).rows[0]
  assert.deepEqual(old, { closer: 0, closer_points: 0, points: 31 }, 'existing rows: zeros, event points untouched')
  await db.exec(`update rc_lib_tally set closer = 7, closer_points = 7 where agent_no = 'L1';
    insert into rc_lib_tally (agent_no, team, closer, closer_points) values ('P1', 'love', 4, 4);`)
  const rows = Object.fromEntries((await db.query(`select * from rc_lib_team_hub('love')`)).rows.map((r) => [r.agent_no, r]))
  assert.deepEqual([rows.L1.closer, rows.L1.closer_points, rows.L1.stream_points, rows.L1.lib_counted], [7, 7, 31, 10])
  assert.deepEqual([rows.L2.closer, rows.L2.closer_points], [0, 0])
  // A row counted under another side doesn't join (same rule as before).
  assert.deepEqual((await db.query(`select closer from rc_lib_team_hub('people')`)).rows, [{ closer: 0 }])
  for (const role of ['anon', 'authenticated']) {
    assert.equal((await db.query(`select has_function_privilege($1, 'public.rc_lib_team_hub(text)', 'execute') ok`, [role])).rows[0].ok, false, `${role}: no hub`)
    assert.equal((await db.query(`select has_function_privilege($1, 'public.rc_invoke_lib_tally()', 'execute') ok`, [role])).rows[0].ok, false, `${role}: no invoker`)
  }
  assert.equal((await db.query(`select has_function_privilege('service_role', 'public.rc_lib_team_hub(text)', 'execute') ok`)).rows[0].ok, true)
  const def = (await db.query(`select pg_get_functiondef('public.rc_invoke_lib_tally()'::regprocedure) d`)).rows[0].d
  assert.match(def, /v_start := least\(v_start, timestamptz '2026-12-03 00:00:00\+00'\);/)
  assert.match(def, /interval '48 hours'/)
})
