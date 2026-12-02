// Social identity — migration 20261202120000 against a real Postgres engine
// (PGlite): the identity view, the X options view, duplicate and invalid
// accounts, voting accounts never default, retirement, grants, the cache
// revision triggers, and parity with social-identity-rules.js.
//
//   PGLITE_MODULE=/path/to/node_modules/@electric-sql/pglite/dist/index.js node --test <this file>
// Without PGLITE_MODULE the suite is skipped (and says so).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolveSocial, instagramOf } from './social-identity-rules.js'

const MIGRATION = readFileSync(new URL('../../../migrations/20261202120000_rc_social_identity.sql', import.meta.url), 'utf8')
const mod = process.env.PGLITE_MODULE
const skip = mod ? false : 'PGLITE_MODULE not set'

async function setup() {
  const { PGlite } = await import(pathToFileURL(mod).href)
  const db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table rc_agents (agent_no text primary key, handle text, handle_source text, x_handle text unique, retired_at timestamptz);
    create table rc_players (agent_no text primary key references rc_agents on delete cascade, codename text);
    create table rc_agent_x_handles (campaign_id text not null, agent_no text not null references rc_agents on delete cascade,
      x_handle text not null, created_at timestamptz default now(), retired_at timestamptz, primary key (campaign_id, x_handle));
    create table rc_config (key text primary key, value jsonb);
    create table rc_cache (key text primary key, value jsonb not null, updated_at timestamptz not null default now());
  `)
  const agents = [
    // agent, handle, source, x_handle, codename
    ['A1', 'ig.only', 'instagram', null, 'IgOnly'],
    ['A2', 'xonly', 'x', 'xonly', 'XOnly'],
    ['A3', 'both.ig', 'instagram', 'bothx', 'Both'],
    ['A4', 'multi.ig', 'instagram', 'multiprofile', 'Multi'],
    ['A5', 'votes.ig', 'instagram', null, 'VotesOnly'],
    ['A6', 'shared.ig', 'instagram', null, 'SharedA'],
    ['A7', 'other.ig', 'instagram', null, 'SharedB'],
    ['A8', 'gone.ig', 'instagram', 'gonex', 'Retired'],
    ['A9', 'xcleared', 'x', null, 'XCleared'],
    ['A10', 'bad ig!', 'instagram', null, 'BadIg'],
    ['A11', 'legacy.ig', null, null, 'LegacyNullSource'],
  ]
  for (const [a, h, s, x, c] of agents) {
    await db.query('insert into rc_agents (agent_no, handle, handle_source, x_handle) values ($1,$2,$3,$4)', [a, h, s, x])
    await db.query('insert into rc_players values ($1,$2)', [a, c])
  }
  await db.exec(`
    insert into rc_agent_x_handles (campaign_id, agent_no, x_handle) values
      ('mama', 'A4', 'multivote1'), ('mama', 'A4', 'multivote2'), ('mama2', 'A4', 'multiprofile'),
      ('mama', 'A5', 'votes_only'),
      ('mama', 'A6', 'sharedx'), ('mama2', 'A7', 'sharedx'),
      ('mama', 'A3', 'BAD-SPELLING');
    insert into rc_agent_x_handles (campaign_id, agent_no, x_handle, retired_at) values ('mama', 'A5', 'old_votes', now());
  `)
  await db.exec(MIGRATION)
  await db.exec(MIGRATION) // re-runnable
  return db
}
const rows = async (db, sql, args) => (await db.query(sql, args)).rows
const ident = async (db) => Object.fromEntries((await rows(db, 'select agent_no, codename, ig, x from rc_player_identity')).map((r) => [r.agent_no, r]))
const rev = async (db) => Number((await rows(db, "select value->>'rev' as r from rc_cache where key = 'social_rev'"))[0]?.r || 0)

test('defaults: one username each, Instagram first, voting never default', { skip }, async () => {
  const db = await setup()
  await db.query("update rc_agents set retired_at = now() where agent_no = 'A8'")
  const id = await ident(db)
  assert.deepEqual([id.A1.ig, id.A1.x], ['ig.only', null])
  assert.deepEqual([id.A2.ig, id.A2.x], [null, 'xonly'])
  assert.deepEqual([id.A3.ig, id.A3.x], ['both.ig', null])
  assert.deepEqual([id.A4.ig, id.A4.x], ['multi.ig', null])
  assert.deepEqual([id.A5.ig, id.A5.x], ['votes.ig', null])
  assert.deepEqual([id.A9.ig, id.A9.x], [null, 'xcleared'], 'X-only account name still shows after clearing the profile X')
  assert.deepEqual([id.A11.ig, id.A11.x], ['legacy.ig', null], 'null handle_source counts as Instagram')
  assert.deepEqual([id.A10.ig, id.A10.x], [null, null], 'invalid spelling never shown')
  assert.equal(id.A8.codename, 'Retired', 'retired agents keep their codename')
  assert.deepEqual([id.A8.ig, id.A8.x], [null, null], 'retired agents show no username')
})

test('choices: X, both, a voting account; invalid choices fall back', { skip }, async () => {
  const db = await setup()
  await db.query("update rc_agents set social_show = 'x' where agent_no = 'A3'")
  await db.query("update rc_agents set social_show = 'both', social_x = 'multivote2' where agent_no = 'A4'")
  await db.query("update rc_agents set social_show = 'x', social_x = 'votes_only' where agent_no = 'A5'")
  await db.query("update rc_agents set social_show = 'x', social_x = 'old_votes' where agent_no = 'A1'")
  let id = await ident(db)
  assert.deepEqual([id.A3.ig, id.A3.x], [null, 'bothx'])
  assert.deepEqual([id.A4.ig, id.A4.x], ['multi.ig', 'multivote2'], 'voting account shows when explicitly chosen')
  assert.deepEqual([id.A5.ig, id.A5.x], [null, 'votes_only'])
  assert.deepEqual([id.A1.ig, id.A1.x], ['ig.only', null], 'retired voting account cannot be shown; falls back to Instagram')
  // The chosen voting account is retired → back to Instagram, never nothing.
  await db.query("update rc_agent_x_handles set retired_at = now() where x_handle = 'votes_only'")
  id = await ident(db)
  assert.deepEqual([id.A5.ig, id.A5.x], ['votes.ig', null])
  // X picked, profile X cleared → Instagram.
  await db.query("update rc_agents set x_handle = null where agent_no = 'A3'")
  id = await ident(db)
  assert.deepEqual([id.A3.ig, id.A3.x], ['both.ig', null])
})

test('duplicates: two voting claims cancel; a profile X beats a voting claim', { skip }, async () => {
  const db = await setup()
  await db.query("update rc_agents set social_show = 'x', social_x = 'sharedx' where agent_no in ('A6', 'A7')")
  const id = await ident(db)
  assert.deepEqual([id.A6.ig, id.A6.x], ['shared.ig', null])
  assert.deepEqual([id.A7.ig, id.A7.x], ['other.ig', null])
  const opts = await rows(db, "select agent_no, contested from rc_agent_x_options where x = 'sharedx' order by agent_no")
  assert.deepEqual(opts.map((o) => o.contested), [true, true])
  // Someone registers another agent's profile X for voting: the owner keeps
  // it, the voting registration can never be shown.
  await db.query("update rc_agents set social_show = 'x' where agent_no = 'A3'")
  await db.query("insert into rc_agent_x_handles (campaign_id, agent_no, x_handle) values ('mama', 'A1', 'bothx')")
  await db.query("update rc_agents set social_show = 'x', social_x = 'bothx' where agent_no = 'A1'")
  const id2 = await ident(db)
  assert.deepEqual([id2.A3.ig, id2.A3.x], [null, 'bothx'])
  assert.deepEqual([id2.A1.ig, id2.A1.x], ['ig.only', null])
  // X-only sign-up name registered by someone else for voting: same.
  await db.query("insert into rc_agent_x_handles (campaign_id, agent_no, x_handle) values ('mama', 'A1', 'xonly')")
  const id3 = await ident(db)
  assert.deepEqual([id3.A2.ig, id3.A2.x], [null, 'xonly'])
  // Two strong claims on one X (sign-up name vs another agent's profile X): neither.
  await db.query("update rc_agents set x_handle = 'xcleared' where agent_no = 'A1'")
  await db.query("update rc_agents set social_show = 'x', social_x = 'xcleared' where agent_no = 'A1'")
  const id4 = await ident(db)
  assert.deepEqual([id4.A9.ig, id4.A9.x], [null, null], 'never a duplicate, even at the cost of showing nothing')
  assert.deepEqual([id4.A1.ig, id4.A1.x], ['ig.only', null])
  // Every displayed X is unique.
  const shown = (await rows(db, 'select x from rc_player_identity where x is not null')).map((r) => r.x)
  assert.equal(new Set(shown).size, shown.length)
  // Bad spellings never become options.
  assert.equal((await rows(db, "select 1 from rc_agent_x_options where x = 'BAD-SPELLING'")).length, 0)
})

test('options view: origins, voting labelled, retired agents excluded', { skip }, async () => {
  const db = await setup()
  const a4 = await rows(db, "select x, origin, contested from rc_agent_x_options where agent_no = 'A4' order by rank, x")
  assert.deepEqual(a4.map((o) => [o.x, o.origin]), [['multiprofile', 'profile'], ['multivote1', 'voting'], ['multivote2', 'voting']])
  await db.query("update rc_agents set retired_at = now() where agent_no = 'A8'")
  assert.equal((await rows(db, "select 1 from rc_agent_x_options where agent_no = 'A8'")).length, 0)
})

test('grants: anon and authenticated cannot read either view', { skip }, async () => {
  const db = await setup()
  for (const role of ['anon', 'authenticated']) {
    for (const v of ['rc_player_identity', 'rc_agent_x_options']) {
      await assert.rejects(db.exec(`set role ${role}; select * from ${v}; reset role;`), /permission denied/)
      await db.exec('reset role')
    }
  }
  const g = await rows(db, "select grantee, privilege_type from information_schema.role_table_grants where table_name = 'rc_player_identity' and grantee in ('anon','authenticated','service_role')")
  assert.deepEqual(g.map((r) => `${r.grantee}:${r.privilege_type}`), ['service_role:SELECT'])
})

test('cache revision bumps on every change that can alter a username', { skip }, async () => {
  const db = await setup()
  const steps = [
    "update rc_agents set social_show = 'x' where agent_no = 'A3'",
    "update rc_agents set social_x = 'multivote1' where agent_no = 'A4'",
    "update rc_agents set x_handle = 'newx' where agent_no = 'A1'",
    "update rc_agents set retired_at = now() where agent_no = 'A8'",
    "insert into rc_agent_x_handles (campaign_id, agent_no, x_handle) values ('mama3', 'A1', 'another')",
    "update rc_agent_x_handles set retired_at = now() where x_handle = 'another'",
    "delete from rc_agent_x_handles where x_handle = 'another'",
    "update rc_players set codename = 'Renamed' where agent_no = 'A1'",
    "delete from rc_agents where agent_no = 'A10'",
    "insert into rc_agents (agent_no, handle) values ('A30', 'fresh.ig')",
    "insert into rc_players (agent_no, codename) values ('A30', 'Fresh')",
  ]
  let last = await rev(db)
  // Sign-up (an rc_agents insert) shows nothing until the player row exists,
  // and that insert bumps the revision.
  const noBump = new Set(["insert into rc_agents (agent_no, handle) values ('A30', 'fresh.ig')"])
  for (const sql of steps) {
    await db.exec(sql)
    const now = await rev(db)
    if (noBump.has(sql)) assert.equal(now, last, `no player row yet: ${sql}`)
    else assert.ok(now > last, `rev bumped by: ${sql}`)
    last = now
  }
  await db.exec("update rc_agents set handle = handle where false") // no-op statement still safe
})

test('notice config is seeded off', { skip }, async () => {
  const db = await setup()
  const [r] = await rows(db, "select value from rc_config where key = 'social_identity'")
  assert.deepEqual(r.value, { noticeAt: null })
})

test('SQL view and social-identity-rules.js agree on random cases', { skip }, async () => {
  const db = await setup()
  const showVals = [null, 'instagram', 'x', 'both']
  const xPicks = [null, 'bothx', 'multiprofile', 'multivote1', 'multivote2', 'votes_only', 'sharedx', 'old_votes', 'xonly', 'nobody']
  let seed = 7
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n }
  for (let i = 0; i < 120; i++) {
    const a = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A9', 'A11'][rnd(9)]
    const show = showVals[rnd(4)]
    const x = xPicks[rnd(xPicks.length)]
    await db.query('update rc_agents set social_show = $2, social_x = $3 where agent_no = $1', [a, show, x])
    const [agent] = await rows(db, 'select * from rc_agents where agent_no = $1', [a])
    const options = await rows(db, 'select x, origin, contested from rc_agent_x_options where agent_no = $1', [a])
    const [sqlRow] = await rows(db, 'select ig, x from rc_player_identity where agent_no = $1', [a])
    const js = resolveSocial({ ig: instagramOf(agent), options, show, x })
    assert.deepEqual({ ig: sqlRow.ig, x: sqlRow.x }, js, `${a} show=${show} x=${x}`)
  }
})
