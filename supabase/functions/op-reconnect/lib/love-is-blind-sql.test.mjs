// LOVE IS BLIND? tables, against real Postgres (PGlite).
//   PGLITE_MODULE=/path/to/node_modules/@electric-sql/pglite/dist/index.js node --test <this file>
// Without PGLITE_MODULE the suite is skipped (and says so).

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const MIGRATION = readFileSync(new URL('../../../migrations/20261126120000_rc_love_is_blind.sql', import.meta.url), 'utf8')
const modulePath = process.env.PGLITE_MODULE
const skip = modulePath ? false : 'set PGLITE_MODULE to run the SQL suite'

async function setup() {
  const { PGlite } = await import(pathToFileURL(modulePath).href)
  const db = new PGlite()
  await db.exec('create role anon; create role authenticated; create role service_role;')
  await db.exec(`create table public.rc_agents (agent_no text primary key);
    insert into rc_agents values ('AGENT1'), ('AGENT2'), ('AGENT3');`)
  await db.exec(MIGRATION)
  await db.exec(MIGRATION) // re-runnable
  return db
}
const fails = async (db, sql, re) => {
  await assert.rejects(db.exec(sql), re)
}

test('a chosen team can never change', { skip }, async () => {
  const db = await setup()
  await db.exec(`insert into rc_lib_members (agent_no) values ('AGENT1')`)
  await db.exec(`update rc_lib_members set team = 'love', chosen_at = now() where agent_no = 'AGENT1' and team is null`)
  await fails(db, `update rc_lib_members set team = 'people' where agent_no = 'AGENT1'`, /team_locked/)
  await fails(db, `update rc_lib_members set team = null, chosen_at = null where agent_no = 'AGENT1'`, /team_locked/)
  await fails(db, `update rc_lib_members set chosen_at = now() + interval '1 day' where agent_no = 'AGENT1'`, /team_locked/)
  // Other columns still change (CHOEAEDOL, invite code).
  await db.exec(`update rc_lib_members set choeaedol = 'moon', choeaedol_public = true, invite_code = 'K7MQ4P' where agent_no = 'AGENT1'`)
  const r = (await db.query(`select team, choeaedol from rc_lib_members where agent_no = 'AGENT1'`)).rows[0]
  assert.deepEqual(r, { team: 'love', choeaedol: 'moon' })
})

test('only the two sides, and a side needs its time', { skip }, async () => {
  const db = await setup()
  await fails(db, `insert into rc_lib_members (agent_no, team, chosen_at) values ('AGENT1', 'both', now())`, /check/)
  await fails(db, `insert into rc_lib_members (agent_no, team) values ('AGENT1', 'love')`, /rc_lib_members_team_time/)
  await fails(db, `insert into rc_lib_members (agent_no, choeaedol_public) values ('AGENT1', true)`, /rc_lib_members_public_needs_name/)
  await fails(db, `insert into rc_lib_members (agent_no, invite_code) values ('AGENT1', 'ab0')`, /check/)
})

test('one attribution per new agent, never to self, unique codes', { skip }, async () => {
  const db = await setup()
  await db.exec(`insert into rc_lib_members (agent_no, invite_code) values ('AGENT1', 'K7MQ4P')`)
  await fails(db, `insert into rc_lib_members (agent_no, invite_code) values ('AGENT2', 'K7MQ4P')`, /unique|duplicate/)
  await db.exec(`insert into rc_lib_invites (invitee, inviter, code) values ('AGENT2', 'AGENT1', 'K7MQ4P')`)
  await fails(db, `insert into rc_lib_invites (invitee, inviter, code) values ('AGENT2', 'AGENT3', 'X')`, /duplicate|unique/)
  await fails(db, `insert into rc_lib_invites (invitee, inviter, code) values ('AGENT3', 'AGENT3', 'X')`, /rc_lib_invites_not_self/)
  await fails(db, `update rc_lib_invites set points = 5 where invitee = 'AGENT2'`, /rc_lib_invites_points_only_qualified/)
  await db.exec(`update rc_lib_invites set status = 'qualified', points = 5 where invitee = 'AGENT2'`)
})

