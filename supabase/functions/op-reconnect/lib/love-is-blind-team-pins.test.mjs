// IS LOVE BLIND? Team GCs: admin pins (several, typed or a chat message with
// a jump back) and Spotify / Apple Music links (the only links allowed).
import test from 'node:test'
import assert from 'node:assert/strict'
import { createLibService } from './love-is-blind-service.js'
import { memStore } from './love-is-blind-test-store.mjs'
import { teamMem } from './love-is-blind-team-test-store.mjs'
import { withMentions, teamPinsOf, PIN_LIMIT } from './love-is-blind-team.js'

const T = (iso) => Date.parse(iso)
const SP = 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc123'
const AM = 'https://music.apple.com/in/album/golden/1754817321?i=1754817327'

async function setup() {
  const store = memStore({ names: [['L1', 'Moonlit Comet'], ['L2', 'Golden Hour'], ['P1', 'Agent Jin']] })
  teamMem(store)
  let now = T('2026-11-28T12:00:00+05:30')
  store.s.clockNow = () => now
  const svc = createLibService(store, () => now)
  for (const [a, team] of [['L1', 'love'], ['L2', 'love'], ['P1', 'people']]) { await svc.startChoice({ agentNo: a }); await svc.chooseTeam({ agentNo: a, team }) }
  now = T('2026-12-03T12:00:00+05:30')
  return { store, svc, tick: () => { now += 1000 } }
}

test('Spotify and Apple Music links pass in Team GCs; other links still do not', () => {
  assert.deepEqual(withMentions(`stream this ${SP}`, []), { ok: true, value: `stream this ${SP}`, mentions: [] })
  assert.equal(withMentions(`${AM} and ${SP}`, []).ok, true)
  assert.equal(withMentions('see https://youtube.com/watch?v=1', []).reason, 'link')
  assert.equal(withMentions(`${SP} also bts.com`, []).reason, 'link')
  assert.equal(withMentions('https://open.spotify.com/artist/3Nrfpe0tUJi4K4DXYWgMUX', []).reason, 'link')
  // At most two music links in one message.
  assert.equal(withMentions(`${SP} ${SP} ${SP}`, []).reason, 'link')
})

test('admin pins: typed and from a message (with a jump), up to the limit; unpin one; the side only', async () => {
  const { store, svc, tick } = await setup()
  const sent = await svc.teamChatSend({ agentNo: 'L2', body: `focus playlist ${SP}` })
  assert.equal(sent.success, true)
  assert.equal((await svc.adminRoom({ pinTeam: 'love', pin: 'Debate at 6 PM, be there ♡' })).success, true)
  tick()
  assert.equal((await svc.adminRoom({ pinTeam: 'love', pinMessage: sent.id })).success, true)
  assert.equal((await svc.adminRoom({ pinTeam: 'love', pinMessage: sent.id })).error, 'already_pinned')
  assert.equal((await svc.adminRoom({ pinTeam: 'people', pinMessage: sent.id })).error, 'not_found') // the other side's message
  const feed = await svc.teamChatFeed({ agentNo: 'L1' })
  assert.deepEqual(feed.pins.map((p) => [p.body.slice(0, 14), p.messageId, p.by]), [['focus playlist', sent.id, 'Golden Hour'], ['Debate at 6 PM', null, null]])
  assert.equal(feed.pin.body, feed.pins[0].body) // older clients
  assert.deepEqual((await svc.teamChatFeed({ agentNo: 'P1' })).pins, [])
  tick(); await svc.adminRoom({ pinTeam: 'love', pin: 'third' })
  tick(); assert.equal((await svc.adminRoom({ pinTeam: 'love', pin: 'fourth' })).error, 'pin_limit')
  assert.equal(teamPinsOf(await store.room(), 'love').length, PIN_LIMIT)
  const typed = teamPinsOf(await store.room(), 'love').find((p) => p.body === 'third')
  await svc.adminRoom({ pinTeam: 'love', unpin: typed.id })
  assert.deepEqual(teamPinsOf(await store.room(), 'love').map((p) => p.body.slice(0, 5)), ['focus', 'Debat'])
  await svc.adminRoom({ pinTeam: 'love', pin: '' }) // clear all
  assert.deepEqual(teamPinsOf(await store.room(), 'love'), [])
})

test('an older single pin still reads', () => {
  assert.deepEqual(teamPinsOf({ team_pins: { love: { body: 'hi', at: 'x' } } }, 'love'), [{ id: 'p0', body: 'hi', at: 'x', messageId: null, by: null }])
})
