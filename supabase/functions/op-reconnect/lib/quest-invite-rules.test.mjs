import test from 'node:test'
import assert from 'node:assert/strict'
import {
  inviteStateFor, canSaveFor, savedInviteDue, nextSavedUntil, pendingQuestInvite, questShareText, questShareLines, openWards, SAVED_RECHECK_MS,
} from './quest-invite-rules.js'

const live = (over = {}) => ({ status: 'open', openSpots: 2, goalId: 'g', missionId: 'm1', ...over })
const base = (over = {}) => ({
  linkHasTeam: true, live: live(), completed: false, restored: false, activeDistrictId: null, restoringThis: false,
  waived: false, onLeave: false, wardOpen: true, myGoalId: 'g', myMissionId: null, myStatus: null, mySolo: false, ...over,
})

test('every visitor gets exactly one answer', () => {
  assert.equal(inviteStateFor(base({ restoringThis: true, activeDistrictId: 'd' })), 'can_join')
  assert.equal(inviteStateFor(base()), 'can_start')
  assert.equal(inviteStateFor(base({ completed: true, restoringThis: true })), 'completed_self')
  assert.equal(inviteStateFor(base({ restored: true })), 'restored')
  assert.equal(inviteStateFor(base({ restoringThis: true, myMissionId: 'm1', myStatus: 'joined' })), 'member')
  assert.equal(inviteStateFor(base({ restoringThis: true, myMissionId: 'm1', myStatus: 'invited' })), 'invited')
  assert.equal(inviteStateFor(base({ restoringThis: true, waived: true })), 'skipped')
  assert.equal(inviteStateFor(base({ restoringThis: true, myMissionId: 'm2', myStatus: 'joined', mySolo: false })), 'other_team')
  assert.equal(inviteStateFor(base({ activeDistrictId: 'elsewhere' })), 'busy')
  assert.equal(inviteStateFor(base({ onLeave: true })), 'on_leave')
  assert.equal(inviteStateFor(base({ wardOpen: false })), 'locked')
})

test('a completed quest wins over every other state, so it can never be repeated', () => {
  for (const over of [{}, { restoringThis: true }, { activeDistrictId: 'x' }, { wardOpen: false }, { live: live({ status: 'complete' }) }]) {
    assert.equal(inviteStateFor(base({ completed: true, ...over })), 'completed_self')
  }
})

test('a solo team of your own here folds into the new one: that is still can_join', () => {
  assert.equal(inviteStateFor(base({ restoringThis: true, myMissionId: 'm2', myStatus: 'joined', mySolo: true })), 'can_join')
})

test('team states: old link, ended, complete, full and a different quest version', () => {
  const here = { restoringThis: true, activeDistrictId: 'd' }
  assert.equal(inviteStateFor(base({ ...here, linkHasTeam: false, live: null })), 'no_team')
  assert.equal(inviteStateFor(base({ ...here, live: null })), 'team_ended')
  assert.equal(inviteStateFor(base({ ...here, live: live({ status: 'expired' }) })), 'team_ended')
  assert.equal(inviteStateFor(base({ ...here, live: live({ status: 'complete' }) })), 'team_complete')
  assert.equal(inviteStateFor(base({ ...here, live: live({ openSpots: 0 }) })), 'team_full')
  assert.equal(inviteStateFor(base({ ...here, myGoalId: 'older' })), 'version_mismatch')
})

test('busy, locked or on leave is said before the team state, so Save is the action', () => {
  assert.equal(inviteStateFor(base({ activeDistrictId: 'x', live: live({ openSpots: 0 }) })), 'busy')
  assert.equal(canSaveFor('busy'), true)
  assert.equal(canSaveFor('locked'), true)
  assert.equal(canSaveFor('team_full'), true)
  assert.equal(canSaveFor('can_join'), false)
  assert.equal(canSaveFor('busy', { completed: true }), false)
  assert.equal(canSaveFor('team_full', { restoringHere: true }), false)
})

