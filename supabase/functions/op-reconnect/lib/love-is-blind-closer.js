// IS LOVE BLIND? — "Closer to You", the pre-release mission (Dec 3, 2026).
//
// SERVER ONLY. Never import this from js/: the browser bundle would carry
// the letter and the mission before 05:30 IST. The game gets the mission
// from getLibEvent (`closer`), and only once it has started.
//
// Window: Dec 3 05:30 → 14:30 IST = 00:00 → 09:00 UTC. 00:00 UTC is the start
// of Spotify's streaming day (Spotify: "a streaming day runs from 12:00 AM
// to 11:59 PM UTC"), so the mission opens with the new chart day and ends
// the moment Love Is Blind is out (its own window starts at 14:30), so the
// two never overlap in time.
//
// Scoring (owner, Dec 2): +1 team point per eligible validated stream, the
// same copy / too-close rules as the event tally (love-is-blind-tally.js,
// tallyCloser). Late plays count by their real listened_at; points stay
// after the mission ends. Opening the letter is not needed for points.
//
// Eligible: Jung Kook's solo discography, official collaborations
// featuring him, his solo tracks released under BTS (Euphoria, Begin,
// My Time, Still With You), official remixes and alternate versions, and
// "SWIM with Jung Kook" versions. Not: instrumentals / karaoke / covers,
// spoken audio, commentary, intros, BTS group tracks, and the four event
// songs (Love Is Blind and the Rap Line), which belong to the main battle.
import { classifyPlay, keptPlays } from './love-is-blind-tally.js'

export const CLOSER = Object.freeze({
  id: 'closer',
  startsAt: '2026-12-03T05:30:00+05:30',
  endsAt: '2026-12-03T14:30:00+05:30',
  pointsEach: 1,
})
export const closerStartMs = () => Date.parse(CLOSER.startsAt)
export const closerEndMs = () => Date.parse(CLOSER.endsAt)

// ── Catalogue ──────────────────────────────────────────────────────────

