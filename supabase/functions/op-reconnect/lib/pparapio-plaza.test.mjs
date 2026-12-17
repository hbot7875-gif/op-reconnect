// Pparapio Plaza (mono-pparapio-plaza): goals and "A Purple Winter 🎄", the
// emoji-clue quest (clue tracks in reconnect-shared-tracks.js).
//
// Pure parts run everywhere. The migration suite runs on PGlite, seeded with
// the 19 production rows the migration copies (pparapio-source-goals.fixture.json):
//   PGLITE_MODULE=/path/to/node_modules/@electric-sql/pglite/dist/index.js node <this file>
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import {
  sharedTracksConfig, sharedTracksView, sharedTracksDone, publicSharedTracks, pooledTrackPlays,
  memberSharedPlays, quizAnswerMatches, isAnswerable, sharedTracksKeys, solvedSet,
} from './reconnect-shared-tracks.js'
import { freezeGoals, goalTargetForMode } from './districts.ts'
import { normKeyFull, artistOnlyKey, goalKeyPlays } from './text.ts'
import { reconnectPlayerNext, sharedTracksPitch } from '../../../../js/reconnect-player-ui.js'

const D = 'mono-pparapio-plaza'
const MIGRATION = readFileSync(new URL('../../../migrations/20261227120000_rc_pparapio_plaza_goals.sql', import.meta.url), 'utf8')
const SOURCE = JSON.parse(readFileSync(new URL('./pparapio-source-goals.fixture.json', import.meta.url), 'utf8'))
const MODES = { exam: { multiplier: 1 }, easy: { multiplier: 1.3 }, steady: { multiplier: 2.5 }, medium: { multiplier: 3.5 }, hard: { multiplier: 6 } }
const WC_KEY = artistOnlyKey('white christmas', ['V', '뷔', 'Kim Taehyung'])

// The quest config as the migration writes it (checked against the SQL below).
const LABELS = ['Christmas Tree', 'Christmas Love', 'Snow Flower', 'Winter Flower', 'White Christmas', 'Winter Ahead',
  'Crystal Snow', 'Winter Bear', 'Spring Day', 'Running Wild (Original or Holiday Remix)']
const KEYS = [['christmas tree'], ['christmas love'], ['snow flower'], ['winter flower'], [WC_KEY], ['winter ahead'],
  ['crystal snow'], ['winter bear'], ['spring day', normKeyFull('봄날')], ['running wild', 'running wild holiday remix']]
const EMOJI = ['🎄', '🎅💜', '❄️🌸', '🧣🌷', '🤍🎄', '❄️➡️', '💎❄️', '❄️🐻', '🌸☀️', '🏃🎄']
const cfg = {
  requiredAgents: 3,
  sharedTracks: {
    target: 7, hidden: true, noun: 'songs',
    copy: {
      intro: 'Discover 10 BTS and solo tracks for the winter and holiday season!',
      steps: ['Form a team of 3 agents.', 'Solve the emoji clues together to reveal the hidden songs.', 'Reach 7 plays of each song as a team.'],
      note: "Your plays and your teammates' plays count together. You don't need 7 plays each!",
      outro: 'Solve all 10 clues and complete all the song goals to finish your ReConnect Quest. 💜',
    },
    tracks: LABELS.map((label, i) => ({
      label, keys: KEYS[i],
      guess: { emoji: EMOJI[i], hint: 'Artist: X', answerKeys: i === 9 ? KEYS[i] : [KEYS[i][0].split('@@')[0], ...KEYS[i].slice(1)] },
    })),
  },
}
const st = sharedTracksConfig(cfg)
const solvedRows = (...ns) => ns.map((n) => ({ n, by: 'AGENTSNOW', at: '2026-12-20T00:00:00Z' }))

