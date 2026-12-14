// IS LOVE BLIND? Team Hub — service rules over an in-memory store that
// mirrors the SQL functions (their own isolation is proven against real
// Postgres in love-is-blind-team-sql.test.mjs).
import test from 'node:test'
import assert from 'node:assert/strict'
import { createLibService } from './love-is-blind-service.js'
import { memStore } from './love-is-blind-test-store.mjs'
import { teamMem } from './love-is-blind-team-test-store.mjs'
import { lastPlayBucket, memberState, UNREAD_CAP } from './love-is-blind-team.js'

const T = (iso) => Date.parse(iso)
const LIVE_AT = '2026-12-03T20:00:00+05:30'
const PRE_AT = '2026-12-02T20:00:00+05:30'

async function setup(at = LIVE_AT) {
  const names = [['L1', 'Moonlit Comet'], ['L2', 'Golden Hour'], ['L3', 'Spring Day'], ['L4', 'Butter Cup'], ['P1', 'Agent Jin'], ['P2', 'Hope World'], ['N1', 'New Friend']]
  const store = memStore({ names })
  teamMem(store)
  let now = T('2026-11-28T12:00:00+05:30')
  store.s.clockNow = () => now
  store.s.cfg = { debateEnabled: true }
  const svc = createLibService(store, () => now)
  for (const [a, team] of [['L1', 'love'], ['L2', 'love'], ['L3', 'love'], ['L4', 'love'], ['P1', 'people'], ['P2', 'people']]) {
    await svc.startChoice({ agentNo: a }); await svc.chooseTeam({ agentNo: a, team })
  }
  now = T(at)
  const sec = Math.floor(now / 1000)
  store.s.sources = new Map([
    ['L1', { saved: true, last: sec - 120 }], ['L2', { saved: true, last: sec - 5 * 3600 }], ['L3', { saved: true, last: sec - 3 * 86400 }],
    ['P1', { saved: true, last: sec - 60 }], ['P2', { saved: false, last: null }],
  ])
  store.s.socials = new Map([['L2', { handle: 'golden.hour.jk', handle_source: 'instagram', x_handle: null }], ['P1', { handle: 'agentjin', handle_source: 'instagram', x_handle: 'agentjin_ww' }]])
  store.s.members.get('L2').socials_public = true
  store.s.members.get('P1').socials_public = true
  return { store, svc, setNow: (iso) => { now = T(iso) }, now: () => now }
}

// A tally run over real-looking plays, so the Scoreboard and the hub read
// the same counts the same way they will in production.
async function playAndCount(ctx) {
  const { store, svc } = ctx
  const start = Math.floor(T('2026-12-03T14:30:00+05:30') / 1000) + 60
  const plays = (a, n, title = 'Love Is Blind?', off = 0) => Array.from({ length: n }, (_, i) => ({ agent_no: a, track_name: title, artist_name: 'Jung Kook', listened_at: start + off + i * 240, source: 'listenbrainz' }))
  store.s.scrobbles = [...plays('L1', 6), ...plays('L1', 1, 'HAEGEUM', 3000), ...plays('L1', 1, 'Wild Flower', 3300), ...plays('L1', 1, "Killin' It Girl", 3600), ...plays('L2', 3), ...plays('P1', 5), ...plays('N1', 6, 'Love Is Blind?', 117)]
  store.s.members.get('L1').choeaedol_first_at = '2026-11-30T00:00:00Z'
  store.s.members.get('P2').choeaedol_first_at = '2026-11-30T00:00:00Z'
  store.s.invites.set('N1', { invitee: 'N1', inviter: 'L1', code: 'K7MQ4P', status: 'pending', points: 0, attributed_at: '2026-12-01T00:00:00Z' })
  const r = await svc.runTally({ force: true })
  assert.equal(r.success, true)
}

test('last play is only ever a coarse bucket', () => {
  const now = T(LIVE_AT)
  const s = (min) => Math.floor(now / 1000) - min * 60
  assert.deepEqual([lastPlayBucket(s(3), now), lastPlayBucket(s(40), now), lastPlayBucket(s(190), now), lastPlayBucket(s(3 * 1440 + 5), now), lastPlayBucket(null, now)], ['now', 'm:40', 'h:3', 'd:3', null])
})

