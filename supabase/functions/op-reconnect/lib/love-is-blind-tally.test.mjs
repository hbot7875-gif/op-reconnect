// LOVE IS BLIND? streaming tally: matching, window, cross-feed copies,
// one-at-a-time, no per-agent limit, team totals, invite qualification.
import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyPlay, tallyEvent, inviteUpdates, sameListens, MIN_GAP_SEC } from './love-is-blind-tally.js'
import { libConfig } from './love-is-blind-rules.js'

const cfg = libConfig(null)
const S = (iso) => Math.floor(Date.parse(iso) / 1000)
const START = S(cfg.releaseAt)
const END = S(cfg.trackingEndsAt)
const row = (agent, title, artist, iso, source = 'musicat', extra = {}) => ({ agent_no: agent, track_name: title, artist_name: artist, listened_at: typeof iso === 'number' ? iso : S(iso), source, source_client: null, source_clients: null, ...extra })
const LIB = ['Love Is Blind (feat. Jung Kook)', 'CODE KUNST, Jung Kook']

test('the four songs, by title and artist, as our feeds actually spell them', () => {
  const yes = [
    [LIB[0], LIB[1], 'lib'], ['Love Is Blind', 'CODE KUNST', 'lib'], ['Love is Blind (Feat. 정국)', '코드 쿤스트', 'lib'], ['Love Is Blind', 'JungKook', 'lib'],
    ['Haegeum', 'Agust D', 'haegeum'], ['해금', 'Agust D', 'haegeum'],
    ['Wild Flower (with youjeen)', 'RM, youjeen', 'wildflower'], ['Wild Flower (with 조유진)', 'RM', 'wildflower'], ['들꽃놀이 (with 조유진)', 'RM', 'wildflower'],
    ["Killin' It Girl (feat. GloRilla)", 'J-hOpE, GloRilla', 'killin'], ['Killin’ It Girl (feat. GloRilla) (Clean Version)', 'j-hope, GloRilla', 'killin'], ["Killin' It Girl", 'j-hope & GloRilla', 'killin'],
  ]
  for (const [t, a, id] of yes) assert.equal(classifyPlay(t, a), id, `${t} / ${a}`)
  const no = [
    ['Love Is Blind', 'Some Other Artist'], ['Love Is Blind (Instrumental)', 'CODE KUNST'], ['Haegeum', 'Cover Band'],
    ["Killin' It Girl (Solo Version)", 'j-hope'], ["Killin' It Girl - Solo Version", 'j-hope'], ["Killin' It Girl (feat. GloRilla) (Brazilian Phonk Remix)", 'j-hope'],
    ['Wild Flower', 'Someone RMX'], ['Seven (feat. Latto)', 'Jung Kook'],
  ]
  for (const [t, a] of no) assert.equal(classifyPlay(t, a), null, `${t} / ${a}`)
})

test('only plays inside release → tracking end count', () => {
  const r = tallyEvent({
    rows: [row('A1', ...LIB, START - 1), row('A1', ...LIB, START), row('A1', ...LIB, END - 120), row('A1', ...LIB, END)],
    teams: new Map([['A1', 'love']]), startSec: START, endSec: END,
  })
  assert.equal(r.agents.get('A1').lib, 2)
})

test('one listen from two mirroring apps counts once, even across KST midnight', () => {
  // KST midnight is 20:30 IST on Dec 3. Musicat + Web Scrobbler mirror each other (2 s apart).
  const mid = S('2026-12-03T15:00:00Z')
  const rows = []
  for (const t of [mid - 900, mid - 1, mid + 600, mid + 1200, mid + 1800]) {
    rows.push(row('A2', ...LIB, t, 'musicat'), row('A2', ...LIB, t + 2, 'webhook'))
  }
  const r = tallyEvent({ rows, teams: new Map([['A2', 'people']]), startSec: START, endSec: END })
  assert.equal(r.agents.get('A2').lib, 5)
  assert.equal(r.stats.copiesRemoved, 5)
})

