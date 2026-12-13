// RM Gurlie Gallery (mono-rm-gurlie-gallery): goals, the White Christmas
// artist rule, and the Era Explorers quest.
//
// Pure parts run everywhere. The migration suite runs on a real Postgres
// engine (PGlite), seeded with the 15 production rows the migration copies
// (rm-gurlie-source-goals.fixture.json, read from prod 2026-12-05):
//   PGLITE_MODULE=/path/to/node_modules/@electric-sql/pglite/dist/index.js node <this file>
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { freezeGoals, goalTargetForMode } from './districts.ts'
import { goalKeys } from './transmission.ts'
import { countedGoalStreams } from './derive.ts'
import { normKeyFull, goalKeyPlays, artistOnlyKey, splitGoalKey, bucketArtist } from './text.ts'
import { bucketRows } from './derive.ts'
import { weekPlays } from './collectible-rewards.ts'
import { eraCardsConfig, memberEraCards, eraCardsTeamProgress, eraCardId, eraCardName } from './reconnect-era-cards.ts'
import { refreshMission } from './reconnect-missions.ts'
import { reconnectPlayerNext, questRuleNotes, eraCardsPitch } from '../../../../js/reconnect-player-ui.js'
import { seatCountLabel } from '../../../../js/reconnect-lobby.js'

const D = 'mono-rm-gurlie-gallery'
const MIGRATION = readFileSync(new URL('../../../migrations/20261206090000_rc_rm_gurlie_gallery_goals.sql', import.meta.url), 'utf8')
const SOURCE = JSON.parse(readFileSync(new URL('./rm-gurlie-source-goals.fixture.json', import.meta.url), 'utf8'))
const MODES = { exam: { multiplier: 1 }, easy: { multiplier: 1.3 }, steady: { multiplier: 2.5 }, medium: { multiplier: 3.5 }, hard: { multiplier: 6 } }

// ── White Christmas: only V's version ─────────────────────────────────────
const WC = { label: 'White Christmas', aliases: ['White Christmas (with V of BTS)'], config: { artistOnly: ['V', '뷔', 'Kim Taehyung'] } }

test('White Christmas keys are artist-qualified; every other goal keeps plain title keys', () => {
  const keys = goalKeys(WC)
  assert.equal(keys.length, 1, 'the bracketed alias reads as the same title')
  assert.equal(splitGoalKey(keys[0]).base, 'white christmas')
  assert.ok(splitGoalKey(keys[0]).artists.includes('v'))
  assert.deepEqual(goalKeys({ label: 'Swim', aliases: ['SWIM'] }), ['swim'])
  assert.deepEqual(goalKeys({ label: 'Swim', aliases: [], config: {} }), ['swim'])
  assert.equal(artistOnlyKey('swim', []), 'swim')
})

// One KST day as rc_daily_activity stores it (derive.ts bucketRows: title key
// -> { n, a: normalized artist -> plays }), with the real credits seen in
// rc_scrobbles over the last 90 days.
const day = {
  'white christmas': { n: 9, a: { 'v bing crosby': 3, 'bing crosby': 2, 'v': 1, 'michael buble': 1, 'v bing crosby x': 0, '': 1, 'vantae': 1 } },
  'idol': { n: 4, a: { bts: 4 } },
  'idol japanese ver': { n: 2, a: { bts: 2 } },
}

test('White Christmas counts only plays credited to V (not Bing Crosby, Bublé, no-artist or "vantae")', () => {
  const [key] = goalKeys(WC)
  assert.equal(goalKeyPlays(day, key), 4) // 3 "V, Bing Crosby" + 1 "V"
  assert.equal(goalKeyPlays(day, 'white christmas'), 9, 'a plain key still reads the whole title')
  assert.equal(goalKeyPlays(day, 'idol'), 4)
  assert.equal(goalKeyPlays({}, key), 0)
  assert.equal(goalKeyPlays({ 'white christmas': { n: 2, a: { '뷔': 2 } } }, key), 0, 'raw Hangul never reaches a bucket; keys are normalized')
  assert.equal(goalKeyPlays({ 'white christmas': { n: 2, a: { [normKeyFull('뷔')]: 2 } } }, key), 2, 'normalized 뷔 credit counts')
})

