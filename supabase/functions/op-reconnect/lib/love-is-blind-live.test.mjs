// LOVE IS BLIND? Phase 2 through the service: debate room, participation
// scoring with unequal teams, moderation, tally run and live summary.
// Uses the in-memory store in love-is-blind-test-store.mjs.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createLibService } from './love-is-blind-service.js'
import { memStore } from './love-is-blind-test-store.mjs'

const T = (iso) => Date.parse(iso)
const LIVE = '2026-12-03T18:03:00+05:30'

async function live(nowIso = LIVE) {
  const store = memStore()
  let now = T('2026-11-28T12:00:00+05:30')
  const svc = createLibService(store, () => now)
  store.s.cfg = { debateEnabled: true }
  const join = async (a, team) => { await svc.startChoice({ agentNo: a }); await svc.chooseTeam({ agentNo: a, team }) }
  for (let i = 0; i < 10; i++) await join(`LOVE${i}`, 'love')
  for (let i = 0; i < 4; i++) await join(`PPL${i}`, 'people')
  now = T(nowIso)
  return { store, svc, setNow: (iso) => { now = T(iso) }, join }
}

test('the room is shut until the admin switches the live debate on', async () => {
  const { svc, store } = await live()
  store.s.cfg = {}
  assert.equal((await svc.chatSend({ agentNo: 'LOVE0', round: 1, body: 'Love is blind, obviously' })).error, 'debate_off')
  assert.equal((await svc.chatFeed({ agentNo: 'LOVE0', round: 1 })).error, 'debate_off')
})

test('rounds open and close on time; earlier rounds stay readable; any round can be joined', async () => {
  const { svc, setNow } = await live('2026-12-03T17:59:00+05:30')
  assert.equal((await svc.chatSend({ agentNo: 'LOVE0', round: 1, body: 'Too early to argue here' })).error, 'room_closed')
  setNow('2026-12-03T18:00:00+05:30')
  assert.equal((await svc.chatSend({ agentNo: 'LOVE0', round: 1, body: 'Love really is blind, people' })).success, true)
  assert.equal((await svc.chatSend({ agentNo: 'LOVE0', round: 2, body: 'Round two is not open yet' })).error, 'room_closed')
  setNow('2026-12-03T18:12:00+05:30')
  assert.equal((await svc.chatSend({ agentNo: 'LOVE1', round: 1, body: 'Sneaking in after the close' })).error, 'room_closed')
  const feed = await svc.chatFeed({ agentNo: 'PPL0', round: 1 })
  assert.equal(feed.status, 'closed'); assert.equal(feed.messages.length, 1)
  assert.match(feed.question, /blind people/)
  setNow('2026-12-03T20:31:00+05:30')
  assert.equal((await svc.chatSend({ agentNo: 'PPL0', round: 2, body: 'Missed round one, here for two!' })).success, true)
  setNow('2026-12-03T22:30:30+05:30')
  assert.equal((await svc.chatSend({ agentNo: 'PPL1', round: 3, body: 'Only made it to the last round' })).success, true)
})

test('many agents at once; replies; one argument per agent counts', async () => {
  const { svc } = await live()
  const sends = []
  for (let i = 0; i < 10; i++) sends.push(svc.chatSend({ agentNo: `LOVE${i}`, round: 1, body: `Love made me ignore it all, take ${i}` }))
  for (let i = 0; i < 4; i++) sends.push(svc.chatSend({ agentNo: `PPL${i}`, round: 1, body: i === 3 ? 'lol' : `They saw the flags and chose to ignore ${i}` }))
  const res = await Promise.all(sends)
  assert.ok(res.every((r) => r.success))
  assert.equal(res[13].counts, false, '"lol" is chat, not an argument')
  const r2 = await svc.chatSend({ agentNo: 'LOVE0', round: 1, body: 'And another thing about love here', replyTo: 11 })
  assert.equal(r2.success, true)
  assert.equal(r2.counts, true, 'a second real argument is still "counts" for the message, but the agent is counted once')
  const feed = await svc.chatFeed({ agentNo: 'LOVE0', round: 1 })
  assert.equal(feed.messages.length, 15)
  const reply = feed.messages.find((m) => m.id === r2.id)
  assert.equal(reply.replyTo.team, 'people'); assert.match(reply.replyTo.body, /ignore/)
  assert.equal(JSON.stringify(feed).includes('LOVE0"'), false, 'no agent numbers in the room')
  assert.equal(feed.messages.find((m) => !m.mine).counts, undefined, 'others don’t see who counted')
  const v = await svc.getEvent({ agentNo: 'LOVE0' })
  const r1 = v.debate.rounds[0]
  assert.deepEqual(r1.participants, { love: 10, people: 3 }, 'one People agent only said "lol"; LOVE0’s two arguments count once')
  assert.equal(r1.winner, null, 'no winner while the round is live')
  assert.equal(v.debate.argued, 1)
})

