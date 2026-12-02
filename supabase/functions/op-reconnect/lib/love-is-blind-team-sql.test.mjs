// IS LOVE BLIND? Team Hub tables and functions, against real Postgres (PGlite).
//   PGLITE_MODULE=/path/to/node_modules/@electric-sql/pglite/dist/index.js node --test <this file>
// Without PGLITE_MODULE the suite is skipped (and says so).
//
// The point of this file: one side can never read, quote, react to, report
// or count the other side's team chat, whatever ids a request carries.

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const mig = (f) => readFileSync(new URL(`../../../migrations/${f}`, import.meta.url), 'utf8')
const BASE = ['20261126120000_rc_love_is_blind.sql', '20261126130000_rc_love_is_blind_live.sql', '20261126180000_rc_love_is_blind_socials.sql', '20261129120000_rc_love_is_blind_referral.sql'].map(mig)
const TEAM = mig('20261202150000_rc_love_is_blind_team.sql')
const modulePath = process.env.PGLITE_MODULE
const skip = modulePath ? false : 'set PGLITE_MODULE to run the SQL suite'

async function setup() {
  const { PGlite } = await import(pathToFileURL(modulePath).href)
  const db = new PGlite()
  await db.exec('create role anon; create role authenticated; create role service_role;')
  await db.exec(`create table public.rc_agents (agent_no text primary key, lb_username text, stream_source_preference text,
      statsfm_username text, musicat_public_id text, scrobble_pin text, email text, handle text, x_handle text);
    create table public.rc_scrobbles (agent_no text, listened_at bigint, track_name text);
    insert into rc_agents (agent_no) values ('L1'), ('L2'), ('L3'), ('L4'), ('P1'), ('P2'), ('N1');`)
  for (const sql of BASE) await db.exec(sql)
  await db.exec(TEAM)
  await db.exec(TEAM) // re-runnable
  await db.exec(`insert into rc_lib_members (agent_no, team, chosen_at) values
      ('L1', 'love', now()), ('L2', 'love', now()), ('L3', 'love', now()), ('L4', 'love', now()),
      ('P1', 'people', now()), ('P2', 'people', now());
    insert into rc_lib_members (agent_no) values ('N1');`)
  return db
}
const one = async (db, sql, args = []) => (await db.query(sql, args)).rows[0]
const OPEN = "now() + interval '1 hour'"
const send = async (db, agent, body, { reply = null, closes = OPEN } = {}) => {
  // Each send is a fresh moment for slow mode: age the sender's earlier lines.
  await db.query(`update rc_lib_team_messages set created_at = created_at - interval '10 minutes' where agent_no = $1`, [agent])
  return (await one(db, `select rc_lib_team_send($1, $2, $3, ${closes}) as r`, [agent, body, reply])).r
}
const react = async (db, agent, id, emoji = '🔥', closes = OPEN) => (await one(db, `select rc_lib_team_react($1, $2, $3, ${closes}) as r`, [agent, id, emoji])).r
const report = async (db, agent, id, reason = 'spam') => (await one(db, 'select rc_lib_team_report($1, $2, $3) as r', [agent, id, reason])).r

test('send: the side comes from the member row; no side, closed, paused or muted can’t post', { skip }, async () => {
  const db = await setup()
  assert.equal((await send(db, 'N1', 'No side yet')).error, 'team_required')
  assert.equal((await send(db, 'ZZ', 'Not even a member')).error, 'team_required')
  assert.equal((await send(db, 'L1', 'After the end', { closes: "now() - interval '1 second'" })).error, 'room_closed')
  const ok = await send(db, 'L1', 'Love side, streaming now')
  assert.equal(ok.ok, true)
  assert.equal((await one(db, 'select team from rc_lib_team_messages where id = $1', [ok.id])).team, 'love')
  await db.exec('update rc_lib_room set team_paused = true')
  assert.equal((await send(db, 'L2', 'Paused room')).error, 'room_paused')
  await db.exec('update rc_lib_room set team_paused = false, paused = true')
  assert.equal((await send(db, 'L2', 'The debate pause does not silence team rooms')).ok, true)
  await db.exec(`update rc_lib_members set chat_muted_until = now() + interval '1 hour' where agent_no = 'L3'`)
  assert.equal((await send(db, 'L3', 'Muted for the event')).error, 'muted')
})