test('before the song is out: readiness only, nobody "not streamed"', async () => {
  const ctx = await setup(PRE_AT)
  const r = await ctx.svc.teamHub({ agentNo: 'L1' })
  assert.equal(r.success, true); assert.equal(r.pre, true)
  const st = Object.fromEntries(r.members.map((m) => [m.codename, m.state]))
  assert.deepEqual(st, { 'Moonlit Comet': 'ready', 'Golden Hour': 'ready', 'Spring Day': 'quiet', 'Butter Cup': 'nosource' })
  assert.ok(!r.members.some((m) => m.state === 'streamed'))
  assert.equal(memberState({ lib_counted: 5, source_saved: true, last_play: 1 }, T(PRE_AT), true), 'quiet', 'pre-release ignores any count')
  assert.deepEqual([r.totals.members, r.totals.sourceSaved, r.totals.recording, r.totals.ready], [4, 3, 2, 2])
})

test('hub: own side only, no agent numbers or private fields, socials only when opted in', async () => {
  const ctx = await setup()
  const love = await ctx.svc.teamHub({ agentNo: 'L1' })
  const people = await ctx.svc.teamHub({ agentNo: 'P2', team: 'love' })
  assert.equal(love.team, 'love'); assert.equal(people.team, 'people', 'a team parameter is ignored')
  assert.deepEqual(people.members.map((m) => m.codename).sort(), ['Agent Jin', 'Hope World'])
  assert.equal((await ctx.svc.teamHub({ agentNo: 'N1' })).error, 'team_required')
  const json = JSON.stringify([love, people])
  for (const leak of ['L1', 'L2', 'P1', 'AGENT', 'agent_no', 'agentNo', 'last_play', 'source_saved', 'choeaedol', 'statsfm', 'listenbrainz', 'pin']) assert.ok(!json.includes(`"${leak}`) && !json.includes(`:"${leak}"`), `no ${leak}`)
  const gh = love.members.find((m) => m.codename === 'Golden Hour')
  assert.equal(gh.instagram, 'golden.hour.jk')
  assert.equal(love.members.find((m) => m.codename === 'Spring Day').instagram, undefined)
  assert.equal(love.members[0].mine, true, 'you first')
  for (const m of love.members) assert.ok(m.lastPlay === null || /^(now|m:\d+|h:\d+|d:\d+)$/.test(m.lastPlay))
})

test('member contributions add up to the Scoreboard for each side', async () => {
  const ctx = await setup()
  await playAndCount(ctx)
  const ev = await ctx.svc.getEvent({ agentNo: 'L1' })
  for (const [agent, team] of [['L1', 'love'], ['P1', 'people']]) {
    const hub = await ctx.svc.teamHub({ agentNo: agent })
    const sum = (k) => hub.members.reduce((t, m) => t + m[k], 0)
    assert.equal(sum('streamPoints'), ev.overall.streaming[team], `${team} streaming`)
    assert.equal(sum('invitePoints'), ev.overall.invites[team], `${team} invites`)
    assert.equal(sum('gdaPoints'), ev.overall.gda[team], `${team} CHOEAEDOL`)
    assert.equal(hub.totals.points.streaming + hub.totals.points.invites + hub.totals.points.gda + ev.overall.debate[team], ev.overall.total[team], `${team} total`)
    assert.equal(sum('streams'), ev.streaming.teams[team].lib + ev.streaming.teams[team].rapline > 0 ? hub.totals.streams : 0)
  }
  const hub = await ctx.svc.teamHub({ agentNo: 'L1' })
  const l1 = hub.members.find((m) => m.mine)
  assert.equal(l1.state, 'streamed'); assert.equal(l1.qualified, 1); assert.equal(l1.invitePoints, 1); assert.equal(l1.gdaPoints, 1)
  assert.equal(l1.points, l1.streamPoints + 2)
  assert.equal(hub.members.find((m) => m.codename === 'Spring Day').state, 'quiet')
  assert.equal(hub.totals.streamed, 2)
})

