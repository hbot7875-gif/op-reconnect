import test from 'node:test'
import assert from 'node:assert/strict'

// The pure rule only (the module itself needs the DOM).
const { teamGcDue } = await import('./lib-team-gc-popup.js').catch(async () => {
  // Fallback: read the function out of the file so the test runs in Node.
  const src = (await import('node:fs')).readFileSync(new URL('./lib-team-gc-popup.js', import.meta.url), 'utf8')
  const body = src.slice(src.indexOf('export function teamGcDue'), src.indexOf('let busy'))
  return { teamGcDue: new Function(`${body.replace('export ', '')}; return teamGcDue`)() }
})

const view = { enabled: true, me: { team: 'love' }, teamChat: { open: true } }
const state = { joined: true, socialPhase: { phase: 'notice' }, socialNotice: null }

test('Team GC announcement waits for the social identity one', () => {
  assert.equal(teamGcDue({ state: { ...state, socialPhase: { phase: 'off' } }, view, seen: false }), false, 'not before the social notice period starts')
  assert.equal(teamGcDue({ state: { ...state, socialNotice: { noticeSeen: false } }, view, seen: false }), false, 'not while the social notice is pending')
  assert.equal(teamGcDue({ state, view, seen: false }), true)
  assert.equal(teamGcDue({ state, view, seen: true }), false, 'once only')
})

test('Team GC announcement: event participants only, while the chats are open', () => {
  assert.equal(teamGcDue({ state, view: { ...view, me: { team: null } }, seen: false }), false)
  assert.equal(teamGcDue({ state, view: { ...view, teamChat: { open: false } }, seen: false }), false)
  assert.equal(teamGcDue({ state, view: { ...view, enabled: false }, seen: false }), false)
})
