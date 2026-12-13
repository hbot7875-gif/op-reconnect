// Pure rules for the Agent Card, shared by the Edge Function, the game
// client and the tests. No database, no DOM.
//
// Privacy rule for everything here: a card that another agent sees carries
// the card key (an opaque UUID) and a short card number made from it, never
// the agent number, email, inventory, XP wallet or presence.

export const BIO_MAX = 80
export const REPORT_HIDE_AT = 3
export const REPORTS_PER_DAY = 10
export const BLOCKS_MAX = 200
export const CARD_KEY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const REPORT_REASONS = ['bio', 'name', 'photo', 'harassment', 'other']
/** A streak older than this many hours says nothing reliable: shown as —. */
export const LIVE_FRESH_HOURS = 48

/** Card styles, all CSS from existing HT motifs. `unlock` is checked on save. */
export const SKINS = [
  { id: 'holo', name: 'Holo' },
  { id: 'bora', name: 'Borahae' },
  { id: 'city', name: 'City Night' },
  { id: 'diary', name: 'Diary' },
  { id: 'gold', name: 'Gold Foil', unlock: { kind: 'championPro' }, hint: 'Champion Pro' },
  { id: 'restored', name: 'Restorer', unlock: { kind: 'restored', count: 20 }, hint: '20 districts' },
  // ARMY Connector exclusives (community-tags-rules.js): not sold, not
  // unlocked any other way.
  { id: 'connection-purple', name: 'Purple Connection', unlock: { kind: 'connector', stars: 3 }, hint: 'ARMY Connector ★★★' },
  { id: 'connection-gold', name: 'Golden Connection', unlock: { kind: 'connector', stars: 5 }, hint: 'ARMY Connector ★★★★★' },
]

/** BTS era themes, newest release first, Dark & Wild last. Theme n opens at
 *  3n restored districts (ARIRANG 3 … DARK & WILD 87), from the same
 *  restored count Restorer uses. Cosmetic only: CSS in agent-card-eras.css. */
export const ERA_EVERY = 3
export const ERAS = [
  ['arirang', 'ARIRANG', 'BTS', 2026],
  ['echo', 'Echo', 'Jin', 2025],
  ['happy', 'Happy', 'Jin', 2024],
  ['muse', 'MUSE', 'Jimin', 2024],
  ['rpwp', 'Right Place, Wrong Person', 'RM', 2024],
  ['hots', 'HOPE ON THE STREET VOL.1', 'j-hope', 2024],
  ['golden', 'GOLDEN', 'Jung Kook', 2023],
  ['layover', 'Layover', 'V', 2023],
  ['dday', 'D-DAY', 'Agust D', 2023],
  ['face', 'FACE', 'Jimin', 2023],
  ['indigo', 'Indigo', 'RM', 2022],
  ['jitb', 'Jack In The Box', 'j-hope', 2022],
  ['proof', 'Proof', 'BTS', 2022],
  ['be', 'BE', 'BTS', 2020],
  ['d2', 'D-2', 'Agust D', 2020],
  ['mots7', 'MAP OF THE SOUL : 7', 'BTS', 2020],
  ['persona', 'MAP OF THE SOUL : PERSONA', 'BTS', 2019],
  ['mono', 'mono.', 'RM', 2018],
  ['answer', 'LOVE YOURSELF 結 Answer', 'BTS', 2018],
  ['tear', 'LOVE YOURSELF 轉 Tear', 'BTS', 2018],
  ['hopeworld', 'Hope World', 'j-hope', 2018],
  ['her', 'LOVE YOURSELF 承 Her', 'BTS', 2017],
  ['ynwa', 'YOU NEVER WALK ALONE', 'BTS', 2017],
  ['wings', 'WINGS', 'BTS', 2016],
  ['agustd', 'Agust D', 'Agust D', 2016],
  ['yf', 'HYYH Young Forever', 'BTS', 2016],
  ['hyyh2', 'HYYH Pt.2', 'BTS', 2015],
  ['hyyh1', 'HYYH Pt.1', 'BTS', 2015],
  ['dw', 'DARK & WILD', 'BTS', 2014],
].map(([era, name, artist, year], i) => {
  const count = (i + 1) * ERA_EVERY
  return { id: `era-${era}`, era, name, artist, year, group: 'era', unlock: { kind: 'restored', count }, hint: `${count} restored` }
})

