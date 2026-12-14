// LOVE IS BLIND? — forbidden words, SPLASH penalties, and one set of totals
// everywhere (admin preview = approved result = player screens).
import test from 'node:test'
import assert from 'node:assert/strict'
import { createLibService } from './love-is-blind-service.js'
import { memStore } from './love-is-blind-test-store.mjs'
import {
  checkForbiddenWord, teamWord, saysWord, overallScores, teamPenalties, wordWindow, libConfig,
} from './love-is-blind-rules.js'

const T = (iso) => Date.parse(iso)
const S = (iso) => Math.floor(Date.parse(iso) / 1000)

test('suggestion validation: one real word, not glue words, not the topic', () => {
  assert.deepEqual(checkForbiddenWord('  Obviously '), { ok: true, value: 'obviously' })
  assert.equal(checkForbiddenWord('Déjà').value, 'deja', 'accents folded')
  assert.equal(checkForbiddenWord('').reason, 'empty')
  assert.equal(checkForbiddenWord('red flag').reason, 'one_word')
  assert.equal(checkForbiddenWord('l0ve').reason, 'one_word')
  assert.equal(checkForbiddenWord('no').reason, 'too_short')
  assert.equal(checkForbiddenWord('supercalifragilistic').reason, 'too_long')
  for (const w of ['the', 'because', 'love', 'Blind', 'people', 'Jungkook', 'BTS', 'loves', 'think']) assert.equal(checkForbiddenWord(w).reason, 'too_common', w)
  // Questions are secret until the bell: a question word must look like any
  // other word, or agents could probe the question with suggestions.
  assert.equal(checkForbiddenWord('flaws').ok, true)
  assert.equal(checkForbiddenWord('ignore').ok, true)
  assert.equal(checkForbiddenWord('https').ok, true, 'plain word, the chat filter blocks links not words')
})

test('team word: most suggestions, then earliest, then A→Z', () => {
  assert.equal(teamWord([]), null)
  assert.equal(teamWord([{ word: 'honestly', votes: 2, first_at: '2026-12-03T12:00:05Z' }, { word: 'literally', votes: 3, first_at: '2026-12-03T12:10:00Z' }]), 'literally')
  assert.equal(teamWord([{ word: 'honestly', votes: 3, first_at: '2026-12-03T12:00:05Z' }, { word: 'literally', votes: 3, first_at: '2026-12-03T12:00:01Z' }]), 'literally')
  assert.equal(teamWord([{ word: 'zebra', votes: 1, first_at: '2026-12-03T12:00:00Z' }, { word: 'apple', votes: 1, first_at: '2026-12-03T12:00:00Z' }]), 'apple')
})

test('detection: whole words, any case/accents, plural; not inside other words', () => {
  assert.equal(saysWord('Honestly? no.', 'honestly'), true)
  assert.equal(saysWord('HONESTLY people', 'honestly'), true)
  assert.equal(saysWord('so many excuses here', 'excuse'), true)
  assert.equal(saysWord('a word with art', 'art'), true)
  assert.equal(saysWord('start the party', 'art'), false)
  assert.equal(saysWord('honest opinion', 'honestly'), false)
  assert.equal(saysWord('anything', null), false)
  // Ordinary words that merely contain the forbidden word never splash.
  for (const body of ['I lost my gloves', 'Lovely take', 'my beloved', 'clover field', 'Glove-box', 'lovelove', 'love2']) assert.equal(saysWord(body, 'love'), false, body)
  for (const body of ['LOVE wins', 'love.', '"Love"', 'love-hate thing', 'loves', 'it’s love!', '...love?!', 'LoVe']) assert.equal(saysWord(body, 'love'), true, body)
  assert.equal(saysWord('everyone hates this', 'hat'), false, 'hat + es is not a plural')
  assert.equal(saysWord('nice hats', 'hat'), true)
  assert.equal(saysWord('two boxes', 'box'), true)
  assert.equal(saysWord('obviousness', 'obvious'), false)
})