test('saved invites are only re-checked without an active district, while some exist, every 30 minutes or right after a district ends', () => {
  const now = Date.parse('2026-12-02T10:00:00Z')
  const until = '2026-12-10T00:00:00Z'
  assert.equal(savedInviteDue({ hasActiveDistrict: true, savedUntil: until, now }), false)
  assert.equal(savedInviteDue({ hasActiveDistrict: false, savedUntil: null, now }), false)
  assert.equal(savedInviteDue({ hasActiveDistrict: false, savedUntil: '2026-12-01T00:00:00Z', now }), false)
  assert.equal(savedInviteDue({ hasActiveDistrict: false, savedUntil: until, checkedAt: null, now }), true)
  const recent = new Date(now - SAVED_RECHECK_MS + 60000).toISOString()
  assert.equal(savedInviteDue({ hasActiveDistrict: false, savedUntil: until, checkedAt: recent, now }), false)
  assert.equal(savedInviteDue({ hasActiveDistrict: false, savedUntil: until, checkedAt: recent, districtJustEnded: true, now }), true)
})

test('saved-until is the latest expiry still ahead', () => {
  const now = Date.parse('2026-12-02T00:00:00Z')
  assert.equal(nextSavedUntil(['2026-12-01T00:00:00Z', '2026-12-05T00:00:00Z', '2026-12-04T00:00:00Z'], now), '2026-12-05T00:00:00.000Z')
  assert.equal(nextSavedUntil(['2026-12-01T00:00:00Z'], now), null)
  assert.equal(nextSavedUntil([], now), null)
})

test('a link remembered on the account lasts 7 days and must look like a share id', () => {
  const now = Date.parse('2026-12-08T00:00:00Z')
  const id = 'r56zvu6RwZyz5SNjjwvUWw'
  assert.equal(pendingQuestInvite({ id, at: '2026-12-02T00:00:00Z' }, now), id)
  assert.equal(pendingQuestInvite({ id, at: '2026-11-30T00:00:00Z' }, now), null)
  assert.equal(pendingQuestInvite({ id: 'nope', at: '2026-12-07T00:00:00Z' }, now), null)
  assert.equal(pendingQuestInvite(null, now), null)
})

test('the share message is facts only: place, progress, spots — and says when only codes are left', () => {
  const q = { districtName: 'Map of Seven Crossing', title: 'D-DAY: 300 Together', countingType: 'pooled', progress: 203, target: 300, availableSeats: 2 }
  // The preview carries the numbers (questShareLines); the message is one
  // short line that doesn't repeat them.
  assert.deepEqual(questShareLines(q), ['Map of Seven Crossing · ReConnect Quest', 'D-DAY · 203/300 streams', '2 spots open'])
  assert.equal(questShareText(q), 'Join my ReConnect team at Map of Seven Crossing')
  assert.equal(questShareLines({ ...q, availableSeats: 0, joined: 2, capacity: 4 })[2], 'Every spot has an invite')
  assert.equal(questShareLines({ ...q, availableSeats: 0, joined: 4, capacity: 4 })[2], 'Team full')
  assert.equal(questShareText({ ...q, availableSeats: 0 }), 'My ReConnect team at Map of Seven Crossing')
  assert.equal(questShareText({ ...q, progress: 300, streamsDone: true, codes: { total: 3, solved: 2 } }), 'Streams done at Map of Seven Crossing. 1 code left')
  assert.equal(questShareText({ ...q, complete: true }), 'We finished the Map of Seven Crossing ReConnect Quest')
  for (const v of [q, { ...q, availableSeats: 0 }, { ...q, complete: true }]) {
    assert.doesNotMatch(questShareText(v), /\n|\d+\/\d+|spots? open/, 'no numbers the preview already shows')
  }
  assert.doesNotMatch(questShareText(q), /😭|actually|somebody/i)
})

test('wards open in order, the same rule startDistrict uses', () => {
  const content = {
    wards: [{ id: 'home', sort_order: 0 }, { id: 'mono', sort_order: 1 }, { id: 'happy', sort_order: 2 }],
    districts: [{ id: 'hb', ward_id: 'home' }, { id: 'm1', ward_id: 'mono' }, { id: 'm2', ward_id: 'mono' }, { id: 'c', ward_id: 'mono', is_centerpiece: true }],
  }
  assert.deepEqual([...openWards(content, new Set())], ['home'])
  assert.deepEqual([...openWards(content, new Set(['hb']))], ['home', 'mono'])
  assert.deepEqual([...openWards(content, new Set(['hb', 'm1', 'm2']))], ['home', 'mono', 'happy'])
})