test('chat: each side sees only its own room; replies never cross', async () => {
  const { svc, store } = await setup()
  const a = await svc.teamChatSend({ agentNo: 'L1', body: 'love plan' })
  const b = await svc.teamChatSend({ agentNo: 'P1', body: 'people plan' })
  const cross = await svc.teamChatSend({ agentNo: 'P2', body: 'quoting love', replyTo: a.id, team: 'love' })
  assert.equal(store.s.tmsgs.find((m) => m.id === cross.id).team, 'people')
  assert.equal(store.s.tmsgs.find((m) => m.id === cross.id).reply_to, null)
  // Even if a bad row slipped in, the feed won't show another side's quote.
  store.s.tmsgs.push({ id: 99, team: 'people', agent_no: 'P2', body: 'forced', reply_to: a.id, status: 'visible', created_at: new Date().toISOString() })
  const pf = await svc.teamChatFeed({ agentNo: 'P2', team: 'love' })
  assert.deepEqual(pf.messages.map((m) => m.body), ['people plan', 'quoting love', 'forced'])
  assert.equal(pf.messages.find((m) => m.id === 99).replyTo, null)
  const lf = await svc.teamChatFeed({ agentNo: 'L2' })
  assert.deepEqual(lf.messages.map((m) => m.body), ['love plan'])
  assert.ok(!JSON.stringify([pf, lf]).includes('"agent_no"'))
  assert.equal((await svc.teamChatFeed({ agentNo: 'N1' })).error, 'team_required')
  assert.equal((await svc.teamChatSend({ agentNo: 'N1', body: 'hi all' })).error, 'team_required')
  void b
})

test('chat: reactions and reports can’t reach the other side', async () => {
  const { svc, store } = await setup()
  const a = await svc.teamChatSend({ agentNo: 'L1', body: 'react to love' })
  assert.equal((await svc.teamChatReact({ agentNo: 'P1', messageId: a.id, emoji: '💜' })).error, 'not_found')
  assert.equal((await svc.teamChatReport({ agentNo: 'P1', messageId: a.id, reason: 'spam' })).error, 'not_found')
  assert.equal((await svc.teamChatReact({ agentNo: 'L2', messageId: a.id, emoji: '💜' })).on, true)
  for (const r of ['L2', 'L3']) assert.equal((await svc.teamChatReport({ agentNo: r, messageId: a.id, reason: 'spam' })).hidden, false)
  assert.equal((await svc.teamChatReport({ agentNo: 'L4', messageId: a.id, reason: 'spam' })).hidden, true)
  assert.equal(store.s.treports.every((r) => r.reporter.startsWith('L')), true)
  assert.equal((await svc.teamChatReact({ agentNo: 'L2', messageId: a.id, emoji: 'nope' })).error, 'bad_request')
  assert.equal((await svc.teamChatReport({ agentNo: 'L2', messageId: a.id, reason: 'nope' })).error, 'bad_request')
  const lf = await svc.teamChatFeed({ agentNo: 'L2' })
  assert.deepEqual(lf.hidden, [a.id]); assert.equal(lf.messages.length, 0)
})

test('unread: own side only, not your own messages, capped, cleared by reading', async () => {
  const { svc } = await setup()
  await svc.teamChatSend({ agentNo: 'L1', body: 'one' })
  await svc.teamChatSend({ agentNo: 'L2', body: 'two' })
  await svc.teamChatSend({ agentNo: 'P1', body: 'other side' })
  const u = async (a) => (await svc.getEvent({ agentNo: a })).teamChat
  assert.deepEqual([(await u('L1')).unread, (await u('L2')).unread, (await u('L3')).unread, (await u('P2')).unread], [1, 0, 2, 1], 'sending marks what came before as read')
  assert.equal((await u('L3')).topic, 'tl'); assert.equal((await u('P2')).topic, 'tp')
  assert.equal((await svc.getEvent({ agentNo: 'N1' })).teamChat, null)
  await svc.teamChatFeed({ agentNo: 'L3' })
  assert.equal((await u('L3')).unread, 0)
  for (let i = 0; i < 14; i++) await svc.teamChatSend({ agentNo: 'L1', body: `m${i}` })
  assert.equal((await u('L3')).unread, UNREAD_CAP)
  assert.equal((await u('P2')).unread, 1, 'love messages never count for people')
})