test('"White Christmas (with V of BTS)" credited only to Bing Crosby counts for V; his own original does not', () => {
  const key = goalKeys(WC)[0]
  // Stats.fm's spelling (174 plays / 15 agents by 2026-12-12) gains V.
  assert.equal(bucketArtist('White Christmas (with V of BTS)', 'Bing Crosby'), 'bing crosby v')
  assert.equal(bucketArtist('White Christmas (with V of BTS)', ''), 'v')
  // Already credited to V: unchanged, never doubled.
  assert.equal(bucketArtist('White Christmas (with V of BTS)', 'V, Bing Crosby'), 'v bing crosby')
  assert.equal(bucketArtist('White Christmas (with V of BTS)', 'V'), 'v')
  // No bracket naming V: Bing Crosby's 1942 recording, Bublé, etc. stay out.
  assert.equal(bucketArtist('White Christmas', 'Bing Crosby'), 'bing crosby')
  assert.equal(bucketArtist('White Christmas (Remastered 2019)', 'Bing Crosby'), 'bing crosby')
  assert.equal(bucketArtist('White Christmas', 'Michael Bublé'), 'michael buble')
  // The instrumental shares the song's key, so the V credit reaches it too (owner 2026-12-13).
  assert.equal(normKeyFull('White Christmas (with V of BTS) (Instrumental)'), 'white christmas')
  assert.equal(bucketArtist('White Christmas (with V of BTS) (Instrumental)', 'Bing Crosby'), 'bing crosby v')
  // Only White Christmas is singled out.
  assert.equal(bucketArtist('Angel Pt. 1 (feat. Jimin of BTS, JVKE & Muni Long)', 'JVKE'), 'jvke')
  assert.equal(bucketArtist('Dynamite', 'BTS'), 'bts')

  const t = Date.parse('2026-12-10T03:00:00Z') / 1000
  const day = [...bucketRows([
    { track_name: 'White Christmas (with V of BTS)', artist_name: 'Bing Crosby', listened_at: t },
    { track_name: 'White Christmas (with V of BTS)', artist_name: 'V, Bing Crosby', listened_at: t + 200 },
    { track_name: 'White Christmas', artist_name: 'Bing Crosby', listened_at: t + 400 },
    { track_name: 'White Christmas (with V of BTS) (Instrumental)', artist_name: 'Bing Crosby', listened_at: t + 600 },
    { track_name: 'White Christmas - Instrumental', artist_name: 'V', listened_at: t + 800 },
    { track_name: 'White Christmas (Instrumental)', artist_name: 'Michael Bublé', listened_at: t + 1000 },
  ]).values()][0].bucket
  assert.equal(goalKeyPlays(day, key), 4, "V's song and V's instrumental count; Bing Crosby's original and Bublé's instrumental do not")
  assert.equal(day['white christmas'].n, 6)
  assert.equal(day['white christmas instrumental'], undefined)
})

test('every White Christmas instrumental spelling keys as the song (owner 2026-12-13); other songs keep their keys', () => {
  for (const t of ['White Christmas (Instrumental)', 'White Christmas (with V of BTS) (Instrumental)', 'White Christmas - Instrumental', 'WHITE CHRISTMAS [Instrumental]', 'White Christmas', 'White Christmas (with V of BTS)'])
    assert.equal(normKeyFull(t), 'white christmas', t)
  // Other songs: bracket instrumentals strip as before; the dash spelling still keys apart.
  assert.equal(normKeyFull('Dynamite - Instrumental'), 'dynamite instrumental')
  // Angel Pt. 1's trailer cut counts as the song (owner 2026-12-13); other trailer/dash versions are untouched.
  assert.equal(normKeyFull('Angel Pt. 1 (feat. Jimin of BTS, JVKE & Muni Long) - Trailer Version'), 'angel pt 1')
  assert.equal(normKeyFull('Angel Pt. 1 - Trailer Version'), 'angel pt 1')
  assert.equal(normKeyFull('Angel Pt. 2 (feat. Jimin of BTS, JVKE, Charlie Puth & Muni Long) - Trailer Version').startsWith('angel pt 2'), true)
  assert.equal(normKeyFull('Dynamite (Instrumental)'), 'dynamite')
  assert.equal(normKeyFull('Love Is Blind (Instrumental)'), 'love is blind')
  assert.equal(normKeyFull('Blood Sweat & Tears (Japanese Version)'), 'blood sweat tears japanese ver')
})