test('one phone plays one song at a time', () => {
  const t0 = START + 3600
  const rows = [row('A3', ...LIB, t0), row('A3', 'Haegeum', 'Agust D', t0 + 20), row('A3', ...LIB, t0 + MIN_GAP_SEC + 5)]
  const r = tallyEvent({ rows, teams: new Map(), startSec: START, endSec: END })
  assert.equal(r.agents.get('A3').plays, 2)
  assert.equal(r.stats.tooCloseRemoved, 1)
})

test('every valid stream counts (no per-agent limit); weights; team totals; leader by points', () => {
  const rows = []
  // A big streamer on Love: 400 Love Is Blind streams, ~2 minutes apart.
  for (let i = 0; i < 400; i++) rows.push(row('W', ...LIB, START + i * 130))
  // Twenty People agents with 20 Love Is Blind + 10 Haegeum each.
  for (let a = 0; a < 20; a++) {
    for (let i = 0; i < 20; i++) rows.push(row(`P${a}`, ...LIB, START + i * 200))
    for (let i = 0; i < 10; i++) rows.push(row(`P${a}`, 'Haegeum', 'Agust D', START + 5000 + i * 200))
  }
  const teams = new Map([['W', 'love'], ...Array.from({ length: 20 }, (_, a) => [`P${a}`, 'people'])])
  const r = tallyEvent({ rows, teams, startSec: START, endSec: END })
  const w = r.agents.get('W')
  assert.deepEqual([w.lib, w.libCounted, w.points], [400, 400, 1200], 'all 400 count, 3 points each')
  assert.equal(r.summary.teams.love.points, 1200)
  // Haegeum alone never completes a set: 0 Rap Line points, streams still tracked.
  assert.equal(r.summary.teams.people.points, 20 * (20 * 3))
  assert.equal(r.summary.teams.people.rapline, 200, 'raw Rap Line streams still counted')
  assert.equal(r.summary.teams.people.sets, 0)
  assert.equal(r.summary.combined.lib, 400 + 400)
  assert.deepEqual(r.summary.scores, { love: 1200, people: 1200, leader: 'tie' }, 'streaming points as they are, no scaling')
})

test('500, 1,000 and 1,500 valid streams all count; copies and impossible plays still do not', () => {
  const rows = []
  // One stream every 61 s from the release: 1,500 Love Is Blind + 1,000 Rap Line streams fit the window.
  const add = (agent, n, artist = LIB, from = START) => { for (let i = 0; i < n; i++) rows.push(row(agent, ...artist, from + i * 61)) }
  add('A500', 500)
  add('A1000', 1000)
  add('A1500', 1500)
  add('MIX', 600); add('MIX', 400, ['Haegeum', 'Agust D'], START + 600 * 61)
  // Impossible extras for A500: the same play reported twice, and a second song 10 s after one.
  rows.push(row('A500', ...LIB, START), row('A500', ...LIB, START + 10))
  const teams = new Map([['A500', 'love'], ['A1000', 'love'], ['A1500', 'people'], ['MIX', 'people']])
  const r = tallyEvent({ rows, teams, startSec: START, endSec: START + 30 * 3600 })
  assert.deepEqual([r.agents.get('A500').libCounted, r.agents.get('A500').points], [500, 1500], 'copies and too-close plays removed, the rest all count')
  assert.deepEqual([r.agents.get('A1000').libCounted, r.agents.get('A1000').points], [1000, 3000])
  assert.deepEqual([r.agents.get('A1500').libCounted, r.agents.get('A1500').points], [1500, 4500])
  const mix = r.agents.get('MIX')
  assert.deepEqual([mix.libCounted, mix.rapCounted, mix.sets, mix.points], [600, 400, 0, 600 * 3], '400 Haegeum alone: no set')
  assert.equal(r.summary.teams.love.points, 1500 + 3000)
  assert.equal(r.summary.teams.people.points, 4500 + 1800)
  assert.deepEqual(r.summary.scores, { love: 4500, people: 6300, leader: 'people' })
})

