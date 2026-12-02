// Social identity — the real server functions (social-identity.ts, cache.ts,
// leaderboard.ts, bomb.ts Red Zone list, war-of-cards.ts) against the real
// migration on PGlite, through a small Supabase-client stand-in
// (pg-supabase-shim.mjs). Covers: switch-on phases, account changes,
// voting accounts (explicit only), duplicates, retirement, fallback, cache
// invalidation (incl. a change landing mid-compute), public-route isolation
// and query counts.
//
//   PGLITE_MODULE=/path/to/@electric-sql/pglite/dist/index.js node --test <this file>
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { pgSupabase } from './pg-supabase-shim.mjs'
import { stripSocial, SOCIAL_KEYS } from './social-identity-rules.js'

globalThis.Deno ??= { env: { get: () => '' } }
const MIGRATION = readFileSync(new URL('../../../migrations/20261202120000_rc_social_identity.sql', import.meta.url), 'utf8')
const mod = process.env.PGLITE_MODULE
const skip = mod ? false : 'PGLITE_MODULE not set'
const DAY = 86400_000
const LIVE_CFG = { social_identity: { noticeAt: new Date(Date.now() - 8 * DAY).toISOString() } }
const NOTICE_CFG = { social_identity: { noticeAt: new Date(Date.now() - 1 * DAY).toISOString() } }
const OFF_CFG = { social_identity: { noticeAt: null } }
const content = (config) => ({ config, goals: [], wards: [], districts: [] })
const allow = async () => true