test('district goal progress, goal XP and weekly collection all read the artist rule', () => {
  const content = { config: { modes: MODES }, goals: [
    { id: 'wc', kind: 'track', label: WC.label, aliases: WC.aliases, config: WC.config, target: 30, district_id: D, artist: 'V' },
  ] }
  const frozen = freezeGoals(content, 'exam', { id: D, is_tutorial: false })
  const keys = frozen.trackGoals[0].keys
  assert.equal(goalKeyPlays(day, keys[0]), 4)
  // Goal XP: same 4 (V is on the BTS allowlist; the filtered entry is used).
  assert.equal(countedGoalStreams(day, ['BTS', 'V'], 100, frozen), 4)
  // Weekly collection payout reads the same frozen keys.
  assert.equal(weekPlays([{ kst_date: '2026-12-07', track_counts: day }], keys, '2026-12-07'), 4)
})

test('IDOL counts the plain song, Nicki Minaj and live spellings, never the Japanese version', () => {
  const keys = goalKeys({ label: 'IDOL', aliases: ['IDOL (feat. Nicki Minaj)', 'IDOL - Live', 'IDOL (Live)'] })
  assert.deepEqual(keys.sort(), ['idol', 'idol live'])
  assert.ok(!keys.includes(normKeyFull('IDOL - Japanese ver.')))
  assert.ok(!keys.includes(normKeyFull('IDOL (Japanese Version)')))
})

// ── Era Explorers rules ───────────────────────────────────────────────────
const JOIN = '2026-12-07T10:00:00.000Z'
const row = (era_id, lit_at) => ({ era_id, lit_at })

test('config: Era Explorers is { eraCards: { perMember } }; other quests are not', () => {
  assert.deepEqual(eraCardsConfig({ requiredAgents: 3, eraCards: { perMember: 3 } }), { perMember: 3 })
  assert.equal(eraCardsConfig({ requiredAgents: 3, sharedTrack: {} }), null)
  assert.equal(eraCardsConfig(null), null)
})

test('only cards completed after this member joined count', () => {
  const cards = memberEraCards([
    row('mots', '2026-12-07T09:59:59.000Z'), // before joining
    row('arirang', JOIN), // the same instant counts
    row('ly', '2026-12-08T01:00:00.000Z'),
  ], JOIN)
  assert.deepEqual(cards.map((c) => c.id), ['arirang', 'ly'])
})

test('one card counts once per person: weekly resets, daily resets, LIB claim + XP marker', () => {
  const cards = memberEraCards([
    row('arirang', '2026-12-07T11:00:00.000Z'),
    row('arirang', '2026-12-14T11:00:00.000Z'), // next week, same card
    row('lib-special-xp', '2026-12-07T12:00:00.000Z'), // LIB goal reached
    row('lib-special', '2026-12-07T13:00:00.000Z'), // ...and Used
    row('lib-special-xp', '2026-12-08T12:00:00.000Z'), // next day again
  ], JOIN)
  assert.deepEqual(cards.map((c) => c.id), ['arirang', 'lib-special'])
  assert.equal(cards[1].name, 'Love Is Blind')
  assert.equal(eraCardId('lib-special-xp'), 'lib-special')
})

test('every kind of card counts: weekly, weekly member, birthday keepsake, special', () => {
  const ids = ['school', 'golden', 'muse', 'jin', 'jin-echo-happy-birthday-2026', 'lib-special']
  const cards = memberEraCards(ids.map((id, i) => row(id, `2026-12-07T1${i}:00:00.000Z`)), JOIN)
  assert.deepEqual(cards.map((c) => c.id), ids)
  for (const c of cards) assert.notEqual(c.name, c.id, `${c.id} has a readable name`)
  assert.equal(eraCardName('school'), 'School Trilogy')
})

test('a member who left keeps only cards from while they were on the team', () => {
  const cards = memberEraCards([row('school', '2026-12-08T00:00:00.000Z'), row('hyyh', '2026-12-10T00:00:00.000Z')], JOIN, '2026-12-09T00:00:00.000Z')
  assert.deepEqual(cards.map((c) => c.id), ['school'])
})

