import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  normalizeBio, bioProblem, cardSerial, skinUnlocked, isSkin, cardLiveFor, cardLiveChanged,
  liveStreak, publicCardView, cleanCardKey, BIO_MAX, inviteAvailability, ANY_DISTRICT, SKINS, ERAS, skinChoices,
} from './agent-card-rules.js'

const KEY = '3f2a9c1e-5b7d-4e2a-9c1e-5b7d4e2a9c1e'

test('bio: normalised, invisible characters and newlines removed', () => {
  assert.equal(normalizeBio('  hi​  there\n\nARMY  '), 'hi there ARMY')
  assert.equal(normalizeBio('   '), null)
  assert.equal(normalizeBio(null), null)
})

test('bio: ordinary fan bios pass', () => {
  for (const ok of ['Streaming Butter on repeat 💜', 'Jimin biased, night shift streamer', 'Grapes and Dickens fan', 'Nazira from Delhi', 'OT7 forever ⟭⟬'])
    assert.equal(bioProblem(normalizeBio(ok)), null, ok)
})

test('bio: length counts characters, not bytes', () => {
  assert.equal(bioProblem('💜'.repeat(BIO_MAX)), null)
  assert.equal(bioProblem('a'.repeat(BIO_MAX + 1)), 'too_long')
})

test('bio: links, contacts and handles refused', () => {
  assert.equal(bioProblem('see https://x.y'), 'no_links')
  assert.equal(bioProblem('my shop at army.com'), 'no_links')
  assert.equal(bioProblem('join discord.gg/abc'), 'no_links')
  assert.equal(bioProblem('mail me a@b.co'), 'no_contact')
  assert.equal(bioProblem('call 98765 43210'), 'no_contact')
  assert.equal(bioProblem('follow @bts.bighit'), 'no_handles')
})

test('bio: blocked words, including spaced and leetspeak spellings', () => {
  assert.equal(bioProblem('f u c k'), 'not_allowed')
  assert.equal(bioProblem('you b1tch'), 'not_allowed')
  assert.equal(bioProblem('시발'), 'not_allowed')
  assert.equal(bioProblem('nazi'), 'not_allowed')
})

test('serial: stable, short, made from the card key only', () => {
  const s = cardSerial(KEY)
  assert.match(s, /^HT·[0-9A-HJKMNP-TV-Z]{4}$/)
  assert.equal(cardSerial(KEY), s)
  assert.equal(cardSerial('nope'), null)
})

test('skins: unlock rules', () => {
  assert.ok(isSkin('bora') && !isSkin('neon'))
  assert.ok(skinUnlocked('holo'))
  assert.ok(!skinUnlocked('gold') && skinUnlocked('gold', { championPro: true }))
  assert.ok(!skinUnlocked('restored', { restored: 19 }) && skinUnlocked('restored', { restored: 20 }))
  assert.ok(!skinUnlocked('neon', { championPro: true, restored: 99 }))
})

test('era themes: 29, newest first, one every 3 restored, Dark & Wild last at 87', () => {
  assert.equal(ERAS.length, 29)
  assert.equal(ERAS[0].id, 'era-arirang')
  assert.equal(ERAS[0].unlock.count, 3)
  assert.equal(ERAS.at(-1).id, 'era-dw')
  assert.equal(ERAS.at(-1).unlock.count, 87)
  ERAS.forEach((e, i) => {
    assert.equal(e.unlock.count, (i + 1) * 3)
    if (i) assert.ok(e.year <= ERAS[i - 1].year, `${e.id} is not newer than ${ERAS[i - 1].id}`)
  })
  assert.ok(isSkin('era-golden') && !isSkin('era-nope') && !isSkin('golden'))
  assert.ok(!skinUnlocked('era-arirang', { restored: 2 }) && skinUnlocked('era-arirang', { restored: 3 }))
  assert.ok(!skinUnlocked('era-dw', { restored: 86, championPro: true }) && skinUnlocked('era-dw', { restored: 87 }))
})

