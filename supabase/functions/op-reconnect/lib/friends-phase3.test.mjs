// Friends Phase 3: picker rules, the Backup Pass card's details, and the
// app wiring (room picker inside the room, Ask a friend after opening, bell
// cards, block filter on the open list).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { wocPick, backupPick, backupAskCtx, BACKUP_ASKS_PER_REQUEST } from './friends-invite-rules.js'

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

test('War of Cards picker: only friends who can play, not on a break, not already seated', () => {
  assert.equal(wocPick({}, { access: true }), 'ready')
  assert.equal(wocPick({ woc: '2026-12-13T10:00:00Z' }, { access: true }), 'sent')
  assert.equal(wocPick({}, { access: false }), null)
  assert.equal(wocPick({ brk: true }, { access: true }), null)
  assert.equal(wocPick({}, { access: true, seated: true }), null)
})

test('Backup Pass picker states, and the card shows district, goal, what is left and the deadline', () => {
  assert.equal(backupPick({}), 'ready')
  assert.equal(backupPick({ asked: true, busy: true }), 'asked')
  assert.equal(backupPick({ goal: true }), 'goal')
  assert.equal(backupPick({ busy: true }), 'busy')
  assert.equal(backupPick({ brk: true }), null)
  assert.equal(BACKUP_ASKS_PER_REQUEST, 3)
  const c = backupAskCtx({ requestId: 'r1', districtName: 'Haegeum', goalLabel: 'Haegeum', goalKind: 'track', boostedTarget: 36, ownerProgress: 24, expiresAt: '2026-12-17T00:00:00Z' })
  assert.deepEqual(c, { rq: 'r1', d: 'Haegeum', g: 'Haegeum', k: 'track', r: 12, e: '2026-12-17T00:00:00Z' })
  assert.equal(backupAskCtx({ requestId: 'r', boostedTarget: 5, ownerProgress: 9, goalKind: 'album' }).r, 1)
  assert.ok(!JSON.stringify(c).match(/AGENT\d/))
})

test('server: routes need a session, pickers speak card keys, the open list hides blocked pairs', () => {
  const idx = src('../index.ts')
  for (const r of ['wocInviteFriends', 'wocInviteFriend', 'backupAskFriends', 'backupAskFriend']) assert.match(idx, new RegExp(`${r}: \\{ auth: 'agent'`))
  const inv = src('./friends-invites.ts')
  assert.match(inv, /requestView\(o\.x, art\.get\(o\.x\.no\)\)/, 'rows built by requestView (no agent number)')
  assert.match(inv, /status !== 'waiting'/, 'only a room that has not started')
  assert.match(inv, /eq\('status', 'open'\)/, 'asks only for a request still open to anyone')
  const bp = src('./backup-pass.ts')
  assert.match(bp, /rc_social_blocks[\s\S]{0,200}blocked\.has\(r\.owner_agent_no\)|!blocked\.has\(r\.owner_agent_no\)/)
  // Opening is unchanged: still the normal public request.
  assert.match(bp, /rc_backup_open/)
})

test('app: invite inside the room, Ask a friend after opening, bell cards with the approved wording', () => {
  const rooms = src('../../../../js/run-ami-rooms.js')
  assert.match(rooms, /!watching && view\.players\.length < 4[\s\S]{0,120}Invite a friend/)
  assert.match(rooms, /rc_runami_join/)
  assert.match(src('../../../../js/friends.js'), /export function joinFriendRoom[\s\S]{0,160}rc_runami_join[\s\S]{0,60}goRunAmi\(\)/)
  const bpj = src('../../../../js/backup-pass.js')
  assert.match(bpj, /any agent can now help\.`\)\n?\r?\n?\s*\/\/[^\n]*\n\s*openAskFriends\(\)/)
  assert.match(bpj, /req\.status === 'open' && !req\.hasHelper/)
  const fr = src('../../../../js/friends.js')
  assert.ok(fr.includes('is inviting you to a round of War of Cards!'))
  assert.ok(fr.includes('needs your help with'))
  const hud = src('../../../../js/ui-hud.js')
  assert.match(hud, /friendInviteCards\(state\)\.length/)
  assert.match(hud, /call\('joinBackupRequest'/, 'Accept is the normal join')
  for (const s of ['Still to go', 'Deadline', 'Accept', 'Decline', 'Join room', 'Not now']) assert.ok(hud.includes(s), s)
})

test('Backup Pass card: still-to-go and deadline made current when the bell opens; only asks received', () => {
  const inv = src('./friends-invites.ts')
  assert.match(inv, /export async function backupAskStatus[\s\S]{0,600}\.eq\('to_no', me\)\.eq\('kind', 'backup'\)/)
  assert.match(inv, /status !== 'open'[\s\S]{0,120}open: false/)
  assert.match(src('../index.ts'), /backupAskStatus: \{ auth: 'agent'/)
  const hud = src('../../../../js/ui-hud.js')
  assert.match(hud, /call\('backupAskStatus'[\s\S]{0,500}data-togo[\s\S]{0,200}endsLine\(a\.e\)/)
})
