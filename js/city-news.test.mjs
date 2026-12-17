import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  buildNews, teamSnapshot, questTitle, decodeCursor, encodeCursor, peopleIn, NEWS_TYPES, CITY_AGENT,
} from '../supabase/functions/op-reconnect/lib/city-news-rules.js'
import { newsLine, teamNames, shortAgo } from './city-news-lines.js'

const NAMES = { A1: 'Mochi', A2: 'Lunar', A3: 'StarDust', A4: 'Night Owl', A5: 'Dalmajung', A6: 'Kumquat', G1: 'Seoul Echo' }
const districts = [
  { id: 'hb-1', name: 'Relay Point', ward_id: 'relay-zero' },
  { id: 'd-1', name: 'Tae Pier', ward_id: 'w-1' },
]
const wards = [{ id: 'relay-zero', name: 'Home Base', sort_order: 0 }, { id: 'w-1', name: 'Bangtan Bridge', sort_order: 1 }, { id: 'w-2', name: 'Moonlit Ward', sort_order: 2 }]

function ctx(extra = {}) {
  const hidden = extra.hidden || new Set()
  const blocked = extra.blocked || new Set()
  return {
    viewer: 'V0', blocked, districts, wards, goals: [{ id: 'g1', label: 'Stay Alive: 350 Together' }],
    guides: extra.guides || new Map(),
    person: (no) => (!NAMES[no] || hidden.has(no) || blocked.has(no) ? { name: null } : { name: NAMES[no], cardKey: `card-${no}` }),
  }
}
let id = 100
const row = (agent, type, payload = {}, key = '', mins = 1) => ({
  id: id++, agent_no: agent, event_type: type, payload, dedup_key: key, created_at: new Date(Date.now() - mins * 60000).toISOString(),
})

test('team snapshot: joined members at completion only, in join order', () => {
  const team = teamSnapshot([
    { agent_no: 'A3', status: 'joined', joined_at: '2026-12-03' },
    { agent_no: 'A1', status: 'joined', joined_at: '2026-12-01' },
    { agent_no: 'X1', status: 'invited', joined_at: '2026-12-01' }, // never joined
    { agent_no: 'X2', status: 'left', joined_at: '2026-12-01' }, // left before completion
    { agent_no: 'X3', status: 'joined', joined_at: '2026-12-01', _leftDistrict: true, _leftReason: 'lapsed' },
    { agent_no: 'A2', status: 'joined', joined_at: '2026-12-02', _leftDistrict: true, _leftReason: 'finished' }, // helper who finished
  ])
  assert.deepEqual(team, ['A1', 'A2', 'A3'])
})

test('a three-member quest is one announcement naming all three', () => {
  const items = buildNews([
    row('A1', 'reconnect_team', { missionId: 'm1', goalId: 'g1', team: ['A1', 'A2', 'A3'], quest: 'Stay Alive: 350 Together' }),
    // each member's own record stays (Dear Diary) but is not news
    row('A1', 'reconnect_completed', { partnerCodename: 'Lunar', missionId: 'm1' }, 'feed:reconnect:A1:d-1'),
    row('A2', 'reconnect_completed', { partnerCodename: 'Mochi', missionId: 'm1' }, 'feed:reconnect:A2:d-1'),
  ], ctx())
  assert.equal(items.length, 1)
  assert.deepEqual(items[0].team.map((p) => p.name), ['Mochi', 'Lunar', 'StarDust'])
  const line = newsLine(items[0], (p) => p.name || 'an agent', (s) => s)
  for (const n of ['Mochi', 'Lunar', 'StarDust']) assert.ok(line.includes(n), line)
})

test('more than three members: two names and "& N others"', () => {
  const team = ['A1', 'A2', 'A3', 'A4', 'A5'].map((n) => ({ name: NAMES[n] }))
  assert.equal(teamNames(team, (p) => p.name), 'Mochi, Lunar &amp; 3 others')
})

test('old per-member rows are never announced, merged or not; City News does not read them', () => {
  const items = buildNews([
    row('A4', 'reconnect_completed', { partnerCodename: 'Dalmajung' }, 'feed:reconnect:A4:d-1', 2),
    row('A5', 'reconnect_completed', { partnerCodename: 'Night Owl' }, 'feed:reconnect:A5:d-1', 3),
    row('A1', 'reconnect_completed', { partnerCodename: 'Lunar', mergedInto: 'm9' }, 'feed:reconnect:A1:d-1', 4),
  ], ctx())
  assert.equal(items.length, 0)
  assert.ok(!NEWS_TYPES.includes('reconnect_completed'), 'the rows stay recorded for Dear Diary, just not queried')
})

