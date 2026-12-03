// IS LOVE BLIND? — Closer to You (pre-release mission): the catalogue, the
// window, the count, what getLibEvent reveals when, and that the Team Hub
// still adds up to the Scoreboard with the mission's points in it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { isCloserPlay, tallyCloser, closerMission, closerVenue, CLOSER, CLOSER_LETTER } from './love-is-blind-closer.js'
import { classifyPlay } from './love-is-blind-tally.js'
import { overallScores } from './love-is-blind-rules.js'
import { createLibService } from './love-is-blind-service.js'
import { memStore } from './love-is-blind-test-store.mjs'
import { teamMem } from './love-is-blind-team-test-store.mjs'

const T = (iso) => Date.parse(iso)
const S = (iso) => Math.floor(T(iso) / 1000)

test('window: Dec 3 05:30 → 14:30 IST is 00:00 → 09:00 UTC (Spotify’s streaming day starts 00:00 UTC)', () => {
  assert.equal(new Date(CLOSER.startsAt).toISOString(), '2026-12-03T00:00:00.000Z')
  assert.equal(new Date(CLOSER.endsAt).toISOString(), '2026-12-03T09:00:00.000Z')
  // It ends where Love Is Blind's own window starts: no time overlap.
  assert.equal(T(CLOSER.endsAt), T('2026-12-03T14:30:00+05:30'))
})

test('catalogue: Jung Kook solo, collaborations, BTS-released solos, remixes, SWIM with Jung Kook', () => {
  const yes = [
    ['Seven (feat. Latto) (Explicit Ver.)', 'Jung Kook, Latto'], ['Seven (feat. Latto) - Clean Ver.', 'Jung Kook'], ['Seven - Island Remix', 'Jung Kook'],
    ['3D (feat. Jack Harlow)', 'Jung Kook'], ['3D - Alternate Ver.', 'Jung Kook'], ['3D (Justin Timberlake Remix)', 'Jung Kook, Justin Timberlake'],
    ['Standing Next to You', 'Jung Kook'], ['Standing Next to You - Usher Remix', 'Jung Kook, Usher'], ['Closer to You (feat. Major Lazer)', 'Jung Kook'],
    ['Yes or No', 'Jung Kook'], ['Please Don’t Change (feat. DJ Snake)', 'Jung Kook'], ['Hate You', 'Jung Kook'], ['Somebody', 'Jung Kook'],
    ['Too Sad to Dance', 'Jung Kook'], ['Shot Glass of Tears', 'Jung Kook'], ['Never Let Go', 'Jung Kook'], ['Dreamers', 'Jung Kook, FIFA Sound'],
    ['Stay Alive (Prod. SUGA of BTS)', 'Jung Kook'], ['Still With You', 'Jung Kook'], ['Seven', '정국'], ['Seven', 'JUNGKOOK'],
    ['Left and Right (Feat. Jung Kook of BTS)', 'Charlie Puth'], ['Too Much (with Jung Kook & Central Cee)', 'The Kid LAROI'],
    ['Euphoria', 'BTS'], ['Euphoria : Theme of LOVE YOURSELF 起 Wonder', 'BTS'], ['Begin', 'BTS'], ['My Time', 'BTS'], ['시차', '방탄소년단'], ['Still With You', 'BTS'],
    ['SWIM with Jung Kook (Acoustic Lofi Remix)', 'BTS'], ['SWIM with Jung Kook (Acoustic Version)', 'BTS'],
  ]
  for (const [t, a] of yes) assert.equal(isCloserPlay(t, a), true, `${t} — ${a}`)
  const no = [
    ['Seven (Instrumental)', 'Jung Kook'], ['3D (Inst.)', 'Jung Kook'], ['Seven (Karaoke Version)', 'Jung Kook'], ['Seven', 'Some Cover Band'],
    ['Jung Kook Commentary', 'Jung Kook'], ['Message from Jung Kook', 'Jung Kook'], ['Intro: Golden', 'Jung Kook'],
    ['Dynamite', 'BTS'], ['Butter', 'BTS'], ['Euphoria', 'Zendaya'], ['My Time', 'Someone Else'], ['SWIM', 'BTS'],
    // The four event songs stay with the main battle.
    ['Love Is Blind (feat. Jung Kook)', 'CODE KUNST'], ['Love Is Blind', 'CODE KUNST, Jung Kook'],
    ['Haegeum', 'Agust D'], ['Wild Flower (with youjeen)', 'RM'], ["Killin' It Girl (feat. GloRilla)", 'j-hope, GloRilla'],
  ]
  for (const [t, a] of no) assert.equal(isCloserPlay(t, a), false, `${t} — ${a}`)
})

