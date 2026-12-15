import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { HELP_ERRORS, chatRefreshMs, checkHelpText, helpSignal, isKitId, offerHours, sortMine } from './guide-help-rules.js'
import { applyCurrentSettings, buildHomeBaseSupport, helpFreshEntries, pageRows } from './guide-home-base-rules.js'
import { changesState } from './game-state-guard.js'
import { BEGINNER_QA, GUIDES } from '../../../../js/visual-guides-rules.js'

const SRC = (p) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const H = 3600_000
const NOW = Date.parse('2026-12-15T10:00:00Z')
const iso = (ms) => new Date(ms).toISOString()

test('an offer waits less when Home Base is nearly out of time, and never hints at a hidden deadline', () => {
  assert.equal(offerHours(100 * H, true), 48)
  assert.equal(offerHours(40 * H, true), 12)
  assert.equal(offerHours(10 * H, true), 4)
  for (const left of [100 * H, 40 * H, 2 * H, NaN]) assert.equal(offerHours(left, false), 24)
})

test('nothing expired reaches the bell', () => {
  const on = { i: 1, s: 'offered', e: iso(NOW + H) }, off = { i: 2, e: iso(NOW - 1) }
  assert.deepEqual(helpSignal({ h: on, m: [off] }, NOW), { h: on, m: [] })
  assert.equal(helpSignal({ h: off, m: [off] }, NOW), null)
  assert.equal(helpSignal(null, NOW), null)
})

test('messages: links, handles and agent numbers are refused; every refusal has plain words', () => {
  assert.equal(checkHelpText('Tap the centre of the map 💜').ok, true)
  for (const bad of ['see https://x.com/a', 'add me @moon.child', 'I am AGENT123', '', 'x'.repeat(301)]) {
    const r = checkHelpText(bad)
    assert.equal(r.ok, false, bad)
    assert.ok(HELP_ERRORS[r.error], `${bad} -> ${r.error}`)
  }
  assert.equal(checkHelpText('x'.repeat(300)).ok, true)
})

test('a chat only looks for messages while recent, then stops', () => {
  assert.equal(chatRefreshMs(0), 20_000)
  assert.equal(chatRefreshMs(4 * 60_000), 60_000)
  assert.equal(chatRefreshMs(10 * 60_000), 0)
  const ui = SRC('../../../../js/guide-help.js')
  assert.doesNotMatch(ui, /setInterval/)
  assert.match(ui, /!c\.live \|\| document\.hidden/)
  for (const r of ['guideHelpChat', 'guideHelpSend']) assert.equal(changesState(r), false)
  for (const r of ['guideHelpStart', 'guideHelpAct', 'guideHelpRequest']) assert.equal(changesState(r), true)
})

test('everything a Guide can share has a valid id', () => {
  const ids = [...GUIDES.map((g) => `guide-${g.id}`), ...BEGINNER_QA.map((q) => `qa-${q.id}`)]
  assert.equal(new Set(ids).size, ids.length)
  for (const id of ids) assert.ok(isKitId(id), id)
})

const base = { pct: 50, activatedAt: iso(NOW - 24 * H), endsAt: iso(NOW + 10 * H), team: null, teamDone: false, playing: false }
const seen = (no, over, cur = {}) => ({ ...applyCurrentSettings({ ...base, no }, { card_key: `key-${no}`, codename: no, card_show_district: true, ...cur }, NOW), ...over })

test('who asked comes first, who already has a Guide goes last, filters keep working', () => {
  const s = buildHomeBaseSupport([
    seen('a', { assigned: { mine: false, by: 'Moonbeam', waiting: false } }), seen('b', {}),
    seen('c', { guideAsk: { topic: 'connect', note: null, at: iso(NOW) } }, { card_show_district: false }),
  ], NOW)
  assert.deepEqual(s.rows.map((r) => r.codename), ['c', 'b', 'a'])
  assert.deepEqual(pageRows(s.rows, { filter: 'asked' }).rows.map((r) => r.codename), ['c'])
  assert.equal(pageRows(s.rows, { filter: 'soon' }).rows.length, 2)
  // Hidden progress stays hidden on an ask.
  const c = s.rows[0]
  for (const k of ['pct', 'endsAt', 'day', 'team', 'shared']) assert.equal(k in c, false, k)
  assert.equal(helpFreshEntries([{ no: 'z', guideAsk: { at: iso(NOW) } }]).length, 1)
})

test('my agents: helping, then waiting, then finished', () => {
  const r = sortMine([{ status: 'done', at: iso(NOW) }, { status: 'offered', at: iso(NOW) }, { status: 'active', at: iso(NOW - H) }])
  assert.deepEqual(r.map((x) => x.status), ['active', 'offered', 'done'])
})

test('server: starting help re-checks the Guide rule; replies name nobody by number', () => {
  const src = SRC('./guide-help.ts')
  const start = src.slice(src.indexOf('export async function guideHelpStart'), src.indexOf('/** "Ask an HT Guide"'))
  assert.ok(start.indexOf('activeGuide(supabase, me)') < start.indexOf('rc_guide_help_start'))
  assert.match(start, /no_social/)
  assert.doesNotMatch(src.slice(src.indexOf('export async function myHelpAgents')), /agentNo|agent_no|newcomer: h/)
  const sql = SRC('../../../migrations/20261222120000_rc_guide_help.sql')
  assert.doesNotMatch(sql, /grant [^;]* to (anon|authenticated)/i)
})

test('the Guide symbol follows the switch on every public surface', () => {
  for (const f of ['./leaderboard.ts', './agent-card.ts', './referrals.ts']) {
    for (const call of SRC(f).match(/tagsFromRow\([^\n]*/g) || []) assert.match(call, /guideOn/, `${f}: ${call}`)
  }
  const guide = SRC('./guide.ts')
  assert.match(guide, /eq\('guide_optin', true\)/)
  assert.match(guide, /dropLeaderboardCache\(supabase\)/)
})

test('gifting a pass: only through its own action, and every refusal has plain words', () => {
  for (const k of ['pass-gift', 'pass-tip']) assert.equal(isKitId(k), false)
  const sql = SRC('../../../migrations/20261223120000_rc_guide_pass_gift.sql')
  const codes = [...sql.matchAll(/then '([a-z_]+)'/g), ...sql.matchAll(/'error', '([a-z_]+)'/g)].map((m) => m[1]).filter((c) => !['resolved', 'expired', 'trackGoals', 'g'].includes(c))
  assert.ok(codes.includes('gifted_today') && codes.includes('closed'))
  for (const c of codes) assert.ok(HELP_ERRORS[c], c)
  assert.equal(changesState('guideHelpPass'), true)
})

test('a chat refresh sends back what it knows, so the pass is not worked out again', () => {
  const ui = SRC('../../../../js/guide-help.js')
  assert.match(ui, /after: last, pr: c\.pr/)
  assert.equal((ui.match(/setTimeout\(check/g) || []).length, 1)
})