test('penalties: off the debate points only, never below 0, never streaming', () => {
  const rounds = [{ participants: { love: 0, people: 5 }, members: { love: 10, people: 10 } }, { participants: { love: 0, people: 5 }, members: { love: 10, people: 10 } }, { participants: { love: 0, people: 0 }, members: { love: 10, people: 10 } }]
  // The 5–25 case from the admin preview: People, People, tie.
  const o = overallScores({ streamPoints: { love: 100, people: 88 }, rounds }, libConfig(null))
  assert.deepEqual(o.debate, { love: 5, people: 25 })
  assert.deepEqual(o.total, { love: 105, people: 113 }, '100 + 5 and 88 + 25, added up directly')
  const p = overallScores({ streamPoints: { love: 100, people: 88 }, rounds, penalties: { love: 9, people: 4 } })
  assert.deepEqual(p.earned, { love: 5, people: 25 })
  assert.deepEqual(p.debate, { love: 0, people: 21 }, '5 − 9 floors at 0')
  assert.deepEqual(p.streaming.love, 100, 'streaming untouched')
  assert.deepEqual(p.total, { love: 100, people: 109 })
  assert.equal(teamPenalties([5, 1, 3, 0]), 7, 'each agent counts at most 3')
})

test('suggestion window: 60 min before, shut at the bell, never before the previous round closes', () => {
  const cfg = libConfig({ wordPickMinutes: 120 })
  const w1 = wordWindow(cfg, 1)
  assert.equal(w1.until, new Date(T('2026-12-03T18:00:00+05:30')).toISOString())
  assert.equal(w1.from, new Date(T('2026-12-03T16:00:00+05:30')).toISOString())
  const w3 = wordWindow(cfg, 3)
  assert.equal(w3.from, new Date(T('2026-12-03T20:42:00+05:30')).toISOString(), 'R2 closes 20:42, R3 opens 22:30')
})

async function event() {
  const store = memStore()
  let now = T('2026-11-28T12:00:00+05:30')
  const svc = createLibService(store, () => now)
  store.s.cfg = { debateEnabled: true }
  const join = async (a, team) => { await svc.startChoice({ agentNo: a }); await svc.chooseTeam({ agentNo: a, team }) }
  for (let i = 0; i < 5; i++) await join(`L${i}`, 'love')
  for (let i = 0; i < 5; i++) await join(`P${i}`, 'people')
  await svc.startChoice({ agentNo: 'NOPE' })
  return { store, svc, setNow: (iso) => { now = T(iso) } }
}

test('suggesting: window, side required, validation, 3 changes, your side only sees its own', async () => {
  const { svc, setNow } = await event()
  setNow('2026-12-03T16:59:00+05:30')
  assert.equal((await svc.wordPick({ agentNo: 'L0', round: 1, word: 'honestly' })).error, 'picks_closed')
  setNow('2026-12-03T17:05:00+05:30')
  assert.equal((await svc.wordPick({ agentNo: 'NOPE', round: 1, word: 'honestly' })).error, 'team_required')
  assert.equal((await svc.wordPick({ agentNo: 'L0', round: 1, word: 'love' })).reason, 'too_common')
  assert.equal((await svc.wordPick({ agentNo: 'L4', round: 1, word: 'flaws' })).success, true, 'no hint about the secret question')
  assert.equal((await svc.wordPick({ agentNo: 'L0', round: 2, word: 'honestly' })).error, 'picks_closed', 'round 2 opens later')
  assert.equal((await svc.wordPick({ agentNo: 'L0', round: 1, word: 'Honestly' })).changesLeft, 3)
  for (const [w, left] of [['literally', 2], ['basically', 1], ['seriously', 0]]) assert.equal((await svc.wordPick({ agentNo: 'L0', round: 1, word: w })).changesLeft, left)
  const locked = await svc.wordPick({ agentNo: 'L0', round: 1, word: 'clearly' })
  assert.equal(locked.error, 'no_changes_left')
  assert.equal(locked.word, 'seriously')
  await svc.wordPick({ agentNo: 'L1', round: 1, word: 'seriously' })
  await svc.wordPick({ agentNo: 'P0', round: 1, word: 'obviously' })
  const lv = await svc.getEvent({ agentNo: 'L2' })
  const pick = lv.debate.rounds[0].pick
  assert.equal(pick.open, true)
  assert.equal(pick.against, 'people')
  assert.deepEqual(pick.teamTop, [{ word: 'seriously', votes: 2 }, { word: 'flaws', votes: 1 }], 'People’s suggestions never shown to Love')
  assert.equal(pick.mine, null)
  assert.equal(lv.debate.rounds[0].words, undefined, 'nothing revealed before the round')
  const chat = await svc.chatFeed({ agentNo: 'L2', round: 1 })
  assert.equal(chat.status, 'upcoming')
  assert.equal(chat.words, undefined)
})