test('one announcement per quest: every completion path writes the same key', () => {
  const feed = readFileSync(new URL('../supabase/functions/op-reconnect/lib/feed.ts', import.meta.url), 'utf8')
  const missions = readFileSync(new URL('../supabase/functions/op-reconnect/lib/reconnect-missions.ts', import.meta.url), 'utf8')
  const mig = readFileSync(new URL('../supabase/migrations/20261224120000_rc_city_news.sql', import.meta.url), 'utf8')
  assert.match(feed, /`reconnect-team:\$\{mission\.id\}`/)
  assert.match(mig, /'feed:reconnect-team:' \|\| t\.mission_id/)
  assert.equal((missions.match(/logQuestTeam\(supabase, mission\)/g) || []).length, 3)
})

test('privacy: Appear Offline / blocked people are anonymous and unlinked; blocked actors hidden', () => {
  const items = buildNews([
    row('A1', 'reconnect_team', { missionId: 'm2', team: ['A1', 'A2', 'A3'] }),
    row('A6', 'level_up', { level: 9 }),
  ], ctx({ hidden: new Set(['A2']), blocked: new Set(['A6']) }))
  assert.equal(items.length, 1, 'blocked actor\'s own news is hidden')
  assert.deepEqual(items[0].team[1], { name: null })
  const html = newsLine(items[0], (p, s) => (p.name ? `<a>${p.name}</a>` : s ? 'An agent' : 'an agent'), (x) => x)
  assert.ok(html.includes('an agent'))
  assert.ok(!html.includes('Lunar'))
})

test('no agent numbers ever leave the rules', () => {
  const items = buildNews([
    row('A1', 'reconnect_team', { missionId: 'm3', team: ['A1', 'A2'] }),
    row('A5', 'backup_success', { owner: 'A6' }),
  ], ctx())
  const json = JSON.stringify(items)
  for (const no of ['A1', 'A2', 'A5', 'A6']) assert.ok(!json.includes(`"${no}"`), json)
  assert.ok(!json.includes('team":["'))
})

test('Home Base restore and the Guide who helped are one announcement', () => {
  const items = buildNews([row('A6', 'district_restored', { restoredTotal: 1 }, 'feed:district:A6:hb-1')],
    ctx({ guides: new Map([['A6', ['G1']]]) }))
  assert.equal(items[0].kind, 'homebase')
  assert.equal(items[0].guides[0].name, 'Seoul Echo')
  const line = newsLine(items[0], (p, s) => p.name || (s ? 'An agent' : 'an agent'), (x) => x)
  assert.ok(line.includes('Seoul Echo') && line.includes('Kumquat') && line.includes('Home Base'), line)
})

test('ward completion names the agent and the ward they unlocked; ward progress folds into the restore', () => {
  const items = buildNews([
    row('A1', 'ward_completed', { wardName: 'Bangtan Bridge' }),
    row('A2', 'ward_progress', { wardName: 'Bangtan Bridge', restoredCount: 3, totalCount: 5 }, 'feed:ward:A2:d-1'),
    row('A2', 'district_restored', { restoredTotal: 10 }, 'feed:district:A2:d-1'),
    row('A3', 'district_restored', { restoredTotal: 4 }, 'feed:district:A3:d-1'),
  ], ctx())
  assert.deepEqual(items.map((i) => i.kind), ['ward', 'district', 'district'])
  const ward = newsLine(items[0], (p) => p.name, (x) => x)
  assert.ok(ward.startsWith('Mochi') && ward.includes('Moonlit Ward'), ward)
  assert.equal(items[1].milestone, 10)
  assert.equal(items[2].wardDone, undefined, 'progress row belonged to another agent')
})

test('Red Zone belongs to no one; repeated level-ups collapse', () => {
  const items = buildNews([
    row(CITY_AGENT, 'redzone_cleared', { agents: 48, title: 'Haegeum' }),
    row('A1', 'level_up', { level: 12 }, '', 5),
    row('A1', 'level_up', { level: 11 }, '', 20),
  ], ctx())
  assert.equal(items[0].actor.name, null)
  assert.equal(items.filter((i) => i.kind === 'level').length, 1)
})

test('routine events are not City News', () => {
  for (const t of ['bomb_fed', 'side_mission_daily', 'era_lit']) assert.ok(!NEWS_TYPES.includes(t))
})