test('anon and authenticated get nothing', { skip }, async () => {
  const db = await setup()
  for (const role of ['anon', 'authenticated']) {
    const grants = (await db.query(`select table_name, privilege_type from information_schema.role_table_grants
      where grantee = $1 and table_name like 'rc_lib_%'`, [role])).rows
    assert.deepEqual(grants, [], `${role} has no grants`)
  }
  const rls = (await db.query(`select relname, relrowsecurity from pg_class where relname like 'rc_lib_%' and relkind = 'r' order by relname`)).rows
  assert.ok(rls.length === 4 && rls.every((r) => r.relrowsecurity))
})

test('deleting an agent takes their event rows with it', { skip }, async () => {
  const db = await setup()
  await db.exec(`insert into rc_lib_members (agent_no, choeaedol, choeaedol_public) values ('AGENT1', 'a', true), ('AGENT2', 'b', true)`)
  const key = (await db.query(`select member_key from rc_lib_members where agent_no = 'AGENT1'`)).rows[0].member_key
  await db.query(`insert into rc_lib_friend_marks (agent_no, target_key) values ('AGENT2', $1)`, [key])
  await db.exec(`delete from rc_agents where agent_no = 'AGENT1'`)
  assert.equal((await db.query('select count(*)::int n from rc_lib_friend_marks')).rows[0].n, 0)
})

// ── Phase 2: the debate room ───────────────────────────────────────────
const LIVE = readFileSync(new URL('../../../migrations/20261126130000_rc_love_is_blind_live.sql', import.meta.url), 'utf8')

async function room() {
  const db = await setup()
  await db.exec(LIVE)
  await db.exec(LIVE) // re-runnable
  await db.exec(`insert into rc_agents values ('AGENT4'), ('AGENT5');
    insert into rc_lib_members (agent_no, team, chosen_at) values
      ('AGENT1', 'love', now()), ('AGENT2', 'people', now()), ('AGENT3', 'people', now()), ('AGENT4', 'love', now());
    insert into rc_lib_members (agent_no) values ('AGENT5');`)
  return db
}
const send = async (db, agent, body, { round = 1, reply = null, q = true, key = null, opens = "now() - interval '1 minute'", closes = "now() + interval '10 minutes'" } = {}) =>
  (await db.query(`select rc_lib_chat_send($1, $2::smallint, $3, $4, $5, $6, ${opens}, ${closes}) as r`, [agent, round, body, reply, q, key ?? body.toLowerCase().replace(/[^a-z]/g, '')])).rows[0].r

test('chat: only agents on a side, only while the round is open', { skip }, async () => {
  const db = await room()
  assert.equal((await send(db, 'AGENT5', 'No side yet but talking')).error, 'team_required')
  assert.equal((await send(db, 'AGENT1', 'Too early for this round', { opens: "now() + interval '1 minute'" })).error, 'room_closed')
  assert.equal((await send(db, 'AGENT1', 'Too late for this round', { closes: "now() - interval '1 second'" })).error, 'room_closed')
  const ok = await send(db, 'AGENT1', 'Love is blind, everyone knows it')
  assert.equal(ok.ok, true); assert.equal(ok.qualifies, true)
  const team = (await db.query('select team from rc_lib_messages where id = $1', [ok.id])).rows[0].team
  assert.equal(team, 'love', 'the side comes from the member row, not the request')
})

test('chat: slow mode, repeats, and the per-minute limit', { skip }, async () => {
  const db = await room()
  assert.equal((await send(db, 'AGENT2', 'First take on the question')).ok, true)
  const slow = await send(db, 'AGENT2', 'Second take straight away')
  assert.equal(slow.error, 'slow_down'); assert.ok(slow.wait >= 1)
  await db.exec(`update rc_lib_messages set created_at = now() - interval '10 seconds'`)
  assert.equal((await send(db, 'AGENT2', 'first take on the question ')).error, 'repeat')
  for (let i = 0; i < 7; i++) await db.query(`insert into rc_lib_messages (round, agent_no, team, body, created_at) values (1, 'AGENT2', 'people', $1, now() - interval '20 seconds')`, [`m${i}`])
  assert.equal((await send(db, 'AGENT2', 'One more in the same minute')).error, 'slow_down')
})