test('plays by agents without a side still count for invites, not for teams', () => {
  const r = tallyEvent({ rows: [row('N', ...LIB, START + 10)], teams: new Map(), startSec: START, endSec: END })
  assert.equal(r.agents.get('N').lib, 1)
  assert.equal(r.summary.teams.love.points + r.summary.teams.people.points, 0)
})

function invitesFixture() {
  const rows = []
  const plays = (agent, n, lib, offset = 0) => {
    for (let i = 0; i < n; i++) rows.push(row(agent, ...(i < lib ? LIB : ['Haegeum', 'Agust D']), START + offset + i * 300))
  }
  plays('INVITER', 10, 5)
  plays('GOOD', 6, 1, 77)
  plays('NOLIB', 8, 0, 33)
  plays('FEW', 3, 3, 11)
  plays('COPY', 10, 5) // same songs, same moments as the inviter
  return tallyEvent({ rows, teams: new Map(), startSec: START, endSec: END }).agents
}

test('invites: 5 plays incl. a Love Is Blind play qualify; copies are flagged', () => {
  const agents = invitesFixture()
  assert.ok(sameListens(agents.get('COPY'), agents.get('INVITER')) >= 0.99)
  const inv = (invitee, extra = {}) => ({ invitee, inviter: 'INVITER', status: 'pending', points: 0, attributed_at: `2026-12-01T00:00:0${invitee.length}Z`, ...extra })
  const up = new Map(inviteUpdates([inv('GOOD'), inv('NOLIB'), inv('FEW'), inv('COPY'), inv('REJ', { status: 'rejected' })], agents).map((u) => [u.invitee, u]))
  assert.equal(up.get('GOOD').status, 'qualified'); assert.equal(up.get('GOOD').points, 1)
  assert.equal(up.has('NOLIB'), false, 'still pending, unchanged')
  assert.equal(up.has('FEW'), false)
  assert.equal(up.get('COPY').status, 'flagged'); assert.equal(up.get('COPY').points, 0)
  assert.equal(up.has('REJ'), false, 'rejected stays rejected')
  // An admin cleared the copy: not flagged again.
  const again = inviteUpdates([inv('COPY', { status: 'pending', note: 'cleared by admin' })], agents)
  assert.equal(again[0].status, 'qualified')
})

test('every qualified invite = exactly +1, no maximum (40 invites → 40 points)', () => {
  const rows = []
  for (let a = 0; a < 40; a++) for (let i = 0; i < 6; i++) rows.push(row(`N${a}`, ...(i === 0 ? LIB : ['Haegeum', 'Agust D']), START + a * 17 + i * 400))
  const agents = tallyEvent({ rows, teams: new Map(), startSec: START, endSec: END }).agents
  const invites = Array.from({ length: 40 }, (_, a) => ({ invitee: `N${a}`, inviter: 'X', status: 'pending', points: 0, attributed_at: new Date(Date.parse('2026-11-30T00:00:00Z') + a * 20 * 60_000).toISOString() })) // one every 20 min
  const up = inviteUpdates(invites, agents)
  assert.equal(up.length, 40)
  assert.ok(up.every((u) => u.points === 1), 'each exactly +1')
  assert.equal(up.reduce((s, u) => s + u.points, 0), 40, 'no cap')
  assert.ok(up.every((u) => u.status === 'qualified'))
  // Re-running with the stored result changes nothing (no double reward).
  const stored = invites.map((i) => ({ ...i, ...up.find((u) => u.invitee === i.invitee) }))
  assert.deepEqual(inviteUpdates(stored, agents), [])
})

