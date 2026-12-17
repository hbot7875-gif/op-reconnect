import test from 'node:test'
import assert from 'node:assert/strict'
import { beginnerSteps, gcBellDue, isBeginner, markGcBellSeen } from './beginner-rules.js'

const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) } }
const home = (over = {}) => ({ id: 'relay-zero-hq', trackGoals: [{ progress: 0 }], albums: [], reconnect: { mission: null }, ...over })
const at = (state, marks) => { const v = beginnerSteps(state, marks); return v.steps[v.current].id }

test('one real next step at a time', () => {
  const s = { player: { beginner: { source: false } }, activeDistrict: home() }
  assert.equal(at(s), 'connect')
  s.player.beginner.source = true
  assert.equal(at(s), 'home')
  assert.equal(at(s, { home: true }), 'goals')
  assert.equal(at(s, { home: true, goals: true }), 'partner')
  const one = { requiredAgents: 2, participants: [{ status: 'joined' }, { status: 'invited' }] }
  s.activeDistrict = home({ trackGoals: [{ progress: 3 }], reconnect: { mission: one } })
  assert.equal(at(s), 'partner')
  one.participants[1].status = 'joined'
  assert.equal(at(s), 'bomb')
  s.agentCharge = { chargedUntil: '2026-12-15T00:00:00Z' }
  assert.equal(at(s), 'restore')
})

test('agents who restored Home Base see no change', () => {
  assert.equal(isBeginner({ player: { beginner: null } }), false)
  assert.equal(isBeginner({ player: {} }), false)
})

test('the group chats are a bell entry for invited agents, once', () => {
  const s = store()
  assert.equal(gcBellDue(s, 'AGENT480'), true)
  assert.equal(gcBellDue(s, 'AGENT012'), false) // not on the invite list
  markGcBellSeen(s, 'AGENT480')
  assert.equal(gcBellDue(s, 'AGENT480'), false)
  s.setItem('rc_gc_invite_done:AGENT481', '1')
  assert.equal(gcBellDue(s, 'AGENT481'), false)
  // Nothing else is marked seen on their behalf any more.
  assert.equal(s.getItem('rc_help_intro_seen:AGENT480'), null)
})