test('era themes: the existing six styles and their rules are unchanged', () => {
  // + the two ARMY Connector themes (community-tags-rules.test.mjs).
  assert.deepEqual(SKINS.map((s) => s.id), ['holo', 'bora', 'city', 'diary', 'gold', 'restored', 'connection-purple', 'connection-gold'])
  const c = skinChoices({ restored: 16 })
  assert.deepEqual(c.slice(0, 6).map((s) => [s.id, s.group, s.open]), [['holo', 'style', true], ['bora', 'style', true], ['city', 'style', true], ['diary', 'style', true], ['gold', 'style', false], ['restored', 'style', false]])
  assert.equal(c.filter((s) => s.group === 'era' && s.open).length, 5)
  assert.equal(c.length, 37)
})

test('era themes: the card_skin check accepts exactly the known ids', () => {
  // The latest migration that rewrites the check (Community Tags, Phase 1).
  const sql = readFileSync(new URL('../../../migrations/20261218120000_rc_community_tags.sql', import.meta.url), 'utf8')
  const check = sql.slice(sql.indexOf('rc_players_card_skin_check check'))
  const ids = [...check.slice(0, check.indexOf('));')).matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1])
  assert.deepEqual(new Set(ids), new Set([...SKINS, ...ERAS].map((s) => s.id)))
})