test('invite points go to the INVITER\'s team, whatever side the new member picks; each member once', async () => {
  const { inviteTeamTotals } = await import('./love-is-blind-tally.js')
  const { teamInvitePoints } = await import('./love-is-blind-rules.js')
  const teams = new Map([['LOVEX', 'love'], ['PPLX', 'people'], ['N1', 'people'], ['N2', 'people'], ['N3', 'love'], ['N4', 'love']])
  const invites = [
    { invitee: 'N1', inviter: 'LOVEX', status: 'qualified' }, // joins People, still +1 for Love
    { invitee: 'N2', inviter: 'LOVEX', status: 'qualified' },
    { invitee: 'N3', inviter: 'PPLX', status: 'qualified' }, // joins Love, +1 for People
    { invitee: 'N4', inviter: 'PPLX', status: 'pending' }, // not yet
    { invitee: 'N5', inviter: 'PPLX', status: 'flagged' }, // copy of the inviter
    { invitee: 'N6', inviter: 'PPLX', status: 'rejected' },
    { invitee: 'N7', inviter: 'NOSIDE', status: 'qualified' }, // inviter without a side adds nothing
    { invitee: 'N1', inviter: 'PPLX', status: 'qualified' }, // the same new member twice: counted once
    { invitee: 'SELF', inviter: 'SELF', status: 'qualified' }, // self-invite never counts
  ]
  assert.deepEqual(teamInvitePoints(invites, (a) => teams.get(a) || null), { love: 2, people: 1 })
  // After a run's updates: N4 qualifies now.
  // (Stored invites have one row per new member — invitee is the primary key.)
  const stored = invites.filter((i, k) => invites.findIndex((x) => x.invitee === i.invitee) === k)
  assert.deepEqual(inviteTeamTotals(stored, [{ invitee: 'N4', status: 'qualified', points: 1 }], teams), { love: 2, people: 2 })
})

