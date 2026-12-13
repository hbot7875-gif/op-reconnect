// Community tag milestone XP — migration 20261220130000 on top of Phases
// 1–3 in a real Postgres engine (PGlite): every star pays once (3/5/10/20/30),
// the backfill pays what's already reached, a star lost and regained never
// pays again, AGENT000 and retired agents get none, rewards merge into one
// announcement, and the SQL thresholds match the app's.
//
//   PGLITE_MODULE=/path/to/node_modules/@electric-sql/pglite/dist/index.js node --test <this file>
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { STAR_THRESHOLDS, TAG_STAR_XP } from './creator-tags-rules.js'

const mig = (f) => readFileSync(new URL(`../../../migrations/${f}`, import.meta.url), 'utf8')
const XP = mig('20261220130000_rc_community_tag_xp.sql')
const mod = process.env.PGLITE_MODULE
const skip = mod ? false : 'PGLITE_MODULE not set'
const STANDIN = `
  create role anon; create table rc_xp_ledger (id uuid primary key default gen_random_uuid(), agent_no text not null, amount int not null, source text not null, dedup_key text not null unique, meta jsonb, created_at timestamptz not null default now(), kind text not null default 'earn');
   create role authenticated; create role service_role;
  create table rc_agents (agent_no text primary key, email text, handle text, x_handle text, lb_username text,
    statsfm_username text, musicat_public_id text, retired_at timestamptz, created_at timestamptz default now());
  create table rc_players (agent_no text primary key references rc_agents, codename text, card_key uuid default gen_random_uuid(), card_skin text);
  create table rc_badge_catalog (id text primary key, active boolean default true);
  create table rc_badge_art (id bigserial primary key, template_id text references rc_badge_catalog, uploaded_by text, active boolean default true);
  create table generated_playlists (playlist_id text primary key, agent_no text, source text, status text default 'active');
  create table rc_lib_maker_playlists (id bigserial primary key, agent_no text, platform text, url text);
  create table rc_scrobbles (id bigserial primary key, agent_no text, track_name text, listened_at bigint);
  create table rc_player_districts (agent_no text, district_id text, status text, completed_at timestamptz, primary key (agent_no, district_id));
  create table rc_lib_invites (invitee text primary key, inviter text, code text, attributed_at timestamptz default now(),
    status text default 'pending', qualified_at timestamptz, points integer default 0, note text);
  create table rc_social_blocks (agent_no text, blocked_no text);
  create table rc_backup_requests (id bigserial primary key, owner_agent_no text, helper_agent_no text, district_id text, status text,
    joined_at timestamptz, completed_at timestamptz, closed_at timestamptz);
  create table rc_reconnect_missions (id bigserial primary key, district_id text, created_by text);
  create table rc_reconnect_participants (mission_id bigint, agent_no text, joined_at timestamptz, streamed_at timestamptz, status text default 'joined');
  create table rc_bulletin_posts (id bigserial primary key, agent_no text, kind text, helpful_reply_id bigint, resolved_at timestamptz);
  create table rc_bulletin_replies (id bigserial primary key, post_id bigint, agent_no text, status text default 'visible', hidden_at timestamptz, created_at timestamptz default now());
`

async function db(before = '') {
  const { PGlite } = await import(pathToFileURL(mod).href)
  const pg = new PGlite()
  await pg.exec(STANDIN)
  for (const a of ['AGENT000', 'B1', 'P1', 'P2', 'R1', 'N1']) await pg.query(`insert into rc_agents (agent_no, email) values ($1, $2)`, [a, `${a.toLowerCase()}@mail.com`])
  await pg.exec(`insert into rc_players (agent_no, codename) select agent_no, agent_no from rc_agents;
    insert into rc_badge_catalog select 't' || g from generate_series(1, 12) g;
    insert into rc_badge_art (template_id, uploaded_by) select 't' || g, 'B1' from generate_series(1, 12) g;
    insert into rc_badge_art (template_id, uploaded_by) select 't' || g, 'AGENT000' from generate_series(1, 3) g;
    insert into rc_badge_art (template_id, uploaded_by) values ('t1', 'R1');
    update rc_agents set retired_at = now() where agent_no = 'R1';`)
  await pg.exec(mig('20261218120000_rc_community_tags.sql'))
  await pg.exec(mig('20261219120000_rc_ht_guide.sql'))
  await pg.exec(mig('20261220120000_rc_ambassador.sql'))
  if (before) await pg.exec(before)
  await pg.exec(XP)
  return pg
}
const xp = async (pg, a) => Number((await pg.query(`select coalesce(sum(amount), 0) n from rc_xp_ledger where agent_no = $1 and source = 'community_tag'`, [a])).rows[0].n)
const signal = async (pg, a) => (await pg.query(`select tag_reward_signal s from rc_players where agent_no = $1`, [a])).rows[0].s

