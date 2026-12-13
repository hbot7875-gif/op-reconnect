// Creator Tags on Agent Cards: Badge Maker and Playlist Maker, each with its
// own 1–5 stars. Pure rules shared by the server (agent-card.ts), the
// browser (js/agent-card.js) and Node tests.
//
// What counts (owner-approved 2026-12-13):
//   • Badge Maker: badge photos the agent uploaded that are still active, on
//     a badge that is live. Deactivated or deleted photos stop counting.
//   • Playlist Maker: the agent's active Playlist Vault playlists plus their
//     LIB Playlist Corner playlists, one per playlist link (the same playlist
//     in both places counts once). Hidden or broken Vault playlists don't.
//   • Having maker access alone shows nothing; the admin account shows no tags.
//   • No daily cap or waiting period; stars follow what is live now, so they
//     can go down if work is removed. No XP.

export const CREATOR_KINDS = Object.freeze(['badge', 'playlist'])

/** Count needed for each star, 1★ … 5★ (a badge photo takes more work than
 *  pasting a playlist, and every current badge maker already has 55+). */
export const STAR_THRESHOLDS = Object.freeze({
  badge: Object.freeze([1, 10, 50, 100, 250]),
  playlist: Object.freeze([1, 5, 10, 25, 50]),
  // ARMY Connector (community-tags-rules.js): qualified referrals.
  connector: Object.freeze([1, 5, 10, 25, 50]),
  // HT Guide (community-tags-rules.js): agents helped to Home Base. Lower
  // than Creator Tags: each one needs another agent to restore Home Base.
  guide: Object.freeze([1, 3, 7, 15, 30]),
  // HT Ambassador (ambassador-rules.js): approved promotional posts.
  ambassador: Object.freeze([1, 5, 15, 30, 50]),
})

// Community tag milestone XP (migration 20261220130000): each star of each
// community tag pays once. 68 XP for all five.
export const TAG_STAR_XP = Object.freeze([3, 5, 10, 20, 30])

export const CREATOR_LABEL = Object.freeze({ badge: 'Badge Maker', playlist: 'Playlist Maker' })
export const CREATOR_SHORT = Object.freeze({ badge: 'Badge', playlist: 'Playlist' })
export const CREATOR_UNIT = Object.freeze({ badge: ['photo', 'photos'], playlist: ['playlist', 'playlists'] })

/** The admin account makes a lot of the art and playlists itself; tags are
 *  for ARMY makers, so it never shows one. */
export const CREATOR_HIDDEN = Object.freeze(['AGENT000'])
export const creatorHidden = (agentNo) => CREATOR_HIDDEN.includes(String(agentNo || '').trim().toUpperCase())

/** Creations a tag sheet lists at a time ("+N more" loads the next lot). */
export const WORKS_LIMIT = 30
/** Furthest a sheet pages (the reads stop at 1000 rows). */
export const WORKS_MAX_OFFSET = 990

/** Offset of the next page, or null when this one is the last. */
export function nextOffset(offset, count) {
  const next = offset + WORKS_LIMIT
  return next < count && next <= WORKS_MAX_OFFSET ? next : null
}

/** A page offset from the client: a whole number of pages, never past the cap. */
export function worksOffset(v) {
  const n = Math.floor(Number(v) || 0)
  if (n <= 0) return 0
  return Math.min(WORKS_MAX_OFFSET, n - (n % WORKS_LIMIT))
}

const isKind = (k) => CREATOR_KINDS.includes(k)
export const isCreatorKind = isKind

export function unitText(kind, n) {
  const [one, many] = CREATOR_UNIT[kind] || ['creation', 'creations']
  return `${n} ${n === 1 ? one : many}`
}

/** 0–5 stars for a count. */
export function starsFor(kind, count) {
  const t = STAR_THRESHOLDS[kind]
  const n = Math.max(0, Math.floor(Number(count) || 0))
  if (!t) return 0
  let stars = 0
  for (const need of t) if (n >= need) stars += 1
  return stars
}

/** Progress for the card owner: the next star and how many more it needs
 *  (null at five stars). */
export function nextStar(kind, count) {
  const t = STAR_THRESHOLDS[kind]
  const n = Math.max(0, Math.floor(Number(count) || 0))
  const stars = starsFor(kind, n)
  if (!t || stars >= t.length) return null
  const need = t[stars]
  // Overall progress toward the next star's count (101 of 250 → 40%).
  return { stars: stars + 1, need, toGo: need - n, pct: Math.max(0, Math.min(100, Math.round((n / need) * 100))) }
}

/** The public tag: { stars, count, gold } once there is at least one star. */
export function creatorTag(kind, count) {
  const n = Math.max(0, Math.floor(Number(count) || 0))
  const stars = starsFor(kind, n)
  return stars ? { stars, count: n, gold: stars >= 5 } : null
}

/** Public `creator` field for a card: only the tags earned, or null. */
export function publicCreator(counts = {}) {
  const out = {}
  for (const kind of CREATOR_KINDS) {
    const tag = creatorTag(kind, counts[kind])
    if (tag) out[kind] = tag
  }
  return Object.keys(out).length ? out : null
}

