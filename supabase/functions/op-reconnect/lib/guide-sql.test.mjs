// HT Guide — migration 20261219120000 on top of Phase 1, in a real Postgres
// engine (PGlite): an assist is meaningful Home Base help followed by the
// newcomer restoring Home Base within 14 days; one per newcomer per Guide;
// Guides need 5 restored districts and 30 days; self, look-alikes and
// blocked pairs never count; history is backfilled; admins can take one back.
//
//   PGLITE_MODULE=/path/to/node_modules/@electric-sql/pglite/dist/index.js node --test <this file>
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const mig = (f) => readFileSync(new URL(`../../../migrations/${f}`, import.meta.url), 'utf8')
const PHASE1 = mig('20261218120000_rc_community_tags.sql')
const GUIDE = mig('20261219120000_rc_ht_guide.sql')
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
// G1/G2 eligible Guides (old, 5 restored). Y1 young with 5 restored. F1 old, 2 restored.
const AGENTS = { G1: 90, G2: 90, Y1: 10, F1: 90, N1: 2, N2: 400, N3: 2, N4: 2, N5: 2, N6: 2 }

async function db({ history = '' } = {}) {
  const { PGlite } = await import(pathToFileURL(mod).href)
  const pg = new PGlite()
  await pg.exec(STANDIN)
  for (const [a, days] of Object.entries(AGENTS)) {
    await pg.query(`insert into rc_agents (agent_no, email, handle, created_at) values ($1, $2, $3, now() - make_interval(days => $4))`, [a, `${a.toLowerCase()}@mail.com`, `${a.toLowerCase()}_army`, days])
  }
  await pg.exec(`insert into rc_players (agent_no, codename) select agent_no, agent_no from rc_agents;`)
  for (const g of ['G1', 'G2', 'Y1']) for (let i = 0; i < 5; i++) await pg.query(`insert into rc_player_districts values ($1, $2, 'restored', now() - interval '60 days')`, [g, `d${i}`])
  for (let i = 0; i < 2; i++) await pg.query(`insert into rc_player_districts values ('F1', $1, 'restored', now() - interval '60 days')`, [`d${i}`])
  if (history) await pg.exec(history)
  await pg.exec(PHASE1)
  await pg.exec(GUIDE)
  return pg
}
const guideN = async (pg, a) => (await pg.query(`select guide_n from rc_community_tags where agent_no = $1`, [a])).rows[0]?.guide_n ?? 0
const assists = async (pg) => (await pg.query(`select guide, newcomer, kind, backfilled from rc_guide_assists order by guide, newcomer`)).rows
const restoreHB = (pg, a) => pg.exec(`insert into rc_player_districts values ('${a}', 'relay-zero-hq', 'restored', now())
  on conflict (agent_no, district_id) do update set status = 'restored', completed_at = now()`)
const team = async (pg, newb, helper, streamedAgo = '1 day') => {
  const m = (await pg.query(`insert into rc_reconnect_missions (district_id, created_by) values ('relay-zero-hq', $1) returning id`, [newb])).rows[0].id
  await pg.query(`insert into rc_reconnect_participants values ($1, $2, now() - interval '3 days', null), ($1, $3, now() - interval '3 days', now() - $4::interval)`, [m, newb, helper, streamedAgo])
}

test('streams in a Home Base team, then the restore: one assist', { skip }, async () => {
  const pg = await db()
  await team(pg, 'N1', 'G1')
  // Merely joining (no streams) never counts.
  const m = (await pg.query(`select id from rc_reconnect_missions limit 1`)).rows[0].id
  await pg.query(`insert into rc_reconnect_participants values ($1, 'G2', now(), null)`, [m])
  // A newcomer only invited to a team (never joined) gets no Guide credit for it.
  const m2 = (await pg.query(`insert into rc_reconnect_missions (district_id, created_by) values ('relay-zero-hq', 'G2') returning id`)).rows[0].id
  await pg.query(`insert into rc_reconnect_participants values ($1, 'N1', now(), null, 'invited'), ($1, 'G2', now(), now(), 'joined')`, [m2])
  assert.equal(await guideN(pg, 'G1'), 0, 'no credit before the restore')
  await restoreHB(pg, 'N1')
  assert.deepEqual(await assists(pg), [{ guide: 'G1', newcomer: 'N1', kind: 'reconnect', backfilled: false }])
  assert.equal(await guideN(pg, 'G1'), 1)
  // Same newcomer, more help, a second restore write: still one.
  await team(pg, 'N1', 'G1')
  await pg.exec(`update rc_player_districts set status = 'active' where agent_no = 'N1' and district_id = 'relay-zero-hq'`)
  await restoreHB(pg, 'N1')
  assert.equal(await guideN(pg, 'G1'), 1)
})

