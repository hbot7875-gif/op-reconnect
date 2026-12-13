// Community Tags, Phase 1 — migration 20261218120000 against a real
// Postgres engine (PGlite): summary counts follow badge photos, playlists
// and referrals; referrals count only at Home Base; LOVE IS BLIND? history
// and decisions carry forward; fake-account checks flag instead of count.
//
//   PGLITE_MODULE=/path/to/node_modules/@electric-sql/pglite/dist/index.js node --test <this file>
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const MIGRATION = readFileSync(new URL('../../../migrations/20261218120000_rc_community_tags.sql', import.meta.url), 'utf8')
const mod = process.env.PGLITE_MODULE
const skip = mod ? false : 'PGLITE_MODULE not set'

const STANDIN = `
  create role anon; create role authenticated; create role service_role;
  create table rc_agents (agent_no text primary key, email text, handle text, x_handle text, lb_username text,
    statsfm_username text, musicat_public_id text, retired_at timestamptz);
  create table rc_players (agent_no text primary key references rc_agents, codename text, card_key uuid default gen_random_uuid(), card_skin text);
  create table rc_badge_catalog (id text primary key, active boolean default true);
  create table rc_badge_art (id bigserial primary key, template_id text references rc_badge_catalog, uploaded_by text, active boolean default true);
  create table generated_playlists (playlist_id text primary key, agent_no text, source text, status text default 'active');
  create table rc_lib_maker_playlists (id bigserial primary key, agent_no text, platform text, url text);
  create table rc_scrobbles (id bigserial primary key, agent_no text, track_name text, listened_at bigint);
  create table rc_player_districts (agent_no text, district_id text, status text, primary key (agent_no, district_id));
  create table rc_lib_invites (invitee text primary key, inviter text, code text, attributed_at timestamptz default now(),
    status text default 'pending', qualified_at timestamptz, points integer default 0, note text);
`
const AGENTS = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'N1', 'N2']

async function db() {
  const { PGlite } = await import(pathToFileURL(mod).href)
  const pg = new PGlite()
  await pg.exec(STANDIN)
  for (const a of AGENTS) await pg.query(`insert into rc_agents (agent_no, email, handle) values ($1, $2, $3)`, [a, `${a.toLowerCase()}@mail.com`, `${a.toLowerCase()}_army`])
  await pg.exec(`insert into rc_players (agent_no, codename) select agent_no, agent_no from rc_agents;
    insert into rc_badge_catalog values ('t1', true), ('t2', true);
    -- LIB history: one rejected, one flagged, one cleared, one plain (Home Base already restored)
    insert into rc_lib_invites (invitee, inviter, code, status, note) values
      ('A3', 'A1', 'K7MQ4P', 'rejected', 'duplicate'), ('A4', 'A1', 'K7MQ4P', 'flagged', 'Same email inbox'),
      ('A5', 'A1', 'K7MQ4P', 'flagged', 'cleared by admin'), ('A6', 'A1', 'K7MQ4P', 'qualified', null);
    insert into rc_player_districts values ('A6', 'relay-zero-hq', 'restored'), ('A5', 'relay-zero-hq', 'restored');
    insert into rc_badge_art (template_id, uploaded_by) values ('t1', 'A2'), ('t2', 'A2');
    insert into generated_playlists values ('37i9dQZF1DXabc', 'A2', 'shared', 'active'), ('mine0000001', 'A2', 'generated', 'active');
    insert into rc_lib_maker_playlists (agent_no, platform, url) values ('A2', 'spotify', 'https://open.spotify.com/playlist/37i9dQZF1DXabc?si=1');`)
  await pg.exec(MIGRATION)
  return pg
}
const row = async (pg, a) => (await pg.query(`select badge_n, playlist_n, connector_q, connector_p, connector_f from rc_community_tags where agent_no = $1`, [a])).rows[0] || null
const ref = async (pg, a) => (await pg.query(`select status, source, note, reviewed_by from rc_referrals where invitee = $1`, [a])).rows[0] || null

test('LIB referrals carry forward with their decisions', { skip }, async () => {
  const pg = await db()
  assert.deepEqual(await ref(pg, 'A3'), { status: 'rejected', source: 'lib', note: 'duplicate', reviewed_by: 'lib' })
  assert.equal((await ref(pg, 'A4')).status, 'flagged')
  // Cleared earlier and on Home Base: counts, never re-flagged.
  assert.equal((await ref(pg, 'A5')).status, 'qualified')
  assert.equal((await ref(pg, 'A6')).status, 'qualified')
  assert.deepEqual(await row(pg, 'A1'), { badge_n: 0, playlist_n: 0, connector_q: 2, connector_p: 0, connector_f: 1 })
  // Re-running the migration changes nothing.
  await pg.exec(MIGRATION)
  assert.deepEqual(await row(pg, 'A1'), { badge_n: 0, playlist_n: 0, connector_q: 2, connector_p: 0, connector_f: 1 })
})