test('chat: a copied argument is sent but does not count; replies stay in the round', { skip }, async () => {
  const db = await room()
  const a = await send(db, 'AGENT1', 'Love is blind and that is final', { key: 'loveisblindandthatisfinal' })
  const b = await send(db, 'AGENT4', 'Love is blind and that is final!', { key: 'loveisblindandthatisfinal' })
  assert.equal(a.qualifies, true); assert.equal(b.ok, true); assert.equal(b.qualifies, false)
  const r = await send(db, 'AGENT2', 'Replying to the other side here', { reply: a.id })
  const other = await send(db, 'AGENT3', 'Reply pointing at another round', { round: 2, reply: a.id })
  const rows = (await db.query('select id, reply_to from rc_lib_messages where id in ($1, $2) order by id', [r.id, other.id])).rows
  assert.equal(Number(rows[0].reply_to), a.id); assert.equal(rows[1].reply_to, null)
})

test('chat: muted agents and a paused or closed room can’t post', { skip }, async () => {
  const db = await room()
  await db.exec(`update rc_lib_members set chat_muted_until = now() + interval '1 hour' where agent_no = 'AGENT1'`)
  assert.equal((await send(db, 'AGENT1', 'Am I muted right now?')).error, 'muted')
  await db.exec(`update rc_lib_room set paused = true`)
  assert.equal((await send(db, 'AGENT2', 'Is the room paused now?')).error, 'room_paused')
  await db.exec(`update rc_lib_room set paused = false, closed_rounds = '{1}'`)
  assert.equal((await send(db, 'AGENT2', 'Round one was closed early')).error, 'room_closed')
  assert.equal((await send(db, 'AGENT2', 'Round two still fine', { round: 2 })).ok, true)
})

test('reports: own message refused, duplicates ignored, hidden at three', { skip }, async () => {
  const db = await room()
  await db.exec(`insert into rc_agents values ('AGENT6'); insert into rc_lib_members (agent_no, team, chosen_at) values ('AGENT6', 'love', now())`)
  const m = await send(db, 'AGENT1', 'A message some will report')
  const rep = async (a) => (await db.query('select rc_lib_chat_report($1, $2, $3) as r', [a, m.id, 'harassment'])).rows[0].r
  assert.equal((await rep('AGENT1')).error, 'own_message')
  assert.equal((await rep('AGENT5')).error, 'team_required')
  assert.equal((await rep('AGENT2')).hidden, false)
  assert.equal((await rep('AGENT2')).hidden, false, 'same reporter twice counts once')
  assert.equal((await rep('AGENT3')).hidden, false)
  assert.equal((await rep('AGENT6')).hidden, true)
  assert.equal((await db.query('select status from rc_lib_messages where id = $1', [m.id])).rows[0].status, 'auto_hidden')
})

test('phase 2 tables: nothing for anon / authenticated', { skip }, async () => {
  const db = await room()
  const grants = (await db.query(`select table_name from information_schema.role_table_grants
    where grantee in ('anon', 'authenticated') and table_name like 'rc_lib_%'`)).rows
  assert.deepEqual(grants, [])
  const fns = (await db.query(`select p.proname from pg_proc p where p.proname like 'rc_lib_%'
    and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))`)).rows
  assert.deepEqual(fns, [], 'no event function callable by the browser key')
})

test('reactions: toggle on/off, only on visible messages of an open round, only agents on a side', { skip }, async () => {
  const db = await room()
  const m = await send(db, 'AGENT1', 'A message worth a skull emoji')
  const react = async (a, emoji = '💀', opens = "now() - interval '1 minute'", closes = "now() + interval '10 minutes'") =>
    (await db.query(`select rc_lib_chat_react($1, $2, $3, ${opens}, ${closes}) as r`, [a, m.id, emoji])).rows[0].r
  assert.equal((await react('AGENT2')).on, true)
  assert.equal((await react('AGENT2')).on, false, 'second tap removes it')
  assert.equal((await react('AGENT5')).error, 'team_required')
  assert.equal((await react('AGENT2', '💀', "now() - interval '20 minutes'", "now() - interval '1 minute'")).error, 'room_closed')
  await assert.rejects(db.query(`insert into rc_lib_reactions (message_id, agent_no, emoji) values ($1, 'AGENT2', '🍕')`, [m.id]), /check/)
  await db.query(`update rc_lib_messages set status = 'removed' where id = $1`, [m.id])
  assert.equal((await react('AGENT3')).error, 'not_found')
})

