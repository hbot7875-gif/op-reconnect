// Community Tags, Phase 1: one tag system for Creator Tags (Badge Maker,
// Playlist Maker) and ARMY Connector, plus referral codes. Pure rules shared
// by the server, the browser and Node tests.
//
// Owner decisions (2026-12-13):
//   • ARMY Connector: a referral counts once the new agent restores Home
//     Base, nothing else. Stars at 1 / 5 / 10 / 25 / 50 qualified referrals.
//     Suspicious referrals are flagged for admin review and don't count.
//   • Agents choose which tags show: up to 4 on the Agent Card ("+N" for
//     the rest), the first 2 as icons in Rankings. Default: highest stars.
//   • No XP or currency; 3★ / 5★ open the Purple / Golden Connection themes.
//
// Phase 2 — HT Guide (owner, 2026-12-13): an assist counts when a Guide gave
// meaningful help with Home Base (a Backup Pass finished or banked for the
// agent, streams in their Home Base ReConnect team, or the reply they marked
// as the Helpful answer on their Bulletin question) and the agent restored
// Home Base within 14 days after. Any agent still on Home Base can be
// helped, whatever their account age. One assist per agent per Guide, ever.
// Guides earn with 5+ restored districts and a 30-day-old account (help
// before launch counts for Guides who are eligible now). Stars 1/3/7/15/30.
// "Happy to help" is an optional switch; earning needs no sign-up.

import { STAR_THRESHOLDS, starsFor, nextStar, creatorHidden } from './creator-tags-rules.js'

/** Every tag the system knows, in display order for ties. Phase 1 earns the
 *  first three; the others are reserved so card_tags never needs migrating. */
export const ALL_TAGS = Object.freeze(['badge', 'playlist', 'connector', 'ambassador', 'guide', 'partner'])
export const LIVE_TAGS = Object.freeze(['badge', 'playlist', 'connector', 'ambassador', 'guide'])
export const CARD_TAGS_MAX = 4
export const RANK_PINS_MAX = 2

export const TAG_LABEL = Object.freeze({ badge: 'Badge Maker', playlist: 'Playlist Maker', connector: 'ARMY Connector', ambassador: 'HT Ambassador', guide: 'HT Guide', partner: 'HT Partner' })
export const TAG_SHORT = Object.freeze({ badge: 'Badge', playlist: 'Playlist', connector: 'Connector', ambassador: 'Ambassador', guide: 'Guide', partner: 'Partner' })
export const TAG_UNIT = Object.freeze({ badge: ['photo', 'photos'], playlist: ['playlist', 'playlists'], connector: ['ARMY connected', 'ARMYs connected'], guide: ['agent helped', 'agents helped'], ambassador: ['approved post', 'approved posts'] })
/** Rankings pin codes (short on the wire; the board goes to everyone). */
export const PIN_CODE = Object.freeze({ badge: 'b', playlist: 'p', connector: 'c', ambassador: 'a', guide: 'g', partner: 'f' })

export function tagUnitText(kind, n) {
  const [one, many] = TAG_UNIT[kind] || ['', '']
  return `${n} ${n === 1 ? one : many}`
}

/** Earned tags from a rc_community_tags row: { kind: { stars, count, gold } }.
 *  `guideOn`: is "I'm happy to help" on? The HT Guide tag shows to others only
 *  then, so every public surface passes the agent's CURRENT switch. Leaving it
 *  out hides the tag (a surface that forgets can't leak it); the counts, stars
 *  and XP in the database are untouched either way. */
export function tagsFromRow(row, agentNo = '', { guideOn = false } = {}) {
  if (!row || creatorHidden(agentNo || row.agent_no)) return {}
  const counts = { badge: row.badge_n, playlist: row.playlist_n, connector: row.connector_q, guide: guideOn ? row.guide_n : 0, ambassador: row.ambassador_n }
  const out = {}
  for (const kind of LIVE_TAGS) {
    const n = Math.max(0, Math.floor(Number(counts[kind]) || 0))
    const stars = starsFor(kind, n)
    if (stars) out[kind] = { stars, count: n, gold: stars >= 5 }
  }
  return out
}

/** A card_tags value from the client: known tags, each once, at most 4. */
export function cleanCardTags(v) {
  if (v == null) return null
  if (!Array.isArray(v)) return null
  const out = []
  for (const t of v) { const k = String(t || ''); if (ALL_TAGS.includes(k) && !out.includes(k)) out.push(k) }
  return out.slice(0, CARD_TAGS_MAX)
}

