// Source guards for the Agent Card's privacy rules: another agent's agent
// number (the secret half of sign-in) never goes out in a card, City News or
// Rankings response, and every card action resolves agents server-side from
// the opaque card key.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const card = read('./agent-card.ts')
const fn = (name) => {
  const start = card.indexOf(`export async function ${name}(`)
  assert.ok(start >= 0, name)
  const next = card.indexOf('\nexport async function ', start + 1)
  return card.slice(start, next < 0 ? undefined : next)
}

test('agent-facing card endpoints never return an agent number', () => {
  for (const name of ['getAgentCard', 'saveAgentCard', 'inviteByCard', 'reportAgentCard', 'blockAgent', 'unblockAgent', 'listBlockedAgents']) {
    const body = fn(name)
    for (const ret of body.match(/return \{[^\n]*/g) || []) {
      assert.doesNotMatch(ret, /agentNo|agent_no|target_no|blocked_no|reporter/, `${name}: ${ret}`)
    }
  }
  assert.match(fn('listBlockedAgents'), /cardKey: [^,]+, codename/)
  assert.match(card, /async function targetByKey[\s\S]{0,120}cleanCardKey\(params\.cardKey\)/)
})

test('card actions take a card key, never an agent number, for the other agent', () => {
  for (const name of ['getAgentCard', 'inviteByCard', 'reportAgentCard', 'blockAgent', 'unblockAgent']) {
    const body = fn(name)
    assert.match(body, /cleanCardKey\(params\.cardKey\)|targetByKey\(supabase, params\)/, name)
    assert.doesNotMatch(body, /params\.(targetAgentNo|inviteeAgentNo|otherAgentNo)/, name)
  }
})

test('only the admin endpoints show agent numbers', () => {
  assert.match(fn('adminCardReports'), /agentNo: r\.target_no/)
  const index = read('../index.ts')
  for (const name of ['adminCardReports', 'adminModerateCard']) {
    assert.match(index, new RegExp(`${name}[^\\n]*auth: 'admin'`), `${name} is admin-only`)
  }
  for (const name of ['getAgentCard', 'saveAgentCard', 'inviteByCard', 'reportAgentCard', 'blockAgent', 'unblockAgent', 'listBlockedAgents']) {
    assert.match(index, new RegExp(`${name}[^\\n]*auth: 'agent'`), `${name} needs a signed-in agent`)
  }
})

test('City News entries carry a card key, not the agent number', () => {
  const feed = read('./feed.ts')
  assert.ok(feed.includes('export interface FeedEntry'))
  const entry = feed.slice(feed.indexOf('export interface FeedEntry'), feed.indexOf('}', feed.indexOf('export interface FeedEntry')))
  assert.doesNotMatch(entry, /agentNo/)
  assert.match(feed, /\.\.\.cardField\(/)
})

test('Rankings rows add the card key; the leaderboard cache key moved so no old row is reused', () => {
  const lb = read('./leaderboard.ts')
  assert.match(lb, /leaderboard_v3/)
  assert.match(lb, /cardKey/)
  assert.match(read('./social-identity.ts'), /social_identity_v2/)
})

test('a block is checked both ways before a real invite; opening a card runs no invite checks', () => {
  const missions = read('./reconnect-missions.ts')
  assert.match(missions, /blockedBetween\(/)
  assert.doesNotMatch(missions, /dryRun/)
  assert.doesNotMatch(fn('getAgentCard'), /inviteReconnectMission\(/, 'a card view never runs (or advances) the quest invite path')
  assert.match(fn('inviteByCard'), /inviteReconnectMission\(supabase, content, \{/)
})