test('team: 9 in all, and one member\'s extra cards never cover a teammate', () => {
  const c = (n) => ({ cards: Array.from({ length: n }, (_, i) => ({ id: `e${i}` })) })
  assert.deepEqual(eraCardsTeamProgress([c(3), c(3), c(3)], 3, 3), { progress: 9, goal: 9, done: true })
  assert.deepEqual(eraCardsTeamProgress([c(6), c(3), c(0)], 3, 3), { progress: 6, goal: 9, done: false })
  assert.deepEqual(eraCardsTeamProgress([c(3), c(3)], 3, 3), { progress: 6, goal: 9, done: false }, 'needs 3 members')
})

// ── refreshMission against a fake database ───────────────────────────────
function fakeDb(tables) {
  const log = []
  return {
    log,
    from(name) {
      let rows = [...(tables[name] || [])]
      let patch = null
      const q = {
        select: () => q,
        eq: (c, v) => { rows = rows.filter((r) => r[c] === v); return q },
        in: (c, vs) => { rows = rows.filter((r) => vs.includes(r[c])); return q },
        gte: (c, v) => { rows = rows.filter((r) => r[c] != null && r[c] >= v); return q },
        gt: (c, v) => { rows = rows.filter((r) => r[c] > v); return q },
        lt: (c, v) => { rows = rows.filter((r) => r[c] < v); return q },
        order: () => q, limit: () => q,
        update: (p) => { patch = p; return q },
        maybeSingle: () => Promise.resolve({ data: rows[0] || null, error: null }),
        then: (ok, bad) => {
          if (patch) { for (const r of rows) Object.assign(r, patch); log.push({ name, patch }) }
          return Promise.resolve({ data: rows, error: null }).then(ok, bad)
        },
      }
      return q
    },
  }
}

const future = new Date(Date.now() + 5 * 86400000).toISOString()
function world(litByAgent) {
  const nos = ['AGENT001', 'AGENT002', 'AGENT003']
  return fakeDb({
    rc_reconnect_participants: nos.map((agent_no) => ({ mission_id: 'm1', agent_no, status: 'joined', joined_at: JOIN, streamed_at: null })),
    rc_reconnect_missions: [{ id: 'm1', status: 'open', phase: 'streaming' }],
    rc_player_districts: nos.map((agent_no) => ({ agent_no, district_id: D, status: 'active' })),
    rc_daily_activity: [],
    rc_agent_lit_eras: Object.entries(litByAgent).flatMap(([agent_no, rs]) => rs.map((r) => ({ agent_no, ...r }))),
  })
}
const CONFIG = { requiredAgents: 3, eraCards: { perMember: 3 } }
const mission = () => ({ id: 'm1', district_id: D, status: 'open', phase: 'streaming', required_agents: 3, expires_at: future })

test('refreshMission: 5 of 9 in progress — per-member counts and cards, not complete', async () => {
  const db = world({
    AGENT001: [row('arirang', '2026-12-07T11:00:00.000Z'), row('ly', '2026-12-08T11:00:00.000Z'), row('mots', '2026-12-06T11:00:00.000Z')],
    AGENT002: [row('arirang', '2026-12-07T12:00:00.000Z'), row('wings', '2026-12-08T12:00:00.000Z'), row('golden', '2026-12-09T12:00:00.000Z'), row('school', '2026-12-09T13:00:00.000Z')],
    AGENT003: [],
  })
  const m = await refreshMission(db, mission(), 'connect', CONFIG)
  assert.equal(m.status, 'open')
  assert.deepEqual(m.eraCardsProgress, { perMember: 3, progress: 5, goal: 9 })
  const byNo = Object.fromEntries(m._participants.map((p) => [p.agent_no, p]))
  assert.equal(byNo.AGENT001.contribution, 2, 'MOTS was before joining')
  assert.deepEqual(byNo.AGENT001._eraCards.map((c) => c.id), ['arirang', 'ly'])
  assert.equal(byNo.AGENT002.contribution, 3, 'capped at 3 though 4 cards')
  assert.equal(byNo.AGENT003.contribution, 0)
  assert.ok(!db.log.some((l) => l.name === 'rc_reconnect_missions' && l.patch.status === 'complete'))
})