// ── Phase 3: results archive ───────────────────────────────────────────
const RESULTS = readFileSync(new URL('../../../migrations/20261126140000_rc_love_is_blind_results.sql', import.meta.url), 'utf8')

test('results: one live result at a time; withdrawn ones are kept; recap tied to it', { skip }, async () => {
  const db = await room()
  await db.exec(RESULTS)
  await db.exec(RESULTS) // re-runnable
  const ins = `insert into rc_lib_results (winner, scores, rounds, streaming) values ('love', '{}', '[]', '{}') returning id`
  const id1 = (await db.query(ins)).rows[0].id
  await assert.rejects(db.query(ins), /duplicate|unique/, 'a second live result is refused')
  await db.query(`update rc_lib_results set withdrawn_at = now() where id = $1`, [id1])
  const id2 = (await db.query(ins)).rows[0].id
  assert.ok(Number(id2) > Number(id1))
  await db.query(`insert into rc_lib_recap (result_id, agent_no, team, lib, argued) values ($1, 'AGENT1', 'love', 12, '{1,3}')`, [id2])
  await assert.rejects(db.query(`insert into rc_lib_results (winner, scores, rounds, streaming) values ('nobody', '{}', '[]', '{}')`), /check/)
  const grants = (await db.query(`select table_name from information_schema.role_table_grants where grantee in ('anon','authenticated') and table_name in ('rc_lib_results','rc_lib_recap')`)).rows
  assert.deepEqual(grants, [])
})

// ── Forbidden words ────────────────────────────────────────────────────
const WORDS = readFileSync(new URL('../../../migrations/20261126150000_rc_love_is_blind_words.sql', import.meta.url), 'utf8')

async function wordsDb() {
  const db = await room()
  await db.exec(RESULTS)
  await db.exec(WORDS)
  await db.exec(WORDS) // re-runnable
  return db
}
const pick = async (db, agent, word, { round = 1, from = "now() - interval '5 minutes'", until = "now() + interval '5 minutes'" } = {}) =>
  (await db.query(`select rc_lib_word_pick($1, $2::smallint, $3, ${from}, ${until}) as r`, [agent, round, word])).rows[0].r
const sendW = async (db, agent, body, splash, { round = 1 } = {}) =>
  (await db.query(`select rc_lib_chat_send($1, $2::smallint, $3, null, false, null, now() - interval '1 minute', now() + interval '10 minutes', $4) as r`, [agent, round, body, splash])).rows[0].r

test('words: one suggestion per agent per round, 3 changes, window, side, veto', { skip }, async () => {
  const db = await wordsDb()
  assert.equal((await pick(db, 'AGENT5', 'honestly')).error, 'team_required')
  assert.equal((await pick(db, 'AGENT1', 'honestly', { until: 'now()' })).error, 'picks_closed')
  assert.equal((await pick(db, 'AGENT1', 'honestly', { from: "now() + interval '1 minute'" })).error, 'picks_closed')
  assert.equal((await pick(db, 'AGENT1', 'honestly')).changesLeft, 3)
  assert.equal((await pick(db, 'AGENT1', 'honestly')).changesLeft, 3, 'same word again is free')
  for (const [w, left] of [['literally', 2], ['basically', 1], ['seriously', 0]]) assert.equal((await pick(db, 'AGENT1', w)).changesLeft, left)
  const no = await pick(db, 'AGENT1', 'clearly')
  assert.equal(no.error, 'no_changes_left'); assert.equal(no.word, 'seriously')
  assert.equal((await db.query(`select count(*)::int n from rc_lib_word_picks`)).rows[0].n, 1)
  await assert.rejects(db.exec(`insert into rc_lib_word_picks (round, agent_no, team, word) values (1, 'AGENT2', 'people', 'Two Words')`), /check/)
  await assert.rejects(db.exec(`insert into rc_lib_word_picks (round, agent_no, team, word) values (1, 'AGENT1', 'love', 'again')`), /duplicate|unique/)
  await pick(db, 'AGENT4', 'seriously')
  await pick(db, 'AGENT2', 'obviously')
  await pick(db, 'AGENT3', 'whatever')
  let t = (await db.query(`select team, word, votes from rc_lib_word_tally(1::smallint) order by team, word`)).rows
  assert.deepEqual(t, [{ team: 'love', word: 'seriously', votes: 2 }, { team: 'people', word: 'obviously', votes: 1 }, { team: 'people', word: 'whatever', votes: 1 }])
  await db.exec(`insert into rc_lib_word_vetoes (round, team, word) values (1, 'people', 'whatever')`)
  t = (await db.query(`select word from rc_lib_word_tally(1::smallint) where team = 'people'`)).rows
  assert.deepEqual(t, [{ word: 'obviously' }], 'vetoed word drops out')
  await db.exec(`insert into rc_agents values ('AGENT6'); insert into rc_lib_members (agent_no, team, chosen_at) values ('AGENT6', 'people', now())`)
  assert.equal((await pick(db, 'AGENT6', 'whatever')).error, 'word_vetoed')
})