test('send: slow mode, the per-minute limit and repeats', { skip }, async () => {
  const db = await setup()
  assert.equal((await one(db, `select rc_lib_team_send('P1', 'first', null, ${OPEN}) as r`)).r.ok, true)
  const slow = (await one(db, `select rc_lib_team_send('P1', 'second straight away', null, ${OPEN}) as r`)).r
  assert.equal(slow.error, 'slow_down'); assert.ok(slow.wait >= 1)
  await db.exec(`update rc_lib_team_messages set created_at = now() - interval '10 seconds'`)
  assert.equal((await one(db, `select rc_lib_team_send('P1', ' FIRST ', null, ${OPEN}) as r`)).r.error, 'repeat')
  for (let i = 0; i < 7; i++) await db.query(`insert into rc_lib_team_messages (team, agent_no, body, created_at) values ('people', 'P1', $1, now() - interval '20 seconds')`, [`m${i}`])
  assert.equal((await one(db, `select rc_lib_team_send('P1', 'one more this minute', null, ${OPEN}) as r`)).r.error, 'slow_down')
})

test('replies: only to a visible message of your own side', { skip }, async () => {
  const db = await setup()
  const love = await send(db, 'L1', 'Love only')
  const people = await send(db, 'P1', 'People only')
  const own = await send(db, 'P2', 'Replying to my own side', { reply: people.id })
  const cross = await send(db, 'P2', 'Trying to quote the other side', { reply: love.id })
  const ghost = await send(db, 'P2', 'Reply to nothing', { reply: 999999 })
  const rows = (await db.query('select id, reply_to from rc_lib_team_messages where id = any($1) order by id', [[own.id, cross.id, ghost.id]])).rows
  assert.deepEqual(rows.map((r) => r.reply_to == null ? null : Number(r.reply_to)), [people.id, null, null])
  await db.query(`update rc_lib_team_messages set status = 'removed' where id = $1`, [people.id])
  const toRemoved = await send(db, 'P2', 'Reply to a removed one', { reply: people.id })
  assert.equal((await one(db, 'select reply_to from rc_lib_team_messages where id = $1', [toRemoved.id])).reply_to, null)
})

test('reactions: own side only, toggle, closed or paused room refuses', { skip }, async () => {
  const db = await setup()
  const love = await send(db, 'L1', 'React to me')
  assert.equal((await react(db, 'P1', love.id)).error, 'not_found', 'the other side can’t react')
  assert.equal((await react(db, 'N1', love.id)).error, 'team_required')
  assert.deepEqual(await react(db, 'L2', love.id), { ok: true, on: true })
  assert.deepEqual(await react(db, 'L2', love.id), { ok: true, on: false })
  assert.equal((await react(db, 'L2', love.id, '🔥', "now() - interval '1 second'")).error, 'room_closed')
  await db.exec('update rc_lib_room set team_paused = true')
  assert.equal((await react(db, 'L2', love.id)).error, 'room_closed')
  assert.equal((await one(db, 'select count(*)::int n from rc_lib_team_reactions')).n, 0)
})

test('reports: the other side can’t report (or hide) your messages; 3 teammates hide it', { skip }, async () => {
  const db = await setup()
  const msg = await send(db, 'L1', 'Something to report')
  assert.equal((await report(db, 'P1', msg.id)).error, 'not_found')
  assert.equal((await report(db, 'P2', msg.id)).error, 'not_found')
  assert.equal((await one(db, 'select count(*)::int n from rc_lib_team_reports')).n, 0)
  assert.equal((await report(db, 'L1', msg.id)).error, 'own_message')
  assert.equal((await report(db, 'L2', msg.id)).hidden, false)
  assert.equal((await report(db, 'L2', msg.id)).hidden, false, 'one report per teammate')
  assert.equal((await report(db, 'L3', msg.id)).hidden, false)
  assert.equal((await report(db, 'L4', msg.id)).hidden, true)
  assert.equal((await one(db, 'select status from rc_lib_team_messages where id = $1', [msg.id])).status, 'auto_hidden')
})