test('creator counts: backfilled and kept current by triggers', { skip }, async () => {
  const pg = await db()
  // Same Spotify playlist in the Vault and LIB counts once; personal ones never.
  assert.deepEqual(await row(pg, 'A2'), { badge_n: 2, playlist_n: 1, connector_q: 0, connector_p: 0, connector_f: 0 })
  await pg.exec(`update rc_badge_art set active = false where template_id = 't1'`)
  assert.equal((await row(pg, 'A2')).badge_n, 1)
  await pg.exec(`update rc_badge_catalog set active = false where id = 't2'`)
  assert.equal((await row(pg, 'A2')).badge_n, 0)
  await pg.exec(`insert into rc_lib_maker_playlists (agent_no, platform, url) values ('A2', 'apple', 'https://music.apple.com/x/playlist/y/pl.u-AbC')`)
  assert.equal((await row(pg, 'A2')).playlist_n, 2)
  await pg.exec(`update generated_playlists set status = 'hidden' where playlist_id = '37i9dQZF1DXabc'; delete from rc_lib_maker_playlists where platform = 'spotify'`)
  assert.equal((await row(pg, 'A2')).playlist_n, 1)
  await pg.exec(`delete from rc_lib_maker_playlists`)
  assert.equal(await row(pg, 'A2'), null, 'nothing left: the row goes')
})

test('a referral counts only when the invitee restores Home Base', { skip }, async () => {
  const pg = await db()
  await pg.exec(`insert into rc_referrals (invitee, inviter, code) values ('N1', 'A2', 'GH7K2QX')`)
  assert.equal((await row(pg, 'A2')).connector_p, 1)
  await pg.exec(`insert into rc_player_districts values ('N1', 'other-district', 'restored')`)
  assert.equal((await ref(pg, 'N1')).status, 'pending')
  await pg.exec(`insert into rc_player_districts values ('N1', 'relay-zero-hq', 'active'); update rc_player_districts set status = 'restored' where agent_no = 'N1' and district_id = 'relay-zero-hq'`)
  assert.equal((await ref(pg, 'N1')).status, 'qualified')
  assert.equal((await row(pg, 'A2')).connector_q, 1)
  // Retiring the invitee takes them out of the count.
  await pg.exec(`update rc_agents set retired_at = now() where agent_no = 'N1'`)
  assert.equal(await row(pg, 'A2').then((r) => r.connector_q), 0)
})

test('a look-alike account is flagged for review, not counted', { skip }, async () => {
  const pg = await db()
  await pg.exec(`update rc_agents set email = 'a.2+alt@gmail.com' where agent_no = 'N2'; update rc_agents set email = 'a2@gmail.com' where agent_no = 'A2';
    insert into rc_referrals (invitee, inviter, code) values ('N2', 'A2', 'GH7K2QX');
    insert into rc_player_districts values ('N2', 'relay-zero-hq', 'restored')`)
  const r = await ref(pg, 'N2')
  assert.equal(r.status, 'flagged')
  assert.match(r.note, /Same email inbox as the inviter/)
  assert.equal((await row(pg, 'A2')).connector_f, 1)
  // Admin "count": cleared, then evaluated without the checks.
  await pg.exec(`update rc_referrals set status = 'pending', note = 'cleared by admin', reviewed_at = now() where invitee = 'N2'`)
  assert.equal((await pg.query(`select rc_referral_evaluate('N2') s`)).rows[0].s, 'qualified')
})

test('codes, tag choices and self-referrals are checked by the database', { skip }, async () => {
  const pg = await db()
  await assert.rejects(pg.exec(`update rc_players set ref_code = 'BAD0OI1' where agent_no = 'A1'`))
  await pg.exec(`update rc_players set ref_code = 'GH7K2QX' where agent_no = 'A1'`)
  await assert.rejects(pg.exec(`update rc_players set ref_code = 'GH7K2QX' where agent_no = 'A2'`), /duplicate|unique/)
  await assert.rejects(pg.exec(`update rc_players set card_tags = '{badge,playlist,connector,guide,partner}' where agent_no = 'A1'`))
  await assert.rejects(pg.exec(`update rc_players set card_tags = '{wizard}' where agent_no = 'A1'`))
  await pg.exec(`update rc_players set card_tags = '{connector,badge}' where agent_no = 'A1'`)
  await assert.rejects(pg.exec(`insert into rc_referrals (invitee, inviter, code) values ('A2', 'A2', 'GH7K2QX')`))
})