test('no overlap with the event songs: a play is the mission’s or the battle’s, never both', () => {
  const samples = [['Seven', 'Jung Kook'], ['Love Is Blind', 'CODE KUNST, Jung Kook'], ['Haegeum', 'Agust D'], ['Wild Flower', 'RM'], ["Killin' It Girl", 'j-hope'], ['Euphoria', 'BTS']]
  for (const [t, a] of samples) assert.ok(!(isCloserPlay(t, a) && classifyPlay(t, a)), `${t}`)
})

test('count: window edges, copies, one song at a time, +1 per stream, to the agent’s side', () => {
  const at = S('2026-12-03T00:00:00Z')
  const end = S('2026-12-03T09:00:00Z')
  const p = (a, ts, source = 'listenbrainz', t = 'Seven', ar = 'Jung Kook') => ({ agent_no: a, track_name: t, artist_name: ar, listened_at: ts, source })
  const rows = [
    p('A', at - 1), p('A', at), p('A', at + 30), p('A', at + 200), p('A', end - 1), p('A', end),
    // B: one listen reported by two mirroring apps (same instants) counts once per listen.
    ...[0, 240, 480, 720].flatMap((o) => [p('B', at + 1000 + o, 'statsfm'), p('B', at + 1000 + o + 2, 'listenbrainz')]),
    p('C', at + 500, 'listenbrainz', 'Dynamite', 'BTS'), p('X', at + 600),
  ]
  const teams = new Map([['A', 'love'], ['B', 'people'], ['C', 'love']])
  const r = tallyCloser({ rows, teams })
  // A: at, (at+30 too close), at+200, end-1 → 3; at-1 and end are outside.
  assert.equal(r.agents.get('A').closer, 3)
  assert.equal(r.agents.get('A').closerPoints, 3)
  assert.equal(r.agents.get('B').closer, 4)
  assert.equal(r.agents.has('C'), false)
  assert.equal(r.agents.get('X').team, null)
  assert.deepEqual(r.summary.teams, { love: { streams: 3, points: 3, agents: 1 }, people: { streams: 4, points: 4, agents: 1 } })
  assert.equal(r.summary.combined.streams, 8, 'a side-less agent counts in the combined streams, not for a side')
})

test('overall: Closer points are their own line and add to the total', () => {
  const o = overallScores({ streamPoints: { love: 30, people: 12 }, rounds: [], penalties: null, invites: { love: 1, people: 0 }, gda: { love: 2, people: 1 }, closer: { love: 7, people: 9 } })
  assert.deepEqual(o.closer, { love: 7, people: 9 })
  assert.deepEqual(o.total, { love: 40, people: 22 })
  assert.deepEqual(overallScores({ streamPoints: { love: 3, people: 0 }, rounds: [] }).total, { love: 3, people: 0 }, 'absent = 0')
})

