// City Bulletin: the pure parts, shared by the edge function, the game
// client and the tests. No database, no DOM.
//
// The text filter here is the Bulletin's own, written for questions and
// playlist requests: it blocks links, contact details, @usernames, agent
// numbers and abuse, but lets ordinary BTS titles, album names and streaming
// talk through (years, stream counts, "Spring Day", "00:00 (Zero O'Clock)",
// "Who reached Bell Tower?" — words that a letters-only match would trip on).

export const KINDS = Object.freeze(['team', 'plan', 'playlist', 'ask'])
export const ASK_TOPICS = Object.freeze({ basics: 'HT basics', missions: 'Missions', streaming: 'Streaming', mechanics: 'Game mechanics', other: 'Other' })
export const PLATFORMS = Object.freeze({ spotify: 'Spotify', apple: 'Apple Music', ytmusic: 'YouTube Music', any: 'Any platform' })
export const LINK_PLATFORMS = Object.freeze({ spotify: 'Spotify', apple: 'Apple Music', ytmusic: 'YouTube Music', youtube: 'YouTube' })
export const BODY_MAX = Object.freeze({ team: 100, plan: 100, playlist: 150, ask: 200 })
export const REPLY_MAX = 300
export const NOTE_MAX = 100        // the optional note with a shared playlist
export const LINK_NAME_MAX = 60
export const REPORT_REASONS = Object.freeze(['spam', 'unkind', 'wrong', 'personal', 'other'])
export const PAGE_SIZE = 20
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Zero-width, bidi and other invisible format characters, and controls.
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f­؜ᅟᅠ឴឵᠎​-‏‪-‮⁠-⁯ㅤ﻿ﾠ]/g

/** Trims, removes invisible characters, folds whitespace. Empty → ''. */
export function cleanText(raw) {
  return String(raw ?? '').replace(/\s+/g, ' ').replace(INVISIBLE, '').replace(/ {2,}/g, ' ').trim()
}
const codePoints = (s) => Array.from(s).length

