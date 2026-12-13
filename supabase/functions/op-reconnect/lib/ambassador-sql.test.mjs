// HT Ambassador — migration 20261220120000 on top of Phases 1 and 2, in a
// real Postgres engine (PGlite): one post per post_key across HT, 3 a day /
// 10 a week, auto-approval only for proven owners with 3+ approved posts,
// reports hide at 2 (blocked pairs don't count), and the summary counts
// approved, visible posts while Phase 1/2 counts stay as they were.
//
//   PGLITE_MODULE=/path/to/node_modules/@electric-sql/pglite/dist/index.js node --test <this file>
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const mig = (f) => readFileSync(new URL(`../../../migrations/${f}`, import.meta.url), 'utf8')
const mod = process.env.PGLITE_MODULE
const skip = mod ? false : 'PGLITE_MODULE not set'
const STANDIN = `
  create role anon; create role authenticated; create role service_role;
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

async function db() {
  const { PGlite } = await import(pathToFileURL(mod).href)
  const pg = new PGlite()
  await pg.exec(STANDIN)
  for (const a of ['A1', 'A2', 'A3', 'R1', 'R2', 'R3']) await pg.query(`insert into rc_agents (agent_no, email) values ($1, $2)`, [a, `${a.toLowerCase()}@mail.com`])
  await pg.exec(`insert into rc_players (agent_no, codename) select agent_no, agent_no from rc_agents;`)
  // A1 already has a Badge Maker count, so we can see Phase 1 survive.
  await pg.exec(`insert into rc_badge_catalog values ('t1'); insert into rc_badge_art (template_id, uploaded_by) values ('t1', 'A1');`)
  await pg.exec(mig('20261218120000_rc_community_tags.sql'))
  await pg.exec(mig('20261219120000_rc_ht_guide.sql'))
  await pg.exec(mig('20261220120000_rc_ambassador.sql'))
  return pg
}
let n = 100
const submit = async (pg, a, { key = `x:${n++}`, platform, ownerOk = false, mentions = false } = {}) => {
  const p = platform || key.slice(0, key.indexOf(':'))
  const url = p === 'x' ? `https://x.com/i/status/${key.slice(2)}` : `https://www.instagram.com/p/${key.slice(3)}/`
  return (await pg.query(`select rc_ambassador_submit($1, $2, $3, $4, null, null, null, $5, $6) r`, [a, p, key, url, ownerOk, mentions])).rows[0].r
}
const amb = async (pg, a) => (await pg.query(`select ambassador_n from rc_community_tags where agent_no = $1`, [a])).rows[0]?.ambassador_n ?? 0
const approveAll = (pg, a) => pg.query(`update rc_ambassador_posts set status = 'approved', published_at = now(), reviewed_at = now() where agent_no = $1 and status = 'pending'`, [a])

test('duplicates are refused across agents; limits 3/day and 10/week', { skip }, async () => {
  const pg = await db()
  assert.equal((await submit(pg, 'A1', { key: 'ig:CabcDEF1' })).status, 'pending')
  assert.equal((await submit(pg, 'A2', { key: 'ig:CabcDEF1' })).error, 'duplicate')
  assert.equal((await submit(pg, 'A1', { key: 'ig:CabcDEF1' })).error, 'duplicate')
  await submit(pg, 'A1'); await submit(pg, 'A1')
  assert.equal((await submit(pg, 'A1')).error, 'day_limit')
  // Removed posts still count towards limits and still block resubmits.
  await pg.exec(`update rc_ambassador_posts set status = 'removed' where post_key = 'ig:CabcDEF1'`)
  assert.equal((await submit(pg, 'A3', { key: 'ig:CabcDEF1' })).error, 'duplicate')
  // 9 more over the past week → week limit.
  await pg.exec(`update rc_ambassador_posts set created_at = now() - interval '2 days' where agent_no = 'A1'`)
  for (let i = 0; i < 3; i++) assert.equal((await submit(pg, 'A1')).ok, true)
  await pg.exec(`update rc_ambassador_posts set created_at = now() - interval '3 days' where agent_no = 'A1'`)
  for (let i = 0; i < 3; i++) assert.equal((await submit(pg, 'A1')).ok, true)
  await pg.exec(`update rc_ambassador_posts set created_at = now() - interval '4 days' where agent_no = 'A1' and created_at > now() - interval '1 day'`)
  assert.equal((await submit(pg, 'A1')).ok, true)
  assert.equal((await submit(pg, 'A1')).error, 'week_limit')
})