const ALL_SKINS = [...SKINS, ...ERAS]
const SKIN_IDS = new Set(ALL_SKINS.map((s) => s.id))
export const CHAMPION_PRO_PREFIX = 'achievement_card_champion_pro'

export function isSkin(id) { return SKIN_IDS.has(String(id || '')) }

/** Whether a style or era theme is open to an agent with these achievements. */
export function skinUnlocked(id, { championPro = false, restored = 0, connectorStars = 0 } = {}) {
  const skin = ALL_SKINS.find((s) => s.id === id)
  if (!skin) return false
  if (!skin.unlock) return true
  if (skin.unlock.kind === 'championPro') return !!championPro
  if (skin.unlock.kind === 'restored') return Number(restored) >= skin.unlock.count
  if (skin.unlock.kind === 'connector') return Number(connectorStars) >= skin.unlock.stars
  return false
}

/** The picker's list: styles first, then every era theme, each with `open`. */
export function skinChoices(unlocks = {}) {
  return ALL_SKINS.map((s) => ({ id: s.id, name: s.name, hint: s.hint || null, group: s.group || 'style', artist: s.artist || null, year: s.year || null, open: skinUnlocked(s.id, unlocks) }))
}

// Zero-width, bidi and other invisible format characters, and controls.
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f­؜ᅟᅠ឴឵᠎​-‏‪-‮⁠-⁯ㅤ﻿ﾠ]/g

/** Trims, removes invisible characters and folds every run of whitespace
 *  (newlines included) into one space. Empty → null. */
export function normalizeBio(raw) {
  const s = String(raw ?? '').replace(/\s+/g, ' ').replace(INVISIBLE, '').replace(/ {2,}/g, ' ').trim()
  return s ? s : null
}

const codePoints = (s) => Array.from(s).length

// Links and contact details. Usernames already show through social
// identity, so a bio never needs to carry one, and none of these can be
// used to move someone off the app.
const LINK = /(https?:\/\/|www\.|\b[a-z0-9-]{2,}\.(com|net|org|io|me|gg|ly|co|app|link|xyz|site|info|tv|to|kr|in|uk|us|be|bio|page)\b|\bt\.me\b|\bbit\.ly\b|discord\.gg)/i
const EMAIL = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i
const HANDLE = /(^|[^\w])@[a-z0-9._]{2,}/i
const DIGITS = /(\d[\s().+-]*){7,}/

// A short, deliberately conservative list (slurs and sexual terms in the
// languages the community uses most). Matching is on letters only, so
// spacing or punctuation tricks don't get round it. Admin review handles
// everything a list can't.
// Matched anywhere in the letters (so "f u c k" and "fuuuck"-free spellings
// still fold to a hit)…
const BLOCKED_ANYWHERE = [
  'nigger', 'nigga', 'faggot', 'retard', 'tranny', 'whore', 'porn', 'nudes', 'onlyfans', 'killyourself',
  'fuck', 'cunt', 'sexting', 'chutiya', 'madarchod', 'bhenchod', 'byeongsin', 'gaesaekki',
  '시발', '씨발', '병신', '개새끼',
]
// …and only as a whole word, where the letters also occur inside innocent
// words ("grapes", "Dickens", "Nazira").
const BLOCKED_WORDS = ['chink', 'slut', 'nude', 'rape', 'kys', 'hitler', 'nazi', 'bitch', 'dick', 'pussy', 'randi', 'bsdk', 'gandu', 'shibal', 'ssibal']
const folded = (s) => s.toLowerCase().normalize('NFKC').replace(/[0@]/g, 'o').replace(/[1!|]/g, 'i').replace(/3/g, 'e').replace(/[4]/g, 'a').replace(/[5$]/g, 's').replace(/7/g, 't')
const lettersOnly = (s) => folded(s).replace(/[^\p{L}]/gu, '')

