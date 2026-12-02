// LOVE IS BLIND? — the streaming tally. Pure: rows in, totals out; the
// Edge Function (love-is-blind.ts, cronLibTally) reads rc_scrobbles and
// writes rc_lib_tally / rc_lib_sync / rc_lib_invites with the result.
//
// Every run recounts the whole window from the source rows, so:
//   * a play is never counted twice across runs (nothing is "added");
//   * a late play (Musicat can be up to a day late) lands on the next run;
//   * play history itself is never changed.
//
// Per agent, in order:
//   1. only plays inside [release, tracking end) of the four event songs
//      (classifyPlay — title AND artist must match; no ISRCs in our feeds);
//   2. one listen reported by two mirroring apps counts once
//      (listen-copies.ts, the same rule the daily rollup uses). It groups
//      by KST day, and this window crosses KST midnight, so timestamps are
//      shifted 10 h for the check only: the whole window then sits inside
//      one "day" and no pair is split at midnight;
//   3. plays closer than MIN_GAP_SEC to the previous counted event play are
//      dropped (one phone plays one song at a time);
//   4. points: 3 per Love Is Blind stream + 1 per completed Rap Line set
//      (lowest of the three Rap Line song counts), every valid stream counts.
import { copyIndexes } from './listen-copies.ts'
import { agentStreamPoints, streamingScores, inviteQualifies, libConfig, teamInvitePoints } from './love-is-blind-rules.js'

export const MIN_GAP_SEC = 60
export const TRACK_IDS = Object.freeze(['lib', 'haegeum', 'wildflower', 'killin'])
export const RAPLINE_IDS = Object.freeze(['haegeum', 'wildflower', 'killin'])
const SHIFT_SEC = 10 * 3600

