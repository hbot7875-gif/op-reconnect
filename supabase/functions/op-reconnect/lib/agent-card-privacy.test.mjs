// Source guards for the Agent Card's privacy rules: another agent's agent
// number (the secret half of sign-in) never goes out in a card, City News or
// Rankings response, and every card action resolves agents server-side from
// the opaque card key.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const card = read('./agent-card.ts')
const fn = (name) => {
  const start = card.indexOf(`export async function ${name}(`)
  assert.ok(start >= 0, name)
  const next = card.indexOf('\nexport async function ', start + 1)
  return card.slice(start, next < 0 ? undefined : next)
}

test('agent-facing card endpoints never return an agent number', () => {
  for (const name of ['getAgentCard', 'getCreatorWorks', 'getMyCreator', 'saveAgentCard', 'inviteByCard', 'reportAgentCard', 'blockAgent', 'unblockAgent', 'listBlockedAgents']) {
    const body = fn(name)
    for (const ret of body.match(/return \{[^\n]*/g) || []) {
      assert.doesNotMatch(ret, /agentNo|agent_no|target_no|blocked_no|reporter/, `${name}: ${ret}`)
    }
  }
  assert.match(fn('listBlockedAgents'), /cardKey: [^,]+, codename/)
  assert.match(card, /async function targetByKey[\s\S]{0,120}cleanCardKey\(params\.cardKey\)/)
})

test('card actions take a card key, never an agent number, for the other agent', () => {
  for (const name of ['getAgentCard', 'getCreatorWorks', 'inviteByCard', 'reportAgentCard', 'blockAgent', 'unblockAgent']) {
    const body = fn(name)
    assert.match(body, /cleanCardKey\(params\.cardKey\)|targetByKey\(supabase, params\)/, name)
    assert.doesNotMatch(body, /params\.(targetAgentNo|inviteeAgentNo|otherAgentNo)/, name)
  }
})

test('only the admin endpoints show agent numbers', () => {
  assert.match(fn('adminCardReports'), /agentNo: r\.target_no/)
  const index = read('../index.ts')
  for (const name of ['adminCardReports', 'adminModerateCard']) {
    assert.match(index, new RegExp(`${name}[^\\n]*auth: 'admin'`), `${name} is admin-only`)
  }
  for (const name of ['getAgentCard', 'getCreatorWorks', 'getMyCreator', 'saveAgentCard', 'inviteByCard', 'reportAgentCard', 'blockAgent', 'unblockAgent', 'listBlockedAgents']) {
    assert.match(index, new RegExp(`${name}[^\\n]*auth: 'agent'`), `${name} needs a signed-in agent`)
  }
})

test('City News entries carry a card key, not the agent number', () => {
  // A person in an announcement is a name and a card key, nothing else
  // (js/city-news.test.mjs checks the built entries carry no agent number).
  const feed = read('./feed.ts')
  const person = feed.match(/type Person = \{[^}]*\}/)?.[0] || ''
  assert.match(person, /cardKey\?: string/)
  assert.doesNotMatch(person, /agent/i)
  assert.match(feed, /\{ name: p\.name, cardKey: p\.cardKey \}/)
})

test('Rankings rows add the card key; the leaderboard cache key moved so no old row is reused', () => {
  const lb = read('./leaderboard.ts')
  assert.match(lb, /leaderboard_v4/)
  assert.match(lb, /cardKey/)
  assert.match(read('./social-identity.ts'), /social_identity_v2/)
})