test('spam guard: suggestions throttled per agent', async () => {
  const { svc, setNow } = await event()
  setNow('2026-12-03T17:05:00+05:30')
  let last
  for (let i = 0; i < 14; i++) last = await svc.wordPick({ agentNo: 'P1', round: 1, word: 'obviously' })
  assert.equal(last.error, 'slow_down')
})

test('veto before the round: next word wins; after the bell: refused', async () => {
  const { svc, setNow } = await event()
  setNow('2026-12-03T17:05:00+05:30')
  for (const a of ['P0', 'P1']) await svc.wordPick({ agentNo: a, round: 1, word: 'whatever' })
  await svc.wordPick({ agentNo: 'P2', round: 1, word: 'obviously' })
  const v = await svc.adminVetoWord({ round: 1, team: 'people', word: 'whatever' })
  assert.equal(v.success, true)
  assert.equal(v.words.banned.love, 'obviously')
  assert.equal((await svc.wordPick({ agentNo: 'P3', round: 1, word: 'whatever' })).error, 'word_vetoed')
  setNow('2026-12-03T18:00:00+05:30')
  assert.equal((await svc.adminVetoWord({ round: 1, team: 'people', word: 'obviously' })).error, 'round_started')
  assert.equal((await svc.wordPick({ agentNo: 'P3', round: 1, word: 'literally' })).error, 'picks_closed')
})

test('round: words revealed, SPLASH −1, max 3 per agent, message stays, scoreboard shows it', async () => {
  const { svc, store, setNow } = await event()
  setNow('2026-12-03T17:30:00+05:30')
  // Love bans "obviously" for People; People bans "honestly" for Love.
  for (const a of ['L0', 'L1']) await svc.wordPick({ agentNo: a, round: 1, word: 'obviously' })
  for (const a of ['P0', 'P1', 'P2']) await svc.wordPick({ agentNo: a, round: 1, word: 'honestly' })
  setNow('2026-12-03T18:01:00+05:30')
  const feed0 = await svc.chatFeed({ agentNo: 'L3', round: 1 })
  assert.deepEqual(feed0.words, { love: 'honestly', people: 'obviously' })
  assert.deepEqual(feed0.penalties, { love: 0, people: 0 })
  let t = T('2026-12-03T18:01:00+05:30')
  const say = async (a, body) => { t += 9000; setNow(new Date(t).toISOString()); return svc.chatSend({ agentNo: a, round: 1, body }) }
  const a = await say('L0', 'Honestly, love makes you overlook everything')
  assert.equal(a.success, true)
  assert.equal(a.splash, true)
  assert.equal(a.penalty, true)
  assert.equal(a.penalties, 1)
  assert.equal((await say('P0', 'Honestly people just choose to look away')).splash, false, 'their word is not ours')
  assert.equal((await say('L0', 'HONESTLY you cannot see straight in love')).penalties, 2)
  assert.equal((await say('L0', 'ok honestly last one, red flags vanish')).penalties, 3)
  const fourth = await say('L0', 'honestly honestly honestly, still debating')
  assert.equal(fourth.success, true, 'the agent keeps debating')
  assert.equal(fourth.splash, true)
  assert.equal(fourth.penalty, false, 'max 3 per agent per round')
  assert.equal((await say('L1', 'Honestly the heart wants what it wants')).penalty, true, 'another agent has their own 3')
  const feed = await svc.chatFeed({ agentNo: 'P4', round: 1 })
  assert.deepEqual(feed.penalties, { love: 4, people: 0 })
  const shown = feed.messages.filter((m) => m.team === 'love')
  assert.equal(shown.length, 5, 'every SPLASH message stays visible')
  assert.deepEqual(shown.map((m) => m.penalty), [true, true, true, false, true])
  assert.ok(shown.every((m) => m.splash))
  const mine = await svc.chatFeed({ agentNo: 'L0', round: 1 })
  assert.equal(mine.myPenalties, 3)
  const ev = await svc.getEvent({ agentNo: 'L0' })
  assert.deepEqual(ev.debate.rounds[0].words, { love: 'honestly', people: 'obviously' })
  assert.deepEqual(ev.debate.rounds[0].penalties, { love: 4, people: 0 })
  assert.equal(ev.debate.rounds[0].myPenalties, 3)
  // A removed message takes its penalty with it; a report-hidden one doesn't.
  const firstL1 = store.s.msgs.find((m) => m.agent_no === 'L1')
  await svc.adminModerate({ action: 'adminLibModerate', messageId: firstL1.id, op: 'remove' })
  store.s.msgs.find((m) => m.agent_no === 'L0').status = 'auto_hidden'
  assert.deepEqual((await svc.chatFeed({ agentNo: 'P4', round: 1 })).penalties, { love: 3, people: 0 })
  const adm = await svc.adminChat({ round: 1 })
  assert.deepEqual(adm.penalties, { love: 3, people: 0 })
  assert.equal(adm.words.banned.love, 'honestly')
  assert.equal(adm.words.locked, true)
})