test('copies don’t count twice; unequal teams are scored by share, not headcount', async () => {
  const { svc, setNow } = await live()
  for (let i = 0; i < 4; i++) await svc.chatSend({ agentNo: `LOVE${i}`, round: 1, body: 'Love is blind and that is that!' })
  for (let i = 0; i < 3; i++) await svc.chatSend({ agentNo: `PPL${i}`, round: 1, body: `People choose blindness on purpose ${i}` })
  setNow('2026-12-03T18:13:00+05:30')
  const r1 = (await svc.getEvent({ agentNo: 'PPL0' })).debate.rounds[0]
  // Love: four copies of one line = 1 argument of 10 members. People: 3 of 4.
  assert.deepEqual(r1.participants, { love: 1, people: 3 })
  assert.equal(r1.winner, 'people'); assert.deepEqual(r1.points, { love: 0, people: 10 })
})

test('team size is frozen at the round’s close: later sign-ups don’t change it', async () => {
  const { svc, setNow, join } = await live()
  for (let i = 0; i < 3; i++) await svc.chatSend({ agentNo: `PPL${i}`, round: 1, body: `People choose blindness on purpose ${i}` })
  for (let i = 0; i < 5; i++) await svc.chatSend({ agentNo: `LOVE${i}`, round: 1, body: `Love blinds everyone eventually ${i}` })
  setNow('2026-12-03T18:30:00+05:30')
  for (let i = 0; i < 20; i++) await join(`LATE${i}`, 'people')
  const r1 = (await svc.getEvent({ agentNo: 'PPL0' })).debate.rounds[0]
  assert.deepEqual(r1.members, { love: 10, people: 4 })
  assert.equal(r1.winner, 'people', '3/4 beats 5/10')
})

test('reports hide after three; admin removes, restores, mutes, pauses, closes', async () => {
  const { svc, store } = await live()
  const { id } = await svc.chatSend({ agentNo: 'LOVE0', round: 1, body: 'Something people did not like' })
  for (const a of ['PPL0', 'PPL1', 'PPL2']) await svc.chatReport({ agentNo: a, messageId: id, reason: 'harassment' })
  let feed = await svc.chatFeed({ agentNo: 'PPL3', round: 1 })
  assert.equal(feed.messages.length, 0); assert.deepEqual(feed.hidden, [id])
  assert.equal((await svc.chatReport({ agentNo: 'PPL3', messageId: id, reason: 'nope' })).error, 'bad_request')
  await svc.adminModerate({ action: 'adminLibModerate', messageId: id, op: 'restore' })
  assert.equal((await svc.chatFeed({ agentNo: 'PPL3', round: 1 })).messages.length, 1)
  await svc.adminModerate({ action: 'adminLibModerate', messageId: id, op: 'remove' })
  assert.equal((await svc.chatFeed({ agentNo: 'PPL3', round: 1 })).messages.length, 0)
  assert.ok((await svc.adminMute({ agentNo: 'LOVE1', minutes: '60' })).until)
  assert.ok((await svc.chatFeed({ agentNo: 'LOVE1', round: 1 })).mutedUntil)
  await svc.adminRoom({ paused: true })
  assert.equal((await svc.chatSend({ agentNo: 'LOVE2', round: 1, body: 'Paused room should refuse this' })).error, 'room_paused')
  await svc.adminRoom({ paused: false, closeRound: 1 })
  assert.deepEqual((await store.room()).closed_rounds, [1])
  assert.equal((await svc.chatFeed({ agentNo: 'PPL3', round: 1 })).status, 'closed')
  assert.ok(store.s.audit.some((a) => a.action === 'agent_muted') && store.s.audit.some((a) => a.action === 'message_remove'))
})

