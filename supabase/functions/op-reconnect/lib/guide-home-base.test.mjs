// HT Guide · Home Base support: who is listed, order, chip counts, and that
// hidden progress never leaks through rows, counts or sorting.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { hbReasons, buildHomeBaseSupport, remainingGoals, pageRows, shownReason, applyCurrentSettings, helpFreshEntries, newestHelpAt, HB_PAGE } from './guide-home-base-rules.js'

const NOW = Date.parse('2026-12-14T12:00:00Z')
const H = 3600_000, D = 24 * H
const iso = (ms) => new Date(ms).toISOString()
const agent = (over = {}) => ({
  cardKey: `k${Math.random().toString(36).slice(2, 10)}`, codename: 'Agent', shared: true, pct: 40,
  activatedAt: iso(NOW - 2 * D), deadlineMs: 5 * D, team: null, teamDone: true, active: false,
  backup: null, ask: null, teamPost: null, ...over,
})

test('deadline: red under 24 h, yellow under 48 h, nothing after', () => {
  assert.equal(hbReasons(agent({ deadlineMs: 10 * H }), NOW)[0].k, 'urgent')
  assert.equal(hbReasons(agent({ deadlineMs: 40 * H }), NOW)[0].k, 'soon')
  assert.deepEqual(hbReasons(agent({ deadlineMs: 50 * H }), NOW), [])
})

test('stuck = 5+ days AND little progress, not days alone', () => {
  assert.equal(hbReasons(agent({ activatedAt: iso(NOW - 6 * D), pct: 10 }), NOW)[0].k, 'stuck')
  assert.deepEqual(hbReasons(agent({ activatedAt: iso(NOW - 6 * D), pct: 55 }), NOW), [])
  assert.deepEqual(hbReasons(agent({ activatedAt: iso(NOW - 3 * D), pct: 5 }), NOW), [])
})

test('team: waiting for a seat, no team yet, or done', () => {
  assert.equal(hbReasons(agent({ teamDone: false, team: { joined: 1, total: 2, since: iso(NOW - D) } }), NOW)[0].k, 'waiting')
  assert.equal(hbReasons(agent({ teamDone: false, team: null }), NOW)[0].k, 'noTeam')
  assert.equal(hbReasons(agent({ pct: 80 }), NOW)[0].k, 'almost')
})

test('a hidden agent appears only through their own posts, and nothing private comes out', () => {
  const secret = agent({ shared: false, pct: 95, deadlineMs: 3 * H, activatedAt: iso(NOW - 9 * D), teamDone: false })
  // Even when the server forgot to blank them, private fields don't create reasons.
  assert.deepEqual(hbReasons(secret, NOW), [])
  const asked = { ...secret, ask: { postId: 'p1', replies: 0, createdAt: iso(NOW - H) } }
  const out = buildHomeBaseSupport([asked], NOW)
  assert.equal(out.total, 1)
  assert.deepEqual(out.rows[0].reasons, ['unanswered'])
  assert.equal(out.counts.soon, 0); assert.equal(out.counts.almost, 0); assert.equal(out.counts.stuck, 0); assert.equal(out.counts.team, 0)
  for (const k of ['pct', 'endsAt', 'day', 'team', 'shared']) assert.equal(k in out.rows[0], false, k)
})

test('hidden progress does not change the order', () => {
  const ask = (n, extra) => ({ ...agent({ shared: false, teamDone: false, ...extra }), codename: n, ask: { postId: n, replies: 0, createdAt: iso(NOW - H) } })
  const a = buildHomeBaseSupport([ask('A', { pct: 99, deadlineMs: H }), ask('B', { pct: 1, deadlineMs: 9 * D })], NOW).rows.map((r) => r.codename)
  const b = buildHomeBaseSupport([ask('A', { pct: 1, deadlineMs: 9 * D }), ask('B', { pct: 99, deadlineMs: H })], NOW).rows.map((r) => r.codename)
  assert.deepEqual(a, b)
})

