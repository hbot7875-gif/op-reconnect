// Group Supply Chest eligibility: only agents with a verified vote of their
// own in the event may see or claim chests. New members who joined after
// the MTV VMAs 2026 mission closed were being offered every reached
// milestone (and the United Voices badge) — see migration 20261205120000.
//
// The SQL half runs against PGlite:
//   PGLITE_MODULE=/path/to/node_modules/@electric-sql/pglite/dist/index.js node --test <this file>
// Without it that half is skipped (and says so).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { getCommunityChestStatus, openCommunityChest } from './vma-community-chest.ts'

const CONTENT = { config: { vma_community_chest: { baseline_votes: 0 } } }

/** Just enough of the supabase-js query builder for this module. */
function fakeDb({ votes = [], claims = [] } = {}) {
  const rpcCalls = []
  const tables = { rc_vma_votes: votes, rc_vma_community_chest_claims: claims }
  return {
    rpcCalls,
    from(table) {
      const filters = []
      let max = Infinity
      const q = {
        select() { return q },
        eq(col, val) { filters.push([col, val]); return q },
        limit(n) { max = n; return q },
        then(resolve) {
          const rows = (tables[table] || []).filter((r) => filters.every(([c, v]) => r[c] === v)).slice(0, max)
          return Promise.resolve({ data: rows, error: null }).then(resolve)
        },
      }
      return q
    },
    async rpc(name, args) {
      rpcCalls.push({ name, args })
      return { data: { success: true, rewards: [{ kind: 'xp', detail: { amount: 10 } }] }, error: null }
    },
  }
}

const vote = (agent_no, votes_logged, verify_status = 'verified') =>
  ({ id: Math.random(), agent_no, event_id: 'vma_2026', verify_status, votes_logged })

// 400 verified votes from AGENT001 reach milestones 0, 1 and 2 (150, 250, 400).
const VOTES = [vote('AGENT001', 400), vote('AGENT002', 5, 'pending')]

test('an agent who never voted gets no claimable Group Chests', async () => {
  const s = await getCommunityChestStatus(fakeDb({ votes: VOTES }), CONTENT, { agentNo: 'AGENT900' })
  assert.equal(s.success, true)
  assert.equal(s.eligible, false)
  assert.deepEqual(s.claimableIndices, [])
  assert.equal(s.cumulativeVotes, 400, 'the fandom-wide progress still shows')
})

test('a vote still pending review does not make an agent eligible', async () => {
  const s = await getCommunityChestStatus(fakeDb({ votes: VOTES }), CONTENT, { agentNo: 'agent002' })
  assert.equal(s.eligible, false)
  assert.deepEqual(s.claimableIndices, [])
})

test('a voter still gets every reached milestone they have not claimed', async () => {
  const claims = [{ agent_no: 'AGENT001', event_id: 'vma_2026', milestone_index: 1 }]
  const s = await getCommunityChestStatus(fakeDb({ votes: VOTES, claims }), CONTENT, { agentNo: 'agent001' })
  assert.equal(s.eligible, true)
  assert.deepEqual(s.claimableIndices, [0, 2])
})

test('openCommunityChest refuses a non-voter before touching the database function', async () => {
  const db = fakeDb({ votes: VOTES })
  const res = await openCommunityChest(db, CONTENT, { agentNo: 'AGENT900', milestoneIndex: 0 })
  assert.deepEqual(res, { success: false, error: 'not_eligible' })
  assert.equal(db.rpcCalls.length, 0)
})

test('openCommunityChest still opens for a voter', async () => {
  const db = fakeDb({ votes: VOTES })
  const res = await openCommunityChest(db, CONTENT, { agentNo: 'AGENT001', milestoneIndex: 0 })
  assert.equal(res.success, true)
  assert.equal(db.rpcCalls.length, 1)
})

// ── SQL: rc_vma_community_chest_open as 20261205120000 defines it ─────────
const ROOT = new URL('../../../', import.meta.url)
const MIGRATION = readFileSync(new URL('migrations/20261205120000_rc_vma_community_chest_voters_only.sql', ROOT), 'utf8')
const modulePath = process.env.PGLITE_MODULE
const skip = modulePath ? false : 'set PGLITE_MODULE to run the SQL suite'

const SCHEMA = `
create role anon; create role authenticated; create role service_role;
create table rc_config (key text primary key, value jsonb);
insert into rc_config values ('vma_community_chest', '{"rewards":[{"kind":"charge_cell","weight":1}]}');
create table rc_vma_votes (id bigserial primary key, agent_no text, event_id text, votes_logged integer, verify_status text);
create table rc_vma_community_chest_claims (
  agent_no text, event_id text, milestone_index integer, claimed_at timestamptz default now(),
  primary key (agent_no, event_id, milestone_index));
create table rc_players (agent_no text primary key, charge_cells integer default 0, streak_freeze_charges integer,
  deadline_extension_charges integer, wings integer);
create table rc_badge_catalog (id text primary key, active boolean);
create table rc_badges (agent_no text, badge_id text);
create table rc_xp_ledger (agent_no text, amount integer, source text, dedup_key text unique, meta jsonb);
create table rc_player_items (agent_no text, item_id text);
create function rc_award_badge(a text, b text) returns void language sql as $$ select $$;
insert into rc_players (agent_no) values ('AGENT001'), ('AGENT002'), ('AGENT900');
insert into rc_vma_votes (agent_no, event_id, votes_logged, verify_status) values
  ('AGENT001', 'vma_2026', 400, 'verified'), ('AGENT002', 'vma_2026', 5, 'pending');
`

test('SQL: the claim function refuses non-voters and still rewards voters', { skip }, async () => {
  const { PGlite } = await import(pathToFileURL(modulePath).href)
  const db = new PGlite()
  await db.exec(SCHEMA)
  await db.exec(MIGRATION)
  const open = async (agent) => (await db.query(
    `select rc_vma_community_chest_open($1, 'vma_2026', 0, 150) r`, [agent])).rows[0].r

  assert.deepEqual(await open('AGENT900'), { success: false, error: 'not_eligible' })
  assert.deepEqual(await open('AGENT002'), { success: false, error: 'not_eligible' }, 'pending vote only')
  const claims = (await db.query(`select count(*)::int n from rc_vma_community_chest_claims`)).rows[0].n
  assert.equal(claims, 0, 'a refused claim records nothing')

  const ok = await open('AGENT001')
  assert.equal(ok.success, true)
  assert.ok(ok.rewards.length >= 1)
  assert.equal((await open('AGENT001')).error, 'already_claimed')
  const cells = (await db.query(`select charge_cells from rc_players where agent_no = 'AGENT001'`)).rows[0].charge_cells
  assert.equal(cells, ok.rewards.length)
  await db.close()
})
