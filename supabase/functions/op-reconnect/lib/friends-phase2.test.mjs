// Friends Phase 2 (Friend Signals): which button a row offers, what the
// app is told, and how the bell groups and words what arrived.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { signalOptions, publicSignals, friendView } from './friends-rules.js'

const NOW = Date.parse('2026-12-12T12:00:00Z')
const H = 3600_000
const names = { d1: 'Haegeum', d9: 'RM Gurlie Gallery' }
const opts = (extra = {}) => ({ districtName: (id) => names[id] || null, msLeftOf: () => 30 * H, now: NOW, hoursPerCell: 2, ...extra })
const base = (x = {}, more = {}) => ({ cardKey: 'k', codename: 'EZZY', districtId: 'd1', hidden: false, live: { d: 'd1', p: 50 }, pd: { a: '2026-12-08T00:00:00Z' }, x: { sd: 0, ...x }, ...more })
const kinds = (row, o) => signalOptions(row, opts(o)).map((s) => `${s.kind}:${s.state}`)

test('charge: only a shared Low / Dark charge, and not with reminders off or on a break', () => {
  const low = { ch: { u: new Date(NOW + 2 * H).toISOString(), af: false, cells: 0 } }
  const full = { ch: { u: new Date(NOW + 40 * H).toISOString(), af: false, cells: 0 } }
  assert.deepEqual(kinds(base(low)), ['charge:ready'])
  assert.deepEqual(kinds(base(full)), [])
  assert.deepEqual(kinds(base({})), [], 'charge not shared')
  assert.deepEqual(kinds(base({ ...low, nr: true })), [])
  assert.deepEqual(kinds(base({ ...low, brk: true, sd: undefined })), [])
  assert.deepEqual(kinds(base({ ...low, rem: true })), ['charge:reminded'])
  assert.deepEqual(kinds(base({ ...low, sent: { charge: new Date(NOW - 5 * H).toISOString() } })), ['charge:sent'])
  assert.deepEqual(kinds(base({ ...low, sent: { charge: new Date(NOW - 25 * H).toISOString() } })), ['charge:ready'])
})

test('cheer: 80%+ or under 24 h left, on a district they show; key = district + attempt day', () => {
  assert.deepEqual(kinds(base()), [], '50% with 30 h left')
  const hi = signalOptions(base({}, { live: { d: 'd1', p: 84 } }), opts())
  assert.equal(hi[0].kind, 'cheer')
  assert.equal(hi[0].ref, 'd1|2026-12-08')
  assert.deepEqual(hi[0].ctx, { d: 'Haegeum', di: 'd1', p: 84 })
  const late = signalOptions(base(), opts({ msLeftOf: () => 6 * H }))
  assert.deepEqual(late[0].ctx, { d: 'Haegeum', di: 'd1', p: 50, h: 6 })
  assert.deepEqual(kinds(base({}, { hidden: true, districtId: null, live: null, pd: null }), { msLeftOf: () => 6 * H }), [])
  assert.deepEqual(kinds(base({ brk: true, sd: undefined }, { live: { d: 'd1', p: 90 } })), [])
  assert.deepEqual(kinds(base({ refs: ['cheer:d1|2026-12-08'] }, { live: { d: 'd1', p: 90 } })), ['cheer:sent'])
})

test('congrats: a shown district restored in the last 48 h; check in after 2 Korean days', () => {
  const rs = { rs: { d: 'd9', at: '2026-12-12T09:00:00Z' } }
  const c = signalOptions(base(rs, { districtId: null, live: null, pd: null }), opts())
  assert.deepEqual(c.map((s) => s.kind), ['congrats'])
  assert.equal(c[0].ref, 'd9|2026-12-12')
  assert.deepEqual(c[0].ctx, { d: 'RM Gurlie Gallery' })
  assert.deepEqual(kinds(base(rs, { hidden: true, districtId: null })), [], 'hidden district')
  assert.deepEqual(kinds(base({ sd: 1 })), [])
  assert.deepEqual(kinds(base({ sd: 2 })), ['checkin:ready'])
  assert.deepEqual(kinds(base({ sd: 4, nr: true })), [])
  assert.deepEqual(kinds(base({ sd: undefined })), [], 'Appear Offline sends no activity')
  assert.deepEqual(kinds(base({ sd: 3, sent: { checkin: new Date(NOW - 70 * H).toISOString() } })), ['checkin:sent'])
})