test('refreshMission: completes when all three have 3 different cards', async () => {
  const three = (h) => [row('arirang', `2026-12-07T${h}:00:00.000Z`), row('lib-special-xp', `2026-12-07T${h}:10:00.000Z`), row('jin', `2026-12-07T${h}:20:00.000Z`)]
  const db = world({ AGENT001: three(11), AGENT002: three(12), AGENT003: three(13) })
  const m = await refreshMission(db, mission(), 'connect', CONFIG)
  assert.equal(m.status, 'complete')
  assert.deepEqual(m.eraCardsProgress, { perMember: 3, progress: 9, goal: 9 })
})

test('refreshMission: same card twice for one person keeps the quest open', async () => {
  const twice = [row('arirang', '2026-12-07T11:00:00.000Z'), row('arirang', '2026-12-14T11:00:00.000Z'), row('ly', '2026-12-08T11:00:00.000Z')]
  const full = [row('arirang', '2026-12-07T11:00:00.000Z'), row('ly', '2026-12-08T11:00:00.000Z'), row('hyyh', '2026-12-09T11:00:00.000Z')]
  const m = await refreshMission(world({ AGENT001: twice, AGENT002: full, AGENT003: full }), mission(), 'connect', CONFIG)
  assert.equal(m.status, 'open')
  assert.equal(m.eraCardsProgress.progress, 8)
})

test('district meter: Era Explorers is a perMember x requiredAgents (9-unit) ReConnect target', () => {
  const src = readFileSync(new URL('./reconnect-missions.ts', import.meta.url), 'utf8')
  assert.match(src, /eraTarget = eraCfg \? eraCfg\.perMember \* \(Number\(frozenReconnect\.config\.requiredAgents\) \|\| 0\) : 0/)
  assert.match(src, /eraTarget > 0\s*\? \{ progress: done \? eraTarget : Math\.min\(Number\(mission\?\.eraCardsProgress\?\.progress\) \|\| 0, eraTarget\), target: eraTarget \}/)
})

// ── Lobby copy ───────────────────────────────────────────────────────────
test('lobby copy: pitch, rules, seat counts, next step', () => {
  assert.equal(eraCardsPitch(3, 3), 'Each agent completes any 3 different Era Cards during the quest, 9 in all. Same or different cards, your choice.')
  assert.match(questRuleNotes({ eraCards: { perMember: 3 } }), /after you join count.*once per agent.*open HT/)
  assert.doesNotMatch(questRuleNotes({ eraCards: { perMember: 3 } }), /own district goals/)
  assert.equal(seatCountLabel(2, { unit: 'cards', of: 3 }), '2/3 cards')
  assert.equal(seatCountLabel(5, { unit: 'cards', of: 3 }), '3/3 cards')
  const base = { variant: 'connect', need: 0, eraCards: { perMember: 3, progress: 5, goal: 9 } }
  assert.equal(reconnectPlayerNext({ ...base, myEraCards: 2 }).title, 'Complete 1 more Era Card')
  assert.equal(reconnectPlayerNext({ ...base, myEraCards: 0 }).title, 'Complete 3 more Era Cards')
  assert.equal(reconnectPlayerNext({ ...base, myEraCards: 3 }).title, 'Waiting on the rest of the team')
})

// ── Migration on Postgres ────────────────────────────────────────────────
const modulePath = process.env.PGLITE_MODULE
const skip = modulePath ? false : 'set PGLITE_MODULE to run the SQL suite'

