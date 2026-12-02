// Switch-on date: noticeAt + 7 days, or an earlier liveAt the owner set
// (brought forward on 2026-12-02 for the Streaming Battle). Agents who saw
// the notice before the date changed get a one-time correction.
import test from 'node:test'
import assert from 'node:assert/strict'
import { socialPhase, noticeCurrent } from './social-identity-rules.js'

const NOTICE = '2026-12-02T18:04:46Z'
const CHANGED = '2026-12-02T19:00:00Z'

test('default: live 7 days after the notice', () => {
  const p = socialPhase({ noticeAt: NOTICE }, Date.parse('2026-12-03T00:00:00Z'))
  assert.equal(p.phase, 'notice')
  assert.equal(p.liveAt, '2026-12-09T18:04:46.000Z')
  assert.equal(p.changedAt, undefined)
})

test('liveAt brings the switch-on forward', () => {
  const cfg = { noticeAt: NOTICE, liveAt: CHANGED, changedAt: CHANGED }
  assert.equal(socialPhase(cfg, Date.parse('2026-12-02T18:30:00Z')).phase, 'notice')
  const p = socialPhase(cfg, Date.parse('2026-12-02T19:00:01Z'))
  assert.equal(p.phase, 'live')
  assert.equal(p.liveAt, '2026-12-02T19:00:00.000Z')
  assert.equal(p.changedAt, '2026-12-02T19:00:00.000Z')
  assert.equal(socialPhase({ noticeAt: NOTICE, liveAt: 'nonsense' }).liveAt, '2026-12-09T18:04:46.000Z', 'bad liveAt is ignored')
})

test('noticeCurrent: unseen, seen before the change (correction due), seen after', () => {
  const ph = socialPhase({ noticeAt: NOTICE, liveAt: CHANGED, changedAt: CHANGED })
  assert.equal(noticeCurrent(null, ph), false)
  assert.equal(noticeCurrent('2026-12-02T18:10:00.123+00:00', ph), false)
  assert.equal(noticeCurrent('2026-12-02T19:05:00+00:00', ph), true)
  assert.equal(noticeCurrent('2026-12-02T18:10:00+00:00', socialPhase({ noticeAt: NOTICE })), true, 'no change → first stamp stands')
})
