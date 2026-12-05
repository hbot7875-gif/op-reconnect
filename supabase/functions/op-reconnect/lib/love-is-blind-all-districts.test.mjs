// Love Is Blind in every current district (owner, 2026-12-06): new attempts
// only, Mono 50 / Home Base 20, no duplicate in RM Gurlie Gallery, and goal
// XP for plays credited only to CODE KUNST on THIS song alone.
//   PGLITE_MODULE=/path/to/node_modules/@electric-sql/pglite/dist/index.js node <this file>
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { freezeGoals, goalTargetForMode } from './districts.ts'
import { countedGoalStreams } from './derive.ts'
import { countedArtistPlays, normKeyFull } from './text.ts'

const MIG = (f) => readFileSync(new URL(`../../../migrations/${f}`, import.meta.url), 'utf8')
const RM_GURLIE = MIG('20261206090000_rc_rm_gurlie_gallery_goals.sql')
const LIB = MIG('20261206120000_rc_love_is_blind_all_districts.sql')
const SOURCE = JSON.parse(readFileSync(new URL('./rm-gurlie-source-goals.fixture.json', import.meta.url), 'utf8'))
const MODES = { exam: { multiplier: 1 }, easy: { multiplier: 1.3 }, steady: { multiplier: 2.5 }, medium: { multiplier: 3.5 }, hard: { multiplier: 6 } }
const ALLOW = ['BTS', 'Jung Kook', 'V', 'RM']
const OVERRIDES = { idol: ['nicki minaj'] }

// Plays of the day: Love Is Blind credited four ways, and an unrelated
// CODE KUNST song.
const day = {
  'love is blind': { n: 10, a: { 'code kunst jung kook': 4, 'code kunst': 3, 'lapsley': 2, 'jung kook': 1 } },
  'parachute': { n: 5, a: { 'code kunst': 5 } },
}

const modulePath = process.env.PGLITE_MODULE
const skip = modulePath ? false : 'set PGLITE_MODULE to run the SQL suite'