test('the mission is never sent before 05:30 IST, nor to agents without a side', () => {
  const summary = { closer: { teams: { love: { streams: 5, points: 5, agents: 2 } } } }
  assert.equal(closerMission(T('2026-12-03T05:29:59+05:30'), { team: 'love', mine: null, summary }), null)
  assert.equal(closerMission(T('2026-12-03T06:00:00+05:30'), { team: null, mine: null, summary }), null)
  const m = closerMission(T('2026-12-03T06:00:00+05:30'), { team: 'love', mine: { team: 'love', closer: 2, closer_points: 2 }, summary })
  assert.equal(m.status, 'active'); assert.deepEqual(m.me, { streams: 2, points: 2 }); assert.deepEqual(m.team, { streams: 5, points: 5, agents: 2 })
  assert.equal(m.letter.title, 'Closer to You')
  assert.equal(closerMission(T('2026-12-03T14:30:00+05:30'), { team: 'love', mine: null, summary }).status, 'completed')
})

test('the letter is the owner’s wording', () => {
  assert.deepEqual([CLOSER_LETTER.kicker, CLOSER_LETTER.title, CLOSER_LETTER.greeting, ...CLOSER_LETTER.lines, CLOSER_LETTER.rule, CLOSER_LETTER.starts, CLOSER_LETTER.ends, CLOSER_LETTER.playlist.label, CLOSER_LETTER.signoff], [
    '♡ PRE-RELEASE MISSION ♡', 'Closer to You', 'Dear ARMY,', 'Every stream brings us closer to Love Is Blind.', 'Stream Jungkook’s discography while we wait for the release.',
    'Every eligible stream: +1 team point', 'Starts: Dec 3 · 5:30 AM IST', 'Ends: Dec 3 · 2:30 PM IST', '♫ This Is Jung Kook ↗', 'With love, HT ♡'])
  assert.equal(CLOSER_LETTER.playlist.url, 'https://open.spotify.com/playlist/37i9dQZF1DXdVUsw2RlcPf?si=yCVDR_X2TN6GawhPlkqMwg')
  assert.equal(CLOSER_LETTER.envelope, 'A little something before we fall...')
})

// ── Through the service ──────────────────────────────────────────────

async function setup() {
  const store = memStore({ names: [['L1', 'Moonlit Comet'], ['L2', 'Golden Hour'], ['P1', 'Agent Jin'], ['N0', 'No Side']] })
  teamMem(store)
  let now = T('2026-11-28T12:00:00+05:30')
  store.s.clockNow = () => now
  store.s.cfg = { debateEnabled: true }
  const svc = createLibService(store, () => now)
  for (const [a, team] of [['L1', 'love'], ['L2', 'love'], ['P1', 'people']]) { await svc.startChoice({ agentNo: a }); await svc.chooseTeam({ agentNo: a, team }) }
  return { store, svc, setNow: (iso) => { now = T(iso) } }
}
const play = (a, iso, t = 'Seven (feat. Latto)', ar = 'Jung Kook, Latto') => ({ agent_no: a, track_name: t, artist_name: ar, listened_at: S(iso), source: 'listenbrainz' })

test('service: hidden before 05:30, counted during, kept after; late plays by their real time', async () => {
  const { store, svc, setNow } = await setup()
  store.s.scrobbles = [play('L1', '2026-12-03T05:00:00+05:30'), play('L1', '2026-12-03T05:31:00+05:30'), play('L1', '2026-12-03T05:40:00+05:30'), play('P1', '2026-12-03T06:00:00+05:30'),
    // Rap Line / Love Is Blind before release: neither the mission nor the battle.
    play('L2', '2026-12-03T07:00:00+05:30', 'Haegeum', 'Agust D'), play('L2', '2026-12-03T07:10:00+05:30', 'Love Is Blind', 'CODE KUNST, Jung Kook')]
  setNow('2026-12-03T05:20:00+05:30')
  assert.equal((await svc.runTally()).skipped, true, 'nothing runs before the mission')
  const before = await svc.getEvent({ agentNo: 'L1' })
  assert.equal(before.closer, null); assert.equal(JSON.stringify(before).includes('Closer to You'), false, 'no trace of the mission tonight')
  setNow('2026-12-03T08:00:00+05:30')
  assert.equal((await svc.runTally()).success, true)
  const v = await svc.getEvent({ agentNo: 'L1' })
  assert.equal(v.phase, 'pre'); assert.equal(v.streaming, null, 'the battle itself is still locked')
  assert.equal(v.closer.status, 'active'); assert.deepEqual(v.closer.me, { streams: 2, points: 2 }); assert.equal(v.closer.team.points, 2)
  assert.deepEqual(v.overall.closer, { love: 2, people: 1 }); assert.deepEqual(v.overall.total, { love: 2, people: 1 })
  const l2 = store.s.tally.find((t) => t.agent_no === 'L2')
  assert.equal(l2, undefined, 'pre-release event songs count for nothing')
  assert.equal((await svc.getEvent({ agentNo: 'N0' })).closer, null, 'no side, no letter')
  // A Musicat play from 14:00 IST arrives at 16:00: counted by its real time.
  setNow('2026-12-03T16:00:00+05:30')
  store.s.scrobbles.push(play('L1', '2026-12-03T14:00:00+05:30'), play('L1', '2026-12-03T14:31:00+05:30'))
  await svc.runTally()
  const after = await svc.getEvent({ agentNo: 'L1' })
  assert.equal(after.closer.status, 'completed'); assert.deepEqual(after.closer.me, { streams: 3, points: 3 })
  assert.equal(after.streaming.me.points, 0, 'a JK play after release is not a battle stream either')
})