test('thresholds in SQL match the app', { skip }, async () => {
  const pg = await db()
  for (const t of Object.keys(STAR_THRESHOLDS)) {
    const r = (await pg.query(`select rc_ct_thresholds($1) th`, [t])).rows[0].th
    assert.deepEqual(r, [...STAR_THRESHOLDS[t]], t)
  }
  assert.deepEqual([...TAG_STAR_XP], [3, 5, 10, 20, 30])
})

test('backfill pays reached stars once, in one announcement; never AGENT000 or retired', { skip }, async () => {
  const pg = await db()
  // B1: 12 badge photos = 2★ (1, 10) → 3 + 5.
  assert.equal(await xp(pg, 'B1'), 8)
  const s = await signal(pg, 'B1')
  assert.equal(s.xp, 8)
  assert.deepEqual(s.items.map((i) => [i.t, i.s, i.xp]), [['badge', 1, 3], ['badge', 2, 5]])
  assert.equal(await xp(pg, 'AGENT000'), 0)
  assert.equal(await xp(pg, 'R1'), 0)
  // Re-running the migration pays nothing new.
  await pg.exec(XP)
  assert.equal(await xp(pg, 'B1'), 8)
})

test('new stars pay as counts change; a lost star never pays again; merges announcements', { skip }, async () => {
  const pg = await db()
  // P1 shares a playlist → 1★ (3 XP).
  await pg.exec(`insert into generated_playlists values ('37i9dQZF1DXpl1', 'P1', 'shared', 'active')`)
  assert.equal(await xp(pg, 'P1'), 3)
  // 4 more → 5 playlists = 2★ (+5); the unseen announcement merges.
  await pg.exec(`insert into generated_playlists select '37i9dQZF1DXpl' || g, 'P1', 'shared', 'active' from generate_series(2, 5) g`)
  assert.equal(await xp(pg, 'P1'), 8)
  const s = await signal(pg, 'P1')
  assert.equal(s.xp, 8); assert.equal(s.items.length, 2)
  // Drop to 1★, then back to 2★: still 8, nothing new announced.
  await pg.exec(`update rc_players set tag_reward_signal = null where agent_no = 'P1'`)
  await pg.exec(`update generated_playlists set status = 'removed' where playlist_id in ('37i9dQZF1DXpl4', '37i9dQZF1DXpl5')`)
  await pg.exec(`update generated_playlists set status = 'active' where playlist_id in ('37i9dQZF1DXpl4', '37i9dQZF1DXpl5')`)
  assert.equal(await xp(pg, 'P1'), 8)
  assert.equal(await signal(pg, 'P1'), null)
  // Ambassador: approved posts count too.
  await pg.query(`select rc_ambassador_submit('N1', 'x', 'x:1', 'https://x.com/i/status/1', null, null, null, false, false)`)
  assert.equal(await xp(pg, 'N1'), 0)
  await pg.exec(`update rc_ambassador_posts set status = 'approved', published_at = now() where agent_no = 'N1'`)
  assert.equal(await xp(pg, 'N1'), 3)
  // A refresh that changes nothing pays and announces nothing.
  await pg.exec(`update rc_players set tag_reward_signal = null where agent_no = 'N1'`)
  await pg.query(`select rc_community_tags_refresh('N1')`)
  assert.equal(await signal(pg, 'N1'), null)
})

test('acknowledging the pop-up only clears the announcement it showed', { skip }, async () => {
  const pg = await db()
  // The same filter ackTagRewards sends (tag_reward_signal->>at = the shown at).
  const ack = (a, at) => pg.query(`update rc_players set tag_reward_signal = null where agent_no = $1 and tag_reward_signal->>'at' = $2`, [a, at])
  await pg.exec(`insert into generated_playlists values ('37i9dQZF1DXak1', 'P2', 'shared', 'active')`)
  const shown = await signal(pg, 'P2')
  assert.match(shown.at, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/, 'the format ackTagRewards accepts')
  // A new star lands after the pop-up opened but before it was acknowledged.
  await pg.exec(`insert into generated_playlists select '37i9dQZF1DXak' || g, 'P2', 'shared', 'active' from generate_series(2, 5) g`)
  const newer = await signal(pg, 'P2')
  assert.notEqual(newer.at, shown.at)
  await ack('P2', shown.at)
  assert.deepEqual(await signal(pg, 'P2'), newer, 'the newer reward survives the old acknowledgement')
  await ack('P2', newer.at)
  assert.equal(await signal(pg, 'P2'), null)
  assert.equal(await xp(pg, 'P2'), 8, 'XP is untouched by acknowledging')
})