/** Why a (normalized) bio can't be saved, or null when it can. */
export function bioProblem(bio) {
  if (bio == null) return null
  if (codePoints(bio) > BIO_MAX) return 'too_long'
  if (LINK.test(bio)) return 'no_links'
  if (EMAIL.test(bio) || DIGITS.test(bio)) return 'no_contact'
  if (HANDLE.test(bio)) return 'no_handles'
  const letters = lettersOnly(bio)
  const words = folded(bio).split(/[^\p{L}]+/u).filter(Boolean)
  if (BLOCKED_ANYWHERE.some((w) => letters.includes(w))) return 'not_allowed'
  if (BLOCKED_WORDS.some((w) => words.includes(w))) return 'not_allowed'
  return null
}

export const BIO_PROBLEM_TEXT = {
  too_long: `Keep it to ${BIO_MAX} characters.`,
  no_links: 'Bios can’t include links.',
  no_contact: 'Bios can’t include emails or phone numbers.',
  no_handles: 'Your Instagram/X already shows on your card, so leave @usernames out.',
  not_allowed: 'That bio includes words that aren’t allowed here.',
  locked: 'Your bio is paused by the HT team for now.',
}

// Crockford base32 without I, L, O, U: reads clearly and never spells much.
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** The short public card number shown on a card ("HT·7Q4K"), made from
 *  the first 20 bits of the card key. Display only, never used to look a
 *  card up, and it says nothing about the agent number. */
export function cardSerial(cardKey) {
  const hex = String(cardKey || '').replace(/-/g, '').slice(0, 5)
  if (!/^[0-9a-f]{5}$/i.test(hex)) return null
  let n = parseInt(hex, 16)
  let out = ''
  for (let i = 0; i < 4; i++) { out = B32[n & 31] + out; n >>= 5 }
  return `HT·${out}`
}

/** What the agent's own poll stores for other agents' cards. */
export function cardLiveFor(streakCurrent, districtId, pct, nowIso) {
  return {
    s: Math.max(0, Math.floor(Number(streakCurrent) || 0)),
    d: districtId || null,
    p: districtId && Number.isFinite(Number(pct)) ? Math.max(0, Math.min(100, Math.round(Number(pct)))) : null,
    at: nowIso,
  }
}

/** Write only when something a card shows changed, or once a day so the
 *  freshness stamp stays meaningful. */
export function cardLiveChanged(prev, next, now = Date.now()) {
  if (!prev || typeof prev !== 'object') return true
  if (prev.s !== next.s || (prev.d || null) !== (next.d || null) || (prev.p ?? null) !== (next.p ?? null)) return true
  const at = Date.parse(prev.at || '')
  return !Number.isFinite(at) || now - at >= 20 * 3600_000
}

/** The streak a card may show from stored card_live, or null when stale. */
export function liveStreak(live, now = Date.now()) {
  const at = Date.parse(live?.at || '')
  if (!Number.isFinite(at) || now - at > LIVE_FRESH_HOURS * 3600_000) return null
  return Math.max(0, Math.floor(Number(live.s) || 0))
}

/** The card another agent sees. Inputs are server-side rows; the output is
 *  the whole wire shape, so nothing private can slip in by accident.
 *
 *  player: rc_players row (card_* columns, avatar_crop, mode, codename)
 *  board:  the agent's cached Rankings row ({ xp, level, districtsOwned,
 *          equippedBadgeArtwork, social }) and its 1-based place
 *  district: { id, name, wardName } of the agent's active attempt or null */