const norm = (s) => String(s || '').normalize('NFKC').toLowerCase()
  .replace(/[’‘`´]/g, "'").replace(/'/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

const EXCLUDE = /\b(instrumental|inst|remix|sped up|slowed|karaoke|acapella|a cappella|8d|nightcore|cover)\b/

/** Which event song a scrobble is, or null. Title and artist both checked. */
export function classifyPlay(trackName, artistName) {
  const t = norm(trackName)
  const a = ` ${norm(artistName)} `
  if (!t || EXCLUDE.test(t)) return null
  if (t.startsWith('love is blind') && /( code ?kunst | 코드 ?쿤스트 | jung ?kook | 정국 )/.test(a)) return 'lib'
  if ((t.startsWith('haegeum') || t.startsWith('해금')) && /( agust d | agustd | suga | 슈가 | 어거스트 디 )/.test(a)) return 'haegeum'
  if ((t.startsWith('wild flower') || t.startsWith('wildflower') || t.startsWith('들꽃놀이')) && /( rm | 알엠 | kim namjoon )/.test(a)) return 'wildflower'
  if ((t.startsWith('killin it girl') || t.startsWith('killing it girl')) && !/\bsolo\b/.test(t) && /( j hope | jhope | 제이홉 )/.test(a)) return 'killin'
  return null
}

/** Steps 2 and 3 for one agent's plays. shiftSec moves the window inside
 *  one KST "day" for the copy check (the Closer to You window, 09:00–18:00
 *  KST, already is one: it passes 0). */
export function keptPlays(rows, shiftSec = SHIFT_SEC) {
  // 2. cross-feed copies, judged inside one shifted "day".
  const shifted = rows.map((r) => ({ ...r, listened_at: r.listened_at - shiftSec }))
  const copies = copyIndexes(shifted)
  const kept = rows.filter((_, i) => !copies.has(i)).sort((x, y) => x.listened_at - y.listened_at)
  // 3. one song at a time.
  const out = []
  let last = -Infinity
  for (const r of kept) {
    if (r.listened_at - last < MIN_GAP_SEC) continue
    out.push(r)
    last = r.listened_at
  }
  return { plays: out, copies: copies.size, tooClose: kept.length - out.length }
}

/**
 * rows: rc_scrobbles rows (agent_no, track_name, artist_name, listened_at,
 *   source, source_client, source_clients) — already limited to the window
 *   by the caller, filtered again here.
 * teams: Map agent_no → 'love' | 'people' (agents who chose a side).
 * → { agents: Map, summary, stats }
 */
export function tallyEvent({ rows, teams, cfg = libConfig(null), startSec, endSec }) {
  const byAgent = new Map()
  let matched = 0
  let latest = 0
  for (const r of rows || []) {
    const ts = Number(r.listened_at)
    if (!Number.isFinite(ts) || ts < startSec || ts >= endSec) continue
    const track = classifyPlay(r.track_name, r.artist_name)
    if (!track) continue
    matched++
    if (ts > latest) latest = ts
    const list = byAgent.get(r.agent_no) || []
    list.push({ ...r, listened_at: ts, track })
    byAgent.set(r.agent_no, list)
  }
  const agents = new Map()
  let copies = 0
  let tooClose = 0
  for (const [agentNo, list] of byAgent) {
    const k = keptPlays(list)
    copies += k.copies
    tooClose += k.tooClose
    const byTrack = { lib: 0, haegeum: 0, wildflower: 0, killin: 0 }
    for (const p of k.plays) byTrack[p.track]++
    const lib = byTrack.lib
    const rapline = byTrack.haegeum + byTrack.wildflower + byTrack.killin
    const pts = agentStreamPoints({ lib, byTrack }, cfg)
    agents.set(agentNo, {
      agentNo, team: teams.get(agentNo) || null, lib, rapline, byTrack,
      libCounted: pts.libCounted, rapCounted: pts.rapCounted, sets: pts.sets, points: pts.points,
      plays: k.plays.length, times: k.plays.map((p) => [p.track, p.listened_at]),
    })
  }
  const teamsOut = { love: { points: 0, lib: 0, rapline: 0, sets: 0, agents: 0 }, people: { points: 0, lib: 0, rapline: 0, sets: 0, agents: 0 } }
  const combined = { lib: 0, rapline: 0, sets: 0 }
  const byTrack = { lib: 0, haegeum: 0, wildflower: 0, killin: 0 }
  for (const a of agents.values()) {
    combined.lib += a.lib
    combined.rapline += a.rapline
    combined.sets += a.sets
    for (const id of TRACK_IDS) byTrack[id] += a.byTrack[id]
    if (!a.team) continue
    const t = teamsOut[a.team]
    t.points += a.points; t.lib += a.lib; t.rapline += a.rapline; t.sets += a.sets; t.agents += 1
  }
  const scores = streamingScores({ love: teamsOut.love.points, people: teamsOut.people.points })
  return {
    agents,
    summary: { teams: teamsOut, combined, byTrack, scores, latestPlayAt: latest ? new Date(latest * 1000).toISOString() : null },
    stats: { rowsRead: (rows || []).length, matched, copiesRemoved: copies, tooCloseRemoved: tooClose, agents: agents.size },
  }
}

/** Did the invitee stream the same songs at the same moments as the
 *  inviter? (One person, two accounts.) */
export function sameListens(a, b, toleranceSec = 5) {
  if (!a?.times?.length || !b?.times?.length) return 0
  let same = 0
  for (const [track, ts] of a.times) {
    if (b.times.some(([t2, ts2]) => t2 === track && Math.abs(ts2 - ts) <= toleranceSec)) same++
  }
  return same / a.times.length
}

// ── Referral checks ────────────────────────────────────────────────────
// Uses only what sign-up already stores (email, Instagram / X username) and
// the referral rows themselves. Nothing is shown to players; a suspicious
// invite is FLAGGED for admin review (it simply doesn't count yet), never
// rejected automatically. An admin "restore" clears it for good.

export const BURST = Object.freeze({ count: 6, minutes: 10 })

/** Email as one inbox: lowercase, "+tag" dropped, and for Gmail the dots
 *  too (name+1@gmail.com, n.a.m.e@gmail.com → name@gmail.com). */
export function inboxOf(email) {
  const e = String(email || '').trim().toLowerCase()
  const at = e.lastIndexOf('@')
  if (at < 1) return ''
  let local = e.slice(0, at).split('+')[0]
  let domain = e.slice(at + 1)
  if (domain === 'googlemail.com') domain = 'gmail.com'
  if (domain === 'gmail.com') local = local.replace(/\./g, '')
  return local ? `${local}@${domain}` : ''
}

/** A username's "stem": letters only, trailing numbers and separators
 *  dropped (moon.child_2 → moonchild). Short stems never match. */
export function handleStem(h) {
  const s = String(h || '').toLowerCase().replace(/^@/, '').replace(/[0-9._-]+$/g, '').replace(/[^a-z0-9]/g, '')
  return s.length >= 4 ? s : ''
}

/** Why an invite looks like the inviter (or one person behind several
 *  invites) — plain reasons for the admin, no personal data in them. */
export function referralSignals(inv, ctx) {
  const why = []
  const { agents, keys, byInviter } = ctx
  const me = agents.get(inv.invitee)
  const siblings = (byInviter.get(inv.inviter) || []).filter((x) => x.invitee !== inv.invitee)
  if (me && sameListens(me, agents.get(inv.inviter)) >= 0.6) why.push('Same songs at the same times as the inviter')
  if (me && (me.plays || 0) >= 5 && siblings.some((x) => sameListens(me, agents.get(x.invitee)) >= 0.6)) why.push('Same songs at the same times as another invite from this link')
  const k = keys?.get(inv.invitee) || {}
  const ki = keys?.get(inv.inviter) || {}
  const box = inboxOf(k.email)
  if (box && box === inboxOf(ki.email)) why.push('Same email inbox as the inviter')
  if (box && siblings.some((x) => inboxOf(keys?.get(x.invitee)?.email) === box)) why.push('Same email inbox as another invite from this link')
  const stems = (x) => [handleStem(x.handle), handleStem(x.x_handle)].filter(Boolean)
  const mine = stems(k)
  if (mine.length && stems(ki).some((s) => mine.includes(s))) why.push('Username almost the same as the inviter’s')
  // A burst: many sign-ups on one link within a few minutes.
  const t = Date.parse(inv.attributed_at)
  if (Number.isFinite(t)) {
    const near = (byInviter.get(inv.inviter) || []).filter((x) => Math.abs(Date.parse(x.attributed_at) - t) <= BURST.minutes * 60_000)
    if (near.length >= BURST.count) why.push(`${near.length} sign-ups on this link within ${BURST.minutes} minutes`)
  }
  return why
}

/**
 * Invite outcomes from the tally. invites: rc_lib_invites rows; keys: what
 * sign-up stored per agent ({ email, handle, x_handle }), optional. Returns
 * the rows whose status / points / note change. Rejected stays rejected; an
 * invite an admin cleared (note starting "cleared") isn't re-flagged.
 */
export function inviteUpdates(invites, agents, cfg = libConfig(null), nowIso = new Date().toISOString(), keys = null) {
  const next = new Map()
  const byInviter = new Map()
  for (const inv of invites || []) { if (inv.status !== 'rejected') byInviter.set(inv.inviter, [...(byInviter.get(inv.inviter) || []), inv]) }
  const ctx = { agents, keys, byInviter }
  for (const inv of invites || []) {
    if (inv.status === 'rejected') continue
    const mine = agents.get(inv.invitee)
    const ok = inviteQualifies({ plays: mine?.plays || 0, libPlays: mine?.lib || 0 }, cfg)
    const cleared = /^cleared/i.test(inv.note || '')
    const why = ok && !cleared && inv.inviter !== inv.invitee ? referralSignals(inv, ctx) : []
    const self = inv.inviter === inv.invitee
    const status = self ? 'flagged' : !ok ? 'pending' : why.length ? 'flagged' : 'qualified'
    const note = self ? 'Invited themselves' : why.length ? why.join(' · ') : inv.note || null
    next.set(inv.invitee, { ...inv, status, qualified_at: status === 'qualified' ? inv.qualified_at || nowIso : null, note })
  }
  // Points: +1 for every qualified invite, no maximum.
  for (const inv of next.values()) inv.points = inv.status === 'qualified' ? cfg.invite.pointsEach : 0
  const before = new Map((invites || []).map((i) => [i.invitee, i]))
  return [...next.values()].filter((i) => {
    const b = before.get(i.invitee)
    return !b || b.status !== i.status || (b.points || 0) !== i.points || (b.note || null) !== (i.note || null)
  }).map(({ invitee, status, points, qualified_at, note }) => ({ invitee, status, points, qualified_at, note }))
}

/** Each team's invite points after this run's invite updates: the stored
 *  invites with the updates applied, credited to the inviter's side. */
export function inviteTeamTotals(invites, updates, teams, cfg = libConfig(null)) {
  const byInvitee = new Map((invites || []).map((i) => [i.invitee, { ...i }]))
  for (const u of updates || []) Object.assign(byInvitee.get(u.invitee) || {}, u)
  return teamInvitePoints([...byInvitee.values()], (a) => teams.get(a) || null, cfg)
}