async function applied() {
  const { PGlite } = await import(pathToFileURL(modulePath).href)
  const db = new PGlite()
  await db.exec(`create table rc_goals (id text primary key, kind text not null, label text not null, artist text,
    aliases jsonb not null default '[]', tracks jsonb, target int not null default 1, active boolean not null default true,
    sort_order int not null default 0, district_id text, variant text, config jsonb not null default '{}',
    updated_at timestamptz not null default now());`)
  for (const g of SOURCE) {
    await db.query(`insert into rc_goals (id, kind, label, artist, aliases, tracks, target, active, sort_order, district_id, variant, config)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [g.id, g.kind, g.label, g.artist, JSON.stringify(g.aliases || []), g.tracks == null ? null : JSON.stringify(g.tracks), g.target, g.active, g.sort_order, g.district_id, g.variant, JSON.stringify(g.config || {})])
  }
  await db.exec(MIGRATION)
  return db
}

test('migration: 12 songs, 7 albums, 1 quest; idempotent; sources untouched', { skip }, async () => {
  const db = await applied()
  const counts = (await db.query(`select kind, count(*)::int n from rc_goals where district_id = $1 group by kind order by kind`, [D])).rows
  assert.deepEqual(counts, [{ kind: 'album', n: 7 }, { kind: 'reconnect', n: 1 }, { kind: 'track', n: 12 }])
  await db.exec(MIGRATION)
  assert.equal((await db.query(`select count(*)::int n from rc_goals`)).rows[0].n, 35)
  const src = (await db.query(`select id, target, district_id from rc_goals where id = 'minimin-love-maze'`)).rows[0]
  assert.deepEqual(src, { id: 'minimin-love-maze', target: 30, district_id: 'mono-minimin-court' })
})

test('targets per mode, as approved (songs 50/40/30, albums 5/3/2)', { skip }, async () => {
  const db = await applied()
  const rows = (await db.query(`select * from rc_goals where district_id = $1 order by sort_order`, [D])).rows
  const content = { config: { modes: MODES }, goals: rows }
  const per = (label) => Object.keys(MODES).map((mode) => goalTargetForMode(content, mode, rows.find((r) => r.label === label)))
  for (const s of ['Swim', 'Love Is Blind', 'Wild Flower', 'Haegeum', "Killin' It Girl"]) assert.deepEqual(per(s), [50, 65, 125, 175, 300], s)
  for (const s of ['Winter Ahead', 'Love Maze', 'Into the Sun', 'NEURON']) assert.deepEqual(per(s), [40, 52, 100, 140, 240], s)
  for (const s of ['IDOL', 'White Christmas', 'Winter Flower']) assert.deepEqual(per(s), [30, 39, 75, 105, 180], s)
  for (const a of ['ARIRANG', 'Keep Swimming']) assert.deepEqual(per(a), [5, 7, 13, 18, 30], a)
  for (const a of ['Indigo', 'Happy', 'Hope On The Street']) assert.deepEqual(per(a), [3, 4, 8, 11, 18], a)
  for (const a of ['MAP OF THE SOUL : 7 ~ THE JOURNEY ~', '2 Cool 4 Skool']) assert.deepEqual(per(a), [2, 3, 5, 7, 12], a)
})

test('freezeGoals: Hangul aliases survive, White Christmas is V-only, quest freezes eraCards', { skip }, async () => {
  const db = await applied()
  const rows = (await db.query(`select * from rc_goals where district_id = $1`, [D])).rows
  const frozen = freezeGoals({ config: { modes: MODES }, goals: rows }, 'medium', { id: D, is_tutorial: false })
  assert.equal(frozen.trackGoals.length, 12)
  assert.equal(frozen.albumGoals.length, 7)
  const t = Object.fromEntries(frozen.trackGoals.map((g) => [g.label, g]))
  assert.ok(t['Wild Flower'].keys.includes(normKeyFull('야생화')), 'Hangul alias copied byte for byte')
  assert.ok(t.Haegeum.keys.includes(normKeyFull('해금')))
  assert.equal(goalKeyPlays(day, t['White Christmas'].keys[0]), 4)
  assert.ok(t['Love Is Blind'].keys.includes(normKeyFull('Love is Blind (Feat. Jung Kook of BTS)')))
  assert.ok(t.IDOL.keys.includes('idol live'))
  const skool = frozen.albumGoals.find((a) => a.label === '2 Cool 4 Skool')
  assert.equal(skool.tracks.length, 7)
  assert.ok(skool.tracks.find((x) => x.label === 'We Are Bulletproof Pt.2').keys.includes(normKeyFull('We Are Bulletproof, Pt. 2')))
  assert.ok(skool.tracks.find((x) => x.label === 'Like').keys.includes(normKeyFull('I Like It')))
  const hots = frozen.albumGoals.find((a) => a.label === 'Hope On The Street')
  assert.equal(hots.target, 11, 'scales (not the flatTarget Hopesize row)')
  assert.equal(frozen.reconnect.variant, 'connect')
  assert.deepEqual(frozen.reconnect.config.eraCards, { perMember: 3 })
  assert.equal(frozen.reconnect.config.requiredAgents, 3)
})
