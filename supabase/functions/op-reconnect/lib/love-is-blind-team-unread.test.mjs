// IS LOVE BLIND? Team GC on the bell: the count after a doorbell ring is the
// same capped "unread from others" the event view carries, own side only.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createLibService } from './love-is-blind-service.js'
import { memStore } from './love-is-blind-test-store.mjs'
import { teamMem } from './love-is-blind-team-test-store.mjs'

const T = (iso) => Date.parse(iso)

async function setup() {
  const store = memStore({ names: [['L1', 'Moonlit Comet'], ['L2', 'Golden Hour'], ['P1', 'Agent Jin'], ['N1', 'New Friend']] })
  teamMem(store)
  let now = T('2026-11-28T12:00:00+05:30')
  store.s.clockNow = () => now
  const svc = createLibService(store, () => now)
  for (const [a, team] of [['L1', 'love'], ['L2', 'love'], ['P1', 'people']]) { await svc.startChoice({ agentNo: a }); await svc.chooseTeam({ agentNo: a, team }) }
  now = T('2026-12-03T10:00:00+05:30')
  let id = 0
  const post = (agent_no, team) => store.s.tmsgs.push({ id: ++id, team, agent_no, body: `m${id}`, reply_to: null, status: 'visible', created_at: new Date(now).toISOString() })
  return { store, svc, post }
}

test('counts own side, others only; reading the chat clears it; no side means 0', async () => {
  const { store, svc, post } = await setup()
  post('L2', 'love'); post('L2', 'love'); post('L1', 'love'); post('P1', 'people')
  assert.deepEqual(await svc.teamUnreadCount({ agentNo: 'L1' }), { success: true, unread: 2, mentions: [] }) // not their own, not the other side's
  assert.equal((await svc.teamUnreadCount({ agentNo: 'L2' })).unread, 1)
  assert.equal((await svc.teamUnreadCount({ agentNo: 'P1' })).unread, 0)
  assert.deepEqual(await svc.teamUnreadCount({ agentNo: 'N1' }), { success: true, unread: 0 })
  // Same number the event view's Team badge carries.
  const ev = await svc.getEvent({ agentNo: 'L1' })
  assert.equal(ev.teamChat.unread, 2)
  // Opening the chat moves the read marker: the bell's count goes to 0.
  const feed = await svc.teamChatFeed({ agentNo: 'L1' })
  assert.equal(feed.success, true)
  assert.equal((await svc.teamUnreadCount({ agentNo: 'L1' })).unread, 0)
  assert.ok(store.s.members.get('L1').team_read_id >= 3)
})

test('the count is capped at 10 (shown as 10+)', async () => {
  const { svc, post } = await setup()
  for (let i = 0; i < 14; i++) post('L2', 'love')
  assert.equal((await svc.teamUnreadCount({ agentNo: 'L1' })).unread, 10)
})
