// IS LOVE BLIND? "Your invites" in detail: what each invitee has done and
// exactly what is missing, from the numbers the invite check already uses.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createLibService } from './love-is-blind-service.js'
import { memStore } from './love-is-blind-test-store.mjs'
import { teamMem } from './love-is-blind-team-test-store.mjs'
import { inviteDetail } from './love-is-blind-team.js'
import { libConfig } from './love-is-blind-rules.js'

const T = (iso) => Date.parse(iso)
const cfg = libConfig(null)

async function setup(at) {
  const names = [['L1', 'Moonlit Comet'], ['L2', 'Golden Hour'], ['P1', 'Agent Jin'], ['P2', 'Hope World'], ['N1', 'New Friend'], ['R1', 'Gone Agent']]
  const store = memStore({ names })
  teamMem(store)
  let now = T('2026-11-28T12:00:00+05:30')
  store.s.clockNow = () => now
  const svc = createLibService(store, () => now)
  for (const [a, team] of [['L1', 'love'], ['L2', 'love'], ['P1', 'people'], ['P2', 'people'], ['R1', 'people']]) { await svc.startChoice({ agentNo: a }); await svc.chooseTeam({ agentNo: a, team }) }
  now = T(at)
  const sec = Math.floor(now / 1000)
  store.s.sources = new Map([['L2', { saved: true, last: sec - 600 }], ['P1', { saved: true, last: sec - 90 }], ['P2', { saved: false, last: null }]])
  store.s.socials = new Map([['L2', { handle: 'golden.hour.jk', handle_source: 'instagram', x_handle: null }], ['P1', { handle: 'agentjin', handle_source: 'instagram', x_handle: 'agentjin_ww' }]])
  store.s.members.get('L2').socials_public = true
  store.s.tally = [{ agent_no: 'L2', team: 'love', lib: 0, rapline: 3, closer: 12 }, { agent_no: 'P1', team: 'people', lib: 2, rapline: 4, closer: 3 }]
  for (const [invitee, status] of [['L2', 'pending'], ['P1', 'qualified'], ['P2', 'pending'], ['N1', 'pending'], ['R1', 'rejected']]) {
    store.s.invites.set(invitee, { invitee, inviter: 'L1', code: 'x', status, attributed_at: '2026-12-01T10:00:00Z', note: status === 'rejected' ? 'Same device as inviter' : null })
  }
  return { store, svc }
}

test('live: exact missing streams, team, source, last stream, CHOEAEDOL; two cached reads, no per-invitee queries', async () => {
  const { store, svc } = await setup('2026-12-03T16:00:00+05:30')
  store.s.hubReads = 0
  const r = await svc.inviteDetails({ agentNo: 'L1' })
  assert.equal(r.success, true)
  assert.equal(store.s.hubReads, 2, 'one Team Hub read per side')
  const by = Object.fromEntries(r.invites.map((m) => [m.codename, m]))
  const gh = by['Golden Hour']
  assert.equal(gh.team, 'love'); assert.equal(gh.sourceSaved, true); assert.equal(gh.instagram, 'golden.hour.jk')
  assert.equal(gh.status, 'pending'); assert.equal(gh.closerStreams, 12); assert.equal(gh.libStreams, 0)
  assert.equal(gh.reason, 'Needs 2 more event-song streams, including 1 Love Is Blind stream.')
  assert.equal(by['Agent Jin'].status, 'qualified')
  assert.equal(by['Agent Jin'].instagram, undefined, 'usernames follow the opt-in rule')
  assert.match(by['Hope World'].reason, /^No streaming source saved/)
  assert.equal(by['New Friend'].status, 'noside')
  assert.equal(by['Gone Agent'].reason, 'Not counted after a check by the hosts.', 'review notes stay private')
  const json = JSON.stringify(r)
  for (const a of ['L1', 'L2', 'P1', 'P2', 'N1', 'R1', 'Same device']) assert.ok(!json.includes(`"${a}"`) && !json.includes(a === 'Same device' ? a : `"${a}"`), a)
})

test('before the release: no "waiting for streams", qualifying not started', async () => {
  const { svc } = await setup('2026-12-03T10:00:00+05:30')
  const r = await svc.inviteDetails({ agentNo: 'L1' })
  assert.equal(r.pre, true)
  const gh = r.invites.find((m) => m.codename === 'Golden Hour')
  assert.equal(gh.libStreams, null)
  assert.match(gh.reason, /^Ready\. Qualifying starts when Love Is Blind is out/)
  assert.match(r.invites.find((m) => m.codename === 'Hope World').reason, /^No streaming source saved yet/)
  assert.ok(!JSON.stringify(r).includes('Waiting for streams'))
})

test('inviteDetail: only the Love Is Blind stream missing; enough streams; streaming closed; flagged', () => {
  const base = { cfg, nowMs: T('2026-12-03T16:00:00+05:30'), pre: false, ended: false, closer: true, name: { name: 'X' }, social: {} }
  const row = (lib, rapline) => ({ team: 'love', lib, rapline, source_saved: true, last_play: null })
  assert.equal(inviteDetail({ status: 'pending' }, row(0, 7), base).reason, 'Needs 1 Love Is Blind stream.')
  assert.match(inviteDetail({ status: 'pending' }, row(1, 4), base).reason, /^Enough streams\. Confirming at the next count/)
  assert.equal(inviteDetail({ status: 'pending' }, row(1, 1), { ...base, ended: true }).reason, 'Streaming has closed. They were 3 more event-song streams short.')
  assert.equal(inviteDetail({ status: 'flagged', note: 'secret' }, row(1, 4), base).status, 'checking')
})