test('most urgent first, then agents still playing', () => {
  const rows = buildHomeBaseSupport([
    agent({ codename: 'stuck', activatedAt: iso(NOW - 8 * D), pct: 5 }),
    agent({ codename: 'red', deadlineMs: 5 * H }),
    agent({ codename: 'backup', backup: { requestId: 'b', from: 40, to: 60, expiresAt: iso(NOW + 5 * H) } }),
    agent({ codename: 'quiet', teamDone: false, team: { joined: 1, total: 2, since: iso(NOW - 3 * D) } }),
    agent({ codename: 'playing', teamDone: false, active: true, team: { joined: 1, total: 2, since: iso(NOW - D) } }),
  ], NOW).rows.map((r) => r.codename)
  assert.deepEqual(rows, ['red', 'backup', 'playing', 'quiet', 'stuck'])
})

test('chip counts cover everyone; pages of 30 reach the last agent', () => {
  const many = Array.from({ length: 95 }, (_, i) => agent({ codename: `A${i}`, activatedAt: iso(NOW - 7 * D), pct: 3 }))
  const out = buildHomeBaseSupport(many, NOW)
  assert.equal(out.counts.all, 95); assert.equal(out.counts.stuck, 95)
  const seen = []
  let offset = 0
  while (offset != null) { const p = pageRows(out.rows, { filter: 'stuck', offset }); assert.ok(p.rows.length <= HB_PAGE); seen.push(...p.rows); offset = p.nextOffset }
  assert.equal(seen.length, 95)
  assert.equal(new Set(seen.map((r) => r.cardKey)).size, 95)
})

test('first view skips a Backup Pass already listed under Open calls; the chips keep it', () => {
  const out = buildHomeBaseSupport([
    agent({ codename: 'B', backup: { requestId: 'r1', from: 40, to: 60, expiresAt: iso(NOW + 5 * H) } }),
    agent({ codename: 'R', deadlineMs: 30 * H }),
  ], NOW)
  assert.deepEqual(pageRows(out.rows, { limit: 3, skipBackupIds: new Set(['r1']) }).rows.map((r) => r.codename), ['R'])
  assert.deepEqual(pageRows(out.rows, { filter: 'asked' }).rows.map((r) => r.codename), ['B'])
  assert.equal(out.counts.asked, 1)
})

test('under a chip, a row shows its reason for that chip', () => {
  const [bora] = buildHomeBaseSupport([agent({ codename: 'Bora', activatedAt: iso(NOW - 9 * D), pct: 8, teamDone: false })], NOW).rows
  assert.deepEqual(bora.reasons, ['stuck', 'noTeam'])
  assert.equal(shownReason(bora.reasons, 'all'), 'stuck')
  assert.equal(shownReason(bora.reasons, 'team'), 'noTeam')
})

test('rows carry card keys, never agent numbers', () => {
  const out = buildHomeBaseSupport([{ ...agent({ pct: 85 }), no: 'AGENT123', agentNo: 'AGENT123' }], NOW)
  assert.doesNotMatch(JSON.stringify(out), /AGENT\d/)
})

test('what is left: unfinished goals with streams to go', () => {
  const goals = remainingGoals({
    trackGoals: [{ label: 'Haegeum', progress: 71, target: 100, done: false }, { label: 'Done one', progress: 5, target: 5, done: true }],
    albums: [{ label: 'D-DAY', passesDone: 1, target: 3, done: false, shortTracks: [{ label: 'Amygdala', have: 1, need: 2 }] }],
    reconnect: { label: 'ReConnect', trackLabel: 'Haegeum', done: false, progress: 40, target: 100 },
  })
  assert.deepEqual(goals.map((g) => [g.kind, g.left]), [['track', 29], ['album', 2], ['team', 60]])
  assert.deepEqual(goals[1].tracks, [{ label: 'Amygdala', left: 2 }])
  assert.equal(goals[1].moreTracks, 0)
})

