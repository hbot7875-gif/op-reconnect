// LOVE IS BLIND? — a one-day RUN BTS-style debate event (Dec 3, 2026, IST).
//
// Pure rules shared by the server (love-is-blind-service.js), the game and
// the public event page, so every side agrees on times, phases and scores.
// Nothing here touches district goals, ReConnect quests, XP or play history:
// the event keeps its own tables (migration 20261126120000) and only READS
// rc_scrobbles.
//
// Times are absolute instants (ISO with +05:30), so a phone's time zone or
// wrong clock can't move them; the server sends its own "now" with every
// view and the browser counts from that offset.
//
// ── Scoring (documented here, tested in love-is-blind-rules.test.mjs) ────
// Team score = streaming points + debate points + invite points + CHOEAEDOL
// points (+1 per agent who has added a CHOEAEDOL username) + Closer to You
// points (the Dec 3 pre-release mission, +1 per eligible stream), where the
// debate points already have the forbidden-word penalties taken off. Added
// up directly: no scaling, no 70 / 30 weighting, no maximum anywhere.
//
// Streaming (owner, Nov 28). Each agent's event points =
//   3 × Love Is Blind streams
//   + 1 × completed Rap Line sets — one set = one valid stream each of
//     Haegeum, Wild Flower and Killin' It Girl, so sets = the LOWEST of the
//     agent's three song counts (the rest carry forward to the next set).
//   No per-agent limit. Sets are per agent, never pooled across a team. Only
//   HT-tracked streams inside the window (Dec 3 14:30 → Dec 4 05:30 IST),
//   after cross-feed copy removal, count. A team's streaming points are the
//   sum over its members.
//
// Debate. Each round: the winner gets +10, a tie gives +5 each. A team's rate = agents with at least one
//   qualifying argument that round ÷ the team's members who had chosen by
//   the round's close (later sign-ups never change a closed round). Higher
//   rate wins 10; equal rates split 5 / 5. A team needs at least
//   `minParticipantsToWin` qualifying agents to win a round on rate (so two
//   agents can't out-rate forty); if only one side reaches it, that side
//   wins; if neither does, the round splits 5 / 5.
//
// Forbidden words (RUN BTS style). Before each round, every agent on a side
//   may suggest one word the OTHER side can't say that round (changeable 3
//   times). The side's word is its most-suggested valid word (a tie goes to
//   the word suggested first). Both words are revealed when the round opens.
//   Saying it: the message stays, SPLASH! 💦, and 1 debate point off the
//   speaker's team, at most 3 per agent per round. Penalties come off the
//   team's debate points (never below 0); never streaming points, never XP. A message the admin removes takes its penalty with it.
//
// Invites. Each qualified invite = +1 point for the INVITER's team (whichever
// side the new member picks), with no maximum. A new agent qualifies once
// they joined through the invite link at sign-up (a brand-new account, never
// the inviter's own) and streamed at least 5 valid event songs including
// 1 Love Is Blind. Each new agent counts once, for one inviter; an invitee
// whose streams copy the inviter's (same songs, same moments) is flagged,
// not counted.

import { cleanLyric, checkChatText } from './battle-text-filter.js'

export const LIB_CONFIG_KEY = 'love_is_blind'

// ── The invitation ─────────────────────────────────────────────────────
// One wording for every place that invites someone in. Long: the public
// event page and the shared invite messages. Short: the shareable pass and
// the Pack keepsake (a ticket has little room).
// Virtual badges are advertised ahead of being built (owner, Nov 27): they
// MUST exist before release — or set INVITE_BADGES = false, which drops
// them from both versions at once. (docs/love-is-blind-release.md)
export const INVITE_BADGES = true
export const LIB_INVITE = Object.freeze({
  title: 'YOU’RE INVITED ♡',
  // On the Event Pass and the Pack keepsake. RUN BTS = the debate episode,
  // not the song; the streaming battle is a team effort, not a challenge.
  short: Object.freeze({
    lead: 'Celebrate Jungkook’s Love Is Blind with us on December 3!',
    // Owner's wording (Nov 28). `highlight` is shown in bold on the pass.
    body: `A virtual ARMY party with a RUN BTS-inspired live debate, team streaming battle, ARMY-made playlists${INVITE_BADGES ? ', a chance to get more ARMY friends on CHOEAEDOL, and virtual badges' : ' and a chance to get more ARMY friends on CHOEAEDOL'}.`,
    highlight: 'get more ARMY friends on CHOEAEDOL',
    cta: 'Scan to join the party!',
  }),
  long: Object.freeze({
    lead: 'Join us on HopeTrackers to celebrate the release of Love Is Blind (feat. Jung Kook)!',
    body: `We’re throwing a virtual ARMY party with a live debate inspired by the RUN BTS debate episode, a team streaming battle, ARMY-made playlists, ${INVITE_BADGES ? 'virtual badges, ' : ''}CHOEAEDOL friends to exchange hearts with and lots of fun!`,
    cta: 'December 3 | Join the party! 💜',
  }),
})
/** The long invitation as plain text (share messages). */
export const inviteMessage = () => [LIB_INVITE.title, LIB_INVITE.long.lead, LIB_INVITE.long.body, LIB_INVITE.long.cta].join('\n\n')