test('final: admin preview = approved = player result; debate = round points − penalties', async () => {
  const { svc, store, setNow } = await event()
  const t0 = S('2026-12-03T15:00:00+05:30')
  store.s.scrobbles = [
    ...Array.from({ length: 10 }, (_, i) => ({ agent_no: 'L0', track_name: 'Love Is Blind', artist_name: 'CODE KUNST', listened_at: t0 + i * 200, source: 'musicat' })),
    ...Array.from({ length: 9 }, (_, i) => ({ agent_no: 'P0', track_name: 'Love Is Blind', artist_name: 'CODE KUNST', listened_at: t0 + i * 200, source: 'statsfm' })),
  ]
  setNow('2026-12-03T17:30:00+05:30')
  for (const a of ['P0', 'P1']) await svc.wordPick({ agentNo: a, round: 1, word: 'honestly' })
  // Round 1 & 2: People 4/5 beat Love 3/5 → People 10 each; round 3: nobody → 5/5. = Love 5, People 25.
  let t = T('2026-12-03T18:00:30+05:30')
  const say = async (a, round, body) => { t += 9000; setNow(new Date(t).toISOString()); return svc.chatSend({ agentNo: a, round, body }) }
  for (const round of [1, 2]) {
    if (round === 2) t = T('2026-12-03T20:30:30+05:30')
    for (let i = 0; i < 4; i++) await say(`P${i}`, round, `People choose not to look, take ${round}${i}`)
    for (let i = 0; i < 3; i++) await say(`L${i}`, round, `Love hides every flaw in sight ${round}${i}`)
  }
  // Two Love agents say "honestly" in round 1: −2 for Love.
  t = T('2026-12-03T18:05:00+05:30')
  await say('L0', 1, 'honestly it is not a choice at all')
  await say('L1', 1, 'Honestly, ask anyone who was in love')
  setNow('2026-12-04T09:00:00+05:30')
  await svc.runTally({ force: true })
  const pre = await svc.adminResults()
  assert.deepEqual(pre.preview.scores.earned, { love: 5, people: 25 })
  assert.deepEqual(pre.preview.scores.penalties, { love: 2, people: 0 })
  assert.deepEqual(pre.preview.scores.debate, { love: 3, people: 25 })
  const sum = (t) => pre.preview.rounds.reduce((s, r) => s + r.points[t], 0) - pre.preview.rounds.reduce((s, r) => s + r.penalties[t], 0)
  assert.equal(sum('love'), pre.preview.scores.debate.love, 'rounds add up to the debate score')
  assert.equal(sum('people'), pre.preview.scores.debate.people)
  assert.equal(pre.preview.scores.total.love, pre.preview.scores.streaming.love + pre.preview.scores.debate.love)
  const live = (await svc.getEvent({ agentNo: 'L0' })).overall
  assert.deepEqual(live.debate, pre.preview.scores.debate, 'live scoreboard = admin preview')
  assert.deepEqual(live.total, pre.preview.scores.total)
  setNow('2026-12-05T06:00:00+05:30')
  const ok = await svc.adminApprove({ confirm: 'APPROVE' })
  assert.equal(ok.success, true)
  assert.deepEqual(ok.result.scores, pre.preview.scores, 'approved = what the admin saw')
  for (const a of ['L0', 'P3']) {
    const r = (await svc.getEvent({ agentNo: a })).result
    assert.deepEqual(r.scores, ok.result.scores, 'reveal / final board / archive read the frozen scores')
    assert.deepEqual(r.rounds, ok.result.rounds)
  }
  assert.deepEqual((await svc.adminResults()).approved.scores, ok.result.scores)
})