test('a block is checked both ways before a real invite; opening a card runs no invite checks', () => {
  const missions = read('./reconnect-missions.ts')
  assert.match(missions, /blockedBetween\(/)
  assert.doesNotMatch(missions, /dryRun/)
  assert.doesNotMatch(fn('getAgentCard'), /inviteReconnectMission\(/, 'a card view never runs (or advances) the quest invite path')
  assert.match(fn('inviteByCard'), /inviteReconnectMission\(supabase, content, \{/)
  assert.match(fn('inviteByCard'), /inviteeCardKey: cleanCardKey\(params\.cardKey\)/, 'card invites never show up as legacy agent-number calls')
})

test('a bio hides only on three different agents reporting that same bio', () => {
  const sql = read('../../../migrations/20261207120000_rc_agent_card.sql')
  assert.match(sql, /\(target_no, reason, reporter\)\s+where resolved_at is null/, 'one open report per reporter and reason')
  const body = fn('reportAgentCard')
  assert.match(body, /if \(reason !== 'bio'\) return \{ success: true \}/, 'only bio reports count toward hiding')
  assert.match(body, /\.eq\('reason', 'bio'\)\.eq\('bio_snapshot', target\.card_bio\)\.is\('resolved_at', null\)/, 'counted against the current bio')
  assert.match(body, /\.eq\('card_bio', target\.card_bio\)\.is\('card_bio_hidden_at', null\)/, 'never hides a bio changed meanwhile')
  assert.match(body, /error\?\.code === '23505'/, 'a repeat report is answered without counting')
})

test('codename and photo reports have their own moderation actions', () => {
  const body = card.slice(card.indexOf('const MODERATION'))
  for (const a of ['rename_codename', 'reset_photo', 'handled', 'dismiss', 'clear_bio']) assert.match(body, new RegExp(a))
  assert.match(body, /validateCodename\(/, 'renames follow the Settings codename rules')
  assert.match(body, /\.in\('reason', reasons\)/, 'an action closes only its own kind of report')
})

test('quest lobbies and Find teammates act by card key; agent numbers are legacy only', () => {
  const missions = read('./reconnect-missions.ts')
  assert.match(missions, /params\.inviteeCardKey[\s\S]{0,200}agentNoByCardKey\(/)
  assert.match(missions, /params\.targetCardKey[\s\S]{0,200}agentNoByCardKey\(/)
  assert.match(missions, /legacy_agent_no_param/, 'old open tabs still work, and are logged')
  const drawer = readFileSync(new URL('../../../../js/invite-drawer.js', import.meta.url), 'utf8')
  assert.match(drawer, /inviteeCardKey: c\.cardKey/)
  const lobby = readFileSync(new URL('../../../../js/reconnect-lobby.js', import.meta.url), 'utf8')
  assert.doesNotMatch(lobby, /data-seat-cancel="\$\{esc\(s\.agentNo/)
  const sd = readFileSync(new URL('../../../../js/screen-district.js', import.meta.url), 'utf8')
  assert.match(sd, /targetCardKey: p\.cardKey/)
})

test('Creator Tags: no agent number out, progress for the owner only, admin hidden', () => {
  const works = fn('getCreatorWorks')
  const out = works.match(/const out: any = \{[^\n]*/)[0]
  assert.doesNotMatch(out, /agentNo|agent_no|uploaded_by|storage_path/)
  assert.match(works, /if \(isSelf\) out\.own = /)
  assert.match(works, /if \(creatorHidden\(target\)\) return fail\('not_found'\)/)
  assert.match(works, /blocks\.blockedMe \|\| blocks\.blockedByMe/)
  const get = fn('getAgentCard')
  assert.match(get, /creator: publicCreator\(creatorN\)/)
  assert.match(get, /isSelf \? creatorAccess\(supabase, target\) : Promise\.resolve\(\{\}\)/)
  // ownCreator (progress + nudge) only inside the owner's `own` block.
  const ownBlock = get.slice(get.indexOf('card.own = {'))
  assert.match(ownBlock, /creator: ownCreator\(creatorN, access\)/)
  assert.equal((get.match(/ownCreator\(/g) || []).length, 1)
})

test('ARMY Connector: the agent sees card keys and codenames, never agent numbers; review is admin-only', () => {
  const refs = read('./referrals.ts')
  const body = (name) => refs.slice(refs.indexOf(`export async function ${name}(`), refs.indexOf('\nexport async function ', refs.indexOf(`export async function ${name}(`) + 1))
  const mine = body('getMyReferrals')
  assert.match(mine, /return \{ cardKey: p\.card_key, codename: [^}]*\}/)
  assert.doesNotMatch(mine.slice(mine.indexOf('.map((r) => {')), /invitee:|agentNo:|agent_no:/)
  for (const ret of [...body('getMyTags').matchAll(/return \{[^\n]*/g), ...body('setCardTags').matchAll(/return \{[^\n]*/g)].map((m) => m[0])) {
    assert.doesNotMatch(ret, /agentNo|agent_no|invitee|inviter/, ret)
  }
  const index = read('../index.ts')
  for (const name of ['adminReferrals', 'adminReferralDecide']) assert.match(index, new RegExp(`${name}[^\\n]*auth: 'admin'`))
  for (const name of ['getMyReferrals', 'getMyTags', 'setCardTags']) assert.match(index, new RegExp(`${name}[^\\n]*auth: 'agent'`))
  // Rankings pins are [code, stars] only.
  assert.match(read('./leaderboard.ts'), /pins: pinsFor\(row\.agent_no\)/)
  // The share export never draws the owner's serial line.
  const share = read('../../../../js/card-share.js')
  assert.match(share, /self: false,\s*serial: ''/)
  assert.match(share, /\.ac-serial'\)\?\.remove\(\)/)
})