test('splash: message kept, −1 at most 3 per agent per round, removed ones free the slot', { skip }, async () => {
  const db = await wordsDb()
  const age = () => db.exec(`update rc_lib_messages set created_at = created_at - interval '9 seconds'`)
  const res = []
  for (let i = 0; i < 5; i++) { res.push(await sendW(db, 'AGENT1', `honestly take number ${i}`, true)); await age() }
  assert.ok(res.every((r) => r.ok && r.splash), 'all sent, all splash')
  assert.deepEqual(res.map((r) => r.penalty), [true, true, true, false, false])
  assert.deepEqual(res.map((r) => r.penalties), [1, 2, 3, 3, 3])
  const plain = await sendW(db, 'AGENT1', 'no word in this one at all', false)
  assert.equal(plain.splash, false); assert.equal(plain.penalty, false)
  await age()
  assert.equal((await sendW(db, 'AGENT1', 'honestly in round two now', true, { round: 2 })).penalty, true, 'a new round, a new 3')
  await age()
  assert.equal((await sendW(db, 'AGENT4', 'honestly from a teammate', true)).penalty, true, 'own 3 per agent')
  const n = (await db.query(`select count(*)::int n from rc_lib_messages where round = 1 and status = 'visible'`)).rows[0].n
  assert.equal(n, 7, 'nothing hidden by a splash')
  await db.exec(`update rc_lib_messages set status = 'removed' where id = (select min(id) from rc_lib_messages where agent_no = 'AGENT1' and penalty)`)
  await age()
  assert.equal((await sendW(db, 'AGENT1', 'honestly once more after removal', true)).penalties, 3)
})

test('splash: a burst of simultaneous sends can never pass 3', { skip }, async () => {
  // PGlite runs one connection, so this checks the counting under the lock
  // in sequence; the real-PG staging test sends them in parallel.
  const db = await wordsDb()
  for (let i = 0; i < 6; i++) {
    await sendW(db, 'AGENT2', `obviously burst ${i}`, true)
    await db.exec(`update rc_lib_messages set created_at = created_at - interval '9 seconds'`)
  }
  assert.equal((await db.query(`select count(*)::int n from rc_lib_messages where agent_no = 'AGENT2' and penalty`)).rows[0].n, 3)
})

test('words tables + functions: nothing for anon / authenticated', { skip }, async () => {
  const db = await wordsDb()
  const grants = (await db.query(`select table_name from information_schema.role_table_grants
    where grantee in ('anon', 'authenticated') and table_name like 'rc_lib_word%'`)).rows
  assert.deepEqual(grants, [])
  const fns = (await db.query(`select p.proname, pg_get_function_identity_arguments(p.oid) a from pg_proc p where p.proname like 'rc_lib_%'
    and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))`)).rows
  assert.deepEqual(fns, [])
  const sends = (await db.query(`select count(*)::int n from pg_proc where proname = 'rc_lib_chat_send'`)).rows[0].n
  assert.equal(sends, 1, 'old 8-argument send replaced, no overload left')
})

// ── Auto-assignment + GDA Ready XP ─────────────────────────────────────
const ASSIGN = readFileSync(new URL('../../../migrations/20261126160000_rc_love_is_blind_assign.sql', import.meta.url), 'utf8')