export function publicCardView({ player, board = null, place = null, levelName = '', district = null, favBadge = null, relation = {}, invite = null, creator = null, tags = null, shown = null, now = Date.now() }) {
  const showDistrict = player.card_show_district !== false
  const live = player.card_live || null
  const pct = district && live && live.d === district.id && Number.isFinite(Number(live.p)) ? Number(live.p) : null
  const bioHidden = !!player.card_bio_hidden_at
  return {
    cardKey: player.card_key,
    serial: cardSerial(player.card_key),
    codename: String(player.codename || 'Agent'),
    title: levelName || '',
    level: board?.level ?? null,
    rank: place,
    mode: player.mode || board?.mode || null,
    streak: liveStreak(live, now),
    restored: Number.isFinite(board?.districtsOwned) ? board.districtsOwned : null,
    social: board?.social || null,
    bio: bioHidden ? null : (player.card_bio || null),
    favBadge: favBadge ? { name: favBadge.name, rarity: favBadge.rarity, artworkUrl: favBadge.artworkUrl, artFrame: favBadge.artFrame || null } : null,
    skin: isSkin(player.card_skin) ? player.card_skin : 'holo',
    photo: board?.equippedBadgeArtwork?.artworkUrl
      ? { artworkUrl: board.equippedBadgeArtwork.artworkUrl, artFrame: board.equippedBadgeArtwork.artFrame || null, crop: player.avatar_crop || null }
      : null,
    district: showDistrict && district ? { name: district.name, ward: district.wardName || null, pct } : null,
    between: showDistrict ? !district : null,
    // Reasons this viewer already has open on this card (each can be sent once).
    relation: { blockedByMe: !!relation.blockedByMe, reportedReasons: (relation.reportedReasons || []).filter((r) => REPORT_REASONS.includes(r)),
      friend: ['none', 'sent', 'received', 'friends'].includes(relation.friend) ? relation.friend : 'none' },
    invite: invite || null,
    // Creator Tags earned ({ badge?, playlist? } of { stars, count, gold }), or null.
    creator: creator || null,
    // Community Tags (community-tags-rules.js): every earned tag with stars
    // and count, and the up-to-4 the owner chose to show, in order.
    tags: tags && Object.keys(tags).length ? tags : null,
    shown: Array.isArray(shown) ? shown : [],
  }
}

/** Card keys arrive from the client; anything else is refused unread. */
export function cleanCardKey(v) {
  const s = String(v ?? '').trim().toLowerCase()
  return CARD_KEY_RE.test(s) ? s : null
}

/** What Invite to Quest can say on a card, from what the card already
 *  knows: the viewer's active district and its frozen team-quest goal, and
 *  the other agent's active district. No eligibility queries; the real
 *  invite (reconnect-missions.ts) still checks everything on tap.
 *
 *  viewer: { districtId, goal } — goal is pd.goals.reconnect, or null
 *  target: { districtId, showsDistrict }
 *  Returns null (no invite section), or { state, districtId } where state is
 *    'ready'   restoring a district your quest takes (or district hidden:
 *              nothing to say, so the server decides)
 *    'starts'  between districts: accepting starts your district for them
 *    'busy'    restoring a district your quest can't take them from */
export const ANY_DISTRICT = '*'
export function inviteAvailability(viewer, target) {
  const goal = viewer?.goal
  if (!viewer?.districtId || !goal || (goal.variant !== 'connect' && goal.variant !== 'invite')) return null
  // Quest complete, or every seat on the caller's team taken: no invite.
  if (viewer.closed === true) return null
  const pool = [viewer.districtId, ...((goal.config && goal.config.crossDistrictEligible) || [])]
  // An agent who hides what they're restoring is never hinted at (not
  // "between districts", not "somewhere else"): the tap decides.
  if (target?.showsDistrict === false) return { state: 'ready', districtId: viewer.districtId }
  const theirs = target?.districtId || null
  if (!theirs) return { state: 'starts', districtId: viewer.districtId }
  if (pool.includes(ANY_DISTRICT) || pool.includes(theirs)) return { state: 'ready', districtId: viewer.districtId }
  return { state: 'busy', districtId: viewer.districtId }
}
