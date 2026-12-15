// HT Guide rules (Community Tags Phase 2): stars, eligibility, tag summary,
// and that Guide responses carry card keys, never agent numbers.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { guideEligibility, ownGuide, tagsFromRow, LIVE_TAGS, PIN_CODE, tagUnitText } from './community-tags-rules.js'
import { starsFor } from './creator-tags-rules.js'

test('Guide stars at 1 / 3 / 7 / 15 / 30 assists', () => {
  assert.deepEqual([0, 1, 2, 3, 6, 7, 15, 29, 30].map((n) => starsFor('guide', n)), [0, 1, 1, 2, 2, 3, 4, 4, 5])
  assert.deepEqual(ownGuide({ guide_n: 4 }), { assists: 4, stars: 2, next: { stars: 3, need: 7, toGo: 3, pct: 57 } })
  assert.equal(tagUnitText('guide', 1), '1 agent helped')
})

test('Guide is a live tag read from guide_n; AGENT000 stays hidden', () => {
  assert.ok(LIVE_TAGS.includes('guide'))
  assert.equal(PIN_CODE.guide, 'g')
  assert.deepEqual(tagsFromRow({ guide_n: 12, connector_q: 1 }, 'AGENT123', { guideOn: true }).guide, { stars: 3, count: 12, gold: false })
  // Happy to help off (or a surface that forgets to say): no Guide tag, others stay.
  assert.equal(tagsFromRow({ guide_n: 12, connector_q: 1 }, 'AGENT123').guide, undefined)
  assert.ok(tagsFromRow({ guide_n: 12, connector_q: 1 }, 'AGENT123').connector)
  assert.equal(tagsFromRow({ guide_n: 0 }, 'AGENT123', { guideOn: true }).guide, undefined)
  assert.deepEqual(tagsFromRow({ guide_n: 50 }, 'AGENT000', { guideOn: true }), {})
})

test('earning needs 5 restored districts and 30 days', () => {
  const now = Date.parse('2026-12-13T00:00:00Z')
  assert.equal(guideEligibility({ restored: 5, createdAt: '2026-11-13T00:00:00Z', now }).ok, true)
  assert.equal(guideEligibility({ restored: 4, createdAt: '2026-01-01T00:00:00Z', now }).ok, false)
  assert.equal(guideEligibility({ restored: 9, createdAt: '2026-11-20T00:00:00Z', now }).ok, false)
})

test('agent-facing Guide responses never include agent numbers', () => {
  const src = readFileSync(new URL('./guide.ts', import.meta.url), 'utf8')
  const agentPart = src.slice(0, src.indexOf('/* ── Admin'))
  // No output key ever names an agent number (reads by agent_no are fine).
  assert.doesNotMatch(agentPart, /[{,]\s*(agentNo|agent_no|newcomer|guideNo)\s*:(?!\s*string)/)
  assert.match(agentPart, /cardKey: p\.card_key, codename/)
})
