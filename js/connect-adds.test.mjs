import test from 'node:test'
import assert from 'node:assert/strict'
import { connectAddsView, unseenConnectAdds, connectAddsLine, connectBell, unseenNewUsernames, newUsernamesLine, connectRemind, connectRemindLine } from '../supabase/functions/op-reconnect/lib/connect-adds-rules.js'

const marks = [
  { agent_no: 'AGENT0002', created_at: '2026-12-05T08:00:00Z' },
  { agent_no: 'AGENT0003', created_at: '2026-12-05T07:00:00Z' },
  { agent_no: 'AGENT0009', created_at: '2026-12-04T07:00:00Z' },
]
const players = [{ agent_no: 'AGENT0002', codename: 'Moonlit Comet' }, { agent_no: 'AGENT0003', codename: 'Lilac Moon' }]

test('codenames only, newest first, no agent numbers', () => {
  const v = connectAddsView(marks, players)
  assert.equal(v.latestAt, '2026-12-05T08:00:00.000Z')
  assert.deepEqual(v.recent.map((r) => r.name), ['Moonlit Comet', 'Lilac Moon', 'An ARMY'])
  assert.ok(!JSON.stringify(v).includes('AGENT'))
  assert.equal(connectAddsView([], players), null)
})

test('only adds after the last seen time ring the bell', () => {
  const v = connectAddsView(marks, players)
  assert.equal(unseenConnectAdds(v, null).length, 3)
  assert.equal(unseenConnectAdds(v, '2026-12-05T07:30:00.000Z').length, 1)
  assert.equal(unseenConnectAdds(v, v.latestAt).length, 0)
  assert.equal(unseenConnectAdds(null, null).length, 0)
})

test('bell line', () => {
  const v = connectAddsView(marks, players)
  assert.equal(connectAddsLine(unseenConnectAdds(v, null)), 'Moonlit Comet and 2 others added your username')
  assert.equal(connectAddsLine(unseenConnectAdds(v, '2026-12-05T07:30:00.000Z')), 'Moonlit Comet added your username')
  assert.equal(connectAddsLine([]), '')
})

const newcomers = [
  { agent_no: 'AGENT0001', name: 'Golden Hour', at: '2026-12-05T09:00:00.000Z' },
  { agent_no: 'AGENT0004', name: 'Winter Bear', at: '2026-12-05T08:30:00.000Z' },
  { agent_no: 'AGENT0005', name: 'Stay Gold', at: '2026-12-04T08:30:00.000Z' },
]

test('new usernames: never your own, codenames only, grouped line', () => {
  const b = connectBell(null, newcomers, 'agent0001')
  assert.deepEqual(b.newUsers.map((r) => r.name), ['Winter Bear', 'Stay Gold'])
  assert.equal(b.newLatestAt, '2026-12-05T08:30:00.000Z')
  assert.deepEqual(b.recent, [])
  assert.ok(!JSON.stringify(b).includes('AGENT'))
  assert.equal(newUsernamesLine(unseenNewUsernames(b, null)), 'Winter Bear and 1 other ARMY shared their usernames')
  assert.equal(newUsernamesLine(unseenNewUsernames(b, '2026-12-05T00:00:00Z')), 'Winter Bear shared their username')
  assert.equal(unseenNewUsernames(b, b.newLatestAt).length, 0)
  assert.equal(connectBell(null, [newcomers[0]], 'AGENT0001'), null)
  assert.equal(connectBell(null, [], 'AGENT0001'), null)
  assert.deepEqual(connectBell(null, [], 'AGENT0001', false), { sharing: false, latestAt: null, recent: [], newUsers: [], newLatestAt: null })
})

test('adds and new usernames travel together', () => {
  const b = connectBell(connectAddsView(marks, players), newcomers, 'AGENT0001')
  assert.equal(b.recent.length, 3)
  assert.equal(b.newUsers.length, 2)
})

test('reminder: only for agents not sharing, before/during voting, once per phase', () => {
  const off = connectBell(null, [], 'AGENT0001', false)
  const on = connectBell(null, newcomers, 'AGENT0009', true)
  const before = { phase: 'before', ms: 1 }
  assert.deepEqual(connectRemind(off, before, null), { phase: 'before' })
  assert.equal(connectRemind(off, before, 'before'), null)
  assert.deepEqual(connectRemind(off, { phase: 'open' }, 'before'), { phase: 'open' })
  assert.equal(connectRemind(off, { phase: 'ended' }, null), null)
  assert.equal(connectRemind(on, before, null), null)
  assert.equal(connectRemind(null, before, null), null)
  assert.equal(connectRemindLine('before', '2d 8h'), 'GDA voting starts in 2d 8h! Add your CHOEAEDOL username, get more friends and exchange hearts.')
  assert.match(connectRemindLine('open', ''), /^GDA voting is on now!/)
})
