// City Bulletin: source guards for the server route, the client and the
// approved wording. The SQL itself is covered by bulletin-sql.test.mjs and
// the pure rules by bulletin-rules.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const server = read('./bulletin.ts')
const index = read('../index.ts')
const screen = read('../../../../js/screen-bulletin.js')
const signal = read('../../../../js/bulletin-signal.js')
const hud = read('../../../../js/ui-hud.js')
const map = read('../../../../js/city-map.js')
const admin = read('../../../../js/bulletin-review-admin.js')
const sql = read('../../../migrations/20261211120000_rc_city_bulletin.sql')
const fnBody = (src, name) => {
  const a = src.indexOf(`export async function ${name}(`)
  assert.ok(a >= 0, `${name} exists`)
  const b = src.indexOf('\nexport ', a + 10)
  return src.slice(a, b < 0 ? undefined : b)
}

test('every Bulletin action is registered, agent or admin as intended', () => {
  for (const a of ['getBulletin', 'getBulletinCompose', 'postBulletin', 'editBulletinPost', 'removeBulletinPost', 'bulletinInterest',
    'getBulletinInterest', 'getBulletinThread', 'replyBulletin', 'removeBulletinReply', 'resolveBulletinPost', 'reportBulletin', 'resumeBulletinDelivery']) {
    assert.match(index, new RegExp(`\\n  ${a}: \\{ auth: 'agent'`), a)
  }
  for (const a of ['adminBulletin', 'adminModerateBulletin']) assert.match(index, new RegExp(`\\n  ${a}: \\{ auth: 'admin'`), a)
})