test('referral checks flag (never reject) obvious abuse; genuine friends still count', async () => {
  const { referralSignals, inboxOf, handleStem, BURST } = await import('./love-is-blind-tally.js')
  assert.equal(inboxOf('Moon.Child+army2@GoogleMail.com'), 'moonchild@gmail.com')
  assert.equal(inboxOf('moon+1@proton.me'), 'moon@proton.me')
  assert.equal(inboxOf('m.oon@proton.me'), 'm.oon@proton.me', 'dots only folded for Gmail')
  assert.equal(handleStem('moon.child_22'), 'moonchild')
  assert.equal(handleStem('jk'), '', 'short names never match')
  const rows = []
  const plays = (a, n, off = 0) => { for (let i = 0; i < n; i++) rows.push(row(a, ...(i === 0 ? LIB : ['Haegeum', 'Agust D']), START + off + i * 300)) }
  plays('INV', 6); plays('FRIEND', 6, 77); plays('ALT', 6, 1000); plays('ALT2', 6, 1000); plays('MAIL', 6, 1500); plays('NAME', 6, 2000)
  const agents = tallyEvent({ rows, teams: new Map(), startSec: START, endSec: END }).agents
  const keys = new Map([
    ['INV', { email: 'moonchild@gmail.com', handle: 'moon.child', x_handle: null }],
    ['FRIEND', { email: 'spring@proton.me', handle: 'spring_day', x_handle: null }],
    ['ALT', { email: 'alt1@proton.me', handle: 'zz_one', x_handle: null }],
    ['ALT2', { email: 'alt2@proton.me', handle: 'zz_two', x_handle: null }],
    ['MAIL', { email: 'moon.child+2@gmail.com', handle: 'other_name', x_handle: null }],
    ['NAME', { email: 'x@proton.me', handle: 'moonchild_2', x_handle: null }],
  ])
  const t0 = Date.parse('2026-11-29T10:00:00Z')
  const inv = (invitee, k) => ({ invitee, inviter: 'INV', status: 'pending', points: 0, attributed_at: new Date(t0 + k * 3600_000).toISOString(), note: null })
  const list = [inv('FRIEND', 0), inv('ALT', 1), inv('ALT2', 2), inv('MAIL', 3), inv('NAME', 4)]
  const up = new Map(inviteUpdates(list, agents, undefined, undefined, keys).map((u) => [u.invitee, u]))
  assert.equal(up.get('FRIEND').status, 'qualified'); assert.equal(up.get('FRIEND').points, 1)
  assert.equal(up.get('ALT').status, 'flagged'); assert.match(up.get('ALT').note, /another invite from this link/)
  assert.equal(up.get('ALT2').status, 'flagged')
  assert.equal(up.get('MAIL').status, 'flagged'); assert.match(up.get('MAIL').note, /Same email inbox as the inviter/)
  assert.equal(up.get('NAME').status, 'flagged'); assert.match(up.get('NAME').note, /Username almost the same/)
  for (const u of up.values()) {
    assert.notEqual(u.status, 'rejected', 'nothing is rejected automatically')
    assert.ok(!/@|moon\.child|gmail/i.test(u.note || ''), 'no personal data in the note')
    if (u.status === 'flagged') assert.equal(u.points, 0, 'a flagged invite earns nothing until cleared')
  }
  // An admin clears MAIL (a sibling, say): it counts on the next run and isn't flagged again.
  const cleared = list.map((i) => (i.invitee === 'MAIL' ? { ...i, status: 'pending', note: 'cleared by admin: sister' } : i))
  const again = new Map(inviteUpdates(cleared, agents, undefined, undefined, keys).map((u) => [u.invitee, u]))
  assert.equal(again.get('MAIL').status, 'qualified'); assert.equal(again.get('MAIL').points, 1)
  // A burst: BURST.count sign-ups on one link within BURST.minutes.
  const burst = Array.from({ length: BURST.count }, (_, k) => ({ invitee: `B${k}`, inviter: 'INV', status: 'pending', attributed_at: new Date(t0 + k * 60_000).toISOString() }))
  const ctx = { agents: new Map(), keys: new Map(), byInviter: new Map([['INV', burst]]) }
  assert.match(referralSignals(burst[0], ctx).join(), /sign-ups on this link within/)
  const calm = burst.slice(0, BURST.count - 1)
  assert.deepEqual(referralSignals(calm[0], { ...ctx, byInviter: new Map([['INV', calm]]) }), [])
  // Self-invite (should never be stored, but if it is): flagged, never counted.
  const self = inviteUpdates([{ invitee: 'INV', inviter: 'INV', status: 'pending', attributed_at: new Date(t0).toISOString() }], agents)
  assert.equal(self[0].status, 'flagged'); assert.equal(self[0].points, 0)
})

// ── Rap Line Side Quest: completed sets (owner, Nov 28) ────────────────
const HAE = ['Haegeum', 'Agust D']
const WF = ['Wild Flower (with youjeen)', 'RM, youjeen']
const KIG = ["Killin' It Girl (feat. GloRilla)", 'j-hope, GloRilla']
const plays = (agent, song, n, from) => Array.from({ length: n }, (_, i) => row(agent, ...song, from + i * 90))

test('owner example: 10 Love Is Blind + 10 Haegeum / 7 Wild Flower / 5 Killin\' It Girl = 30 + 5 sets = 35', () => {
  const rows = [...plays('E', LIB, 10, START), ...plays('E', HAE, 10, START + 2000), ...plays('E', WF, 7, START + 4000), ...plays('E', KIG, 5, START + 6000)]
  const e = tallyEvent({ rows, teams: new Map([['E', 'love']]), startSec: START, endSec: END }).agents.get('E')
  assert.deepEqual(e.byTrack, { lib: 10, haegeum: 10, wildflower: 7, killin: 5 }, 'every song count still tracked')
  assert.deepEqual([e.libCounted, e.rapCounted, e.sets, e.points], [10, 22, 5, 35])
})