/** The tags to show, in order: the agent's choice (only tags they still
 *  hold), or — with no choice saved — the highest stars first. */
export function chosenTags(tags = {}, cardTags = null, max = CARD_TAGS_MAX) {
  const earned = ALL_TAGS.filter((k) => tags[k]?.stars > 0)
  if (Array.isArray(cardTags)) return cardTags.filter((k) => earned.includes(k)).slice(0, max)
  return [...earned].sort((a, b) => (tags[b].stars - tags[a].stars) || (ALL_TAGS.indexOf(a) - ALL_TAGS.indexOf(b))).slice(0, max)
}

/** Rankings: the first two shown tags as [code, stars] pairs, or null. */
export function rankingPins(tags = {}, cardTags = null) {
  const pins = chosenTags(tags, cardTags, RANK_PINS_MAX).map((k) => [PIN_CODE[k], tags[k].stars])
  return pins.length ? pins : null
}

/** Owner-only ARMY Connector numbers + progress. */
export function ownConnector(row) {
  const q = Math.max(0, Number(row?.connector_q) || 0)
  const p = Math.max(0, Number(row?.connector_p) || 0)
  const f = Math.max(0, Number(row?.connector_f) || 0)
  return { qualified: q, pending: p, review: f, total: q + p + f, stars: starsFor('connector', q), next: nextStar('connector', q) }
}

/* ── HT Guide ──────────────────────────────────────────────────────── */

export const GUIDE_MIN_RESTORED = 5
export const GUIDE_MIN_DAYS = 30
export const GUIDE_WINDOW_DAYS = 14
export const GUIDE_KINDS = Object.freeze({ backup: 'Backup Pass', reconnect: 'ReConnect team', bulletin: 'Helpful answer' })

/** Can this agent earn Guide assists now? */
export function guideEligibility({ restored = 0, createdAt = null, now = Date.now() } = {}) {
  const days = createdAt ? Math.floor((now - Date.parse(createdAt)) / 86_400_000) : 0
  const r = Math.max(0, Number(restored) || 0)
  return { ok: r >= GUIDE_MIN_RESTORED && days >= GUIDE_MIN_DAYS, restored: r, needRestored: GUIDE_MIN_RESTORED, days: Math.max(0, days), needDays: GUIDE_MIN_DAYS }
}

/** Owner-only Guide numbers + progress. */
export function ownGuide(row) {
  const n = Math.max(0, Number(row?.guide_n) || 0)
  return { assists: n, stars: starsFor('guide', n), next: nextStar('guide', n) }
}

/** Owner-only Ambassador numbers + progress (approved posts). */
export function ownAmbassador(row) {
  const n = Math.max(0, Number(row?.ambassador_n) || 0)
  return { approved: n, stars: starsFor('ambassador', n), next: nextStar('ambassador', n) }
}

/* ── Referral codes ─────────────────────────────────────────────────── */

// The LOVE IS BLIND? alphabet (no 0/O/1/I), one letter longer so the two
// kinds of code never collide: 6 = event invite, 7 = personal referral.
export const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const REF_RE = /^[A-HJ-NP-Z2-9]{7}$/
export const LIB_CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/
export const REF_SITE = 'https://hopetrackers.org'

export function newRefCode(random = Math.random) {
  let s = ''
  for (let i = 0; i < 7; i++) s += REF_ALPHABET[Math.floor(random() * REF_ALPHABET.length)]
  return s
}
const norm = (v) => String(v || '').trim().toUpperCase().replace(/[\s-]/g, '')
export const cleanRefCode = (v) => (REF_RE.test(norm(v)) ? norm(v) : null)
/** Any code the sign-up form accepts: a personal referral or an event invite. */
export const cleanAnyCode = (v) => (REF_RE.test(norm(v)) || LIB_CODE_RE.test(norm(v)) ? norm(v) : null)
export const refLink = (code) => (cleanRefCode(code) ? `${REF_SITE}/j/${cleanRefCode(code)}` : REF_SITE)

/** What the inviter sees for one of their referrals. */
export function referralState(status) {
  if (status === 'qualified') return 'qualified'
  if (status === 'flagged') return 'review'
  if (status === 'rejected') return 'rejected'
  return 'home_base'
}

export const CONNECTOR_THEMES = Object.freeze({ 3: 'connection-purple', 5: 'connection-gold' })
export { STAR_THRESHOLDS }