test('chat text is filtered before it reaches the room', async () => {
  const { svc } = await live()
  assert.equal((await svc.chatSend({ agentNo: 'LOVE0', round: 1, body: 'visit https://spam.example now' })).reason, 'link')
  assert.equal((await svc.chatSend({ agentNo: 'LOVE0', round: 1, body: 'my number is AGENT 123' })).reason, 'agent_number')
  assert.equal((await svc.chatSend({ agentNo: 'LOVE0', round: 1, body: 'x'.repeat(201) })).reason, 'too_long')
  assert.equal((await svc.chatSend({ agentNo: 'LOVE0', round: 1, body: '<img src=x onerror=alert(1)>' })).success, true, 'stored as plain text; the page escapes it')
})

test('tally run: totals, invite points, live summary, provisional overall; never double counts', async () => {
  const { svc, store, setNow } = await live('2026-12-03T23:00:00+05:30')
  const S = (iso) => Math.floor(Date.parse(iso) / 1000)
  const t0 = S('2026-12-03T15:00:00+05:30')
  store.s.scrobbles = [
    ...Array.from({ length: 6 }, (_, i) => ({ agent_no: 'LOVE0', track_name: 'Love Is Blind (feat. Jung Kook)', artist_name: 'CODE KUNST', listened_at: t0 + i * 200, source: 'musicat' })),
    ...Array.from({ length: 3 }, (_, i) => ({ agent_no: 'PPL0', track_name: 'Haegeum', artist_name: 'Agust D', listened_at: t0 + i * 200, source: 'statsfm' })),
    // PPL0 completes 2 Rap Line sets (3 Haegeum, 2 Wild Flower, 2 Killin' It Girl).
    ...Array.from({ length: 2 }, (_, i) => ({ agent_no: 'PPL0', track_name: 'Wild Flower (with youjeen)', artist_name: 'RM', listened_at: t0 + 1000 + i * 200, source: 'statsfm' })),
    ...Array.from({ length: 2 }, (_, i) => ({ agent_no: 'PPL0', track_name: "Killin' It Girl (feat. GloRilla)", artist_name: 'j-hope, GloRilla', listened_at: t0 + 2000 + i * 200, source: 'statsfm' })),
    { agent_no: 'NEW1', track_name: 'Love Is Blind', artist_name: 'CODE KUNST', listened_at: t0, source: 'lb-like' },
    ...Array.from({ length: 4 }, (_, i) => ({ agent_no: 'NEW1', track_name: 'Wild Flower (with youjeen)', artist_name: 'RM', listened_at: t0 + 300 + i * 300, source: 'lb-like' })),
  ]
  await svc.attributeInvite('NEW1', store.s.members.get('LOVE0').invite_code)
  const r = await svc.runTally()
  assert.equal(r.success, true); assert.equal(r.inviteChanges, 1)
  assert.deepEqual([store.s.invites.get('NEW1').status, store.s.invites.get('NEW1').points], ['qualified', 1])
  const v = await svc.getEvent({ agentNo: 'LOVE0' })
  assert.equal(v.streaming.teams.love.points, 18, '6 Love Is Blind × 3'); assert.equal(v.streaming.teams.people.points, 2, '2 completed sets')
  assert.equal(v.streaming.teams.people.rapline, 7, 'raw Rap Line streams kept apart'); assert.equal(v.streaming.teams.people.sets, 2)
  assert.equal((await svc.getEvent({ agentNo: 'PPL0' })).streaming.me.sets, 2)
  assert.equal(v.streaming.me.lib, 6)
  assert.equal(v.streaming.combined.lib, 7, 'a player without a side still shows in the combined plays')
  assert.ok(v.streaming.lastSyncAt)
  assert.equal(v.invites.points, 1)
  assert.deepEqual(v.overall.invites, { love: 1, people: 0 }, 'LOVE0 invited NEW1: +1 to Love')
  assert.equal(v.overall.final, false); assert.equal(v.overall.streaming.love, 18); assert.equal(v.overall.streaming.people, 2)
  assert.equal(v.overall.total.love, v.overall.streaming.love + v.overall.debate.love + v.overall.invites.love + v.overall.gda.love, 'team score = streaming + debate + invites + CHOEAEDOL')
  // LOVE0 adds a CHOEAEDOL username: +1 to Love straight away.
  const before = v.overall.total.love
  await svc.setChoeaedol({ agentNo: 'LOVE0', username: 'love_zero' })
  const v2 = await svc.getEvent({ agentNo: 'LOVE0' })
  assert.deepEqual(v2.overall.gda, { love: 1, people: 0 })
  assert.equal(v2.overall.total.love, before + 1)
  await svc.runTally()
  assert.equal((await svc.getEvent({ agentNo: 'LOVE0' })).streaming.teams.love.points, 18)
  setNow('2026-12-03T12:00:00+05:30')
  assert.equal((await svc.getEvent({ agentNo: 'LOVE0' })).streaming, null)
  // Closer to You (05:30 IST) starts the count before release; nothing before it.
  assert.equal((await svc.runTally()).skipped, undefined)
  setNow('2026-12-03T05:29:00+05:30')
  assert.equal((await svc.runTally()).skipped, true)
})