test('after the event: GDA Friend Exchange still works; no winner anywhere until approval', async () => {
  const { svc, setNow } = await event()
  await svc.setChoeaedol({ agentNo: 'L0', username: 'moon_child', public: true })
  // Weeks later, nothing approved yet.
  setNow('2026-12-20T12:00:00+05:30')
  const v = await svc.getEvent({ agentNo: 'P1' })
  assert.equal(v.phase, 'finalizing')
  assert.equal(v.result, null, 'no result without approval, however late')
  assert.equal(v.overall?.final ?? false, false)
  const found = await svc.friendSearch({ agentNo: 'P1', q: 'moon' })
  assert.equal(found.success, true)
  assert.equal(found.items.length, 1)
  assert.equal((await svc.setChoeaedol({ agentNo: 'P1', username: 'late_joiner', public: true })).success, true, 'can still add a username')
  assert.equal((await svc.friendMark({ agentNo: 'P1', memberKey: found.items[0].memberKey, on: true })).success, true)
  // Only the owner's typed approval announces anything.
  assert.equal((await svc.adminApprove({ confirm: 'yes' })).error, 'confirm_required')
  assert.equal((await svc.getEvent({ agentNo: 'P1' })).result, null)
})

test('pre-event release: only pre-event features open; the rest unlocks on its own clock', async () => {
  const { svc, store, setNow } = await event()
  store.s.cfg = {} // the release config: defaults, debate room switched off
  setNow('2026-11-28T12:00:00+05:30')
  const v = await svc.getEvent({ agentNo: 'L0' })
  assert.equal(v.phase, 'pre')
  assert.equal(v.popup, true)
  assert.equal(v.pickOpen, true, 'sides open')
  assert.equal(v.countdown.kind, 'release')
  assert.equal(v.streaming, null, 'no streaming battle before 2:30 PM IST Dec 3')
  assert.ok(v.config.rounds.every((r) => r.question === null), 'questions locked')
  assert.equal(v.config.debateEnabled, false)
  assert.ok(v.debate.rounds.every((r) => r.pick && r.pick.open === false), 'word picks shown as "opens at", not open')
  assert.equal(v.debate.rounds[0].pick.from, new Date(T('2026-12-03T17:00:00+05:30')).toISOString(), 'picks open 1 hour before Round 1')
  assert.equal(v.result, null)
  assert.equal(v.me.inviteCode !== undefined, true)
  assert.equal((await svc.runTally()).skipped, true, 'no counting before release')
  assert.equal((await svc.chatFeed({ agentNo: 'L0', round: 1 })).error, 'debate_off')
  assert.equal((await svc.wordPick({ agentNo: 'L0', round: 1, word: 'honestly' })).error, 'picks_closed')
  // Round 1's start: with the room still off nothing opens, and its question shows.
  setNow('2026-12-03T18:01:00+05:30')
  const live = await svc.getEvent({ agentNo: 'L0' })
  assert.equal(live.debate.room, null)
  assert.ok(live.config.rounds[0].question)
  assert.equal(live.config.rounds[1].question, null, 'later questions stay locked')
  assert.equal((await svc.chatSend({ agentNo: 'L0', round: 1, body: 'Too early, room is off' })).error, 'debate_off')
  // The admin switches the room on: Round 1 opens at once, Round 2 waits for 8:30 PM.
  store.s.cfg = { debateEnabled: true }
  assert.equal((await svc.chatSend({ agentNo: 'L0', round: 1, body: 'Love really blinds you' })).success, true)
  assert.equal((await svc.chatSend({ agentNo: 'L1', round: 2, body: 'Round two is not open yet' })).error, 'room_closed')
})

test('GDA works with the event switched off (independent of it)', async () => {
  const { svc, store } = await event()
  store.s.cfg = { enabled: false }
  assert.equal((await svc.getEvent({ agentNo: 'P0' })).enabled, false)
  assert.equal((await svc.setChoeaedol({ agentNo: 'P0', username: 'star_seeker', public: true })).success, true)
  assert.deepEqual(await svc.gdaMe({ agentNo: 'P0' }), { success: true, choeaedol: 'star_seeker', choeaedolPublic: true, refCode: null, refPublic: false })
  assert.deepEqual(await svc.gdaMe({ agentNo: 'NEW1' }), { success: true, choeaedol: null, choeaedolPublic: false, refCode: null, refPublic: false })
  const found = await svc.friendSearch({ agentNo: 'L0', q: 'star' })
  assert.equal(found.items.length, 1)
  assert.equal((await svc.friendMark({ agentNo: 'L0', memberKey: found.items[0].memberKey, on: true })).success, true)
})

