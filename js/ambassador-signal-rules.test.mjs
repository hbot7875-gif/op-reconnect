import { test } from 'node:test'
import assert from 'node:assert/strict'
import { signalEntries, unseenSignals, signalText, igBioText } from './ambassador-signal-rules.js'

const st = (list) => ({ player: { ambassadorSignal: list } })
test('bell: only decisions newer than their seen mark, newest first', () => {
  const list = [{ i: '7', k: 'fix', p: 'ig', h: 'demo', m: 'Add HT-ABC234 to your bio', at: '2026-12-14T10:00:00Z' },
    { i: '8', k: 'verified', p: 'ig', h: 'demo2', at: '2026-12-14T11:00:00Z' }, { i: '9', k: 'other', at: '2026-12-14T12:00:00Z' }]
  const all = signalEntries(st(list))
  assert.deepEqual(all.map((e) => e.i), ['7', '8'])
  assert.deepEqual(unseenSignals(all, {}).map((e) => e.i), ['8', '7'])
  assert.deepEqual(unseenSignals(all, { 7: '2026-12-14T10:00:00Z' }).map((e) => e.i), ['8'])
  // a newer decision on the same account shows again
  assert.equal(unseenSignals([{ ...all[0], at: '2026-12-15T09:00:00Z' }], { 7: '2026-12-14T10:00:00Z' }).length, 1)
})
test('wording: verified tells them the code can go; fix quotes the HT team', () => {
  assert.match(signalText({ k: 'verified', p: 'ig', h: 'demo' }).body, /Keep the referral line/)
  assert.doesNotMatch(signalText({ k: 'verified', p: 'ig', h: 'demo' }).body, /remove/i)
  assert.equal(igBioText('VIOLET7'), 'Join HopeTrackers 💜\nUse my referral code: VIOLET7')
  const f = signalText({ k: 'fix', p: 'ig', h: 'demo', m: 'Add HT-ABC234' })
  assert.equal(f.body, 'From the HT team: “Add HT-ABC234”')
  assert.match(signalText({ k: 'fix', p: 'ig', h: 'demo', m: null }).body, /couldn’t find your referral line/)
})