test('reactions: toggle, counts for everyone, mine marked; only while the round is open', async () => {
  const { svc, setNow } = await live()
  const { id } = await svc.chatSend({ agentNo: 'PPL0', round: 1, body: 'People see the flags and ignore them' })
  assert.equal((await svc.chatReact({ agentNo: 'LOVE0', round: 1, messageId: id, emoji: '💀' })).on, true)
  await svc.chatReact({ agentNo: 'LOVE1', round: 1, messageId: id, emoji: '💀' })
  await svc.chatReact({ agentNo: 'PPL1', round: 1, messageId: id, emoji: '🔥' })
  let m = (await svc.chatFeed({ agentNo: 'LOVE0', round: 1 })).messages[0]
  assert.deepEqual(m.reactions, { '💀': 2, '🔥': 1 }); assert.deepEqual(m.myReactions, ['💀'])
  assert.equal((await svc.chatReact({ agentNo: 'LOVE0', round: 1, messageId: id, emoji: '💀' })).on, false)
  m = (await svc.chatFeed({ agentNo: 'LOVE0', round: 1 })).messages[0]
  assert.deepEqual(m.reactions, { '💀': 1, '🔥': 1 })
  const inc = await svc.chatFeed({ agentNo: 'LOVE0', round: 1, after: id })
  assert.deepEqual(inc.reactions[id], { '💀': 1, '🔥': 1 }, 'incremental fetches carry fresh counts for recent messages')
  assert.equal((await svc.chatReact({ agentNo: 'LOVE0', round: 1, messageId: id, emoji: '🍕' })).error, 'bad_request')
  setNow('2026-12-03T18:13:00+05:30')
  assert.equal((await svc.chatReact({ agentNo: 'LOVE0', round: 1, messageId: id, emoji: '😂' })).error, 'room_closed')
})

test('incremental fetches re-read recent ids, so a late-committing message is never skipped', async () => {
  const { svc, store } = await live()
  for (let i = 0; i < 6; i++) await svc.chatSend({ agentNo: `LOVE${i}`, round: 1, body: `Argument number ${i} for love` })
  // Simulate message 3 committing late: hide it, read up to 6, then reveal it.
  const m3 = store.s.msgs.find((m) => m.id === 3)
  m3.status = 'pending'
  const first = await svc.chatFeed({ agentNo: 'PPL0', round: 1 })
  assert.deepEqual(first.messages.map((m) => m.id), [1, 2, 4, 5, 6])
  m3.status = 'visible'
  const next = await svc.chatFeed({ agentNo: 'PPL0', round: 1, after: 6 })
  assert.ok(next.messages.some((m) => m.id === 3), 'the late message arrives on the next fetch')
})