async function assignDb() {
  const db = await setup()
  // rc_xp_ledger lives outside these migrations; the columns and unique
  // dedup_key the reward relies on.
  await db.exec(`create table if not exists public.rc_xp_ledger (id bigint generated always as identity primary key,
    agent_no text not null, amount integer not null, source text not null, dedup_key text unique, meta jsonb, earned_week date,
    created_at timestamptz not null default now())`)
  await db.exec(ASSIGN)
  await db.exec(ASSIGN) // re-runnable
  return db
}
const assign = async (db, a, grace = 0) => (await db.query(`select rc_lib_auto_assign($1, $2) as r`, [a, grace])).rows[0].r

test('auto-assign: only after the window, smaller side, locked, never without a window', { skip }, async () => {
  const db = await assignDb()
  await db.exec(`insert into rc_agents values ('A4'), ('A5'), ('A6');
    insert into rc_lib_members (agent_no, team, chosen_at) values ('AGENT1', 'love', now()), ('AGENT2', 'love', now()), ('AGENT3', 'people', now());
    insert into rc_lib_members (agent_no, attempt_deadline) values ('A4', now() + interval '5 seconds'), ('A5', now() - interval '1 second');
    insert into rc_lib_members (agent_no) values ('A6');`)
  assert.equal((await assign(db, 'A4')).error, 'not_yet')
  assert.equal((await assign(db, 'A6')).error, 'not_started', 'never opened a window')
  assert.equal((await assign(db, 'NOBODY')).error, 'not_started')
  const r = await assign(db, 'A5')
  assert.equal(r.team, 'people', '2 love vs 1 people → people')
  assert.equal(r.assignedBy, 'ht')
  const row = (await db.query(`select team, team_assigned_by, attempt_deadline from rc_lib_members where agent_no = 'A5'`)).rows[0]
  assert.deepEqual(row, { team: 'people', team_assigned_by: 'ht', attempt_deadline: null })
  assert.equal((await assign(db, 'A5')).already, true)
  await assert.rejects(db.exec(`update rc_lib_members set team = 'love' where agent_no = 'A5'`), /team_locked/)
  assert.equal((await db.query(`select count(*)::int n from rc_lib_audit where action = 'team_assigned'`)).rows[0].n, 1)
  assert.equal((await assign(db, 'A5', 60000)).already, true, 'grace never undoes a side')
})

test('auto-assign: many timeouts end up balanced (one at a time under the lock)', { skip }, async () => {
  const db = await assignDb()
  const ids = Array.from({ length: 9 }, (_, i) => `T${i}`)
  for (const a of ids) await db.query(`insert into rc_agents values ($1)`, [a])
  for (const a of ids) await db.query(`insert into rc_lib_members (agent_no, attempt_deadline) values ($1, now() - interval '1 second')`, [a])
  await db.exec(`insert into rc_lib_members (agent_no, team, chosen_at) values ('AGENT1', 'love', now())`)
  for (const a of ids) await assign(db, a)
  const c = Object.fromEntries((await db.query(`select team, count(*)::int n from rc_lib_members where team is not null group by team`)).rows.map((x) => [x.team, x.n]))
  assert.deepEqual(c, { love: 5, people: 5 })
})

test('GDA Ready XP: +1 once per agent, ever', { skip }, async () => {
  const db = await assignDb()
  const pay = async (a) => (await db.query(`select rc_lib_gda_xp($1) as r`, [a])).rows[0].r
  assert.equal(await pay('AGENT1'), true)
  assert.equal(await pay('AGENT1'), false)
  assert.equal(await pay('AGENT1'), false)
  assert.equal(await pay('AGENT2'), true)
  const rows = (await db.query(`select agent_no, amount, source, dedup_key from rc_xp_ledger order by agent_no`)).rows
  assert.deepEqual(rows, [
    { agent_no: 'AGENT1', amount: 1, source: 'gda_ready', dedup_key: 'gda-ready:AGENT1' },
    { agent_no: 'AGENT2', amount: 1, source: 'gda_ready', dedup_key: 'gda-ready:AGENT2' },
  ])
  const fns = (await db.query(`select p.proname from pg_proc p where p.proname in ('rc_lib_auto_assign', 'rc_lib_gda_xp')
    and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))`)).rows
  assert.deepEqual(fns, [], 'not callable from the browser key')
})

