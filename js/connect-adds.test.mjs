import test from 'node:test'
import assert from 'node:assert/strict'
import { connectAddsView, unseenConnectAdds, connectAddsLine } from '../supabase/functions/op-reconnect/lib/connect-adds-rules.js'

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