test('Playlist Corner: links by platform (Spotify / Apple Music), https only, titled, no small cap', async () => {
  const { libPlaylists, PLAYLIST_PLATFORMS } = await import('./love-is-blind-rules.js')
  assert.deepEqual(PLAYLIST_PLATFORMS.map((p) => p.label), ['Spotify Playlists', 'Apple Music Playlists'])
  assert.deepEqual(libPlaylists(null), [])
  const out = libPlaylists([
    { platform: 'spotify', title: 'LIB by ARMY', url: 'https://open.spotify.com/playlist/abc' },
    { title: 'Not https', url: 'http://example.com/x' },
    { title: 'Script', url: 'javascript:alert(1)' },
    { url: 'https://music.apple.com/x' },
    ...Array.from({ length: 8 }, (_, i) => ({ platform: 'spotify', title: `S${i}`, url: `https://open.spotify.com/playlist/${i}` })),
    ...Array.from({ length: 3 }, (_, i) => ({ platform: 'apple', title: `A${i}`, url: `https://music.apple.com/playlist/${i}` })),
  ])
  const by = (id) => out.filter((p) => p.platform === id)
  assert.equal(by('spotify').length, 9, 'no six-per-platform cap any more')
  assert.equal(by('apple').length, 4, 'an Apple Music link without a platform is recognised')
  assert.deepEqual(out[0], { platform: 'spotify', title: 'LIB by ARMY', url: 'https://open.spotify.com/playlist/abc' })
  assert.equal(by('apple')[0].title, 'Playlist', 'untitled link gets a plain title')
  assert.ok(out.every((p) => p.url.startsWith('https://')))
})

test('invitation: one wording; badges in both versions or neither; X version fits', async () => {
  const { LIB_INVITE, INVITE_BADGES, inviteMessage } = await import('./love-is-blind-rules.js')
  const msg = inviteMessage()
  assert.match(msg, /^YOU’RE INVITED ♡/)
  assert.match(msg, /celebrate the release of Love Is Blind \(feat\. Jung Kook\)/)
  assert.match(msg, /December 3 \| Join the party! 💜$/)
  assert.equal(/virtual badges/i.test(LIB_INVITE.long.body), INVITE_BADGES)
  assert.equal(/virtual badges/.test(LIB_INVITE.short.body), INVITE_BADGES)
  assert.match(LIB_INVITE.short.body, /team streaming battle, ARMY-made playlists/)
  assert.ok(!/create your playlist|get your playlists/i.test(LIB_INVITE.short.body + LIB_INVITE.long.body))
  assert.ok(!/choeaedol\s*[:·]\s*\w/i.test(msg), 'no username in an invitation')
  // Owner's pass wording (Nov 28); the CHOEAEDOL part is bold on the pass.
  assert.equal(LIB_INVITE.short.body, `A virtual ARMY party with a RUN BTS-inspired live debate, team streaming battle, ARMY-made playlists${INVITE_BADGES ? ', a chance to get more ARMY friends on CHOEAEDOL, and virtual badges' : ' and a chance to get more ARMY friends on CHOEAEDOL'}.`)
  assert.ok(LIB_INVITE.short.body.includes(LIB_INVITE.short.highlight))
  // X (the card image already says YOU'RE INVITED): short version +
  // hashtags + a t.co link (23) within 280.
  const x = `${LIB_INVITE.short.lead} ${LIB_INVITE.short.body} #LoveIsBlind #JungKook`
  assert.ok([...x].length + 24 <= 280, `X text is ${[...x].length}`)
})