export const LIB_TEAMS = Object.freeze([
  // icon: in shared text; mark: the quiet typographic mark used in the event's visuals.
  // Display names only: ids, database values and links never change.
  { id: 'love', label: 'LOVE IS FR BLIND', short: 'Love Is FR Blind', icon: '♡', mark: '♡' },
  { id: 'people', label: 'PEOPLE ARE BLIND IN LOVE', short: 'People Are Blind in Love', icon: '🙈', mark: '🙈' },
])
export const teamById = (id) => LIB_TEAMS.find((t) => t.id === id) || null

// Quick reactions in the debate room (one of each per agent per message).
export const REACTIONS = Object.freeze(['😂', '😭', '💀', '🔥', '👀', '🫡'])
// Team GCs: the only links allowed (and made clickable) — Spotify and Apple
// Music songs, albums and playlists. Every other link stays blocked.
export const MUSIC_LINK_RE = /https?:\/\/(?:open\.spotify\.com\/(?:intl-[a-z]{2}(?:-[a-z]{2})?\/)?(?:track|album|playlist)\/[A-Za-z0-9]{10,40}|spotify\.link\/[A-Za-z0-9]{6,24}|music\.apple\.com\/[a-z]{2}\/(?:album|playlist|song)\/[^\s?#<>"']{1,140})(?:\?[^\s#<>"']{0,160})?/g
export const MUSIC_LINKS_MAX = 2
/** "Spotify playlist", "Apple Music song", … for a matched link. */
export function musicLinkLabel(url) {
  const u = String(url || '')
  if (/^https?:\/\/(open\.spotify\.com|spotify\.link)\//.test(u)) {
    const k = /\/(track|album|playlist)\//.exec(u)?.[1]
    return `Spotify ${k === 'track' ? 'song' : k || 'link'}`
  }
  const k = /music\.apple\.com\/[a-z]{2}\/(album|playlist|song)\//.exec(u)?.[1]
  return `Apple Music ${k === 'album' && /[?&]i=\d+/.test(u) ? 'song' : k || 'link'}`
}
// The Team GCs' quick reactions (one row under each message).
export const TEAM_REACTIONS = Object.freeze(['👍', '😂', '💜', '😭', '🥀'])

export const CHOICE_SECONDS = 7
// The tap must land within 7 s on the phone; the server allows a few
// seconds more for the round trip on a slow connection (the phone starts
// counting only once the server's Start answer arrives).
export const CHOICE_GRACE_MS = 5000

export const LIB_DEFAULTS = Object.freeze({
  enabled: true,
  // Pre-event popup on the City (and the event page's own Start button).
  popup: true,
  // The event is IS LOVE BLIND?; the song stays Love Is Blind.
  title: 'IS LOVE BLIND?',
  eventDate: '2026-12-03',
  releaseAt: '2026-12-03T14:30:00+05:30',
  trackingEndsAt: '2026-12-04T05:30:00+05:30',
  rounds: [
    { n: 1, opensAt: '2026-12-03T18:00:00+05:30', minutes: 12, question: 'Does love actually blind people to someone’s flaws, or do people knowingly choose to ignore them?' },
    { n: 2, opensAt: '2026-12-03T20:30:00+05:30', minutes: 12, question: 'If everyone can see the red flags except the person in love, is love to blame or the person themselves?' },
    { n: 3, opensAt: '2026-12-03T22:30:00+05:30', minutes: 12, question: 'When a relationship ends and someone suddenly sees all the things they ignored, does that prove love is blind or that people are blind in love?' },
  ],
  // Live debate stays shut until the owner turns it on (Phase 2), so the
  // pre-event release can never open a room early.
  debateEnabled: false,
  // Fixed (owner, Nov 28): a saved config can't change them.
  weights: { lib: 3, set: 1 },
  minParticipantsToWin: 3,
  // Forbidden-word suggestions open this long before each round (never
  // before the previous round has closed).
  forbiddenWords: true,
  wordPickMinutes: 60,
  invite: { pointsEach: 1, minPlays: 5, minLibPlays: 1 },
  // Owner-approved result; never set automatically.
  resultApprovedAt: null,
  // Community ambition (motivation, not a forecast and not an HT number).
  ambition: { firstDay: '3M+', stretch: '4M–5M' },
  // Look: black / ivory / grey editorial with a soft lilac accent (owner's
  // references, Nov 26). The two sides are told apart by treatment (ivory
  // "light" side vs dark outlined side), not by loud colours. Editable in
  // admin when an official cover or teaser sets the palette.
  theme: { bg: '#121212', surface: '#1c1b1a', ink: '#f1efea', muted: '#92918c', accent: '#b7a1c7', love: '#f1efea', people: '#92918c' },
  // Optional "favourite Jungkook photo" choices for the pass (admin adds
  // approved image links) and one clip for the Watch section. Nothing is
  // shown until the admin fills them in.
  photos: [],
  // Event streaming playlists (admin-added links) for the venue's prep list.
  playlists: [],
  // The venue fills up with real passes: 4 pass counts, ascending.
  venueStages: [25, 100, 250, 500],
  clip: null,
})

const HTTPS = (v) => { try { const u = new URL(String(v || '').trim()); return u.protocol === 'https:' ? u.toString() : null } catch { return null } }
export const MAX_PHOTOS = 12
/** Approved photo choices: https images only, at most MAX_PHOTOS. */
export function libPhotos(raw) {
  if (!Array.isArray(raw)) return []
  return raw.map((p, i) => ({ id: String(p?.id || `p${i + 1}`).replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || `p${i + 1}`, url: HTTPS(p?.url), credit: String(p?.credit || '').slice(0, 60) }))
    .filter((p) => p.url).slice(0, MAX_PHOTOS)
}
/** Playlist Corner links the admin adds (https only), grouped by platform
 *  (Spotify / Apple Music). A platform with none shows "Coming soon". */
// ── The venue, like the City, builds up as real things happen ─────────
// Stage = how many agents have their pass. Never time-based, never faked.
export const VENUE_STAGES = Object.freeze([
  { label: 'Setting up', news: null },
  { label: 'Lights on', news: 'The lights are on' },
  { label: 'Warming up', news: 'The venue is warming up' },
  { label: 'Filling up', news: 'It’s filling up' },
  { label: 'Packed', news: 'The venue is packed' },
])
export function libVenueStages(raw) {
  const d = [25, 100, 250, 500]
  if (!Array.isArray(raw) || raw.length !== 4) return d
  const n = raw.map((x) => Number(x))
  return n.every((x, i) => Number.isInteger(x) && x >= 1 && x <= 100000 && (i === 0 || x > n[i - 1])) ? n : d
}
/** passes (agents with a side) → { level 0..4, label, next: { at, label } | null } */
export function venueStage(passes, cfg) {
  const t = cfg.venueStages
  let level = 0
  for (let i = 0; i < t.length; i++) if (passes >= t[i]) level = i + 1
  return { level, label: VENUE_STAGES[level].label, next: level < t.length ? { at: t[level], label: VENUE_STAGES[level + 1].label } : null }
}

// Playlist Corner: links grouped by platform (MAX_PLAYLISTS is only a safety cap).
export const PLAYLIST_PLATFORMS = Object.freeze([
  Object.freeze({ id: 'spotify', label: 'Spotify Playlists' }),
  Object.freeze({ id: 'apple', label: 'Apple Music Playlists' }),
])
export const MAX_PLAYLISTS = 100
// Playlists ARMY playlist makers add themselves (live straight away, no limit).
const SPOTIFY_PL = /^https:\/\/(?:open\.spotify\.com\/(?:intl-[a-z]{2}(?:-[a-z]{2})?\/)?playlist\/[A-Za-z0-9]{10,40}|spotify\.link\/[A-Za-z0-9]{6,24})(?:\?[^\s#<>"']{0,160})?$/
const APPLE_PL = /^https:\/\/music\.apple\.com\/[a-z]{2}\/playlist\/[^\s?#<>"']{1,140}(?:\?[^\s#<>"']{0,160})?$/
/** A maker's playlist link → { platform, url } or null. Only Spotify and
 *  Apple Music playlists; http is upgraded, spaces trimmed. */
export function makerPlaylistLink(raw) {
  const url = String(raw || '').trim().replace(/^http:\/\//i, 'https://')
  if (url.length > 300) return null
  if (SPOTIFY_PL.test(url)) return { platform: 'spotify', url }
  if (APPLE_PL.test(url)) return { platform: 'apple', url }
  return null
}
const platformOf = (p, url) => {
  if (PLAYLIST_PLATFORMS.some((x) => x.id === p?.platform)) return p.platform
  return /^https:\/\/([a-z0-9-]+\.)*music\.apple\.com\//i.test(url) ? 'apple' : 'spotify'
}
export function libPlaylists(raw) {
  if (!Array.isArray(raw)) return []
  const all = raw.map((p) => { const url = HTTPS(p?.url); return { platform: platformOf(p, url), title: String(p?.title || '').trim().slice(0, 60) || 'Playlist', url } }).filter((p) => p.url)
  return PLAYLIST_PLATFORMS.flatMap((x) => all.filter((p) => p.platform === x.id).slice(0, MAX_PLAYLISTS))
}
export const CLIP_KINDS = Object.freeze(['official', 'clip'])
/** The Watch section: a link (YouTube plays inline after a tap; anything
 *  else opens in a new tab), a title, and whether it is the OFFICIAL
 *  Love Is Blind teaser ('official') or just a related Jungkook clip. */
export function libClip(raw) {
  const url = HTTPS(raw?.url)
  if (!url) return null
  const title = String(raw?.title || '').trim().slice(0, 80)
  return { url, title: title || 'Latest Jungkook clip', kind: CLIP_KINDS.includes(raw?.kind) ? raw.kind : 'clip', poster: HTTPS(raw?.poster), youtubeId: youtubeId(url) }
}
export function youtubeId(url) {
  try {
    const u = new URL(url)
    const host = u.hostname.replace(/^www\.|^m\./, '')
    const id = host === 'youtu.be' ? u.pathname.slice(1) : /(^|\.)youtube\.com$/.test(host) ? (u.searchParams.get('v') || u.pathname.match(/^\/(?:shorts|embed|live)\/([^/?]+)/)?.[1]) : null
    return /^[A-Za-z0-9_-]{11}$/.test(id || '') ? id : null
  } catch { return null }
}

const HEX = /^#[0-9a-f]{6}$/i
/** A theme with every colour a valid #rrggbb; anything else falls back. */
export function libTheme(raw) {
  const d = LIB_DEFAULTS.theme
  const out = {}
  for (const k of Object.keys(d)) out[k] = HEX.test(String(raw?.[k] || '')) ? String(raw[k]).toLowerCase() : d[k]
  return out
}

const ISO_OK = (v) => typeof v === 'string' && Number.isFinite(Date.parse(v))
const int = (v, d, lo, hi) => (Number.isInteger(Number(v)) && Number(v) >= lo && Number(v) <= hi ? Number(v) : d)

/** rc_config value → a complete config. Any bad field falls back to its
 *  default, so a typo in the admin panel can't break the event. */
export function libConfig(raw) {
  const v = raw && typeof raw === 'object' ? raw : {}
  const d = LIB_DEFAULTS
  const rounds = d.rounds.map((r, i) => {
    const o = Array.isArray(v.rounds) ? v.rounds[i] || {} : {}
    return {
      n: r.n,
      opensAt: ISO_OK(o.opensAt) ? new Date(o.opensAt).toISOString() : new Date(r.opensAt).toISOString(),
      minutes: int(o.minutes, r.minutes, 3, 60),
      question: typeof o.question === 'string' && o.question.trim() ? o.question.trim().slice(0, 300) : r.question,
    }
  })
  return {
    enabled: v.enabled !== false,
    popup: v.popup !== false,
    title: d.title,
    eventDate: d.eventDate,
    releaseAt: new Date(ISO_OK(v.releaseAt) ? v.releaseAt : d.releaseAt).toISOString(),
    trackingEndsAt: new Date(ISO_OK(v.trackingEndsAt) ? v.trackingEndsAt : d.trackingEndsAt).toISOString(),
    rounds,
    debateEnabled: v.debateEnabled === true,
    weights: { ...d.weights },
    minParticipantsToWin: int(v.minParticipantsToWin, d.minParticipantsToWin, 1, 50),
    forbiddenWords: v.forbiddenWords !== false,
    wordPickMinutes: int(v.wordPickMinutes, d.wordPickMinutes, 5, 120),
    invite: {
      pointsEach: d.invite.pointsEach, // +1 a qualified invite, fixed
      minPlays: int(v.invite?.minPlays, d.invite.minPlays, 1, 100),
      minLibPlays: int(v.invite?.minLibPlays, d.invite.minLibPlays, 0, 100),
    },
    resultApprovedAt: ISO_OK(v.resultApprovedAt) ? new Date(v.resultApprovedAt).toISOString() : null,
    archivedAt: ISO_OK(v.archivedAt) ? new Date(v.archivedAt).toISOString() : null,
    ambition: d.ambition,
    theme: libTheme(v.theme),
    photos: libPhotos(v.photos),
    playlists: libPlaylists(v.playlists),
    venueStages: libVenueStages(v.venueStages),
    clip: libClip(v.clip),
  }
}

const ms = (iso) => Date.parse(iso)
export const roundClosesAt = (r) => new Date(ms(r.opensAt) + r.minutes * 60_000).toISOString()

/** Team choice stays open until Round 3 closes. */
export function teamPickOpen(cfg, now = Date.now()) {
  if (!cfg.enabled) return false
  const last = cfg.rounds[cfg.rounds.length - 1]
  return now < ms(roundClosesAt(last))
}

/** Where the day is: pre (before release) → tracking → finalizing (window
 *  over, waiting for late feeds and the owner) → final (owner approved). */
/** The event is archived (archivedAt set by the owner, or the result
 *  approved): everything stays readable (results, debate history, Team
 *  GCs), no player writes anything more. Counting is separate: the tally
 *  keeps running until the result is approved. */
export const libArchived = (cfg) => !!(cfg?.archivedAt || cfg?.resultApprovedAt)

const SONG_ROWS = Object.freeze([['lib', 'Love Is Blind'], ['wildflower', 'Wild Flower'], ['haegeum', 'Haegeum'], ['killin', "Killin' It Girl"]])
/** The thank-you letter's table from the tally rows (rc_lib_tally): counted
 *  STREAMS per song (never points), per side and for all ARMY (with or
 *  without a side). First row is the total of the four songs; last row is
 *  the number of agents who streamed (a head count, not streams). */
export function thanksRows(tally) {
  const sum = { love: {}, people: {}, all: {} }
  for (const [id] of SONG_ROWS) for (const k of Object.keys(sum)) sum[k][id] = 0
  for (const t of tally || []) {
    const counts = { lib: count(t.lib), wildflower: count(t.by_track?.wildflower), haegeum: count(t.by_track?.haegeum), killin: count(t.by_track?.killin) }
    for (const [id] of SONG_ROWS) {
      sum.all[id] += counts[id]
      if (t.team === 'love' || t.team === 'people') sum[t.team][id] += counts[id]
    }
  }
  const songs = SONG_ROWS.map(([id, label]) => ({ id, label, love: sum.love[id], people: sum.people[id], all: sum.all[id] }))
  const total = { id: 'total', label: 'Total streams', love: 0, people: 0, all: 0 }
  for (const r of songs) { total.love += r.love; total.people += r.people; total.all += r.all }
  // Last row: how many agents streamed at least one of the four songs (a
  // head count, not streams; agents without a side count in All ARMY only).
  const agents = { id: 'agents', label: 'ARMYs who streamed', love: 0, people: 0, all: 0 }
  for (const t of tally || []) {
    const n = count(t.lib) + count(t.by_track?.wildflower) + count(t.by_track?.haegeum) + count(t.by_track?.killin)
    if (n <= 0) continue
    agents.all++
    if (t.team === 'love' || t.team === 'people') agents[t.team]++
  }
  return [total, ...songs, agents]
}

export function eventPhase(cfg, now = Date.now()) {
  if (cfg.resultApprovedAt && now >= ms(cfg.trackingEndsAt)) return 'final'
  if (now < ms(cfg.releaseAt)) return 'pre'
  if (now < ms(cfg.trackingEndsAt)) return 'tracking'
  return 'finalizing'
}

/** The countdown card: what it counts to and how long is left. */
export function countdownOf(cfg, now = Date.now()) {
  const phase = eventPhase(cfg, now)
  if (phase === 'pre') return { kind: 'release', title: 'LOVE IS BLIND — RELEASE COUNTDOWN', target: cfg.releaseAt, leftMs: ms(cfg.releaseAt) - now }
  if (phase === 'tracking') return { kind: 'tracking', title: 'FIRST-DAY SPOTIFY TRACKING', target: cfg.trackingEndsAt, leftMs: ms(cfg.trackingEndsAt) - now }
  return { kind: 'complete', title: 'FIRST-DAY TRACKING COMPLETE', target: null, leftMs: 0, final: phase === 'final' }
}

/** Each round: upcoming | live | closed, plus the next one to look at. */
export function roundsAt(cfg, now = Date.now()) {
  const list = cfg.rounds.map((r) => {
    const open = ms(r.opensAt)
    const close = ms(roundClosesAt(r))
    return { ...r, closesAt: roundClosesAt(r), status: now < open ? 'upcoming' : now < close ? 'live' : 'closed' }
  })
  const live = list.find((r) => r.status === 'live') || null
  const next = live || list.find((r) => r.status === 'upcoming') || null
  return { list, live, next }
}

/** h / m / s parts of a duration, never negative. */
export function splitDuration(leftMs) {
  const s = Math.max(0, Math.floor(leftMs / 1000))
  return { d: Math.floor(s / 86400), h: Math.floor((s % 86400) / 3600), m: Math.floor((s % 3600) / 60), s: s % 60 }
}

/** "6:00 PM IST" and, when the viewer isn't in India, their own time too. */
export function timeLabels(iso, { timeZone = 'Asia/Kolkata', locale = 'en' } = {}) {
  const at = new Date(iso)
  const fmt = (tz, opts = {}) => {
    try { return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: tz, ...opts }).format(at) } catch { return '' }
  }
  const ist = `${fmt('Asia/Kolkata', { hour12: true })} IST`
  const india = /^Asia\/(Kolkata|Calcutta)$/.test(timeZone)
  const local = india ? null : fmt(timeZone, { weekday: 'short' })
  return { ist, local }
}

// ── Seven-second choice ────────────────────────────────────────────────

/** Whether a pick sent now lands inside the attempt that was started. */
export function choiceInTime(deadlineIso, now = Date.now()) {
  return ISO_OK(deadlineIso) && now <= ms(deadlineIso) + CHOICE_GRACE_MS
}

// ── Streaming ──────────────────────────────────────────────────────────

export const RAPLINE_SONGS = Object.freeze(['haegeum', 'wildflower', 'killin'])
const count = (x) => Math.max(0, Math.floor(Number(x) || 0))

/** Completed Rap Line sets: one valid stream of each of the three songs per
 *  set → the lowest of the three counts. One agent's own counts only. */
export function raplineSets(byTrack) {
  return Math.min(...RAPLINE_SONGS.map((id) => count(byTrack?.[id])))
}

/** One agent's event points from their counted streams. Every valid stream
 *  counts (no per-agent limit); copies and impossible plays are already
 *  removed by the tally before this. → raw counts kept apart from points:
 *  libCounted / rapCounted are streams, sets are completed Rap Line sets. */
export function agentStreamPoints({ lib = 0, byTrack = {} } = {}, cfg = libConfig(null)) {
  const libCounted = count(lib)
  const rapCounted = RAPLINE_SONGS.reduce((s, id) => s + count(byTrack?.[id]), 0)
  const sets = raplineSets(byTrack)
  return { libCounted, rapCounted, sets, points: libCounted * cfg.weights.lib + sets * cfg.weights.set }
}

// Debate round points: winner +10, tie +5 each.
export const ROUND_POINTS = Object.freeze({ win: 10, tie: 5 })
const whole = (x) => Math.max(0, Math.round(Number(x) || 0))

/** { love, people } event points → each team's streaming points (as they
 *  are: 3 per Love Is Blind stream + 1 per completed Rap Line set) and the
 *  leader. */
export function streamingScores(points) {
  const a = whole(points.love)
  const b = whole(points.people)
  if (!a && !b) return { love: 0, people: 0, leader: null }
  return { love: a, people: b, leader: a === b ? 'tie' : a > b ? 'love' : 'people' }
}

// ── Debate ─────────────────────────────────────────────────────────────

/** One round. participants / members per team, both counted for the round
 *  (members = chosen by the round's close). → points and rates. */
export function debateRound({ participants, members }, cfg = libConfig(null)) {
  const p = { love: Math.max(0, participants.love | 0), people: Math.max(0, participants.people | 0) }
  const m = { love: Math.max(0, members.love | 0), people: Math.max(0, members.people | 0) }
  const rate = (t) => (m[t] ? Math.min(1, p[t] / m[t]) : 0)
  const rates = { love: rate('love'), people: rate('people') }
  const min = cfg.minParticipantsToWin
  const okLove = p.love >= min
  const okPeople = p.people >= min
  let winner
  if (okLove && !okPeople) winner = 'love'
  else if (okPeople && !okLove) winner = 'people'
  else if (!okLove && !okPeople) winner = 'tie'
  else {
    // Compare the rates without floating point: (p/m) vs (p/m), with
    // participants capped at members and an empty team at 0.
    const pl = Math.min(p.love, m.love)
    const pp = Math.min(p.people, m.people)
    const lhs = m.love && m.people ? pl * m.people : m.love ? 1 : 0
    const rhs = m.love && m.people ? pp * m.love : m.people ? 1 : 0
    winner = lhs === rhs ? 'tie' : lhs > rhs ? 'love' : 'people'
  }
  const W = ROUND_POINTS.win, T = ROUND_POINTS.tie
  const points = winner === 'tie' ? { love: T, people: T } : { love: winner === 'love' ? W : 0, people: winner === 'people' ? W : 0 }
  return { winner, points, rates, participants: p, members: m }
}

/** Team score = streaming points + debate points + invite points, where
 *  debate points = round points − forbidden-word penalties (never below 0).
 *  Rounds not played yet are passed as null and score nothing; `penalties`
 *  is each team's total over every round that has opened; `invites` is each
 *  team's invite points (teamInvitePoints). */
/** CHOEAEDOL points: +1 to an agent's team the first time they save a
 *  CHOEAEDOL username (private or shared), once per agent, ever. */
export const GDA_POINT = 1

/** `closer`: each team's points from the pre-release mission (+1 per
 *  eligible stream, Dec 3 05:30–14:30 IST; love-is-blind-closer.js). Its own
 *  line, added to the total like the others; absent = 0. */
export function overallScores({ streamPoints, rounds, penalties, invites, gda, closer }, cfg = libConfig(null)) {
  const streaming = streamingScores(streamPoints)
  // Only the three scheduled rounds can ever score.
  const played = (rounds || []).slice(0, 3).map((r) => (r ? debateRound(r, cfg) : null))
  const earned = { love: 0, people: 0 }
  for (const r of played) if (r) { earned.love += r.points.love; earned.people += r.points.people }
  const pen = { love: Math.max(0, Math.floor(Number(penalties?.love) || 0)), people: Math.max(0, Math.floor(Number(penalties?.people) || 0)) }
  const debate = { love: Math.max(0, earned.love - pen.love), people: Math.max(0, earned.people - pen.people) }
  const inv = { love: whole(invites?.love), people: whole(invites?.people) }
  const gd = { love: whole(gda?.love) * GDA_POINT, people: whole(gda?.people) * GDA_POINT }
  const cl = { love: whole(closer?.love), people: whole(closer?.people) }
  const total = { love: streaming.love + debate.love + inv.love + gd.love + cl.love, people: streaming.people + debate.people + inv.people + gd.people + cl.people }
  const winner = total.love === total.people ? 'tie' : total.love > total.people ? 'love' : 'people'
  return { streaming, rounds: played, earned, penalties: pen, debate, invites: inv, gda: gd, closer: cl, total, winner }
}

// ── Forbidden words ────────────────────────────────────────────────────

export const WORD_MIN = 3
export const WORD_MAX = 15
export const WORD_CHANGES = 3
export const PENALTY_PER_USE = 1
export const PENALTY_MAX_PER_AGENT = 3
const fold = (s) => String(s || '').normalize('NFKD').replace(/\p{M}+/gu, '').normalize('NFKC').toLowerCase()
export const normWord = (raw) => fold(raw).trim()

// Words no side may ban: everyday glue words, and the words the debate is
// about (otherwise one side could make the topic unsayable).
const NEVER = new Set(`
the and but for not you your yours are was were has have had its it's this that these those they them their there then than
with from what when where which who whom why how all any can could would should will just like really very much more most
some such only also into onto out off our ours his her hers him she he we us me my mine yes yeah nope okay lol omg
because cause think know feel being been does did done doing get got say said see seen look one two three
love loves loved lover lovers loving blind blinded blindly blindness people person team teams side sides
debate round argue argument agree disagree true false right wrong reason point
bts army armys jungkook jungkookie kookie code kunst song songs
`.trim().split(/\s+/))

/** A suggestion → { ok, value } or { ok: false, reason }. (Round questions
 *  stay secret until the bell, so suggestions are never checked against
 *  them: that would let agents probe the question.) */
export function checkForbiddenWord(raw) {
  const v = normWord(raw)
  if (!v) return { ok: false, reason: 'empty' }
  if (!/^\p{L}+$/u.test(v)) return { ok: false, reason: 'one_word' }
  const n = [...v].length
  if (n < WORD_MIN) return { ok: false, reason: 'too_short' }
  if (n > WORD_MAX) return { ok: false, reason: 'too_long' }
  if (!checkChatText(v).ok) return { ok: false, reason: 'not_allowed' }
  const base = v.replace(/(es|s)$/, '')
  if (NEVER.has(v) || NEVER.has(base)) return { ok: false, reason: 'too_common' }
  return { ok: true, value: v }
}

/** Suggestions open wordPickMinutes before the round (never before the
 *  previous round closes) and shut the moment it opens. */
export function wordWindow(cfg, n) {
  const i = cfg.rounds.findIndex((r) => r.n === Number(n))
  if (i < 0) return null
  const open = ms(cfg.rounds[i].opensAt)
  const prevClose = i > 0 ? ms(roundClosesAt(cfg.rounds[i - 1])) : ms(cfg.releaseAt)
  return { from: new Date(Math.max(prevClose, open - cfg.wordPickMinutes * 60_000)).toISOString(), until: new Date(open).toISOString() }
}

/** Grouped suggestions of ONE side [{ word, votes, first_at }] → the word
 *  the other side can't say: most votes, then the earliest, then A→Z. */
export function teamWord(rows) {
  const list = (rows || []).filter((x) => x && x.word && Number(x.votes) > 0)
  list.sort((a, b) => Number(b.votes) - Number(a.votes) || Date.parse(a.first_at) - Date.parse(b.first_at) || String(a.word).localeCompare(String(b.word)))
  return list[0]?.word || null
}

/** One word of a message (already folded) vs the forbidden word: the word
 *  itself or its plain plural only (love → loves; box → boxes). Never a
 *  word that merely contains it: gloves, lovely, beloved, start ≠ art,
 *  hates ≠ hat. */
export function isWordForm(token, w) {
  if (!w || !token) return false
  if (token === w || token === `${w}s`) return true
  return /(s|x|z|ch|sh)$/.test(w) && token === `${w}es`
}

/** Does this message say the word? Complete words only, any case or
 *  accents (letters/digits around it make it a different word). */
export function saysWord(body, word) {
  const w = normWord(word)
  if (!w) return false
  return fold(body).split(/[^\p{L}\p{N}]+/u).some((t) => isWordForm(t, w))
}

/** Per-agent penalty counts → the team's penalty (each agent capped). */
export function teamPenalties(byAgent) {
  let n = 0
  for (const c of byAgent || []) n += Math.min(PENALTY_MAX_PER_AGENT, Math.max(0, Number(c) || 0))
  return n * PENALTY_PER_USE
}

/** A message that counts as this agent's argument for the round. Light on
 *  purpose: a short funny reply is fine, a lone emoji or "lol" is not. */
export const ARGUMENT_MIN_CHARS = 12
export function argumentKey(text) {
  return String(text || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
}
export function isQualifyingArgument(text) {
  const key = argumentKey(text)
  const letters = (key.match(/\p{L}/gu) || []).length
  return [...String(text || '').trim()].length >= ARGUMENT_MIN_CHARS && letters >= 6
}

// ── Invites ────────────────────────────────────────────────────────────

export const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const INVITE_RE = /^[A-HJ-NP-Z2-9]{6}$/
export const cleanInviteCode = (v) => {
  const c = String(v || '').trim().toUpperCase()
  return INVITE_RE.test(c) ? c : null
}
export function newInviteCode(random = Math.random) {
  let s = ''
  for (let i = 0; i < 6; i++) s += INVITE_ALPHABET[Math.floor(random() * INVITE_ALPHABET.length)]
  return s
}

/** Team points from this many qualified invites (+1 each, no maximum). */
export function invitePoints(qualified, cfg = libConfig(null)) {
  return Math.max(0, Math.floor(Number(qualified) || 0)) * cfg.invite.pointsEach
}

/** Qualified invites → each team's invite points, by the INVITER's side
 *  (the new member's own side doesn't matter). Inviters without a side
 *  add nothing. `teamOf` maps an agent to 'love' | 'people' | null. */
export function teamInvitePoints(invites, teamOf, cfg = libConfig(null)) {
  const out = { love: 0, people: 0 }
  const seen = new Set()
  for (const inv of invites || []) {
    if (inv?.status !== 'qualified' || seen.has(inv.invitee)) continue
    seen.add(inv.invitee) // one new member counts once
    if (inv.inviter === inv.invitee) continue
    const t = teamOf(inv.inviter)
    if (t === 'love' || t === 'people') out[t] += cfg.invite.pointsEach
  }
  return out
}

/** An invited agent qualifies with enough counted event plays, including
 *  Love Is Blind after release. */
export function inviteQualifies({ plays = 0, libPlays = 0 } = {}, cfg = libConfig(null)) {
  return plays >= cfg.invite.minPlays && libPlays >= cfg.invite.minLibPlays
}

// ── CHOEAEDOL username ─────────────────────────────────────────────────

export const CHOEAEDOL_MAX = 24
/** → { ok, value } | { ok: false, reason }. Letters (any script), numbers,
 *  spaces and _ . - only; no links or @. Nothing else is ever asked for. */
export function checkChoeaedolName(raw) {
  const value = cleanLyric(raw)
  if (!value) return { ok: false, reason: 'empty' }
  if ([...value].length > CHOEAEDOL_MAX) return { ok: false, reason: 'too_long' }
  if (!/^[\p{L}\p{N} _.\-]+$/u.test(value)) return { ok: false, reason: 'chars' }
  return { ok: true, value }
}

/** CHOEAEDOL referral code (optional, shared separately from the
 *  username). Spaces dropped; letters, numbers, _ and - only. */
export const REF_MIN = 3
export const REF_MAX = 32
export function checkRefCode(raw) {
  const value = String(raw ?? '').normalize('NFKC').replace(/\s+/g, '')
  if (!value) return { ok: false, reason: 'empty' }
  if (value.length < REF_MIN) return { ok: false, reason: 'too_short' }
  if (value.length > REF_MAX) return { ok: false, reason: 'too_long' }
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return { ok: false, reason: 'chars' }
  return { ok: true, value }
}

export const SEARCH_MIN = 2
export const SEARCH_LIMIT = 20
export const normSearch = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
