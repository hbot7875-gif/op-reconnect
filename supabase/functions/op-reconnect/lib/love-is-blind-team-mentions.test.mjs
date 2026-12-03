// IS LOVE BLIND? Team GCs: @mentions (own side, stable member keys) and the
// five quick reactions.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createLibService } from './love-is-blind-service.js'
import { memStore } from './love-is-blind-test-store.mjs'
import { teamMem } from './love-is-blind-team-test-store.mjs'
import { withMentions } from './love-is-blind-team.js'
import { checkChatText } from './battle-text-filter.js'

const T = (iso) => Date.parse(iso)

async function setup() {
  const names = [['L1', 'Moonlit Comet'], ['L2', 'Golden Hour'], ['L3', 'Spring Day'], ['P1', 'Agent Jin']]
  const store = memStore({ names })
  teamMem(store)
  let now = T('2026-11-28T12:00:00+05:30')
  store.s.clockNow = () => now
  const svc = createLibService(store, () => now)
  for (const [a, team] of [['L1', 'love'], ['L2', 'love'], ['L3', 'love'], ['P1', 'people']]) { await svc.startChoice({ agentNo: a }); await svc.chooseTeam({ agentNo: a, team }) }
  now = T('2026-12-03T11:00:00+05:30')
  const key = (a) => store.s.members.get(a).member_key
  return { store, svc, key, rename: (a, n) => store.s.names.set(a, n) }
}

test('withMentions: picked names pass the filter, typed @handles still do not', () => {
  const picks = [{ key: 'k1', agentNo: 'L2', label: '@Golden Hour' }]
  const ok = withMentions('hey @Golden Hour stream now', picks)
  assert.equal(ok.ok, true)
  assert.equal(ok.value, 'hey @Golden Hour stream now')
  assert.deepEqual(ok.mentions, [{ key: 'k1', agentNo: 'L2', pos: 4, len: 12 }])
  assert.equal(ok.value.slice(4, 16), '@Golden Hour')
  assert.equal(withMentions('hey @someone', picks).reason, 'link') // not picked
  assert.equal(withMentions('@Golden Hour and @someone', picks).reason, 'link')
  assert.equal(withMentions('plain words', []).ok, true)
  // Same rules as before for everything else.
  assert.equal(withMentions('see bts.com @Golden Hour', picks).reason, checkChatText('see bts.com').reason)
})

test('send: own side only, never yourself; the feed shows the current codename', async () => {
  const { store, svc, key, rename } = await setup()
  const r = await svc.teamChatSend({ agentNo: 'L1', body: '@Golden Hour @Spring Day go go', mentions: [{ key: key('L2'), label: '@Golden Hour' }, { key: key('L3'), label: '@Spring Day' }, { key: key('L1'), label: '@Moonlit Comet' }] })
  assert.equal(r.success, true)
  assert.deepEqual(store.s.tments.map((x) => x.agent_no).sort(), ['L2', 'L3'])
  // The other side's member can't be mentioned (and the @ text is then refused).
  const bad = await svc.teamChatSend({ agentNo: 'L1', body: 'hi @Agent Jin', mentions: [{ key: key('P1'), label: '@Agent Jin' }] })
  assert.equal(bad.success, false)
  assert.equal(bad.reason, 'link')
  // A rename: the stored mention follows the member key.
  rename('L2', 'Golden Hour 7')
  const feed = await svc.teamChatFeed({ agentNo: 'L3' })
  const m = feed.messages.find((x) => x.id === r.id)
  assert.deepEqual(m.mentions.map((x) => [x.name, x.pos, x.len, x.me]), [['Golden Hour 7', 0, 12, false], ['Spring Day', 13, 11, true]])
  assert.ok(!JSON.stringify(feed).includes('"L2"'), 'no agent numbers in the feed')
})

test('the bell lists unread mentions; reading the chat clears them', async () => {
  const { svc, key } = await setup()
  const r = await svc.teamChatSend({ agentNo: 'L1', body: 'ready @Golden Hour?', mentions: [{ key: key('L2'), label: '@Golden Hour' }] })
  const u = await svc.teamUnreadCount({ agentNo: 'L2' })
  assert.deepEqual(u.mentions, [{ id: r.id, by: 'Moonlit Comet', snippet: 'ready @Golden Hour?' }])
  assert.equal(u.unread, 1)
  assert.deepEqual((await svc.teamUnreadCount({ agentNo: 'L3' })).mentions, [])
  assert.deepEqual((await svc.getEvent({ agentNo: 'L2' })).teamChat.mentions.map((x) => x.id), [r.id])
  await svc.teamChatFeed({ agentNo: 'L2' })
  assert.deepEqual((await svc.teamUnreadCount({ agentNo: 'L2' })).mentions, [])
})

test('Team GC reactions: the five quick ones only', async () => {
  const { svc } = await setup()
  const r = await svc.teamChatSend({ agentNo: 'L1', body: 'go team' })
  for (const e of ['👍', '😂', '💜', '😭', '🥀']) assert.equal((await svc.teamChatReact({ agentNo: 'L2', messageId: r.id, emoji: e })).success, true, e)
  assert.equal((await svc.teamChatReact({ agentNo: 'L2', messageId: r.id, emoji: '💀' })).error, 'bad_request')
  const m = (await svc.teamChatFeed({ agentNo: 'L2' })).messages.find((x) => x.id === r.id)
  assert.deepEqual(m.myReactions.sort(), ['👍', '😂', '💜', '😭', '🥀'].sort())
})
