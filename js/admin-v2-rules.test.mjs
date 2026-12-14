import { test } from 'node:test'
import assert from 'node:assert/strict'
import { agentRef, socialRef, istTime, istDateTime, reviewTotal, reviewCount, questTags, agentStatus, newLeaves, igMessage } from './admin-v2-rules.js'

test('links: codename + ID open the agent file; socials open the profile; junk is not linked', () => {
  const r = agentRef('AGENT123', 'Moon<child')
  assert.match(r, /data-open-agent="AGENT123">Moon&lt;child<\/a>/)
  assert.match(r, /adm-ref-id[^>]*>AGENT123<\/a>/)
  assert.equal(agentRef('bad', 'X'), 'X')
  assert.match(socialRef('ig', '@demo.army'), /href="https:\/\/www\.instagram\.com\/demo\.army\/" target="_blank"/)
  assert.match(socialRef('x', 'https://x.com/demo_x'), /href="https:\/\/x\.com\/demo_x"/)
  assert.equal(socialRef('x', 'bad handle!'), '')
})

test('IST: the scheduled jobs (09:00 / 18:00 UTC) show as 14:30 / 23:30 IST', () => {
  assert.equal(istTime(9), '14:30 IST')
  assert.equal(istTime(18), '23:30 IST')
  assert.equal(istTime(16, 5), '21:35 IST')
  assert.equal(istDateTime('2026-12-14T18:00:00Z'), 'Dec 14, 23:30 IST')
})

test('review total: each category once, HT Guides never counted, leaves not part of it', () => {
  const c = { instagram: 2, ambassador: 4, ambReports: 1, cards: 1, bulletin: 0, help: 3, vma: 0, voting: { review: 5, verifying: 1 } }
  assert.equal(reviewCount(c, 'voting'), 5, 'automatic verifying not counted')
  assert.equal(reviewTotal(c), 2 + 4 + 5 + 0 + 1 + 1 + 0)
})

test('quest tags: missing teammates, unanswered invite, stalled, deadline', () => {
  const now = Date.parse('2026-12-14T00:00:00Z')
  const t = questTags({ flags: ['needs_people', 'invite_overdue', 'idle_teammate'], health: { missingSeats: 1 } }, '2026-12-14T09:00:00Z', now)
  assert.deepEqual(t.map((x) => x.text), ['Ends in 9 h', '1 teammate missing', 'Invite unanswered', 'Stalled · a teammate went quiet'])
  assert.equal(t[0].tone, 'red')
})

test('agent status colours: delete, leave, at risk, active, inactive', () => {
  const now = Date.parse('2026-12-14T00:00:00Z')
  const recent = { agent: { lastSeenAt: '2026-12-13T00:00:00Z' } }
  assert.equal(agentStatus({ ...recent, state: 'delete_next_run' }, true, now).key, 'delete')
  assert.equal(agentStatus({ ...recent, state: 'at_risk' }, true, now).key, 'leave')
  assert.equal(agentStatus({ ...recent, state: 'needs_warning' }, false, now).label, 'Past 14 days')
  assert.equal(agentStatus({ ...recent, state: 'ok' }, false, now).key, 'active')
  assert.equal(agentStatus({ agent: { lastSeenAt: '2026-12-01T00:00:00Z' }, state: 'ok' }, false, now).key, 'inactive')
})

test('new leaves since last visit; Instagram message uses the real code', () => {
  const now = Date.parse('2026-12-14T00:00:00Z')
  const ls = [{ startsAt: '2026-12-13T12:00:00Z' }, { startsAt: '2026-12-01T00:00:00Z' }, { startsAt: '2026-12-20T00:00:00Z' }]
  assert.equal(newLeaves(ls, '2026-12-13T00:00:00Z', now).length, 1)
  assert.equal(igMessage('VLT7K2M'), 'Hi! Please add this to your Instagram bio:\nJoin HopeTrackers 💜\nUse my referral code: VLT7K2M\nOnce done, tap Check again in HT.')
})