test('era themes: every id has CSS, and the stylesheet ships no images or fonts', () => {
  const css = readFileSync(new URL('../../../../css/agent-card-eras.css', import.meta.url), 'utf8')
  for (const e of ERAS) assert.ok(css.includes(`.ac-skin-${e.id} {`), `missing CSS for ${e.id}`)
  const bare = css.replace(/url\("data:image\/svg\+xml,[^"]*"\)/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
  assert.ok(!/url\(/.test(bare), 'only inline SVG urls allowed')
  assert.ok(!/@font-face|@import|@keyframes|animation\s*:|transition\s*:/.test(bare))
})

test('card_live: writes only on change or after 20 hours', () => {
  const now = Date.parse('2026-12-07T10:00:00Z')
  const a = cardLiveFor(12, 'd1', 41.6, new Date(now).toISOString())
  assert.deepEqual({ s: a.s, d: a.d, p: a.p }, { s: 12, d: 'd1', p: 42 })
  assert.equal(cardLiveChanged(null, a, now), true)
  assert.equal(cardLiveChanged(a, { ...a }, now + 3600_000), false)
  assert.equal(cardLiveChanged(a, { ...a, p: 43 }, now), true)
  assert.equal(cardLiveChanged(a, { ...a, d: null, p: null }, now), true)
  assert.equal(cardLiveChanged(a, { ...a }, now + 20 * 3600_000), true)
  assert.equal(cardLiveFor(3, null, 50, 'x').p, null)
})

test('card_live: stale streak shows as unknown', () => {
  const now = Date.parse('2026-12-07T10:00:00Z')
  assert.equal(liveStreak({ s: 9, at: '2026-12-06T12:00:00Z' }, now), 9)
  assert.equal(liveStreak({ s: 9, at: '2026-12-04T12:00:00Z' }, now), null)
  assert.equal(liveStreak(null, now), null)
})

test('card keys: only UUIDs accepted', () => {
  assert.equal(cleanCardKey(KEY.toUpperCase()), KEY)
  assert.equal(cleanCardKey('AGENT123'), null)
  assert.equal(cleanCardKey("x' or 1=1"), null)
})

const PLAYER = {
  agent_no: 'AGENT4242', codename: 'Moonchild', card_key: KEY, card_bio: 'Night streamer',
  card_skin: 'bora', card_show_district: true, mode: 'medium', avatar_crop: { x: 0, y: 0, z: 1 },
  email: 'x@y.z', xp: 999, charge_cells: 7,
  card_live: { s: 5, d: 'd9', p: 64, at: new Date().toISOString() },
}
const BOARD = { xp: 999, level: 14, districtsOwned: 6, social: { ig: 'moon' }, equippedBadgeArtwork: { artworkUrl: 'https://a/b.webp' } }

test('public card never carries the agent number or private fields', () => {
  const card = publicCardView({ player: PLAYER, board: BOARD, place: 31, levelName: 'Lightkeeper', district: { id: 'd9', name: 'Bell Tower', wardName: 'North' } })
  const wire = JSON.stringify(card)
  assert.ok(!wire.includes('AGENT4242'))
  assert.ok(!wire.includes('x@y.z'))
  for (const k of ['agentNo', 'agent_no', 'xp', 'email', 'charge_cells', 'chargeCells', 'inventory'])
    assert.ok(!(k in card), k)
  assert.equal(card.cardKey, KEY)
  assert.equal(card.rank, 31)
  assert.equal(card.streak, 5)
  assert.deepEqual(card.district, { name: 'Bell Tower', ward: 'North', pct: 64 })
})

test('public card: hidden bio, district privacy, unknown skin', () => {
  const card = publicCardView({ player: { ...PLAYER, card_bio_hidden_at: '2026-12-06T00:00:00Z', card_show_district: false, card_skin: 'neon' }, board: BOARD, district: { id: 'd9', name: 'Bell Tower' } })
  assert.equal(card.bio, null)
  assert.equal(card.district, null)
  assert.equal(card.between, null)
  assert.equal(card.skin, 'holo')
})

test('public card: district % only when card_live matches the district', () => {
  const card = publicCardView({ player: PLAYER, board: BOARD, district: { id: 'other', name: 'Harbour' } })
  assert.equal(card.district.pct, null)
  const free = publicCardView({ player: PLAYER, board: BOARD, district: null })
  assert.equal(free.between, true)
})

test('public card: relation lists only real report reasons', () => {
  const v = publicCardView({ player: PLAYER, relation: { reportedReasons: ['bio', 'nope', 'name'] } })
  assert.deepEqual(v.relation.reportedReasons, ['bio', 'name'])
  assert.deepEqual(publicCardView({ player: PLAYER }).relation.reportedReasons, [])
})

test('invite availability: from known district status only', () => {
  const quest = { districtId: 'd1', goal: { variant: 'connect', config: { crossDistrictEligible: ['d2'] } } }
  assert.equal(inviteAvailability(null, {}), null, 'no quest of your own: no invite button')
  assert.equal(inviteAvailability({ districtId: 'd1', goal: { variant: 'sotd' } }, {}), null, 'solo quests invite nobody')
  assert.equal(inviteAvailability(quest, { districtId: null }).state, 'starts')
  assert.equal(inviteAvailability(quest, { districtId: 'd1' }).state, 'ready')
  assert.equal(inviteAvailability(quest, { districtId: 'd2' }).state, 'ready', 'cross-district helpers allowed')
  assert.equal(inviteAvailability(quest, { districtId: 'd9' }).state, 'busy')
  assert.equal(inviteAvailability(quest, { districtId: 'd9', showsDistrict: false }).state, 'ready', 'a hidden district is never hinted at')
  const open = { districtId: 'd1', goal: { variant: 'invite', config: { crossDistrictEligible: [ANY_DISTRICT] } } }
  assert.equal(inviteAvailability(open, { districtId: 'd9' }).state, 'ready')
  assert.equal(inviteAvailability(quest, {}).districtId, 'd1')
})

test('era themes: each theme ground outranks the default card background', () => {
  // Vite links the era CSS before reconnect.css (shared chunk), so a bare
  // .ac-skin-era-x rule ties with .ac-card and loses: the card stayed purple.
  const css = readFileSync(new URL('../../../../css/agent-card-eras.css', import.meta.url), 'utf8')
  for (const e of ERAS) {
    assert.ok(css.includes(`:is(.ac-card, .ep-sw).${'ac-skin-' + e.id} {`), `${e.id} ground rule is qualified`)
    assert.ok(!new RegExp(`^\.ac-skin-${e.id} \{`, 'm').test(css), `${e.id} has no bare ground rule`)
  }
})