let social, cache
async function setup(config = LIVE_CFG) {
  const { PGlite } = await import(pathToFileURL(mod).href)
  social ??= await import('./social-identity.ts')
  cache ??= await import('./cache.ts')
  const db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table rc_agents (agent_no text primary key, handle text, handle_source text, x_handle text unique, retired_at timestamptz);
    create table rc_players (agent_no text primary key references rc_agents on delete cascade, codename text, equipped_badge_id text, mode text default 'casual');
    create table rc_agent_x_handles (campaign_id text not null, agent_no text not null references rc_agents on delete cascade,
      x_handle text not null, created_at timestamptz default now(), retired_at timestamptz, replaced_by text, primary key (campaign_id, x_handle));
    create table rc_config (key text primary key, value jsonb);
    create table rc_cache (key text primary key, value jsonb not null, updated_at timestamptz not null default now());
    create table rc_player_districts (agent_no text, district_id text, status text);
    create table rc_defuse_events (id text primary key, status text);
    create table rc_defuse_contrib (event_id text, agent_no text, streams int);
    create function rc_leaderboard() returns table (agent_no text, codename text, mode text, xp bigint)
      language sql as $$ select agent_no, codename, mode, 100::bigint from rc_players order by agent_no $$;
  `)
  const agents = [
    ['A1', 'ig.only', 'instagram', null, 'IgOnly'],
    ['A2', 'xonly', 'x', 'xonly', 'XOnly'],
    ['A3', 'both.ig', 'instagram', 'bothx', 'Both'],
    ['A4', 'multi.ig', 'instagram', 'multiprofile', 'Multi'],
    ['A5', 'votes.ig', 'instagram', null, 'VotesOnly'],
    ['A6', 'shared.ig', 'instagram', null, 'SharedA'],
    ['A7', 'other.ig', 'instagram', null, 'SharedB'],
    ['A8', 'gone.ig', 'instagram', 'gonex', 'Retired'],
  ]
  for (const [a, h, s, x, c] of agents) {
    await db.query('insert into rc_agents (agent_no, handle, handle_source, x_handle) values ($1,$2,$3,$4)', [a, h, s, x])
    await db.query('insert into rc_players (agent_no, codename) values ($1,$2)', [a, c])
  }
  await db.exec(`
    insert into rc_agent_x_handles (campaign_id, agent_no, x_handle) values
      ('mama', 'A4', 'multivote1'), ('mama', 'A4', 'multivote2'),
      ('mama', 'A5', 'votes_only'),
      ('mama', 'A6', 'sharedx'), ('mama2', 'A7', 'sharedx');
  `)
  await db.exec(MIGRATION)
  await db.query("update rc_config set value = $1::jsonb where key = 'social_identity'", [JSON.stringify(config.social_identity)])
  return { db, sb: pgSupabase(db) }
}

test('identityMap: one query; nothing before switch-on; retirement and fallback', { skip }, async () => {
  const { db, sb } = await setup()
  const all = ['A1', 'A2', 'A3', 'A4', 'A5', 'A8']
  await social.identityMap(sb, all, { content: content(LIVE_CFG) }) // builds the cached table
  await new Promise((r) => setTimeout(r, 20))
  const before = sb.reads.length
  const live = await social.identityMap(sb, all, { content: content(LIVE_CFG) })
  assert.deepEqual(sb.reads.slice(before), ['rc_cache'], 'warm: one cached read for codename + username')
  assert.deepEqual(live.get('A1'), { codename: 'IgOnly', social: { ig: 'ig.only' } })
  assert.deepEqual(live.get('A2'), { codename: 'XOnly', social: { x: 'xonly' } })
  assert.deepEqual(live.get('A3').social, { ig: 'both.ig' }, 'Instagram is the default when both exist')
  assert.deepEqual(live.get('A5').social, { ig: 'votes.ig' }, 'voting X never shows by default')

  for (const cfg of [OFF_CFG, NOTICE_CFG]) {
    const off = await social.identityMap(sb, all, { content: content(cfg) })
    assert.ok([...off.values()].every((v) => v.social === null && v.codename), 'codenames only before switch-on')
  }

  await db.query("update rc_agents set retired_at = now() where agent_no = 'A8'")
  const after = await social.identityMap(sb, ['A8'], { live: true })
  assert.deepEqual(after.get('A8'), { codename: 'Retired', social: null }, 'retired keeps codename, no username')

  // A new player appears at once (rc_players insert bumps the revision).
  await db.query("insert into rc_agents (agent_no, handle, handle_source) values ('A20', 'new.one', 'instagram')")
  await db.query("insert into rc_players (agent_no, codename) values ('A20', 'Newbie')")
  assert.deepEqual((await social.identityMap(sb, ['A20'], { live: true })).get('A20'), { codename: 'Newbie', social: { ig: 'new.one' } })
  // X-only agent clears their profile X: the account name still shows.
  await db.query("update rc_agents set x_handle = null where agent_no = 'A2'")
  assert.deepEqual((await social.identityMap(sb, ['A2'], { live: true })).get('A2').social, { x: 'xonly' })
  // Instagram account made invalid: falls back to the profile X.
  await db.query("update rc_agents set handle = 'bad handle!' where agent_no = 'A3'")
  assert.deepEqual((await social.identityMap(sb, ['A3'], { live: true })).get('A3').social, { x: 'bothx' })
})

test('setSocialIdentity: own valid accounts only; voting X explicit; duplicates refused', { skip }, async () => {
  const { db, sb } = await setup()
  const set = (agentNo, p) => social.setSocialIdentity(sb, { agentNo, ...p }, { throttle: allow })
  const shown = async (a) => (await social.identityMap(sb, [a], { live: true })).get(a).social

  assert.equal((await set('A1', { show: 'nope' })).error, 'social_show_invalid')
  assert.equal((await set('A1', { show: 'x' })).error, 'social_x_required', 'Instagram-only cannot pick X')
  assert.equal((await set('A2', { show: 'instagram' })).error, 'social_no_instagram')
  assert.equal((await set('A4', { show: 'x', x: 'bothx' })).error, 'social_x_unavailable', "someone else's X")
  assert.equal((await set('A6', { show: 'x', x: 'sharedx' })).error, 'social_x_unavailable', 'contested X')
  assert.equal((await set('A4', { show: 'x', x: 'Bad-Spelling' })).error, 'social_x_unavailable')
  assert.equal((await set('A8', { show: 'x', x: 'gonex' })).success, true, 'not yet retired')
  await db.query("update rc_agents set retired_at = now() where agent_no = 'A8'")
  assert.equal((await set('A8', { show: 'instagram' })).error, 'agent_not_found', 'retired agents cannot change it')

  // Voting account: chosen explicitly → shows; never otherwise.
  const r = await set('A4', { show: 'both', x: '@MultiVote2' })
  assert.equal(r.success, true)
  assert.deepEqual(r.social.shown, { ig: 'multi.ig', x: 'multivote2' })
  assert.deepEqual(await shown('A4'), { ig: 'multi.ig', x: 'multivote2' })
  // Both without naming an X takes the default (profile), not a voting one.
  assert.deepEqual((await set('A4', { show: 'both' })).social.shown, { ig: 'multi.ig', x: 'multiprofile' })
  // Voting-only Instagram agent asking for X without naming one: refused.
  assert.equal((await set('A5', { show: 'x' })).error, 'social_x_required')
  assert.deepEqual((await set('A5', { show: 'x', x: 'votes_only' })).social.shown, { ig: null, x: 'votes_only' })

  // The chosen voting account is retired → falls back to Instagram, never blank.
  await db.query("update rc_agent_x_handles set retired_at = now() where x_handle = 'votes_only'")
  assert.deepEqual(await shown('A5'), { ig: 'votes.ig' })
  // Someone registers A4's chosen voting X as their profile X → A4's choice
  // stops showing (profile beats voting) and A4 falls back to Instagram.
  await set('A4', { show: 'x', x: 'multivote1' })
  assert.deepEqual(await shown('A4'), { x: 'multivote1' })
  await db.query("update rc_agents set x_handle = 'multivote1' where agent_no = 'A1'")
  assert.deepEqual(await shown('A4'), { x: 'multiprofile' }, 'falls back to own profile X')
  assert.deepEqual(await shown('A1'), { ig: 'ig.only' })

  // Every X shown across all agents is unique.
  const xs = (await db.query('select x from rc_player_identity where x is not null')).rows.map((r) => r.x)
  assert.equal(new Set(xs).size, xs.length)
})

test('ack stamps the notice only; getOwnSocial lists choices without contested ones', { skip }, async () => {
  const { db, sb } = await setup(NOTICE_CFG)
  const own = await social.getOwnSocial(sb, 'A4', content(NOTICE_CFG))
  assert.equal(own.phase, 'notice')
  assert.ok(own.liveAt)
  assert.equal(own.noticeSeen, false)
  assert.deepEqual(own.xAccounts, [
    { x: 'multiprofile', origin: 'profile' }, { x: 'multivote1', origin: 'voting' }, { x: 'multivote2', origin: 'voting' },
  ])
  assert.deepEqual(own.choice, { show: 'instagram', x: 'multiprofile' })
  assert.equal(own.hasChoice, true)
  const a6 = await social.getOwnSocial(sb, 'A6', content(NOTICE_CFG))
  assert.deepEqual(a6.xAccounts, [], 'contested X is never offered')
  assert.equal(a6.hasChoice, false)

  const r = await social.setSocialIdentity(sb, { agentNo: 'A4', ack: true }, { throttle: allow })
  assert.equal(r.success, true)
  const row = (await db.query("select social_show, social_x, social_notice_at from rc_agents where agent_no = 'A4'")).rows[0]
  assert.equal(row.social_show, null)
  assert.equal(row.social_x, null)
  assert.ok(row.social_notice_at)

  const limited = await social.setSocialIdentity(sb, { agentNo: 'A4', ack: true }, { throttle: async () => false })
  assert.equal(limited.error, 'rate_limited')
})

test('date brought forward: earlier viewers get one correction, then it stays seen', { skip }, async () => {
  const changedAt = new Date(Date.now() - 60_000).toISOString()
  const CFG = { social_identity: { noticeAt: new Date(Date.now() - DAY).toISOString(), liveAt: changedAt, changedAt } }
  const { db, sb } = await setup(CFG)
  const before = new Date(Date.now() - 3600_000).toISOString()
  await db.query("update rc_agents set social_notice_at = $1 where agent_no = 'A4'", [before])
  const own = await social.getOwnSocial(sb, 'A4', content(CFG))
  assert.equal(own.phase, 'live')
  assert.equal(own.noticeSeen, false)
  assert.equal(own.correction, true)
  const fresh = await social.getOwnSocial(sb, 'A5', content(CFG))
  assert.equal(fresh.correction, false, 'never saw it: the full announcement, not the correction')
  ;(await import('./config.ts')).invalidateContentCache() // loadContent caches for 20 s per isolate
  const r = await social.setSocialIdentity(sb, { agentNo: 'A4', ack: true }, { throttle: allow })
  assert.equal(r.social.noticeSeen, true)
  assert.equal(r.social.correction, false)
  const at = (await db.query("select social_notice_at from rc_agents where agent_no = 'A4'")).rows[0].social_notice_at
  assert.ok(new Date(at) >= new Date(changedAt))
})

test('cachedJsonRev: changes, retirement, phase and a mid-compute change never serve stale usernames', { skip }, async () => {
  const { db, sb } = await setup()
  const compute = async () => [...(await social.identityAll(sb, true)).values()].map((v) => ({ c: v.codename, s: v.social }))
  const read = () => cache.cachedJsonRev(sb, 'test_board', 60_000, 'live', compute)
  const of = (board, c) => board.find((r) => r.c === c)?.s
  await read()
  await new Promise((r) => setTimeout(r, 20)) // background store
  let computes = 0
  const counted = async () => { computes++; return compute() }
  await cache.cachedJsonRev(sb, 'test_board', 60_000, 'live', counted)
  assert.equal(computes, 0, 'warm hit within ttl')

  const steps = [
    ["update rc_agents set social_show = 'both' where agent_no = 'A3'", (b) => assert.deepEqual(of(b, 'Both'), { ig: 'both.ig', x: 'bothx' })],
    ["update rc_agents set x_handle = null where agent_no = 'A3'", (b) => assert.deepEqual(of(b, 'Both'), { ig: 'both.ig' })],
    ["update rc_agents set retired_at = now() where agent_no = 'A1'", (b) => assert.equal(of(b, 'IgOnly'), null)],
    ["update rc_players set codename = 'Renamed' where agent_no = 'A2'", (b) => assert.ok(of(b, 'Renamed'))],
    ["insert into rc_agent_x_handles (campaign_id, agent_no, x_handle) values ('mama3', 'A5', 'xonly')", (b) => assert.deepEqual(of(b, 'Renamed'), { x: 'xonly' }, 'voting claim cannot take a sign-up X')],
    ["update rc_agents set handle = 'gone forever!' where agent_no = 'A7'", (b) => assert.equal(of(b, 'SharedB'), null, 'invalid handle drops')],
  ]
  for (const [sql, check] of steps) {
    await db.query(sql)
    const b = await read()
    check(b)
    await new Promise((r) => setTimeout(r, 20))
  }

  // Phase switch: a board built 'live' is never served as 'off' and vice versa.
  let offComputes = 0
  await cache.cachedJsonRev(sb, 'test_board', 60_000, 'off', async () => { offComputes++; return [] })
  assert.equal(offComputes, 1)

  // A change landing mid-compute: the value stored carries the older
  // revision, so the next read recomputes instead of serving it.
  const racing = async () => {
    const v = await compute()
    await db.query("update rc_agents set social_show = 'x' where agent_no = 'A4'")
    return v
  }
  const stale = await cache.cachedJsonRev(sb, 'race_board', 60_000, 'live', racing)
  assert.deepEqual(of(stale, 'Multi'), { ig: 'multi.ig' })
  await new Promise((r) => setTimeout(r, 20))
  const fresh = await cache.cachedJsonRev(sb, 'race_board', 60_000, 'live', compute)
  assert.deepEqual(of(fresh, 'Multi'), { x: 'multiprofile' })
})

test('Rankings: usernames once live, own row included, retired agents dropped', { skip }, async () => {
  const { db, sb } = await setup()
  const { getLeaderboard } = await import('./leaderboard.ts')
  const r = await getLeaderboard(sb, {})
  assert.equal(r.success, true)
  const by = Object.fromEntries(r.agents.map((a) => [a.codename, a]))
  assert.deepEqual(by.IgOnly.social, { ig: 'ig.only' })
  assert.deepEqual(by.XOnly.social, { x: 'xonly' })
  assert.ok(!JSON.stringify(r).includes('A1'), 'no agent numbers')
  await db.query("update rc_agents set retired_at = now() where agent_no = 'A1'")
  const r2 = await getLeaderboard(sb, {})
  assert.ok(!r2.agents.some((a) => a.codename === 'IgOnly'))
})

test('Red Zone not-streamed list: chosen identity only (also before switch-on, as today)', { skip }, async () => {
  const { db, sb } = await setup(OFF_CFG)
  const { getRedZoneNotStreamed } = await import('./bomb.ts')
  await db.exec(`insert into rc_defuse_events values ('ev', 'active'); insert into rc_defuse_contrib values ('ev', 'A1', 5);`)
  await db.query("update rc_agents set social_show = 'x', social_x = 'multivote1' where agent_no = 'A4'")
  const r = await getRedZoneNotStreamed(sb, { eventId: 'ev' })
  const by = Object.fromEntries(r.players.map((p) => [p.codename, p]))
  assert.ok(!by.IgOnly, 'streamed agents left out')
  assert.deepEqual(by.Multi.social, { x: 'multivote1' }, 'the chosen account, not every registered one')
  assert.deepEqual(by.Both.social, { ig: 'both.ig' })
  assert.ok(!JSON.stringify(r).match(/multiprofile|multivote2/), 'unchosen accounts never sent')
  assert.ok(r.players.every((p) => !('agentNo' in p)))
})

test('War of Cards leaderboard: usernames on every row incl. own', { skip }, async () => {
  const { db, sb } = await setup()
  await db.exec(`
    create table rc_badges (agent_no text, artwork_id text, badge_id text, earned_at timestamptz default now());
    create table rc_badge_art (id text, storage_path text);
    create function rc_war_leaderboard(p_since timestamptz) returns table (agent_no text, played int, wins int, current_streak int, best_streak int)
      language sql as $$ select agent_no, 10, (row_number() over (order by agent_no))::int, 0, 0 from rc_players $$;
  `)
  const { getWarLeaderboard } = await import('./war-of-cards.ts')
  const r = await getWarLeaderboard(sb, { agentNo: 'A2' })
  assert.equal(r.success, true)
  const rows = [...r.rows, ...(r.me ? [r.me] : [])]
  const mine = rows.find((x) => x.isMe)
  assert.deepEqual(mine.social, { x: 'xonly' }, 'own row shows own identity')
  assert.ok(rows.filter((x) => !x.isMe).every((x) => x.social || x.codename === 'SharedA' || x.codename === 'SharedB' || x.codename === 'Retired'))
})

test('public isolation: router strips usernames; public handlers never read identities', { skip: false }, async () => {
  const deep = { social: { ig: 'a' }, list: [{ codename: 'C', social: { x: 'b' }, fromSocial: {}, ownerSocial: {}, helperSocial: {} }], n: 1, when: new Date(0) }
  const out = stripSocial(deep)
  assert.deepEqual(out, { list: [{ codename: 'C' }], n: 1, when: new Date(0) })
  for (const k of SOCIAL_KEYS) assert.ok(!JSON.stringify(out).includes(`"${k}"`))

  const index = readFileSync(new URL('../index.ts', import.meta.url), 'utf8')
  assert.match(index, /route\.auth === 'public' \? stripSocial\(result\) : result/)
  // Every public route's handler module must not touch the identity view.
  const routes = [...index.matchAll(/^\s+(\w+): \{ auth: 'public', handler: [^\n]*?\b(\w+)\(sb/gm)].map((m) => m[2])
  assert.ok(routes.length >= 10, `found ${routes.length} public routes`)
  const libs = new Map()
  for (const m of index.matchAll(/import \{([^}]+)\} from '\.\/lib\/([\w-]+\.ts)'/g)) {
    for (const name of m[1].split(',').map((s) => s.trim().split(' as ').pop())) libs.set(name, m[2])
  }
  for (const fn of routes) {
    const file = libs.get(fn)
    if (!file) continue
    const src = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8')
    const start = src.search(new RegExp(`export (async )?function ${fn}\\b`))
    if (start < 0) continue
    const body = src.slice(start, src.indexOf('\nexport ', start + 10) >>> 0 || undefined)
    assert.ok(!/identityMap|identityAll|rc_player_identity|getOwnSocial/.test(body), `${fn} (${file}) must not read usernames`)
  }
})