// ── Clue tracks ───────────────────────────────────────────────────────────
test('before a mission: clues and hints only — no name, no key, no answer', () => {
  const pub = publicSharedTracks(cfg)
  assert.equal(pub.total, 10)
  assert.equal(pub.clues, 10)
  assert.deepEqual(pub.tracks.map((t) => t.emoji), EMOJI)
  assert.ok(pub.tracks.every((t) => t.guess && t.label === null && t.hint))
  const json = JSON.stringify(pub)
  for (const label of LABELS) assert.ok(!json.includes(label), label)
  assert.doesNotMatch(json, /answerKeys|"keys"|christmas tree|@@/)
  assert.equal(pub.copy.intro, cfg.sharedTracks.copy.intro)
})

test('streaming never reveals a clue; a guess does, for the whole team', () => {
  const plays = [5, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  const before = sharedTracksView(st, plays)
  assert.equal(before.tracks[0].label, null, 'streamed but not guessed: still hidden')
  assert.equal(before.tracks[0].progress, 0, 'plays on an unguessed clue are not shown')
  assert.equal(before.progress, 0)
  assert.equal(before.solved, 0)
  const after = sharedTracksView(st, plays, { solvedTracks: solvedRows(1) })
  assert.equal(after.tracks[0].label, 'Christmas Tree')
  assert.equal(after.tracks[0].progress, 5, 'plays made before the guess count')
  assert.equal(after.tracks[0].solvedBy, 'AGENTSNOW')
  assert.equal(after.solved, 1)
  assert.equal(after.goal, 70)
  assert.equal(JSON.stringify(after).includes('Christmas Love'), false, 'other names stay on the server')
})

test('a song is done when guessed AND at 7 plays; the quest when all 10 are', () => {
  const all = Array(10).fill(7)
  assert.equal(sharedTracksDone(st, all, solvedSet(solvedRows(1, 2, 3, 4, 5, 6, 7, 8, 9))), false, 'one clue unsolved')
  assert.equal(sharedTracksDone(st, [...all.slice(0, 9), 6], solvedSet(solvedRows(1, 2, 3, 4, 5, 6, 7, 8, 9, 10))), false, 'one song at 6')
  assert.equal(sharedTracksDone(st, all, solvedSet(solvedRows(1, 2, 3, 4, 5, 6, 7, 8, 9, 10))), true)
  const v = sharedTracksView(st, [7, 9, 0, 0, 0, 0, 0, 0, 0, 0], { solvedTracks: solvedRows(1, 2, 3) })
  assert.deepEqual(v.tracks.slice(0, 3).map((t) => [t.done, t.progress]), [[true, 7], [true, 7], [false, 0]])
  assert.equal(v.cleared, 2)
  const done = sharedTracksView(st, all, { complete: true })
  assert.ok(done.tracks.every((t) => t.label && t.done), 'everything shows once complete')
})

test('plays pool across teammates (and leavers) per song, 7 each; a member\'s share is capped per song', () => {
  const a = new Map([['christmas tree', 4], ['winter bear', 10]])
  const b = new Map([['christmas tree', 3], [WC_KEY, 2]])
  const plays = pooledTrackPlays(st.tracks, [a, b], new Set(), 7)
  assert.deepEqual(plays.slice(0, 8), [7, 0, 0, 0, 2, 0, 0, 10])
  assert.equal(memberSharedPlays(st.tracks, a, 7), 4 + 7)
  assert.ok(sharedTracksKeys(st).includes(WC_KEY), 'the V-only key is totalled for the quest')
})

test('guesses: any casing and common spellings; wrong answers just say no', () => {
  const ok = (n, s) => quizAnswerMatches(st, n, normKeyFull(s))
  assert.ok(ok(1, 'christmas tree'))
  assert.ok(ok(1, 'CHRISTMAS TREE'))
  assert.ok(ok(3, 'Snow Flower (feat. Peakboy)'))
  assert.ok(ok(4, 'WINTER FLOWER(Feat.RM)'))
  assert.ok(ok(5, 'White Christmas'))
  assert.ok(ok(5, 'White Christmas (with V of BTS)'))
  assert.ok(ok(9, '봄날'))
  assert.ok(ok(9, 'spring day'))
  assert.ok(ok(10, 'Running Wild – Holiday Remix'))
  assert.ok(ok(10, 'Running Wild (Holiday Remix)'))
  assert.ok(ok(10, 'running wild'))
  assert.ok(!ok(1, 'Christmas Love'))
  assert.ok(!ok(8, 'Winter Ahead'))
  assert.ok(!ok(2, ''))
  assert.ok(isAnswerable(st, 1) && isAnswerable(st, 10) && !isAnswerable(st, 11))
})

test('White Christmas: V\'s version (and his credited instrumental), never Bing Crosby\'s own', () => {
  const day = { 'white christmas': { n: 9, a: { 'v bing crosby': 4, 'bing crosby': 3, v: 1, 'michael buble': 1 } } }
  assert.equal(goalKeyPlays(day, WC_KEY), 5)
  assert.equal(normKeyFull('White Christmas - Instrumental'), 'white christmas', 'the Dec 13 rule still applies')
})

test('the quest speaks in its own words', () => {
  const pub = publicSharedTracks(cfg)
  assert.equal(sharedTracksPitch(pub), 'Discover 10 BTS and solo tracks for the winter and holiday season!')
  const view = sharedTracksView(st, Array(10).fill(0))
  assert.deepEqual(reconnectPlayerNext({ variant: 'connect', need: 0, sharedTracks: view }).title, 'Solve 10 more clues')
  assert.match(reconnectPlayerNext({ variant: 'connect', need: 0, sharedTracks: view }).body, /Reach 7 plays per song as a team, not per agent\.$/)
  const nine = sharedTracksView(st, Array(10).fill(0), { solvedTracks: solvedRows(1, 2, 3, 4, 5, 6, 7, 8, 9) })
  assert.equal(reconnectPlayerNext({ variant: 'connect', need: 0, sharedTracks: nine }).title, 'Solve 1 more clue')
  const solvedAll = sharedTracksView(st, Array(10).fill(3), { solvedTracks: solvedRows(1, 2, 3, 4, 5, 6, 7, 8, 9, 10) })
  assert.equal(reconnectPlayerNext({ variant: 'connect', need: 0, sharedTracks: solvedAll }).title, 'Stream 40 more times together')
})

// ── Migration on Postgres ────────────────────────────────────────────────
const modulePath = process.env.PGLITE_MODULE
const skip = modulePath ? false : 'set PGLITE_MODULE to run the SQL suite'

async function applied(t) {
  const { PGlite } = await import(pathToFileURL(modulePath).href)
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`create table rc_goals (id text primary key, kind text not null, label text not null, artist text,
    aliases jsonb not null default '[]', tracks jsonb, target int not null default 1, active boolean not null default true,
    sort_order int not null default 0, district_id text, variant text, config jsonb not null default '{}');`)
  for (const g of SOURCE) {
    await db.query(`insert into rc_goals (id, kind, label, artist, aliases, tracks, target, active, sort_order, district_id, variant, config)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [g.id, g.kind, g.label, g.artist, JSON.stringify(g.aliases || []), g.tracks == null ? null : JSON.stringify(g.tracks), g.target, g.active, g.sort_order, g.district_id, g.variant, JSON.stringify(g.config || {})])
  }
  await db.exec(MIGRATION)
  return db
}

test('migration: 13 songs, 8 albums, 1 quest; idempotent; sources untouched', { skip }, async (t) => {
  const db = await applied(t)
  const counts = (await db.query(`select kind, count(*)::int n from rc_goals where district_id = $1 group by kind order by kind`, [D])).rows
  assert.deepEqual(counts, [{ kind: 'album', n: 8 }, { kind: 'reconnect', n: 1 }, { kind: 'track', n: 13 }])
  await db.exec(MIGRATION)
  assert.equal((await db.query(`select count(*)::int n from rc_goals`)).rows[0].n, 19 + 22)
  const src = (await db.query(`select target, district_id from rc_goals where id = 'angel-running-wild'`)).rows[0]
  assert.deepEqual(src, { target: 40, district_id: 'mono-angel-613-bell-tower' })
})

test('targets per mode (songs 50/40/30, albums 5/3/2); the quest stays 7 per song in every mode', { skip }, async (t) => {
  const db = await applied(t)
  const rows = (await db.query(`select * from rc_goals where district_id = $1 order by sort_order`, [D])).rows
  const content = { config: { modes: MODES }, goals: rows }
  const per = (label) => Object.keys(MODES).map((mode) => goalTargetForMode(content, mode, rows.find((r) => r.label === label && r.kind !== 'reconnect')))
  for (const s of ['Swim', 'Love Is Blind', 'Haegeum', 'Wild Flower', "Killin' It Girl"]) assert.deepEqual(per(s), [50, 65, 125, 175, 300], s)
  for (const s of ['Winter Ahead', 'Running Wild', 'Body to Body', 'Normal']) assert.deepEqual(per(s), [40, 52, 100, 140, 240], s)
  for (const s of ['Heart on the Window', 'Christmas Tree', 'Blood Sweat & Tears', 'DNA']) assert.deepEqual(per(s), [30, 39, 75, 105, 180], s)
  for (const a of ['ARIRANG', 'Keep Swimming']) assert.deepEqual(per(a), [5, 7, 13, 18, 30], a)
  for (const a of ['Happy', 'D-DAY', 'Indigo', "Love Yourself 結 'Answer'"]) assert.deepEqual(per(a), [3, 4, 8, 11, 18], a)
  for (const a of ['WINGS', 'MAP OF THE SOUL : 7 ~ THE JOURNEY ~']) assert.deepEqual(per(a), [2, 3, 5, 7, 12], a)
  for (const mode of Object.keys(MODES)) {
    const frozen = freezeGoals(content, mode, { id: D, is_tutorial: false })
    assert.equal(frozen.reconnect.config.sharedTracks.target, 7, mode)
  }
})

test('freezeGoals: Hangul aliases survive; the quest freezes its clues, keys and words', { skip }, async (t) => {
  const db = await applied(t)
  const rows = (await db.query(`select * from rc_goals where district_id = $1`, [D])).rows
  const frozen = freezeGoals({ config: { modes: MODES }, goals: rows }, 'medium', { id: D, is_tutorial: false })
  assert.equal(frozen.trackGoals.length, 13)
  assert.equal(frozen.albumGoals.length, 8)
  const tg = Object.fromEntries(frozen.trackGoals.map((g) => [g.label, g]))
  assert.ok(tg['Wild Flower'].keys.includes(normKeyFull('야생화')))
  assert.ok(tg['Blood Sweat & Tears'].keys.includes(normKeyFull('피 땀 눈물')))
  assert.ok(tg['Heart on the Window'].keys.includes('heart on the window'))
  assert.equal(frozen.reconnect.label, undefined)
  assert.equal(frozen.reconnect.variant, 'connect')
  assert.equal(frozen.reconnect.config.requiredAgents, 3)
  const live = sharedTracksConfig(frozen.reconnect.config)
  assert.deepEqual(live.tracks.map((x) => x.label), LABELS)
  assert.deepEqual(live.tracks.map((x) => x.keys), KEYS, 'SQL keys equal the app\'s own normalization (V-only White Christmas, 봄날)')
  assert.deepEqual(live.tracks.map((x) => x.guess.emoji), EMOJI)
  assert.deepEqual(live.tracks.map((x) => x.guess.answerKeys), cfg.sharedTracks.tracks.map((x) => x.guess.answerKeys))
  assert.deepEqual(live.copy, cfg.sharedTracks.copy)
  assert.equal(rows.find((r) => r.kind === 'reconnect').label, 'A Purple Winter 🎄')
})