test('admin: team rooms listed per side, moderate, pin and pause', async () => {
  const { svc, store } = await setup()
  const a = await svc.teamChatSend({ agentNo: 'L1', body: 'love line' })
  await svc.teamChatSend({ agentNo: 'P1', body: 'people line' })
  const ra = await svc.adminChat({ room: 'team-love' })
  assert.deepEqual(ra.messages.map((m) => m.body), ['love line'])
  assert.equal(ra.messages[0].agentNo, 'L1', 'admin sees agent numbers for moderation')
  assert.equal((await svc.adminModerate({ action: 'adminLibModerate', room: 'team', messageId: a.id, op: 'remove' })).success, true)
  assert.deepEqual((await svc.teamChatFeed({ agentNo: 'L2' })).messages, [])
  assert.deepEqual(store.s.teamPings.at(-1), 'love')
  await svc.adminModerate({ action: 'adminLibModerate', room: 'team', messageId: a.id, op: 'restore' })
  assert.equal((await svc.teamChatFeed({ agentNo: 'L2' })).messages.length, 1)
  // Pin: one per side, shown only to that side.
  await svc.adminRoom({ pinTeam: 'love', pin: '  Stream Love Is Blind on loop till 5:30 AM 💜 ' })
  assert.equal((await svc.teamChatFeed({ agentNo: 'L2' })).pin.body, 'Stream Love Is Blind on loop till 5:30 AM 💜')
  assert.equal((await svc.teamChatFeed({ agentNo: 'P2' })).pin, null)
  assert.equal((await svc.adminRoom({ pinTeam: 'both', pin: 'x' })).error, 'bad_request')
  await svc.adminRoom({ pinTeam: 'love', pin: '' })
  assert.equal((await svc.teamChatFeed({ agentNo: 'L2' })).pin, null)
  // Team pause is separate from the debate pause.
  await svc.adminRoom({ teamPaused: true })
  assert.equal((await svc.teamChatSend({ agentNo: 'L2', body: 'paused?' })).error, 'room_paused')
  assert.equal((await store.room()).paused, false, 'debate untouched')
  await svc.adminRoom({ teamPaused: false, paused: true })
  assert.equal((await store.room()).paused, true); assert.equal((await store.room()).team_paused, false)
  // The debate rooms still work as before.
  assert.equal((await svc.adminChat({ round: 1 })).success, true)
})

test('rooms close (read-only) when tracking ends', async () => {
  const { svc, setNow } = await setup()
  await svc.teamChatSend({ agentNo: 'L1', body: 'before the end' })
  setNow('2026-12-04T05:31:00+05:30')
  assert.equal((await svc.teamChatSend({ agentNo: 'L1', body: 'after the end' })).error, 'room_closed')
  const f = await svc.teamChatFeed({ agentNo: 'L2' })
  assert.equal(f.open, false); assert.equal(f.messages.length, 1)
})

test('the socials switch refreshes that side’s cached team list', async () => {
  const { svc, store } = await setup()
  assert.equal((await svc.setSocials({ agentNo: 'L3', on: true })).success, true)
  assert.deepEqual(store.s.invalidated, ['love'])
})

test('once global social identity is live: everyone shows their chosen username, no event switch', async () => {
  const ctx = await setup()
  ctx.store.socialIdentityLive = async () => true
  ctx.store.identitySocials = async (ids) => new Map(ids.filter((a) => ['L1', 'L3', 'P2'].includes(a)).map((a) => [a, { handle: a === 'L3' ? null : `ig_${a.toLowerCase()}`, handle_source: a === 'L3' ? 'x' : 'instagram', x_handle: a === 'L3' ? 'springday_x' : null }]))
  const hub = await ctx.svc.teamHub({ agentNo: 'L1' })
  assert.equal(hub.socials.identity, true)
  const by = Object.fromEntries(hub.members.map((m) => [m.codename, [m.instagram || null, m.x || null]]))
  assert.deepEqual(by['Moonlit Comet'], ['ig_l1', null])
  assert.deepEqual(by['Spring Day'], [null, 'springday_x'], 'shown without the old opt-in')
  assert.deepEqual(by['Golden Hour'], [null, null], 'the old opt-in alone no longer shows anything')
  const other = await ctx.svc.roster({ agentNo: 'L1', team: 'people' })
  assert.equal(other.socials.identity, true)
  assert.equal(other.items.find((m) => m.codename === 'Hope World').instagram, 'ig_p2')
  assert.equal(other.items.find((m) => m.codename === 'Agent Jin').instagram, undefined)
})