test('read marker: per member, own side only, never past the side’s newest message', { skip }, async () => {
  const db = await setup()
  const a = await send(db, 'L1', 'one')
  const b = await send(db, 'L2', 'two')
  const p = await send(db, 'P1', 'people line (higher id)')
  // Sending marks your own message read.
  assert.equal(Number((await one(db, `select team_read_id from rc_lib_members where agent_no = 'L2'`)).team_read_id), b.id)
  // Asking to mark the other side's (higher) id read clamps to Love's newest.
  assert.equal(Number((await one(db, 'select rc_lib_team_read($1, $2) as r', ['L3', p.id])).r), b.id)
  assert.equal(Number((await one(db, 'select rc_lib_team_read($1, $2) as r', ['L3', a.id])).r), b.id, 'never goes backwards')
  assert.equal(Number((await one(db, 'select rc_lib_team_read($1, $2) as r', ['N1', b.id])).r), 0)
  // Unread for L4 = Love messages after its marker, not its own: 2.
  const n = await one(db, `select count(*)::int n from rc_lib_team_messages where team = 'love' and status = 'visible' and id > 0 and agent_no <> 'L4'`)
  assert.equal(n.n, 2)
})

test('hub summary: one side only, with saved / recording / tally / invites / CHOEAEDOL', { skip }, async () => {
  const db = await setup()
  const now = Math.floor(Date.now() / 1000)
  await db.exec(`update rc_agents set lb_username = 'lbuser' where agent_no = 'L1';
    update rc_agents set stream_source_preference = 'direct', lb_username = 'ignored' where agent_no = 'L2';
    update rc_agents set stream_source_preference = 'statsfm', statsfm_username = 'sfm' where agent_no = 'L3';
    update rc_agents set stream_source_preference = 'direct', scrobble_pin = '1234' where agent_no = 'P1';
    update rc_lib_members set choeaedol = 'x', choeaedol_first_at = now() where agent_no = 'L1';
    insert into rc_lib_tally (agent_no, team, lib, rapline, lib_counted, rap_counted, points) values ('L1', 'love', 12, 3, 10, 3, 31);
    insert into rc_lib_invites (invitee, inviter, code, status, points) values ('N1', 'L1', 'K7MQ4P', 'qualified', 1), ('L4', 'L1', 'K7MQ4P', 'rejected', 0), ('P2', 'L1', 'K7MQ4P', 'pending', 0);`)
  await db.query('insert into rc_scrobbles values ($1, $2, $3), ($1, $4, $3)', ['L1', now - 60, 'Love Is Blind?', now - 99999])
  const rows = (await db.query(`select * from rc_lib_team_hub('love') order by agent_no`)).rows
  assert.deepEqual(rows.map((r) => r.agent_no), ['L1', 'L2', 'L3', 'L4'], 'Love members only')
  const by = Object.fromEntries(rows.map((r) => [r.agent_no, r]))
  assert.deepEqual([by.L1.source_saved, by.L2.source_saved, by.L3.source_saved, by.L4.source_saved], [true, false, true, false])
  assert.equal(Number(by.L1.last_play), now - 60)
  assert.equal(by.L2.last_play, null)
  assert.deepEqual([by.L1.gda, by.L2.gda], [true, false])
  assert.deepEqual([by.L1.lib_counted, by.L1.rap_counted, by.L1.stream_points, by.L1.invited, by.L1.qualified], [10, 3, 31, 2, 1])
  assert.equal(Object.keys(by.L1).some((k) => /pin|user|email|handle/.test(k)), false, 'no private fields')
  assert.equal((await db.query(`select * from rc_lib_team_hub('people')`)).rows.length, 2)
  assert.equal((await db.query(`select * from rc_lib_team_hub('nobody')`)).rows.length, 0)
  assert.equal((await one(db, `select source_saved from rc_lib_team_hub('people') where agent_no = 'P1'`)).source_saved, true)
})

test('anon and authenticated get nothing on the new tables and functions', { skip }, async () => {
  const db = await setup()
  for (const role of ['anon', 'authenticated']) {
    const t = (await db.query(`select table_name from information_schema.role_table_grants where grantee = $1 and table_name like 'rc_lib_team_%'`, [role])).rows
    assert.deepEqual(t, [], `${role}: no table grants`)
    const f = (await db.query(`select p.proname from pg_proc p where p.proname like 'rc_lib_team_%' and has_function_privilege($1, p.oid, 'execute')`, [role])).rows
    assert.deepEqual(f, [], `${role}: no function grants`)
  }
  const rls = (await db.query(`select relname, relrowsecurity from pg_class where relname like 'rc_lib_team_%' and relkind = 'r'`)).rows
  assert.ok(rls.length === 3 && rls.every((r) => r.relrowsecurity))
  const room = await one(db, 'select team_topics, team_pins, team_paused from rc_lib_room where id = 1')
  assert.ok(room.team_topics.love && room.team_topics.people && room.team_topics.love !== room.team_topics.people)
})