test('quest titles: generic and district-named titles are not shown', () => {
  assert.equal(questTitle('🤝 Connect (3 agents)'), null)
  assert.equal(questTitle('ReConnect Quest (7 agents)'), null)
  assert.equal(questTitle('Tae Pier ReConnect', ['Tae Pier']), null)
  assert.equal(questTitle('Stay Alive: 350 Together'), 'Stay Alive: 350 Together')
})

test('cursor round-trips and rejects anything else', () => {
  const c = encodeCursor({ created_at: '2026-12-16T10:00:00.123456+00:00', id: 42 })
  assert.deepEqual(decodeCursor(c), { at: '2026-12-16T10:00:00.123456+00:00', id: '42' })
  for (const bad of ['', 'x|1', '2026-12-16T10:00:00Z|1),or(', '2026-12-16T10:00:00Z|abc']) assert.equal(decodeCursor(bad), null)
})

test('peopleIn lists every agent a page mentions, never CITY', () => {
  assert.deepEqual(peopleIn([row('A1', 'reconnect_team', { team: ['A1', 'A2'] }), row('A5', 'backup_success', { owner: 'A6' }), row(CITY_AGENT, 'redzone_cleared')]).sort(), ['A1', 'A2', 'A5', 'A6'])
})

test('short times', () => {
  const now = Date.parse('2026-12-16T12:00:00Z')
  assert.equal(shortAgo('2026-12-16T11:56:00Z', now), '4m')
  assert.equal(shortAgo('2026-12-16T09:00:00Z', now), '3h')
  assert.equal(shortAgo('2026-12-14T12:00:00Z', now), '2d')
})

test('one plain sentence per kind, the same every time', async () => {
  const { newsLine } = await import('./city-news-lines.js')
  const nm = (p, start) => (p?.name ? `<b>${p.name}</b>` : start ? 'An agent' : 'an agent')
  const e = (s) => String(s)
  const A = { name: 'Mochi' }, B = { name: 'Lunar' }
  const L = (item) => newsLine({ id: String(Math.random()), at: '', actor: A, ...item }, nm, e)
  assert.equal(L({ kind: 'team', team: [A, B], quest: 'Bell Tower' }), '<b>Mochi</b> and <b>Lunar</b> completed Bell Tower.')
  assert.equal(L({ kind: 'backup', owner: B }), '<b>Mochi</b> helped <b>Lunar</b> complete a goal using a Backup Pass.')
  assert.equal(L({ kind: 'level', level: 12 }), '<b>Mochi</b> reached Level 12.')
  assert.equal(L({ kind: 'sweep' }), '<b>Mochi</b> completed this week’s Signal Sweep.')
  assert.equal(L({ kind: 'streak', days: 50 }), '<b>Mochi</b> reached a 50-day streak.')
  assert.equal(L({ kind: 'item', rarity: 'rare' }), '<b>Mochi</b> found a rare item.')
  assert.equal(L({ kind: 'item', rarity: 'epic' }), '<b>Mochi</b> found an epic item.')
  assert.equal(L({ kind: 'homebase' }), '<b>Mochi</b> restored Home Base.')
  assert.equal(L({ kind: 'homebase', guides: [B], guideCount: 1 }), '<b>Mochi</b> restored Home Base with help from <b>Lunar</b>.')
  assert.equal(L({ kind: 'district', milestone: 10 }), '<b>Mochi</b> restored 10 districts.')
  assert.equal(L({ kind: 'ward', ward: 'Mono Ward' }), '<b>Mochi</b> restored Mono Ward.')
  assert.equal(L({ kind: 'ward', ward: 'Mono Ward', nextWard: 'Moonlit Ward' }), '<b>Mochi</b> restored Mono Ward and unlocked Moonlit Ward.')
  assert.equal(L({ kind: 'tag', tag: 'connector', stars: 3 }), '<b>Mochi</b> earned 3&#9733; as an HT ARMY Connector.')
  assert.equal(L({ kind: 'tag', tag: 'guide', stars: 1 }), '<b>Mochi</b> earned 1&#9733; as an HT Guide.')
  assert.equal(L({ kind: 'war', wins: 10 }), '<b>Mochi</b> earned the Champion Pro badge.')
  assert.equal(L({ kind: 'redzone', actor: { name: null }, agents: 98 }), '98 ARMYs saved the city from the Red Zone!')
  // Same event, same words: no id-based variations left.
  const a = newsLine({ id: '1', kind: 'level', actor: A, level: 3 }, nm, e)
  for (const id of ['2', '3', 'abc', '99']) assert.equal(newsLine({ id, kind: 'level', actor: A, level: 3 }, nm, e), a)
})