test('auto-approval: proven owner + mentions HT + 3 approved, never otherwise', { skip }, async () => {
  const pg = await db()
  // First three always wait, even from a proven owner.
  for (let i = 0; i < 3; i++) assert.equal((await submit(pg, 'A2', { ownerOk: true, mentions: true })).status, 'pending')
  await approveAll(pg, 'A2')
  await pg.exec(`update rc_ambassador_posts set created_at = now() - interval '8 days'`)
  assert.equal((await submit(pg, 'A2', { ownerOk: true, mentions: true })).status, 'approved')
  assert.equal((await submit(pg, 'A2', { ownerOk: false, mentions: true })).status, 'pending', 'author not proven')
  assert.equal((await submit(pg, 'A2', { key: 'ig:Cxyz1234', ownerOk: false, mentions: false })).status, 'pending', 'Instagram always waits')
  await pg.exec(`update rc_ambassador_posts set created_at = now() - interval '8 days'`)
  assert.equal((await submit(pg, 'A2', { ownerOk: true, mentions: false })).status, 'pending', 'no HT mention')
  // Admin "always review" switch.
  await pg.exec(`update rc_players set ambassador_review_all = true where agent_no = 'A2'`)
  assert.equal((await submit(pg, 'A2', { ownerOk: true, mentions: true })).status, 'pending')
  // 3 rejections in 30 days pause trust.
  await pg.exec(`update rc_players set ambassador_review_all = false where agent_no = 'A2'`)
  await pg.exec(`update rc_ambassador_posts set created_at = now() - interval '8 days'`)
  await pg.exec(`update rc_ambassador_posts set status = 'rejected', reviewed_at = now() where agent_no = 'A2' and status = 'pending'`)
  assert.equal((await submit(pg, 'A2', { ownerOk: true, mentions: true })).status, 'pending')
})

test('summary counts approved visible posts; Phase 1 counts kept; reports hide at 2', { skip }, async () => {
  const pg = await db()
  const before = (await pg.query(`select badge_n from rc_community_tags where agent_no = 'A1'`)).rows[0].badge_n
  assert.equal(before, 1)
  await submit(pg, 'A1'); await submit(pg, 'A1')
  assert.equal(await amb(pg, 'A1'), 0, 'pending posts do not count')
  await approveAll(pg, 'A1')
  assert.equal(await amb(pg, 'A1'), 2)
  assert.equal((await pg.query(`select badge_n from rc_community_tags where agent_no = 'A1'`)).rows[0].badge_n, 1)
  const id = (await pg.query(`select id from rc_ambassador_posts where agent_no = 'A1' limit 1`)).rows[0].id
  const report = async (who) => (await pg.query(`select rc_ambassador_report($1, $2, 'spam') r`, [who, id])).rows[0].r
  assert.equal((await report('A1')).error, 'own_post')
  // R1 and A1 block each other: kept, not counted.
  await pg.exec(`insert into rc_social_blocks values ('A1', 'R1')`)
  await report('R1'); await report('R1')
  assert.equal((await pg.query(`select hidden_at from rc_ambassador_posts where id = $1`, [id])).rows[0].hidden_at, null)
  await report('R2')
  assert.equal((await pg.query(`select hidden_at from rc_ambassador_posts where id = $1`, [id])).rows[0].hidden_at, null)
  await report('R3')
  assert.notEqual((await pg.query(`select hidden_at from rc_ambassador_posts where id = $1`, [id])).rows[0].hidden_at, null)
  assert.equal(await amb(pg, 'A1'), 1, 'a hidden post stops counting')
  // Re-running the migration is safe and changes nothing.
  await pg.exec(mig('20261220120000_rc_ambassador.sql'))
  assert.equal(await amb(pg, 'A1'), 1)
})

test('one verified owner per account; anon cannot read', { skip }, async () => {
  const pg = await db()
  await pg.exec(`insert into rc_ambassador_accounts (agent_no, platform, handle, code, status) values ('A1', 'x', 'army_one', 'HT-ABCDEF', 'verified')`)
  await pg.exec(`insert into rc_ambassador_accounts (agent_no, platform, handle, code) values ('A2', 'x', 'army_one', 'HT-BCDEFG')`)
  await assert.rejects(pg.exec(`update rc_ambassador_accounts set status = 'verified' where agent_no = 'A2'`))
  await pg.exec(`set role anon`)
  await assert.rejects(pg.query(`select * from rc_ambassador_posts`))
})
