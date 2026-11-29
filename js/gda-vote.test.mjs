// GDA voting countdown: phases at the exact KST boundaries, IST conversion.
import test from 'node:test'
import assert from 'node:assert/strict'
import { GDA_VOTE, gdaVoteState, leftShort, atZone, gdaVoteHtml, HOW_TO_VOTE_HTML } from './gda-vote.js'

const T = (iso) => Date.parse(iso)
const esc = (s) => String(s)

test('phases: countdown before Dec 8 KST, open until Jan 3 11:30 PM KST, then ended', () => {
  assert.equal(gdaVoteState(T('2026-11-29T12:00:00+05:30')).phase, 'before')
  assert.equal(gdaVoteState(T('2026-12-07T23:59:59+09:00')).phase, 'before')
  assert.equal(gdaVoteState(T('2026-12-08T00:00:00+09:00')).phase, 'open', 'opens at 12:00 AM KST on Dec 8')
  assert.equal(gdaVoteState(T('2026-12-07T20:30:00+05:30')).phase, 'open', '= 8:30 PM IST on Dec 7')
  assert.equal(gdaVoteState(T('2027-01-03T23:29:59+09:00')).phase, 'open')
  assert.equal(gdaVoteState(T('2027-01-03T23:30:00+09:00')).phase, 'ended', 'closes 11:30 PM KST on Jan 3')
  assert.equal(gdaVoteState(T('2027-01-03T20:00:00+05:30')).phase, 'ended', '= 8:00 PM IST on Jan 3')
})

test('KST → IST: 12:00 AM KST is 8:30 PM IST the evening before; 11:30 PM KST is 8:00 PM IST', () => {
  assert.equal(atZone(GDA_VOTE.start, 'Asia/Seoul'), 'Dec 8, 12:00 AM')
  assert.equal(atZone(GDA_VOTE.start, 'Asia/Kolkata'), 'Dec 7, 8:30 PM')
  assert.equal(atZone(GDA_VOTE.end, 'Asia/Seoul'), 'Jan 3, 11:30 PM')
  assert.equal(atZone(GDA_VOTE.end, 'Asia/Kolkata'), 'Jan 3, 8:00 PM')
  // Any voting day: 00:00–23:30 KST = 20:30 (day before) – 20:00 IST.
  assert.equal(atZone('2026-12-20T00:00:00+09:00', 'Asia/Kolkata'), 'Dec 19, 8:30 PM')
  assert.equal(atZone('2026-12-20T23:30:00+09:00', 'Asia/Kolkata'), 'Dec 20, 8:00 PM')
})

test('countdown text and card states', () => {
  assert.equal(leftShort(8 * 86400000 + 12 * 3600000 + 5 * 60000), '8d 12h')
  assert.equal(leftShort(5 * 3600000 + 20 * 60000), '5h 20m')
  assert.equal(leftShort(30000), '1m')
  const before = gdaVoteHtml(T('2026-11-29T12:00:00+05:30'), esc)
  assert.match(before, /Voting starts in/); assert.doesNotMatch(before, /Voting is open/)
  assert.match(before, /Ends January 3, 2027/); assert.match(before, /Open CHOEAEDOL/)
  const open = gdaVoteHtml(T('2026-12-20T12:00:00+09:00'), esc)
  assert.match(open, /Voting is open/); assert.match(open, /Open CHOEAEDOL/)
  const ended = gdaVoteHtml(T('2027-01-04T00:00:00+09:00'), esc)
  assert.match(ended, /Voting ended\./); assert.doesNotMatch(ended, /starts in|is open/)
  assert.match(HOW_TO_VOTE_HTML, /8:30 PM–8:00 PM IST for each KST voting day/)
  assert.match(HOW_TO_VOTE_HTML, /1 Heart = 1 vote/); assert.match(HOW_TO_VOTE_HTML, /Official CHOEAEDOL voting guide/)
  assert.doesNotMatch(before + open + ended, /\d[\d,]* votes|rank(ed|ing)? #?\d/i, 'no vote counts or rankings shown')
})