// Links: an explicit scheme or www., a known short-link host, or a domain
// with a TLD that isn't also an everyday word ending ("done.me", "go.to",
// "bts.in" read as typos for a missing space, so .me/.to/.in/.be/.us/.co are
// only caught with a path after them).
const LINK = /(https?:\/\/|www\.)|\b(t\.me|bit\.ly|tinyurl\.com|discord\.gg|spotify\.link|youtu\.be|wa\.me)\b|\b[a-z0-9-]{2,}\.(com|net|org|io|gg|ly|app|link|xyz|site|info|kr|page|bio|shop|store)\b|\b[a-z0-9-]+\.(me|to|in|be|us|co|tv|uk)\/\S/i
const EMAIL = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i
// @username: must start with a letter or underscore ("meet @8pm" is fine).
const HANDLE = /(^|[^\w])@[a-z_][a-z0-9._]{2,}/i
// Agent numbers ("AGENT0042", "agent 42", "AGENT-007"). "Agent 3" as a
// casual phrase (one digit) is allowed.
const AGENT_NO = /\bagent\s*[-#_]?\s*\d{2,}\b/i
// Phone numbers: 10+ digits with at most one separator between them, or a
// +country code. Years and counts ("2013 2015", "1000000 streams", "20M")
// are taken out first.
const PHONE = /(\+\d[\d\s().-]{7,}\d)|(\d[\s().-]?){10,}/
const YEARS = /\b(19|20)\d{2}\b/g
const COUNTS = /\b\d[\d,.]*\s*(k|m|b|x|streams?|plays?|views?|times|songs?|tracks?|hours?|hrs?|h|mins?|minutes?|days?|weeks?|%|st|nd|rd|th)\b/gi

// Abuse: matched per word, where a run of single letters ("f u c k") is
// joined back into one word first. Never across ordinary words, so "Who
// reached…" or "jump or not" can't spell anything.
const BLOCKED_ANYWHERE = [
  'nigger', 'nigga', 'faggot', 'retard', 'tranny', 'whore', 'porn', 'nudes', 'onlyfans', 'killyourself',
  'fuck', 'cunt', 'sexting', 'chutiya', 'madarchod', 'bhenchod', 'byeongsin', 'gaesaekki',
  '시발', '씨발', '병신', '개새끼',
]
const BLOCKED_WORDS = ['chink', 'slut', 'nude', 'rape', 'kys', 'hitler', 'nazi', 'bitch', 'dick', 'pussy', 'randi', 'bsdk', 'gandu', 'shibal', 'ssibal']
const BLOCKED_PHRASES = [['kill', 'yourself'], ['kill', 'urself']]
const folded = (s) => s.toLowerCase().normalize('NFKC').replace(/[0@]/g, 'o').replace(/[1!|]/g, 'i').replace(/3/g, 'e').replace(/4/g, 'a').replace(/[5$]/g, 's').replace(/7/g, 't')

function wordsOf(s) {
  const raw = folded(s).split(/[^\p{L}]+/u).filter(Boolean)
  const out = []
  let run = ''
  for (const w of raw) {
    if (Array.from(w).length === 1) { run += w; continue }
    if (run) { out.push(run); run = '' }
    out.push(w)
  }
  if (run) out.push(run)
  return out
}

/** Why a (cleaned) text can't be posted, or null when it can.
 *  @param {string} text @param {number} max */
export function textProblem(text, max) {
  if (!text) return null
  if (codePoints(text) > max) return 'too_long'
  if (EMAIL.test(text)) return 'no_contact'
  if (LINK.test(text)) return 'no_links'
  if (HANDLE.test(text)) return 'no_handles'
  if (AGENT_NO.test(text)) return 'no_agent_ids'
  if (PHONE.test(text.replace(YEARS, ' ').replace(COUNTS, ' '))) return 'no_contact'
  const words = wordsOf(text)
  if (words.some((w) => BLOCKED_ANYWHERE.some((b) => w.includes(b)))) return 'not_allowed'
  if (words.some((w) => BLOCKED_WORDS.includes(w))) return 'not_allowed'
  for (const [a, b] of BLOCKED_PHRASES) if (words.some((w, i) => w === a && words[i + 1] === b)) return 'not_allowed'
  return null
}

export const TEXT_PROBLEM = {
  too_long: 'That’s a little long. Try making it shorter.',
  no_links: 'Links can’t go here. Share playlists with “Share a playlist”.',
  no_contact: 'Leave out phone numbers and emails, so everyone stays safe.',
  no_handles: 'Leave out @usernames. Tap someone’s photo to see their card instead.',
  no_agent_ids: 'Leave out agent numbers. They stay private.',
  not_allowed: 'Some words in there aren’t allowed here.',
}

// Questions that belong with the HT team (Get help), not the board. A soft
// prompt only: the agent can still post.
const HELP_HINT = /\b(my account|log ?in|sign ?in|password|missing (plays?|streams?|xp|cells?)|not (counting|counted)|didn'?t count|doesn'?t count|bug|glitch|error|refund|banned|lost my|can'?t (log|sign)|charged)\b/i
export const looksLikeHelp = (text) => HELP_HINT.test(String(text || ''))

/** A playlist link from one of the four allowed services, cleaned to its
 *  plain form (tracking and extra parameters removed), or null. */
export function parsePlaylistLink(raw) {
  const s = String(raw ?? '').trim()
  if (!s || s.length > 300 || /\s/.test(s)) return null
  let u
  try { u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`) } catch { return null }
  if (u.username || u.password || (u.port && u.port !== '443')) return null
  const host = u.hostname.toLowerCase()
  const id = (v, min, max) => (typeof v === 'string' && v.length >= min && v.length <= max && /^[A-Za-z0-9_-]+$/.test(v) ? v : null)
  if (host === 'open.spotify.com') {
    const m = u.pathname.match(/^\/(?:intl-[a-z-]+\/)?playlist\/([A-Za-z0-9]{22})\/?$/)
    return m ? { url: `https://open.spotify.com/playlist/${m[1]}`, platform: 'spotify' } : null
  }
  if (host === 'music.apple.com') {
    const m = u.pathname.match(/^\/([a-z]{2})\/playlist\/(?:([^/]{1,120})\/)?(pl\.[A-Za-z0-9.-]{6,64})\/?$/)
    if (!m) return null
    const slug = m[2] && /^[\p{L}\p{N}%._-]+$/u.test(m[2]) ? `${m[2]}/` : ''
    return { url: `https://music.apple.com/${m[1]}/playlist/${slug}${m[3]}`, platform: 'apple' }
  }
  if (host === 'music.youtube.com') {
    const list = id(u.searchParams.get('list'), 10, 80)
    return u.pathname === '/playlist' && list ? { url: `https://music.youtube.com/playlist?list=${list}`, platform: 'ytmusic' } : null
  }
  if (host === 'youtube.com' || host === 'www.youtube.com' || host === 'm.youtube.com') {
    const list = id(u.searchParams.get('list'), 10, 80)
    return (u.pathname === '/playlist' || u.pathname === '/watch') && list
      ? { url: `https://www.youtube.com/playlist?list=${list}`, platform: 'youtube' } : null
  }
  return null
}

/* ── Buttons: what the viewer can do with a post ──────────────────────────
 * ctx (built once per board load on the server):
 *   activeDistrictId, activeDistrictName, restored: Set, finished: Set
 *   (districts whose quest the viewer completed), onLeave, onTeam (already
 *   on a team with someone at their district), canStart(districtId, goalId)
 *   → boolean (between districts: ward open, not restored, same quest).
 * The invite itself re-checks everything when the poster taps Invite. */

/** Find teammates: 'ask' | 'busy' (+ reason). */
export function askState(ctx, post) {
  const d = post.districtId
  if (!ctx) return { state: 'busy', reason: 'Open the app to join' }
  if (ctx.finished?.has(d)) return { state: 'busy', reason: 'You finished this quest' }
  if (ctx.activeDistrictId === d) {
    if (ctx.onTeam) return { state: 'busy', reason: 'You’re already on a team here' }
    return { state: 'ask', reason: null }
  }
  if (!ctx.activeDistrictId) {
    if (ctx.onLeave) return { state: 'busy', reason: 'You’re on leave right now' }
    if (ctx.restored?.has(d)) return { state: 'busy', reason: 'You restored this one' }
    if (!ctx.canStart?.(d, post.goalId)) return { state: 'busy', reason: 'This ward isn’t open for you yet' }
    return { state: 'ask', reason: null }
  }
  // Restoring another district: they can still ask, agreeing to join
  // automatically once they restore it (Queued to Join, quest-queue-rules.js).
  if (ctx.canQueue?.(d, post.goalId)) return { state: 'queue', reason: null, after: ctx.activeDistrictName || null }
  return { state: 'busy', reason: `Finish ${ctx.activeDistrictName || 'your district'} to join` }
}

/** Plan ahead: 'count' | 'done' (+ reason). */
export function countState(ctx, post) {
  const d = post.districtId
  if (ctx?.restored?.has(d)) return { state: 'done', reason: 'You restored this one' }
  if (ctx?.finished?.has(d)) return { state: 'done', reason: 'You finished this quest' }
  return { state: 'count', reason: null }
}

/** Progress only from the poster's own card snapshot, only when it is about
 *  this district and they show what they're restoring. */
export function shownPercent(row, districtId) {
  if (row?.showsDistrict === false) return null
  const live = row?.live
  if (!live || !districtId || live.d !== districtId) return null
  const p = Number(live.p)
  return Number.isFinite(p) ? Math.max(0, Math.min(100, Math.round(p))) : null
}

export const STALE_TEXT = {
  team_full: 'Your team is full, so your post closed.',
  quest_ended: 'Your quest ended, so your post closed.',
  left_team: 'You left the team, so your post closed.',
  attempt_ended: 'Your district attempt ended, so your post closed.',
  district_restored: 'You restored that district, so your plan closed.',
  expired: 'Your post reached its time limit and closed.',
  quiet: 'Your post is resting until you’re back. Open HT and stream to bring it back.',
  hidden: 'Your post is being checked by the HT team.',
  paused: 'Posting is paused for your account for now.',
  removed: 'You removed this post.',
  resolved: 'Resolved.',
  team_opened: 'You opened your team, so your plan closed.',
}

export const ERROR_TEXT = {
  paused: 'Posting is paused for your account for now.',
  already_posted: 'You already have a post here. Remove it to post a new one.',
  too_many_today: 'You’ve posted 4 times today. Try again tomorrow.',
  team_already_posted: 'A teammate already posted this team.',
  not_active: 'Stay active to post here: open HT and stream in the last 3 days.',
  no_team: 'Open your team first, then come back.',
  team_full: 'Your team is already full.',
  bad_district: 'You can’t start that district right now.',
  bad_topic: 'Pick a topic first.',
  empty: 'Write something first.',
  has_replies: 'Someone already replied, so this can’t be edited.',
  not_found: 'This post isn’t available any more.',
  own_post: 'That’s your own post.',
  post_closed: 'This post isn’t open any more.',
  cant_join: 'You can’t join this team right now.',
  too_many_asks: 'You’ve asked to join 10 teams today. Try again tomorrow.',
  too_many_plans: 'You’re interested in 3 plans already. Undo one to add another.',
  slow_down: 'That’s a lot of taps. Try again in a bit.',
  closed_for_replies: 'This post is resolved, so replies are closed.',
  link_required: 'Paste a playlist link to share.',
  bad_link: 'Only playlist links from Spotify, Apple Music, YouTube Music or YouTube.',
  no_links: 'Links can’t go in Ask ARMY replies.',
  replies_full: 'Replies are full on this post.',
  reply_limit: 'You’ve replied 3 times here.',
  too_many_reports: 'Thanks. You’ve sent a lot of reports today, so try again tomorrow.',
  bad_reply: 'That reply isn’t available any more.',
  bad_reason: 'Pick a reason first.',
}
export const errorText = (code) => ERROR_TEXT[code] || TEXT_PROBLEM[code] || 'Something went wrong. Try again.'

// Find teammates: the line a team post shows when the agent wrote no message,
// from the team's live open seats (members joined vs seats; an expired or
// pending invite doesn't fill a seat). Null when the team is full.
const NUMBER_WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
export function teamNeedLine(openSeats) {
  const n = Math.floor(Number(openSeats) || 0)
  if (n <= 0) return null
  if (n === 1) return 'Need one more person for our team.'
  return `Need ${NUMBER_WORDS[n] || n} more people for our team.`
}