const norm = (s) => String(s || '').normalize('NFKC').toLowerCase()
  .replace(/[’‘`´]/g, "'").replace(/'/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

const JK = /( jung ?kook | 정국 | 전정국 )/
const BTS = /( bts | 방탄소년단 | bangtan boys )/
// His solo songs released as BTS tracks (title starts with one of these).
export const BTS_SOLO = Object.freeze(['euphoria', 'begin', 'my time', '시차', 'still with you'])
// Versions that are not him singing, and spoken / talk tracks.
const NOT_SONG = /\b(instrumental|inst|karaoke|acapella|a cappella|8d|nightcore|cover|commentary|interview|message|intro|introduction|skit|speech|spoken|talk)\b/

/** Is this scrobble a Closer to You stream? Title and artist both read. */
export function isCloserPlay(trackName, artistName) {
  const t = norm(trackName)
  const a = ` ${norm(artistName)} `
  if (!t || NOT_SONG.test(t)) return false
  // The four event songs stay with the main battle (no double counting).
  if (classifyPlay(trackName, artistName)) return false
  if (JK.test(a)) return true // his own releases and collaborations credited to him
  if (JK.test(` ${t} `)) return true // "(feat. Jung Kook)", "(with Jung Kook…)", "SWIM with Jung Kook"
  if (BTS.test(a) && BTS_SOLO.some((x) => t === x || t.startsWith(`${x} `))) return true
  return false
}

/** PostgREST `or` filter: a superset of isCloserPlay, applied in SQL so only
 *  candidate rows are read. */
export const CLOSER_SQL_OR = [
  'artist_name.ilike.*jung*kook*', 'artist_name.ilike.*정국*',
  'track_name.ilike.*jung*kook*', 'track_name.ilike.*정국*',
  'track_name.ilike.euphoria*', 'track_name.ilike.begin*', 'track_name.ilike.my*time*',
  'track_name.ilike.시차*', 'track_name.ilike.still*with*you*',
].join(',')

// For the report and the tests: the releases this covers today. Matching is
// by the rules above, so a new official version needs no list change.
export const CLOSER_TRACKS = Object.freeze([
  'Seven (feat. Latto) — Explicit, Clean, Instrumental excluded; Weekday / Summer / Band / Island / Alesso remixes',
  '3D (feat. Jack Harlow) — incl. Alternate Ver. and the Justin Timberlake remix',
  'Standing Next to You — incl. Usher remix, Future Funk / Band Ver.',
  'GOLDEN: Closer to You (feat. Major Lazer), Yes or No, Please Don’t Change (feat. DJ Snake), Hate You, Somebody, Too Sad to Dance, Shot Glass of Tears',
  'Never Let Go', 'Dreamers (FIFA World Cup Qatar 2022)', 'Stay Alive (Prod. SUGA of BTS)', 'Still With You',
  'Left and Right (Charlie Puth feat. Jung Kook)', 'Too Much (The Kid LAROI, Jung Kook, Central Cee)',
  'BTS-released solos: Euphoria, Begin, My Time (시차), Still With You',
  'SWIM with Jung Kook — every version credited that way (the catalogue has “Acoustic Lofi Remix”)',
])

// ── Tally ──────────────────────────────────────────────────────────────

/**
 * rows: rc_scrobbles rows (any window; filtered to the mission here).
 * teams: Map agent_no → 'love' | 'people'.
 * → { agents: Map agent → { closer, closerPoints, team }, summary, stats }
 * The same copy and one-song-at-a-time rules as the event tally, run on the
 * mission's plays alone (the two windows never touch).
 */
export function tallyCloser({ rows, teams, startSec = Math.floor(closerStartMs() / 1000), endSec = Math.floor(closerEndMs() / 1000) }) {
  const byAgent = new Map()
  let matched = 0
  let latest = 0
  for (const r of rows || []) {
    const ts = Number(r.listened_at)
    if (!Number.isFinite(ts) || ts < startSec || ts >= endSec) continue
    if (!isCloserPlay(r.track_name, r.artist_name)) continue
    matched++
    if (ts > latest) latest = ts
    const list = byAgent.get(r.agent_no) || []
    list.push({ ...r, listened_at: ts })
    byAgent.set(r.agent_no, list)
  }
  const agents = new Map()
  const out = { love: { streams: 0, points: 0, agents: 0 }, people: { streams: 0, points: 0, agents: 0 } }
  let copies = 0
  let tooClose = 0
  let streams = 0
  for (const [agentNo, list] of byAgent) {
    const k = keptPlays(list, 0)
    copies += k.copies
    tooClose += k.tooClose
    const n = k.plays.length
    const team = teams.get(agentNo) || null
    agents.set(agentNo, { agentNo, team, closer: n, closerPoints: n * CLOSER.pointsEach })
    streams += n
    if (team && out[team]) { out[team].streams += n; out[team].points += n * CLOSER.pointsEach; out[team].agents += n ? 1 : 0 }
  }
  return {
    agents,
    summary: { teams: out, combined: { streams }, latestPlayAt: latest ? new Date(latest * 1000).toISOString() : null },
    stats: { matched, copiesRemoved: copies, tooCloseRemoved: tooClose, agents: agents.size },
  }
}

/** Event tally agents + Closer agents → one rc_lib_tally row list (an agent
 *  with only mission plays gets zeros for the event songs). */
export function mergeTally(eventAgents, closerAgents) {
  const out = new Map()
  for (const [a, t] of eventAgents) out.set(a, { ...t, closer: 0, closerPoints: 0 })
  for (const [a, c] of closerAgents) {
    const base = out.get(a) || { agentNo: a, team: c.team, lib: 0, rapline: 0, byTrack: { lib: 0, haegeum: 0, wildflower: 0, killin: 0 }, libCounted: 0, rapCounted: 0, sets: 0, points: 0, plays: 0, times: [] }
    out.set(a, { ...base, closer: c.closer, closerPoints: c.closerPoints })
  }
  return [...out.values()]
}

// ── What the game gets ─────────────────────────────────────────────────
// The owner's wording (closer-to-you-spec.md), word for word.
export const CLOSER_LETTER = Object.freeze({
  envelope: 'A little something before we fall...',
  note: 'You’ve got a love letter.',
  cta: 'Break the seal ♡',
  kicker: '♡ PRE-RELEASE MISSION ♡',
  title: 'Closer to You',
  greeting: 'Dear ARMY,',
  lines: Object.freeze(['Every stream brings us closer to Love Is Blind.', 'Stream Jungkook’s discography while we wait for the release.']),
  rule: 'Every eligible stream: +1 team point',
  starts: 'Starts: Dec 3 · 5:30 AM IST',
  ends: 'Ends: Dec 3 · 2:30 PM IST',
  playlist: Object.freeze({ label: '♫ This Is Jung Kook ↗', url: 'https://open.spotify.com/playlist/37i9dQZF1DXdVUsw2RlcPf?si=yCVDR_X2TN6GawhPlkqMwg' }),
  signoff: 'With love, HT ♡',
})

const whole = (x) => Math.max(0, Math.floor(Number(x) || 0))

/**
 * The mission for getLibEvent, or null. Nothing at all before the start
 * (not even that a mission exists), and only for agents with a side.
 * mine: the caller's rc_lib_tally row; summary: rc_lib_sync.summary.
 */
export function closerMission(nowMs, { team, mine, summary }) {
  if (!team || nowMs < closerStartMs()) return null
  const t = summary?.closer?.teams?.[team] || {}
  // A tally row counts for the side it was counted under (same rule as the hub).
  const own = mine && (!mine.team || mine.team === team) ? mine : null
  return {
    id: CLOSER.id,
    title: CLOSER_LETTER.title,
    status: nowMs < closerEndMs() ? 'active' : 'completed',
    startsAt: new Date(closerStartMs()).toISOString(),
    endsAt: new Date(closerEndMs()).toISOString(),
    pointsEach: CLOSER.pointsEach,
    letter: CLOSER_LETTER,
    me: { streams: whole(own?.closer), points: whole(own?.closer_points) },
    team: { streams: whole(t.streams), points: whole(t.points), agents: whole(t.agents) },
  }
}

/** Both sides together, for the venue and the City card: the mission's
 *  streams and how many ARMYs on a side have one counted. Every agent gets
 *  it (no names, nothing per agent), from the summary the tally already
 *  wrote. null before 05:30 IST. */
export function closerVenue(nowMs, summary) {
  if (nowMs < closerStartMs()) return null
  const t = summary?.closer?.teams || {}
  const sum = (k) => whole(t.love?.[k]) + whole(t.people?.[k])
  return {
    status: nowMs < closerEndMs() ? 'active' : 'completed',
    startsAt: new Date(closerStartMs()).toISOString(),
    endsAt: new Date(closerEndMs()).toISOString(),
    streams: sum('streams'),
    agents: sum('agents'),
    // When the newest mission play was heard (the venue's "streams coming in").
    latestPlayAt: summary?.closer?.latestPlayAt || null,
  }
}