test('opening the board writes nothing: reads only, one page call', () => {
  const g = fnBody(server, 'getBulletin')
  assert.match(g, /rpc\('rc_bulletin_page'/)
  assert.doesNotMatch(g, /\.insert\(|\.update\(|\.upsert\(|\.delete\(|throttle\(|deliverPlan|resume/)
  const v = server.slice(server.indexOf('async function viewerContext'), server.indexOf('async function isActive'))
  assert.doesNotMatch(v, /\.insert\(|\.update\(|\.upsert\(|\.delete\(|rpc\(/)
  // The page function is STABLE (read-only) in SQL too.
  assert.match(sql, /function public\.rc_bulletin_page\([^)]*\)\s*returns jsonb language sql stable/)
  assert.match(sql, /function public\.rc_bulletin_thread\([^)]*\)\s*returns jsonb language sql stable/)
})

test('plan delivery resumes only by an explicit write the board asks for', () => {
  assert.match(fnBody(server, 'resumeBulletinDelivery'), /throttle\(supabase, `blt-resume:/)
  // The client sends it only when the server says delivery is pending, once.
  assert.match(screen, /mine\?\.deliveryPending && !resumed/)
  assert.match(screen, /api\('resumeBulletinDelivery'\)/)
  // Delivery is kicked off after a join without slowing the join itself.
  for (const a of ['openReconnectMission', 'respondReconnectInvite', 'joinQuestByInvite']) {
    const at = index.indexOf(`  ${a}: { auth: 'agent', handler: async (sb, p) => {`)
    assert.ok(at > 0, a)
    assert.match(index.slice(at, at + 400), /if \(r\?\.success\) deliverPlanLater\(sb, content, p\.agentNo\)/)
  }
  assert.match(server, /rt\?\.waitUntil/)
})

test('plan delivery checks seats, existing invites, blocks and the agent’s own saves', () => {
  const d = fnBody(server, 'deliverPlan')
  assert.match(d, /rc_bulletin_plan_claim/)
  assert.match(d, /missionLive\(supabase, mission\.id\)/)
  assert.match(d, /openSpots/)
  assert.match(d, /status', 'invited'\)/)
  assert.match(d, /already_on_team/)
  assert.match(d, /blockedWithTeam\(supabase, no, mission\.id, \[me\]\)/)
  assert.match(d, /inviteReconnectMission\(/)
  assert.match(d, /keepExisting: true/)
  assert.match(d, /saves_full/)
  assert.match(d, /rc_bulletin_plan_mark/)
  assert.match(d, /rc_bulletin_plan_finish/)
  // Bounded work per run, inside the 90-second lease.
  assert.match(server, /const RUN_MS = 60_000/)
  assert.match(sql, /interval '90 seconds'/)
})

test('agent numbers never leave the server for agents', () => {
  const face = server.slice(server.indexOf('function face('), server.indexOf('/* ── The viewer'))
  assert.doesNotMatch(face, /no:|agentNo|agent_no/)
  // Shaped views pass faces, never the raw "who" with its number.
  for (const name of ['getBulletin', 'getBulletinThread', 'getBulletinInterest']) {
    const b = fnBody(server, name)
    assert.doesNotMatch(b.replace(/face\([^)]*\)/g, ''), /who: [a-z.]*who[,\s}]/, name)
  }
  assert.doesNotMatch(screen, /agent_no|AGENT\d|inviteeAgentNo/)
  // The HT team is a tag, never a number.
  assert.match(sql, /'team', p\.agent_no = 'AGENT000'/)
  assert.match(screen, /HT team/)
})

test('approved wording', () => {
  for (const s of ['Create a post', 'Find teammates', 'Plan ahead', 'Request sent', 'Interested', 'View interested agents',
    'Automatically closes when your team is full', 'Stay active to post', 'Available', 'Currently restoring', 'Ask to join',
    'Count me in', 'Share a playlist', 'Reply', 'Reports are anonymous and reviewed by the HT team.']) {
    assert.ok(screen.includes(s), s)
  }
  assert.doesNotMatch(screen, /Stream a song/)
  assert.match(screen, /doesn’t save a seat|never saves a seat/)
  // The auto-hide threshold is never told to agents.
  assert.doesNotMatch(screen, /3 agents report|three agents|If 3/i)
  assert.doesNotMatch(screen, /Post on the board|Need teammates|Next district|Counted in|See who|Comes down when/)
})

test('no polling, timers, realtime or outside requests in the Bulletin client', () => {
  for (const src of [screen, signal]) {
    assert.doesNotMatch(src, /setInterval|setTimeout|requestAnimationFrame|EventSource|WebSocket|channel\(|fetch\(/)
  }
  // No outside lookups for playlist names on the server either.
  assert.doesNotMatch(server, /fetch\(|oembed|api\.spotify/i)
})

test('the bell counts one per post from the poll’s own row, seen per device', () => {
  assert.match(hud, /bulletinUnseen\(state\)\.posts\.length/)
  assert.match(signal, /state\?\.player\?\.bulletinSignal/)
  assert.match(signal, /localStorage/)
  assert.doesNotMatch(signal, /call\(/)
  assert.match(read('./handlers.ts'), /bulletinSignal: player\.bulletin_signal \|\| null/)
})

test('City map: Bulletin marker on a free seam with an optional dot', () => {
  assert.match(map, /if \(opts\.onBulletin\)/)
  assert.match(map, /\[0, -Math\.PI \/ 4, Math\.PI \/ 4\]\.find\(free\)/)
  assert.match(map, /'📌', 'City Bulletin'/)
})

test('playlist links are parsed and cleaned on the server before saving', () => {
  const r = fnBody(server, 'replyBulletin')
  assert.match(r, /parsePlaylistLink\(params\.link\)/)
  assert.match(r, /p_link_url: link\?\.url/)
  assert.match(screen, /rel="noopener noreferrer nofollow"/)
})

test('admin moderation is logged', () => {
  const m = fnBody(server, 'adminModerateBulletin')
  assert.match(m, /rc_social_audit/)
  assert.match(admin, /adminModerateBulletin/)
})

test('admin moderation sends op, never a second action (the request field names the handler)', () => {
  const m = fnBody(server, 'adminModerateBulletin')
  assert.match(m, /params\.op\b/)
  assert.doesNotMatch(m, /params\.action\b/)
  assert.match(admin, /\{ op: b\.dataset\.brAct/)
  assert.doesNotMatch(admin, /\{ action: b\.dataset/)
})