test('priority order and what the app is told (no ref / ctx)', () => {
  const all = base({ sd: 3, ch: { u: '2026-12-11T00:00:00Z', af: false, cells: 0 }, rs: { d: 'd9', at: '2026-12-12T09:00:00Z' } }, { live: { d: 'd1', p: 95 } })
  const o = signalOptions(all, opts())
  assert.deepEqual(o.map((s) => s.kind), ['charge', 'cheer', 'congrats', 'checkin'])
  const pub = publicSignals(o)
  assert.ok(pub.every((s) => ['kind,state', 'kind,state,d'].includes(Object.keys(s).join())))
  assert.deepEqual(pub.find((s) => s.kind === 'cheer'), { kind: 'cheer', state: 'ready', d: 'Haegeum' }, 'only the name the row shows')
  assert.ok(!JSON.stringify(pub).includes('d1|'), 'no attempt key')
  const v = friendView(all, opts())
  assert.deepEqual(v.signals, pub)
})

test('client: one button per row after Invite, bell wording and grouping', async () => {
  const src = readFileSync(new URL('../../../../js/friends.js', import.meta.url), 'utf8')
  for (const s of ['is reminding you to charge your ARMY Bomb! ⚡', 'hasn’t seen you around lately and is checking in on you. 💜',
    'is cheering you on! You’ve got this!', 'congratulates you on restoring', 'sent you a 💜', 'are cheering you on!']) {
    assert.ok(src.includes(s), s)
  }
  assert.match(src, /canInvite\(f\) \|\| help \? null : signalPick\(f\)/)
  assert.ok(!/agentNo:\s*f\./.test(src), 'rows never send agent numbers')
  const hud = readFileSync(new URL('../../../../js/ui-hud.js', import.meta.url), 'utf8')
  assert.match(hud, /friendSignalCards\(state\)\.length/, 'counted on the bell')
  const handlers = readFileSync(new URL('./handlers.ts', import.meta.url), 'utf8')
  assert.match(handlers, /friendSignal: player\.friend_signal/, 'delivered on the existing poll')
  const idx = readFileSync(new URL('../index.ts', import.meta.url), 'utf8')
  for (const r of ['sendFriendSignal', 'thankFriendSignals', 'setFriendReminders']) assert.match(idx, new RegExp(`${r}: \\{ auth: 'agent'`))
})

test('final changes: confirm before send, Agent Card lists every signal, Open district, grouped check-ins', () => {
  const fr = readFileSync(new URL('../../../../js/friends.js', import.meta.url), 'utf8')
  // The row button opens the confirm; only the confirm's Send calls the server.
  assert.equal((fr.match(/call\('sendFriendSignal'/g) || []).length, 1)
  assert.match(fr, /if \(b\.dataset\.sig\) \{[\s\S]{0,400}confirmSignal\(/)
  assert.match(fr, /will see/)
  // Charge, check-in and thanks group by kind alone.
  assert.match(fr, /s\.k === 'cheer' \|\| s\.k === 'congrats' \? `\$\{s\.k\}\|\$\{s\.x\?\.d \|\| ''\}` : s\.k/)
  const ac = readFileSync(new URL('../../../../js/agent-card.js', import.meta.url), 'utf8')
  assert.match(ac, /\$\{signalsHtml\(card\)\}/)
  assert.match(ac, /data-card-sig[\s\S]{0,600}confirmSignal\(/)
  const acs = readFileSync(new URL('./agent-card.ts', import.meta.url), 'utf8')
  assert.match(acs, /cardSignals\(supabase, content, viewer, player\.card_key\)/)
  assert.match(acs, /friend === 'friends' && signals\.length\) card\.signals = signals/)
  const hud = readFileSync(new URL('../../../../js/ui-hud.js', import.meta.url), 'utf8')
  assert.match(hud, /c\.kind === 'cheer' && ad\?\.id[\s\S]{0,200}'Open district'/)
})