test('names: IS LOVE BLIND? with ♡ Love Is FR Blind / 🙈 People Are Blind in Love; ids, song and links unchanged', async () => {
  const R = await import('./love-is-blind-rules.js')
  assert.equal(R.libConfig(null).title, 'IS LOVE BLIND?')
  assert.deepEqual(R.LIB_TEAMS.map((t) => [t.id, t.short, t.mark]), [['love', 'Love Is FR Blind', '♡'], ['people', 'People Are Blind in Love', '🙈']])
  assert.equal(R.teamById('love').short, 'Love Is FR Blind', 'saved sides still resolve by id')
  assert.equal(R.LIB_CONFIG_KEY, 'love_is_blind', 'config key unchanged')
  // The song keeps its name; invitations say which RUN BTS they mean.
  assert.match(R.inviteMessage(), /release of Love Is Blind \(feat\. Jung Kook\)/)
  assert.match(R.inviteMessage(), /live debate inspired by the RUN BTS debate episode/)
  assert.ok(R.LIB_INVITE.short.body.includes('RUN BTS-inspired live debate'))
  const { classifyPlay } = await import('./love-is-blind-tally.js')
  assert.equal(classifyPlay('Love Is Blind (feat. Jung Kook)', 'CODE KUNST'), 'lib', 'track matching untouched')
  assert.equal(R.REACTIONS.includes('👀'), true, 'the 👀 chat reaction is a reaction, not a team')
})

test('blind pick: no side sizes before you choose; yours after; questions stay locked', async () => {
  const { svc } = await event()
  const before = await svc.getEvent({ agentNo: 'NOPE' })
  assert.equal(before.me.team, null)
  assert.equal(before.teams, null, 'no member counts before a pick')
  assert.ok(before.config.rounds.every((r) => r.question === null), 'round questions hidden')
  const after = await svc.getEvent({ agentNo: 'L0' })
  assert.deepEqual(after.teams, { love: 5, people: 5 }, 'counts once you are on a side')
  // Picking still runs on the server clock: start, then choose in time.
  await svc.startChoice({ agentNo: 'NOPE' })
  assert.equal((await svc.chooseTeam({ agentNo: 'NOPE', team: 'people' })).team, 'people')
  assert.equal((await svc.chooseTeam({ agentNo: 'NOPE', team: 'love' })).team, 'people', 'locked once chosen')
})

test('a very active debater: no cap on arguing for all 12 minutes, but one agent counts once for the side', async () => {
  const { svc, store, setNow } = await event()
  setNow('2026-12-03T17:30:00+05:30')
  for (const a of ['P0', 'P1']) await svc.wordPick({ agentNo: a, round: 1, word: 'honestly' })
  let t = T('2026-12-03T18:00:05+05:30')
  const at = (a, body, step = 9000) => { t += step; setNow(new Date(t).toISOString()); return svc.chatSend({ agentNo: a, round: 1, body }) }
  // L0 argues the whole round: a new argument every ~9 s until the bell (12 min).
  let sent = 0
  while (t + 9000 < T('2026-12-03T18:12:00+05:30') - 120000) { const r = await at('L0', `Point number ${sent + 1}: love keeps rewriting the story in its own favour`); assert.equal(r.success, true); sent++ }
  assert.ok(sent >= 60, `${sent} arguments accepted from one agent`)
  // …including after using up the 3 SPLASH deductions.
  const splashes = []
  for (let i = 0; i < 10; i++) splashes.push(await at('L0', `Honestly argument ${i}: the heart edits out every flag`, 1000))
  assert.ok(splashes.every((r) => r.success && r.splash), 'every splash message still sends')
  assert.equal(splashes.filter((r) => r.penalty).length, 3, 'max 3 deductions per agent per round')
  // One argument each from two other agents, then the round closes.
  await at('L1', 'Love is blind because nobody checks the fine print', 1000)
  await at('P0', 'People choose to look away, love just gets the blame', 1000)
  setNow('2026-12-03T18:13:00+05:30')
  const r1 = (await svc.getEvent({ agentNo: 'L0' })).debate.rounds[0]
  assert.equal(r1.status, 'closed')
  assert.deepEqual(r1.participants, { love: 2, people: 1 }, '70+ messages from L0 still count L0 once')
  assert.deepEqual(r1.members, { love: 5, people: 5 })
  assert.deepEqual(r1.penalties, { love: 3, people: 0 })
  // Same result as if L0 had sent a single argument: participation, not volume.
  const { debateRound } = await import('./love-is-blind-rules.js')
  assert.deepEqual(r1.points, debateRound({ participants: { love: 2, people: 1 }, members: { love: 5, people: 5 } }).points)
  assert.ok(store.s.msgs.filter((m) => m.agent_no === 'L0').length >= 70)
})