test('incomplete sets earn nothing until the missing song arrives; extras carry forward', () => {
  const two = [...plays('I', HAE, 4, START), ...plays('I', WF, 4, START + 1000)]
  let a = tallyEvent({ rows: two, teams: new Map(), startSec: START, endSec: END }).agents.get('I')
  assert.deepEqual([a.rapCounted, a.sets, a.points], [8, 0, 0], 'two of three songs: no set yet')
  // One Killin' It Girl completes exactly one set; the other 3 + 3 wait.
  a = tallyEvent({ rows: [...two, ...plays('I', KIG, 1, START + 3000)], teams: new Map(), startSec: START, endSec: END }).agents.get('I')
  assert.deepEqual([a.sets, a.points], [1, 1])
  // Three more Killin' It Girl: the carried-forward streams complete sets 2-4.
  a = tallyEvent({ rows: [...two, ...plays('I', KIG, 4, START + 3000)], teams: new Map(), startSec: START, endSec: END }).agents.get('I')
  assert.deepEqual([a.sets, a.points], [4, 4])
  // No cap: 60 full sets.
  const big = [...plays('B', HAE, 60, START), ...plays('B', WF, 60, START + 6000), ...plays('B', KIG, 60, START + 12000)]
  assert.equal(tallyEvent({ rows: big, teams: new Map(), startSec: START, endSec: END }).agents.get('B').points, 60)
})

test('sets are per agent, never pooled across a team', () => {
  // Three teammates, one Rap Line song each: three songs on the team, zero sets.
  const rows = [...plays('T1', HAE, 5, START), ...plays('T2', WF, 5, START), ...plays('T3', KIG, 5, START)]
  const teams = new Map([['T1', 'people'], ['T2', 'people'], ['T3', 'people']])
  const r = tallyEvent({ rows, teams, startSec: START, endSec: END })
  assert.equal(r.summary.teams.people.rapline, 15)
  assert.equal(r.summary.teams.people.sets, 0)
  assert.equal(r.summary.teams.people.points, 0)
})

test('a stream reported twice counts once; order of arrival and late arrivals never change the result', () => {
  const rows = [...plays('D', LIB, 6, START), ...plays('D', HAE, 3, START + 1000), ...plays('D', WF, 3, START + 2000), ...plays('D', KIG, 3, START + 3000)]
  const base = tallyEvent({ rows, teams: new Map([['D', 'love']]), startSec: START, endSec: END }).agents.get('D')
  assert.deepEqual([base.lib, base.sets, base.points], [6, 3, 6 * 3 + 3])
  // The same plays reported again by a second app (and the same app twice).
  const dupes = [...rows.map((r) => ({ ...r, source: 'listenbrainz' })), ...rows.slice(0, 4)]
  const d = tallyEvent({ rows: [...rows, ...dupes], teams: new Map([['D', 'love']]), startSec: START, endSec: END }).agents.get('D')
  assert.deepEqual([d.lib, d.byTrack, d.sets, d.points], [base.lib, base.byTrack, base.sets, base.points], 'copies removed')
  // Out of order: reversed and shuffled rows give the same counts.
  const shuffled = [...rows].reverse().sort((x, y) => (x.track_name > y.track_name ? 1 : -1))
  const o = tallyEvent({ rows: shuffled, teams: new Map([['D', 'love']]), startSec: START, endSec: END }).agents.get('D')
  assert.deepEqual([o.byTrack, o.points], [base.byTrack, base.points])
  // Delayed tracking: the first run sees only part; the next run recounts
  // everything from the source rows, so a late Killin' It Girl completes a set
  // without anything being counted twice.
  const early = rows.filter((r) => r.track_name !== KIG[0])
  const first = tallyEvent({ rows: early, teams: new Map([['D', 'love']]), startSec: START, endSec: END }).agents.get('D')
  assert.deepEqual([first.sets, first.points], [0, 18])
  const later = tallyEvent({ rows: [...early, ...rows.filter((r) => r.track_name === KIG[0])], teams: new Map([['D', 'love']]), startSec: START, endSec: END }).agents.get('D')
  assert.deepEqual([later.sets, later.points], [3, 21])
})