/** Owner-only progress + the private nudge: for each kind the agent has made
 *  something in or has maker access for, { count, stars, next, canMake }. */
export function ownCreator(counts = {}, access = {}) {
  const out = {}
  for (const kind of CREATOR_KINDS) {
    const count = Math.max(0, Math.floor(Number(counts[kind]) || 0))
    const canMake = access[kind] === true
    if (!count && !canMake) continue
    out[kind] = { count, stars: starsFor(kind, count), next: nextStar(kind, count), canMake }
  }
  return Object.keys(out).length ? out : null
}

/** One key per playlist, whichever list it came from, so the same playlist
 *  added to the Vault and the LIB Corner counts once. Spotify: the playlist
 *  id. Apple Music: its pl.… id, else the link without query/fragment. */
export function playlistKey(platformOrId, url = '') {
  const raw = String(url || '')
  if (!raw) {
    const id = String(platformOrId || '').trim()
    return /^[A-Za-z0-9]{10,}$/.test(id) ? `spotify:${id}` : null
  }
  const sp = /open\.spotify\.com\/(?:intl-[a-z]{2}\/)?playlist\/([A-Za-z0-9]{10,})|^spotify:playlist:([A-Za-z0-9]{10,})/i.exec(raw.trim())
  if (sp) return `spotify:${sp[1] || sp[2]}`
  const apple = /\/(pl\.[A-Za-z0-9-]+)/.exec(raw)
  if (apple) return `apple:${apple[1].toLowerCase()}`
  const plain = raw.trim().replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase()
  return plain ? `link:${plain}` : null
}

/** Distinct playlists from Vault rows ({ playlist_id }) + LIB rows ({ url }). */
export function playlistCount(vaultRows = [], libRows = []) {
  const keys = new Set()
  for (const r of vaultRows) { const k = playlistKey(r?.playlist_id); if (k) keys.add(k) }
  for (const r of libRows) { const k = playlistKey(r?.platform, r?.url); if (k) keys.add(k) }
  return keys.size
}

/** The playlist sheet's list: Vault and LIB rows merged, one per playlist
 *  (the Vault entry wins, it has a district), newest first. */
export function mergePlaylists(vaultRows = [], libRows = [], { limit = WORKS_LIMIT, offset = 0 } = {}) {
  const seen = new Map()
  for (const r of vaultRows) {
    const k = playlistKey(r?.playlist_id)
    if (!k || seen.has(k)) continue
    seen.set(k, { vaultId: r.playlist_id, name: String(r.name || 'Playlist').slice(0, 80), url: r.url || `https://open.spotify.com/playlist/${r.playlist_id}`, platform: 'spotify', district: r.district || null, saves: Number(r.saves) || 0, at: r.created_at || null })
  }
  for (const r of libRows) {
    const k = playlistKey(r?.platform, r?.url)
    if (!k || seen.has(k)) continue
    seen.set(k, { name: String(r.title || 'Playlist').slice(0, 80), url: r.url, platform: r.platform === 'apple' ? 'apple' : 'spotify', district: null, event: 'IS LOVE BLIND?', saves: 0, at: r.created_at || null })
  }
  const t = (x) => Date.parse(x.at) || 0
  return [...seen.values()].sort((a, b) => t(b) - t(a)).slice(offset, offset + limit)
}

/** Which one-time Creator Tags pop-up an agent gets, from ownCreator():
 *  'contributor' (at least one star in any tag), 'starter' (maker access,
 *  nothing live yet), or null (not a maker, or the admin: own is null). */
export function announceKind(own) {
  if (!own) return null
  const kinds = CREATOR_KINDS.filter((k) => own[k])
  if (kinds.some((k) => own[k].stars > 0)) return 'contributor'
  if (kinds.some((k) => own[k].canMake)) return 'starter'
  return null
}

/** Rankings: every agent's Creator Tag stars in one pass, from the same rows
 *  the card counts (active art on live badges by uploaded_by; active Vault
 *  rows and LIB rows by agent_no, one per playlist link). Admin left out.
 *  → Map agentNo → { b?, p? } (stars 1–5), only agents with a star. */
export function rankingCreators(artRows = [], vaultRows = [], libRows = []) {
  const art = new Map()
  for (const r of artRows) {
    const a = String(r?.uploaded_by || '')
    if (a) art.set(a, (art.get(a) || 0) + 1)
  }
  const vault = new Map()
  const lib = new Map()
  const push = (m, a, r) => { if (!a) return; if (!m.has(a)) m.set(a, []); m.get(a).push(r) }
  for (const r of vaultRows) push(vault, String(r?.agent_no || ''), r)
  for (const r of libRows) push(lib, String(r?.agent_no || ''), r)
  const out = new Map()
  for (const a of new Set([...art.keys(), ...vault.keys(), ...lib.keys()])) {
    if (creatorHidden(a)) continue
    const b = starsFor('badge', art.get(a) || 0)
    const p = starsFor('playlist', playlistCount(vault.get(a) || [], lib.get(a) || []))
    if (b || p) out.set(a, { ...(b ? { b } : {}), ...(p ? { p } : {}) })
  }
  return out
}