// ── Party feed ─────────────────────────────────────────────────────────
const PARTY = readFileSync(new URL('../../../migrations/20261126170000_rc_love_is_blind_party.sql', import.meta.url), 'utf8')

test('party feed: each moment once, only known kinds, nothing for the browser key', { skip }, async () => {
  const db = await setup()
  await db.exec(PARTY)
  await db.exec(PARTY) // re-runnable
  await db.exec(`insert into rc_lib_feed (kind, agent_no, dedup_key) values ('pass', 'AGENT1', 'pass:AGENT1')`)
  await assert.rejects(db.exec(`insert into rc_lib_feed (kind, agent_no, dedup_key) values ('pass', 'AGENT1', 'pass:AGENT1')`), /duplicate|unique/)
  await db.exec(`insert into rc_lib_feed (kind, agent_no, dedup_key) values ('pass', 'AGENT1', 'pass:AGENT1') on conflict (dedup_key) do nothing`)
  await assert.rejects(db.exec(`insert into rc_lib_feed (kind, dedup_key) values ('hype', 'x')`), /check/)
  assert.equal((await db.query('select count(*)::int n from rc_lib_feed')).rows[0].n, 1)
  const grants = (await db.query(`select table_name from information_schema.role_table_grants where grantee in ('anon','authenticated') and table_name = 'rc_lib_feed'`)).rows
  assert.deepEqual(grants, [])
  await db.exec(`delete from rc_agents where agent_no = 'AGENT1'`)
  assert.equal((await db.query('select count(*)::int n from rc_lib_feed')).rows[0].n, 0, 'a deleted agent takes their lines with them')
})

// ── Socials opt-in (Streaming Battle team lists) ───────────────────────
const SOCIALS = readFileSync(new URL('../../../migrations/20261126180000_rc_love_is_blind_socials.sql', import.meta.url), 'utf8')

test('socials opt-in: off for everyone, existing rows included; re-runnable', { skip }, async () => {
  const db = await setup()
  await db.exec(`insert into rc_lib_members (agent_no) values ('AGENT1')`)
  await db.exec(SOCIALS)
  await db.exec(SOCIALS)
  assert.equal((await db.query(`select socials_public from rc_lib_members where agent_no = 'AGENT1'`)).rows[0].socials_public, false, 'existing member stays private')
  await db.exec(`insert into rc_lib_members (agent_no) values ('AGENT2')`)
  assert.equal((await db.query(`select socials_public from rc_lib_members where agent_no = 'AGENT2'`)).rows[0].socials_public, false, 'new member starts private')
  await assert.rejects(db.query(`update rc_lib_members set socials_public = null where agent_no = 'AGENT2'`), /null/)
})

// ── ARMY Connect referral code ──────────────────────────────────────────
const REFERRAL = readFileSync(new URL('../../../migrations/20261129120000_rc_love_is_blind_referral.sql', import.meta.url), 'utf8')

test('referral code: private by default for everyone, format checked, sharing needs a code; re-runnable', { skip }, async () => {
  const db = await setup()
  await db.exec(`insert into rc_lib_members (agent_no) values ('AGENT1')`)
  await db.exec(REFERRAL)
  await db.exec(REFERRAL)
  const one = (await db.query(`select choeaedol_ref, choeaedol_ref_public from rc_lib_members where agent_no = 'AGENT1'`)).rows[0]
  assert.deepEqual([one.choeaedol_ref, one.choeaedol_ref_public], [null, false], 'existing member: no code, not shared')
  await db.exec(`update rc_lib_members set choeaedol_ref = 'ABC-123', choeaedol_ref_public = true where agent_no = 'AGENT1'`)
  await assert.rejects(db.query(`update rc_lib_members set choeaedol_ref = 'a b' where agent_no = 'AGENT1'`), /rc_lib_members_ref_format/)
  await assert.rejects(db.query(`update rc_lib_members set choeaedol_ref = null where agent_no = 'AGENT1'`), /rc_lib_members_ref_public_needs_code/)
  await db.exec(`update rc_lib_members set choeaedol_ref = null, choeaedol_ref_public = false where agent_no = 'AGENT1'`)
})