async function db0() {
  const { PGlite } = await import(pathToFileURL(modulePath).href)
  const db = new PGlite()
  await db.exec(`create table rc_goals (id text primary key, kind text not null, label text not null, artist text,
    aliases jsonb not null default '[]', tracks jsonb, target int not null default 1, active boolean not null default true,
    sort_order int not null default 0, district_id text, variant text, config jsonb not null default '{}');
    create table rc_config (key text primary key, value jsonb);
    insert into rc_config values ('track_artist_overrides', '{"idol": ["nicki minaj"], "3d": ["jack harlow"]}');`)
  for (const g of SOURCE) {
    await db.query(`insert into rc_goals (id, kind, label, artist, aliases, tracks, target, active, sort_order, district_id, variant, config)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [g.id, g.kind, g.label, g.artist, JSON.stringify(g.aliases || []), g.tracks == null ? null : JSON.stringify(g.tracks), g.target, g.active, g.sort_order, g.district_id, g.variant, JSON.stringify(g.config || {})])
  }
  await db.exec(`insert into rc_goals (id, kind, label, target, sort_order, district_id) values
    ('relay-zero-hq-dynamite', 'track', 'Dynamite', 20, 2, 'relay-zero-hq'),
    ('relay-zero-hq-butter', 'track', 'Butter', 20, 7, 'relay-zero-hq'),
    ('oldgrid-placeholder', 'track', '2.0', 20, 469, 'oldgrid-nekookie-cat-caf'),
    ('happy-ward-unused', 'album', 'Happy', 3, 1, 'happy-somewhere');`)
  await db.exec(RM_GURLIE)
  await db.exec(LIB)
  return db
}

const libRows = async (db) => (await db.query(
  `select id, district_id, target, sort_order, artist, aliases from rc_goals where kind = 'track' and lower(label) like 'love is blind%' order by district_id`)).rows

test('every current district gets Love Is Blind once; RM Gurlie keeps its own; Old Grid left out', { skip }, async (t) => {
  const db = await db0()
  t.after(() => db.close())
  const rows = await libRows(db)
  assert.deepEqual(rows.map((r) => [r.district_id, r.target]), [
    ['mono-minimin-court', 50], ['mono-namu-grove', 50],
    ['mono-rm-gurlie-gallery', 50], ['mono-samiksha-springs', 50], ['mono-tae-pier', 50],
    ['relay-zero-hq', 20],
  ])
  // (The fixture has only an album for Angel 613; a district with no songs gets none.)
  assert.equal(rows.find((r) => r.district_id === 'mono-rm-gurlie-gallery').id, 'rm-gurlie-love-is-blind', 'not doubled')
  assert.equal(rows.find((r) => r.district_id === 'relay-zero-hq').sort_order, 8, 'after the district\'s last song')
  for (const r of rows) assert.deepEqual(r.aliases, ['Love is Blind (Feat. Jung Kook of BTS)', 'Love is Blind (feat. Jung Kook)'])
  // Idempotent.
  await db.exec(LIB)
  assert.equal((await libRows(db)).length, 6)
})

test('a district that already has a Love Is Blind goal (any spelling) is not given a second', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(modulePath).href)
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`create table rc_goals (id text primary key, kind text not null, label text not null, artist text,
    aliases jsonb not null default '[]', tracks jsonb, target int not null default 1, active boolean not null default true,
    sort_order int not null default 0, district_id text, variant text, config jsonb not null default '{}');
    create table rc_config (key text primary key, value jsonb);
    insert into rc_config values ('track_artist_overrides', '{"love is blind": ["someone"]}');
    insert into rc_goals (id, kind, label, target, sort_order, district_id) values
      ('x-swim', 'track', 'Swim', 50, 1, 'mono-x'),
      ('x-lib', 'track', 'Love is Blind (Feat. Jung Kook of BTS)', 40, 2, 'mono-x'),
      ('y-swim', 'track', 'Swim', 50, 1, 'mono-y');`)
  await db.exec(LIB)
  const rows = await libRows(db)
  assert.deepEqual(rows.map((r) => [r.id, r.target]), [['x-lib', 40], ['mono-y-love-is-blind', 50]])
  const cfg = (await db.query(`select value from rc_config`)).rows[0].value
  assert.deepEqual(cfg, { 'love is blind': ['someone'] }, 'an existing override is never overwritten')
})

test('targets per mode: Mono 50/65/125/175/300, Home Base 20/26/50/70/120', { skip }, async (t) => {
  const db = await db0()
  t.after(() => db.close())
  const rows = (await db.query(`select * from rc_goals`)).rows
  const content = { config: { modes: MODES }, goals: rows }
  const per = (id) => Object.keys(MODES).map((m) => goalTargetForMode(content, m, rows.find((r) => r.id === id)))
  assert.deepEqual(per('mono-samiksha-springs-love-is-blind'), [50, 65, 125, 175, 300])
  assert.deepEqual(per('relay-zero-hq-love-is-blind'), [20, 26, 50, 70, 120])
  const frozen = freezeGoals(content, 'easy', { id: 'relay-zero-hq', is_tutorial: true })
  assert.deepEqual(frozen.trackGoals.map((g) => [g.label, g.target]), [['Dynamite', 26], ['Butter', 26], ['Love Is Blind', 26]])
})

test('CODE KUNST override: added for "love is blind" only, other overrides kept', { skip }, async (t) => {
  const db = await db0()
  t.after(() => db.close())
  const cfg = (await db.query(`select value from rc_config where key = 'track_artist_overrides'`)).rows[0].value
  assert.deepEqual(cfg, { idol: ['nicki minaj'], '3d': ['jack harlow'], 'love is blind': ['code kunst'] })
  assert.equal(Object.keys(cfg).filter((k) => cfg[k].includes('code kunst')).length, 1)
})

test('goal XP: CODE KUNST-only Love Is Blind plays count; his other songs and Låpsley do not', () => {
  const overrides = { ...OVERRIDES, 'love is blind': ['code kunst'] }
  const key = normKeyFull('Love is Blind (Feat. Jung Kook of BTS)')
  assert.equal(key, 'love is blind')
  assert.equal(countedArtistPlays(day[key].a, ALLOW, key), 5, 'before: only the plays that credit Jung Kook')
  assert.equal(countedArtistPlays(day[key].a, ALLOW, key, overrides), 8, 'after: + 3 CODE KUNST-only, not Lapsley')
  assert.equal(countedArtistPlays(day.parachute.a, ALLOW, 'parachute', overrides), 0, 'another CODE KUNST song stays out')
  const goals = { trackGoals: [{ id: 'lib', label: 'Love Is Blind', target: 50, keys: [key] }], albumGoals: [] }
  assert.equal(countedGoalStreams(day, ALLOW, 1000, goals, overrides), 8)
})

test('new attempts only: an attempt frozen without Love Is Blind earns nothing new from it', () => {
  const overrides = { ...OVERRIDES, 'love is blind': ['code kunst'] }
  const frozenBefore = { trackGoals: [{ id: 'swim', label: 'Swim', target: 50, keys: ['swim'] }], albumGoals: [] }
  const withSwim = { ...day, swim: { n: 6, a: { rm: 6 } } }
  assert.equal(countedGoalStreams(withSwim, ALLOW, 1000, frozenBefore, overrides), 6)
  assert.equal(countedGoalStreams(withSwim, ALLOW, 1000, frozenBefore, OVERRIDES), 6, 'same with or without the new rule')
})