test('no account-age limit for the newcomer; Backup Pass and Helpful answer count', { skip }, async () => {
  const pg = await db()
  // N2 is 400 days old and still on Home Base.
  await pg.exec(`insert into rc_backup_requests (owner_agent_no, helper_agent_no, district_id, status, completed_at) values ('N2', 'G1', 'relay-zero-hq', 'banked', now() - interval '2 days');
    insert into rc_bulletin_posts (agent_no, kind) values ('N2', 'ask');
    insert into rc_bulletin_replies (post_id, agent_no) values (1, 'G2');
    update rc_bulletin_posts set helpful_reply_id = 1, resolved_at = now() - interval '1 day'`)
  await restoreHB(pg, 'N2')
  assert.deepEqual((await assists(pg)).map((r) => [r.guide, r.kind]), [['G1', 'backup'], ['G2', 'bulletin']])
})

test('outside 14 days, not yet eligible, self, look-alike or blocked: no assist', { skip }, async () => {
  const pg = await db()
  await team(pg, 'N1', 'G1', '20 days')          // help too long before the restore
  await team(pg, 'N3', 'Y1')                     // Guide account under 30 days
  await team(pg, 'N4', 'F1')                     // Guide with 2 restored districts
  await pg.exec(`update rc_agents set email = 'g.1+alt@gmail.com' where agent_no = 'N5'; update rc_agents set email = 'g1@gmail.com' where agent_no = 'G1'`)
  await team(pg, 'N5', 'G1')                     // same inbox
  await pg.exec(`insert into rc_social_blocks values ('N6', 'G2')`)
  await team(pg, 'N6', 'G2')                     // blocked pair
  await pg.exec(`insert into rc_backup_requests (owner_agent_no, helper_agent_no, district_id, status, completed_at) values ('N3', 'G2', 'other', 'complete', now())`) // not Home Base
  for (const n of ['N1', 'N3', 'N4', 'N5', 'N6']) await restoreHB(pg, n)
  assert.deepEqual(await assists(pg), [])
  await assert.rejects(pg.exec(`insert into rc_guide_assists (guide, newcomer, kind, helped_at) values ('G1', 'G1', 'backup', now())`))
})

test('history is backfilled, Guides judged as of today; admin removal updates the count', { skip }, async () => {
  const pg = await db({ history: `
    insert into rc_reconnect_missions (district_id, created_by) values ('relay-zero-hq', 'N1');
    insert into rc_reconnect_participants values (1, 'N1', now() - interval '40 days', null), (1, 'G1', now() - interval '40 days', now() - interval '35 days');
    insert into rc_player_districts values ('N1', 'relay-zero-hq', 'restored', now() - interval '30 days');` })
  assert.deepEqual(await assists(pg), [{ guide: 'G1', newcomer: 'N1', kind: 'reconnect', backfilled: true }])
  assert.equal(await guideN(pg, 'G1'), 1)
  await pg.exec(GUIDE)                            // re-runnable
  assert.equal(await guideN(pg, 'G1'), 1)
  await pg.exec(`update rc_guide_assists set removed_at = now(), removed_by = 'AGENT000' where guide = 'G1'`)
  assert.equal(await guideN(pg, 'G1'), 0)
  await pg.exec(`update rc_guide_assists set removed_at = null where guide = 'G1'`)
  assert.equal(await guideN(pg, 'G1'), 1)
  // Retiring the newcomer takes them out of the Guide's count.
  await pg.exec(`update rc_agents set retired_at = now() where agent_no = 'N1'`)
  assert.equal(await guideN(pg, 'G1'), 0)
})

test('Phase 1 referrals still qualify at Home Base alongside Guide credit', { skip }, async () => {
  const pg = await db()
  await pg.exec(`insert into rc_referrals (invitee, inviter, code) values ('N1', 'G2', 'GH7K2QX')`)
  await team(pg, 'N1', 'G1')
  await restoreHB(pg, 'N1')
  assert.equal((await pg.query(`select status from rc_referrals where invitee = 'N1'`)).rows[0].status, 'qualified')
  assert.equal(await guideN(pg, 'G1'), 1)
  assert.equal((await pg.query(`select connector_q from rc_community_tags where agent_no = 'G2'`)).rows[0].connector_q, 1)
})