test('service: Team Hub members + debate add up to the Scoreboard total, Closer included', async () => {
  const { store, svc, setNow } = await setup()
  store.s.scrobbles = [play('L1', '2026-12-03T06:00:00+05:30'), play('L1', '2026-12-03T06:05:00+05:30'), play('L2', '2026-12-03T06:00:00+05:30', 'Euphoria', 'BTS'), play('P1', '2026-12-03T07:00:00+05:30', '3D', 'Jung Kook'),
    ...[0, 1, 2].map((i) => play('L1', `2026-12-03T15:0${i}:00+05:30`, 'Love Is Blind', 'CODE KUNST, Jung Kook'))]
  store.s.members.get('P1').choeaedol_first_at = '2026-11-30T00:00:00Z'
  setNow('2026-12-03T16:00:00+05:30')
  await svc.runTally()
  const ev = await svc.getEvent({ agentNo: 'L1' })
  for (const [agent, team] of [['L1', 'love'], ['P1', 'people']]) {
    const hub = await svc.teamHub({ agentNo: agent })
    assert.equal(hub.closer, true)
    const sum = (k) => hub.members.reduce((t, m) => t + (m[k] || 0), 0)
    assert.equal(sum('closerPoints'), ev.overall.closer[team], `${team} closer`)
    assert.equal(hub.totals.points.closer, ev.overall.closer[team])
    assert.equal(sum('points') + ev.overall.debate[team], ev.overall.total[team], `${team}: members + debate = Scoreboard`)
  }
  const l1 = (await svc.teamHub({ agentNo: 'L1' })).members.find((m) => m.mine)
  assert.deepEqual([l1.closerStreams, l1.closerPoints, l1.libStreams, l1.streamPoints, l1.points], [2, 2, 3, 9, 11])
  assert.deepEqual(ev.overall.total, { love: 9 + 3, people: 1 + 1 })
})

test('closerVenue: both sides added up, for everyone, null before 05:30 IST', () => {
  const T = (iso) => Date.parse(iso)
  const summary = { closer: { teams: { love: { streams: 119, points: 119, agents: 18 }, people: { streams: 220, points: 220, agents: 18 } } } }
  assert.equal(closerVenue(T('2026-12-03T05:29:59+05:30'), summary), null)
  const v = closerVenue(T('2026-12-03T08:00:00+05:30'), summary)
  assert.deepEqual([v.status, v.streams, v.agents], ['active', 339, 36])
  assert.equal(closerVenue(T('2026-12-03T14:30:00+05:30'), summary).status, 'completed')
  assert.deepEqual([closerVenue(T('2026-12-03T08:00:00+05:30'), null).streams, closerVenue(T('2026-12-03T08:00:00+05:30'), null).agents], [0, 0])
})
