// Candy Star -> District Goals: each ReConnect quest states its real
// requirement (owner, 2026-12-06), not the generic "own district goal" line.
// Configs are the live quests' shapes (rc_goals, 2026-12-06).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { reconnectGuide } from './candy-reconnect-guide.js'

const src = readFileSync(new URL('../../../../js/candy-star.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const fn = src.slice(src.indexOf('function candyReconnectGuideText'), src.indexOf('\nfunction candyGoalGuideRow'))
const guideText = new Function(`${fn}; return candyReconnectGuideText`)()
const line = (label, variant, config) => guideText(reconnectGuide({ id: 'x', label, variant, config }))

test('Era Explorers: complete 3 different Era Cards each', () => {
  assert.equal(line('Era Explorers', 'connect', { requiredAgents: 3, eraCards: { perMember: 3 } }),
    '3 agents · complete 3 different Era Cards each')
})

test('playlist checklists name the track count (This Is RM / This Is Jimin)', () => {
  const tracks = Array.from({ length: 12 }, (_, i) => ({ keys: [`t${i}`], label: `Track ${i}` }))
  assert.equal(line('This Is RM: Full Playlist', 'connect', { requiredAgents: 3, checklist: { tracks } }),
    '3 agents · each person streams all 12 tracks solo')
})

test('second steps after a shared song: War of Cards, ciphers (count only, never the clues)', () => {
  assert.equal(line('Danger + War of Cards', 'connect', { requiredAgents: 4, warOfCards: { gamesEach: 1 }, sharedTrack: { keys: ['danger'], label: 'Danger', target: 150 } }),
    '4 agents · Danger · 150 streams together · then 1 War of Cards game each')
  const ciphers = [{ prompt: 'secret clue', answerKeys: ['wild flower'] }, { prompt: 'p2', answerKeys: ['a'] }, { prompt: 'p3', answerKeys: ['b'] }]
  const g = reconnectGuide({ id: 'x', label: 'Q', variant: 'connect', config: { requiredAgents: 4, ciphers, sharedTrack: { keys: ['k'], label: 'Indigo', target: 200 } } })
  assert.equal(guideText(g), '4 agents · Indigo · 200 streams together · then crack 3 ciphers together')
  assert.doesNotMatch(JSON.stringify(g), /secret clue|wild flower/)
})

test('quests that were already right keep their exact line', () => {
  assert.equal(line('Stay Alive', 'connect', { requiredAgents: 4, sharedTrack: { keys: ['stay alive'], label: 'Stay Alive (Prod. SUGA of BTS)', target: 350 } }),
    '4 agents · Stay Alive (Prod. SUGA of BTS) · 350 streams together')
  assert.equal(line('Tae Pier ReConnect', 'connect', { requiredAgents: 3, teamBoost: { maxPicks: 3, poolFactor: 0.4 } }),
    '3 agents · each person streams their own district goal', 'Team Boost is a reward; the requirement is the generic one')
  assert.match(line('Surprise Songs', 'connect', { requiredAgents: 3, sharedTracks: { hidden: true, noun: 'surprise songs', clue: 'BTS sang in Brazil', target: 30, tracks: [{ keys: ['a'], label: 'A' }, { keys: ['b'], label: 'B' }] } }),
    /^3 agents · 2 surprise songs BTS sang in Brazil \(names hidden\) · 30 streams each together$/)
  const clueTracks = Array.from({ length: 10 }, (_, i) => ({ keys: [`k${i}`], label: `Secret ${i}`, guess: { emoji: '🎄', hint: 'Artist: V', answerKeys: [`k${i}`] } }))
  const clueLine = line('A Purple Winter', 'connect', { requiredAgents: 3, sharedTracks: { hidden: true, target: 7, tracks: clueTracks } })
  assert.equal(clueLine, '3 agents · 10 hidden songs · 7 plays per song as a team', 'emoji-clue quest (Pparapio Plaza)')
  assert.doesNotMatch(clueLine, /Secret/)
  assert.equal(line('Puzzle', 'sotd', {}), 'Puzzle mission · no special playlist target')
})