test('Red Zone news counts ARMYs with 7+ streams, stored once on the event at resolve', () => {
  const src = readFileSync(new URL('../supabase/functions/op-reconnect/lib/bomb.ts', import.meta.url), 'utf8')
  assert.match(src, /const RED_ZONE_MIN_STREAMS = 7\b/)
  assert.match(src, /const saverCount = \[\.\.\.counted\.perAgent\.values\(\)\]\.filter\(\(n\) => n >= RED_ZONE_MIN_STREAMS\)\.length/)
  // Both settles store it; nothing else writes it; rewards untouched.
  assert.equal((src.match(/saver_count: saverCount/g) || []).length, 2)
  assert.match(src, /status: 'defused', progress, qualified_agents: qualifiedAgents, saver_count: saverCount/)
  assert.match(src, /status: 'failed', progress, qualified_agents: qualifiedAgents, saver_count: saverCount/)
  assert.match(src, /'redzone_cleared',\s*\{ agents: saverCount, title: ev\.title \|\| null \}, `redzone:\$\{ev\.id\}`/)
  assert.match(src, /awardDefuseRewards\(supabase, ev, minimumStreams, counted\.perAgent\)/)
  const sql = readFileSync(new URL('../supabase/migrations/20261225120000_rc_defuse_saver_count.sql', import.meta.url), 'utf8')
  assert.match(sql, /add column if not exists saver_count integer/)
  assert.doesNotMatch(sql, /\bupdate\b/i) // no backfill
})

test('ticker: up to 10, level-ups capped at 2 while other news exists, no kind twice in a row', async () => {
  const { tickerOrder, TICKER_MAX } = await import('./city-news-lines.js')
  const mk = (kinds) => kinds.map((kind, i) => ({ id: String(i), kind }))
  const kinds = (l) => l.map((x) => x.kind)
  // Mostly level-ups: two of them, spread between the rest.
  const a = tickerOrder(mk(['level', 'level', 'level', 'team', 'level', 'homebase', 'level', 'level', 'tag', 'level']))
  assert.equal(kinds(a).filter((k) => k === 'level').length, 2)
  assert.equal(a.length, 5)
  for (let i = 1; i < a.length; i++) assert.notEqual(a[i].kind, a[i - 1].kind)
  // Plenty of variety: all 10 kept, no adjacent repeats where avoidable.
  const b = tickerOrder(mk(['team', 'team', 'team', 'homebase', 'level', 'sweep', 'homebase', 'item', 'team', 'tag', 'war', 'streak']))
  assert.equal(b.length, TICKER_MAX)
  for (let i = 1; i < b.length; i++) assert.notEqual(b[i].kind, b[i - 1].kind)
  // Newest first among equals.
  assert.equal(b[0].kind, 'team')
  // Only level-ups: all kept (nothing else to show).
  assert.equal(tickerOrder(mk(['level', 'level', 'level'])).length, 3)
  const feed = readFileSync(new URL('../supabase/functions/op-reconnect/lib/feed.ts', import.meta.url), 'utf8')
  assert.match(feed, /const HOME_ITEMS = 10\b/)
  assert.match(feed, /cachedJson\(supabase, 'city_news_home_v3', HOME_SHARED_MS/)
})

test('Red Zone result pop-up: only for agents registered before the event resolved', async () => {
  const { resultVisibleTo } = await import('../supabase/functions/op-reconnect/lib/red-zone.js')
  const resolved = '2026-12-14T07:35:53.516+00:00'
  assert.equal(resultVisibleTo('2026-12-10T00:00:00Z', resolved), true)
  assert.equal(resultVisibleTo('2026-12-16T00:00:00Z', resolved), false)
  assert.equal(resultVisibleTo(resolved, resolved), false)
  assert.equal(resultVisibleTo(null, resolved), true)
  assert.equal(resultVisibleTo('2026-12-16T00:00:00Z', null), true)
  const bomb = readFileSync(new URL('../supabase/functions/op-reconnect/lib/bomb.ts', import.meta.url), 'utf8')
  assert.match(bomb, /\(ev\.status === 'defused' \|\| ev\.status === 'failed'\) && resultVisibleTo\(joinedAt, ev\.resolved_at\)/)
  const handlers = readFileSync(new URL('../supabase/functions/op-reconnect/lib/handlers.ts', import.meta.url), 'utf8')
  assert.match(handlers, /getBombView\(supabase, content, player\.agent_no, manualSync, player\.joined_at \|\| null\)/)
})