test('server: eligible Guides only; leave, retired, blocked, AGENT000 and self left out; no polling', () => {
  const src = readFileSync(new URL('./guide-home-base.ts', import.meta.url), 'utf8')
  assert.match(src, /guideEligibilityOf\(supabase, me\)/)
  assert.match(src, /cachedJson\(supabase, POOL_KEY, POOL_MS/)
  assert.match(src, /rc_player_leaves/)
  assert.match(src, /retired_at/)
  assert.match(src, /blockedWith\(supabase, me/)
  assert.match(src, /ADMIN_NO/)
  assert.match(src, /card_show_district === false\) return \{ success: true, hidden: true \}/)
  assert.doesNotMatch(src, /setInterval|setTimeout/)
  const zone = readFileSync(new URL('./helping-zone.ts', import.meta.url), 'utf8')
  assert.match(zone, /guideHomeBase\(supabase, content, agentNo, live\.map/)
})

const SRC = (f) => readFileSync(new URL(f, import.meta.url), 'utf8')
const WRITE = /\.(update|insert|upsert|delete|rpc)\(/
/** One function's body, from its declaration to the next top-level '}'. */
function body(src, name) {
  const i = src.search(new RegExp(`function ${name}\\(`))
  assert.ok(i >= 0, `${name} not found`)
  const end = src.indexOf('\n}', i)
  return src.slice(i, end)
}

test('opening an agent is strictly read-only: no writes anywhere on the path', () => {
  const code = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  const home = code(SRC('./guide-home-base.ts')), prog = code(SRC('./guide-home-base-progress.ts'))
  assert.doesNotMatch(home, WRITE)
  assert.doesNotMatch(prog, WRITE)
  // None of the game's settling paths are used.
  for (const s of [home, prog]) assert.doesNotMatch(s, /refreshMission|getMissionStatus|resolveReconnectStatus|getBackupOverlay|refreshBackupRequest|attemptProgress/)
  // Every helper the read-only path calls is itself write-free.
  const rm = SRC('./reconnect-missions.ts'), bp = SRC('./backup-pass.ts'), lv = SRC('./leave.ts')
  for (const n of ['contributionSince', 'contributionTotals', 'currentQuestWaiver', 'findMyCompletedMission', 'findMyMission', 'getTeamBoostOverlay', 'teamContributionExcluding', 'myActivePd', 'inviteActivity']) assert.doesNotMatch(body(rm, n), WRITE, n)
  for (const n of ['findFrozenGoal', 'ownerRawProgress', 'myActivePd']) assert.doesNotMatch(body(bp, n), WRITE, n)
  assert.doesNotMatch(body(lv, 'frozenDistrictDates'), WRITE)
  assert.match(SRC('./guide-home-base.ts'), /readOnlyProgress\(supabase, content, no, pd\)/)
})

test('cache holds nothing per Guide; every request re-checks rule, blocks, settings, leave, retirement', () => {
  const src = SRC('./guide-home-base.ts')
  assert.match(src, /const POOL_KEY = 'guide_hb_pool_v\d+'/)            // one constant key
  assert.match(src, /async function computePool\(supabase: SupabaseDB, content: GameContent\)/) // no viewer input
  assert.doesNotMatch(body(src, 'computePool'), /\bme\b|blockedWith|guide_optin/)
  const view = body(src, 'guideView')
  for (const re of [/activeGuide\(supabase, me\)/, /myBlocks\(supabase, me\)/, /liveHelp\(supabase\)/, /card_show_district, appear_offline, rc_agents\(retired_at\)/, /onLeave\(supabase, nos\)/, /applyCurrentSettings/]) assert.match(view, re)
  // The detail route never reads the cache.
  assert.doesNotMatch(body(src, 'guideHomeBaseAgent'), /cachedJson|POOL_KEY/)
})

test('current settings win over the cached pool', () => {
  const cached = { no: 'AGENT555', pct: 91, activatedAt: iso(NOW - 6 * D), endsAt: iso(NOW + 5 * H), team: { joined: 1, total: 2 }, teamDone: false, playing: true, backup: null, ask: null, teamPost: null }
  const hidden = applyCurrentSettings(cached, { card_key: 'kx', codename: 'X', card_show_district: false, appear_offline: true }, NOW)
  assert.equal(hidden.pct, null); assert.equal(hidden.deadlineMs, null); assert.equal(hidden.activatedAt, null)
  assert.equal(hidden.team, null); assert.equal(hidden.active, false)
  assert.deepEqual(buildHomeBaseSupport([hidden], NOW).rows, [])
  const shown = applyCurrentSettings(cached, { card_key: 'kx', codename: 'X', card_show_district: true, appear_offline: false }, NOW)
  assert.equal(shown.pct, 91); assert.equal(shown.active, true)
  assert.equal(buildHomeBaseSupport([shown], NOW).rows[0].reasons[0], 'urgent')
})

test('only eligible Guides with Happy to help on; the rest get a bell invite', () => {
  const src = SRC('./guide-home-base.ts')
  const ag = body(src, 'activeGuide')
  assert.match(ag, /guideEligibilityOf\(supabase, me\)/)
  assert.match(ag, /eligibility\.ok && pl\?\.guide_optin === true/)
  assert.match(body(src, 'guideHomeBaseAgent'), /activeGuide\(supabase, me\)/)
  assert.match(SRC('./handlers.ts'), /guideInvite: player\.guide_optin !== true && guideOk,/)
  const hud = readFileSync(new URL('../../../../js/ui-hud.js', import.meta.url), 'utf8')
  assert.match(hud, /guideInviteUnseen\(state\)/)
  assert.match(hud, /markGuideInviteSeen\(\)/)
})

test('Helping Zone dot: newest public ask only, never own or blocked, never progress', () => {
  const pool = [
    { no: 'A1', ask: { createdAt: iso(NOW - 2 * H) }, pct: 95, endsAt: iso(NOW + H) },
    { no: 'A2', teamPost: { createdAt: iso(NOW - H) } },
    { no: 'A3', backup: { openedAt: iso(NOW - 30 * 60000) } },
    { no: 'A4', pct: 99, endsAt: iso(NOW + 60000) }, // urgent but asked nothing: no dot
  ]
  const e = helpFreshEntries(pool)
  assert.deepEqual(e.map((x) => x.a), ['A3', 'A2', 'A1'])
  const withBlocks = e.map((x) => (x.a === 'A3' ? { ...x, bw: ['G1'] } : x))
  assert.equal(newestHelpAt(withBlocks, 'G2'), iso(NOW - 30 * 60000))
  assert.equal(newestHelpAt(withBlocks, 'G1'), iso(NOW - H))   // blocked author skipped
  assert.equal(newestHelpAt(withBlocks, 'A2'), iso(NOW - 30 * 60000))
  assert.equal(newestHelpAt([{ a: 'G1', at: iso(NOW) }], 'G1'), null) // own ask
  const h = SRC('./handlers.ts')
  assert.match(h, /guideHelpAt: player\.guide_optin === true && guideOk \? await guideHelpFreshAt/)
})

test('My agents: live % and Instagram/X, and goals open while helping', () => {
  const src = SRC('./guide-home-base.ts')
  const live = body(src, 'myAgentsLive')
  assert.match(live, /readOnlyProgress\(supabase, content, no, pd\)/)
  assert.match(live, /identityMap\(/)
  assert.match(live, /pctKeys\.has\(key\)/)
  assert.doesNotMatch(live, /\.(update|insert|upsert|delete|rpc)\(/)
  const help = body(src, 'helpingNow')
  assert.match(help, /\.eq\('guide', me\)/); assert.match(help, /\.is\('closed_at', null\)/)
  const agent = body(src, 'guideHomeBaseAgent')
  assert.ok(agent.indexOf('helpingNow(') < agent.indexOf('blockedWith('))
  const mine = readFileSync(new URL('./guide-help.ts', import.meta.url), 'utf8')
  assert.match(mine, /myAgentsLive\(supabase, content,/)
  assert.match(SRC('./helping-zone.ts'), /myHelpAgents\(supabase, agentNo, content\)/)
})
