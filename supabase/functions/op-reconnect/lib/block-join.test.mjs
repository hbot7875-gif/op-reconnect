// A block either way keeps an agent off the other's team on every way in:
// invite accept (incl. Bulletin plan invites), shared links and saved invites.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { blockedWithTeam } from './social-blocks.ts'

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

/** Minimal stand-in for the supabase client: blocks rows + team rows. */
function fakeDb({ blocks = [], team = [], failBlocks = false } = {}) {
  const reads = []
  return {
    reads,
    from(table) {
      const filters = []
      const q = {
        select() { return q },
        eq(col, val) { filters.push([col, val]); return q },
        then(res, rej) {
          reads.push(table)
          if (table === 'rc_social_blocks') {
            if (failBlocks) return Promise.resolve({ data: null, error: { message: 'down' } }).then(res, rej)
            const [[col, val]] = filters
            const data = blocks.filter((b) => b[col] === val)
            return Promise.resolve({ data, error: null }).then(res, rej)
          }
          if (table === 'rc_reconnect_participants') {
            const m = filters.find(([c]) => c === 'mission_id')?.[1]
            const data = team.filter((r) => r.mission_id === m && r.status === 'joined')
            return Promise.resolve({ data, error: null }).then(res, rej)
          }
          return Promise.resolve({ data: [], error: null }).then(res, rej)
        },
      }
      return q
    },
  }
}

const team = [
  { mission_id: 'm1', agent_no: 'A', status: 'joined' },
  { mission_id: 'm1', agent_no: 'B', status: 'joined' },
  { mission_id: 'm1', agent_no: 'X', status: 'invited' },
]

test('no blocks: joins normally, without reading the team', async () => {
  const db = fakeDb({ team })
  assert.equal(await blockedWithTeam(db, 'D', 'm1', ['A']), false)
  assert.ok(!db.reads.includes('rc_reconnect_participants'))
})

test('blocked by a team member, either direction', async () => {
  assert.equal(await blockedWithTeam(fakeDb({ team, blocks: [{ agent_no: 'B', blocked_no: 'D' }] }), 'D', 'm1'), true)
  assert.equal(await blockedWithTeam(fakeDb({ team, blocks: [{ agent_no: 'D', blocked_no: 'B' }] }), 'D', 'm1'), true)
})

test('blocked with the inviter / link owner', async () => {
  assert.equal(await blockedWithTeam(fakeDb({ team: [], blocks: [{ agent_no: 'Z', blocked_no: 'D' }] }), 'D', 'm1', ['Z']), true)
})

test('a block with someone not on the team (or only invited) does not stop the join', async () => {
  assert.equal(await blockedWithTeam(fakeDb({ team, blocks: [{ agent_no: 'Q', blocked_no: 'D' }] }), 'D', 'm1', ['A']), false)
  assert.equal(await blockedWithTeam(fakeDb({ team, blocks: [{ agent_no: 'X', blocked_no: 'D' }] }), 'D', 'm1'), false)
})

test('unreadable blocks throw, so callers fail closed', async () => {
  await assert.rejects(blockedWithTeam(fakeDb({ team, failBlocks: true }), 'D', 'm1'))
})

/** Body of a top-level function (from its signature to the next top-level one). */
function body(src, name) {
  const i = src.indexOf(`export async function ${name}(`)
  assert.ok(i >= 0, name)
  const j = src.indexOf('\nexport ', i + 10)
  return src.slice(i, j < 0 ? undefined : j)
}

test('every join path checks the team before joining, and fails closed', () => {
  const qi = read('./quest-invites.ts')
  const rm = read('./reconnect-missions.ts')
  const bl = read('./bulletin.ts')

  const join = body(qi, 'joinQuestByInvite')
  assert.ok(join.indexOf('blockedWithTeam(') > 0 && join.indexOf('blockedWithTeam(') < join.indexOf("rpc('rc_quest_join'"), 'link join checks first')
  assert.match(join, /blockedWithTeam\(supabase, agentNo, mission\.id, \[share\.created_by\]\)\.catch\(\(\) => true\)/)

  const accept = body(rm, 'respondReconnectInvite')
  const at = accept.indexOf('blockedWithTeam(')
  assert.ok(at > accept.indexOf('if (!accept)'), 'declining still works')
  assert.ok(at < accept.indexOf("rpc('rc_quest_join'") && at < accept.indexOf("rpc('rc_reconnect_accept_invite'"), 'both accept paths are behind the check')
  assert.match(accept, /blockedWithTeam\(supabase, agentNo, mission\.id, \[invite\.invited_by\]\)\.catch\(\(\) => true\)/)

  assert.match(body(qi, 'resolveQuestInvite'), /blockedWithTeam\([^)]*\)\.catch\(\(\) => true\)\) state = 'team_ended'/)
  assert.match(body(qi, 'evaluateSavedInvites'), /blockedWithTeam\(supabase, agentNo, pick\.missionId\)\.catch\(\(\) => true\)\) pick = null/)
  assert.match(body(bl, 'deliverPlan'), /blockedWithTeam\(supabase, no, mission\.id, \[me\]\)\.catch\(\(\) => true\)/)
})
