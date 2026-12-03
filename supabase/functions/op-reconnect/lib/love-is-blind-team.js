// IS LOVE BLIND? — the Team Hub (Streaming Battle → Team): Overview and
// Members for the caller's own side, and that side's private group chat.
// Plain JS over the event `store` (love-is-blind.ts is the Supabase adapter).
//
// Isolation, in one place:
//   * agentNo is only ever the session-verified caller (index.ts), and the
//     side is always read from the caller's own member row. No call here
//     takes a team parameter.
//   * The SQL functions (migration 20261202150000) check the side again for
//     every send, reply, reaction, report and read marker.
//   * Responses never carry agent numbers, tracker names, tracker usernames,
//     PINs, the CHOEAEDOL username or exact play times: booleans, counts and
//     a coarse "last play" bucket only.
//   * Instagram / X usernames still follow the event's opt-in switch
//     (socials_public) until the global social identity system takes over.
//
// Scoring: nothing is counted or awarded here. A teammate's points are
// their tally streaming points + Closer to You points + invite points + the
// CHOEAEDOL point, with
// the same rules as the team score (overallScores), so the member list adds
// up to the Scoreboard.
import { checkChatText, CHAT_MAX } from './battle-text-filter.js'
import { libConfig, eventPhase, TEAM_REACTIONS, GDA_POINT, MUSIC_LINK_RE, MUSIC_LINKS_MAX } from './love-is-blind-rules.js'
import { socialsOf } from './love-is-blind-battle.js'
import { closerStartMs } from './love-is-blind-closer.js'

const fail = (error, extra = {}) => ({ success: false, error, ...extra })
const agentOf = (p) => String(p?.agentNo || '').trim().toUpperCase()
const idOf = (v) => (Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : null)
export const TEAM_FEED_LIMIT = 100
export const TEAM_OVERLAP = 40
export const UNREAD_CAP = 10
export const RECORDING_HOURS = 48
export const PIN_MAX = 300
export const MENTION_MAX = 5
export const MENTION_BELL_MAX = 3
const KEY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PH = (i) => `mntnq${i}z`

/** A message with @mentions through the chat filter. The filter blocks typed
 *  @handles, so each picked "@Codename" (already checked: an own-side
 *  teammate, label = "@" + their codename) is swapped for a neutral
 *  placeholder while the rest is screened, then put back; a typed @handle
 *  that wasn't picked still fails. Returns the checker's result plus
 *  mentions [{ key, agentNo, pos, len }] (UTF-16 offsets into value). */
export function withMentions(raw, picks, check = checkChatText) {
  let body = String(raw ?? '')
  // Each protected piece becomes a neutral placeholder while the filter runs:
  // picked @mentions, and up to MUSIC_LINKS_MAX Spotify / Apple Music links.
  const tokens = []
  picks.forEach((p, i) => {
    const at = body.indexOf(p.label)
    if (at < 0) return
    const ph = PH(i)
    body = body.slice(0, at) + ph + body.slice(at + p.label.length)
    tokens.push({ ph, text: p.label, mention: p })
  })
  let n = 0
  body = body.replace(new RegExp(MUSIC_LINK_RE.source, 'g'), (url) => {
    if (n >= MUSIC_LINKS_MAX) return url
    const ph = `mlnkq${n++}z`
    tokens.push({ ph, text: url })
    return ph
  })
  const res = check(body)
  if (!res.ok) return res
  let value = ''
  let rest = res.value
  const mentions = []
  for (;;) {
    let next = null
    for (const t of tokens) { const at = rest.indexOf(t.ph); if (at >= 0 && (!next || at < next.at)) next = { at, t } }
    if (!next) break
    value += rest.slice(0, next.at)
    if (next.t.mention) mentions.push({ key: next.t.mention.key, agentNo: next.t.mention.agentNo, pos: value.length, len: next.t.text.length })
    value += next.t.text
    rest = rest.slice(next.at + next.t.ph.length)
  }
  value += rest
  if ([...value].length > CHAT_MAX) return { ok: false, reason: 'too_long' }
  return { ok: true, value, mentions }
}

/** A side's pins (newest first), from rc_lib_room.team_pins. An older single
 *  { body, at } pin reads as a one-item list. */
export const PIN_LIMIT = 3
export function teamPinsOf(room, team) {
  const v = room?.team_pins?.[team]
  const list = Array.isArray(v) ? v : v?.body ? [{ id: 'p0', ...v }] : []
  return list.filter((p) => p && p.body).slice(0, PIN_LIMIT).map((p) => ({
    id: String(p.id || 'p0'), body: String(p.body), at: p.at || null,
    messageId: Number.isSafeInteger(Number(p.messageId)) && Number(p.messageId) > 0 ? Number(p.messageId) : null,
    by: p.by ? String(p.by) : null,
  }))
}

export const TEAM_REPORT_REASONS = Object.freeze(['harassment', 'hate', 'sexual', 'personal_info', 'spam', 'other'])

/** "now" | "hour" | "h:N" | "d:N" — never an exact time. */
export function lastPlayBucket(lastSec, nowMs) {
  const s = Number(lastSec)
  if (!Number.isFinite(s) || s <= 0) return null
  const min = Math.max(0, (nowMs / 1000 - s) / 60)
  if (min < 10) return 'now'
  if (min < 60) return `m:${Math.floor(min / 10) * 10}`
  if (min < 24 * 60) return `h:${Math.floor(min / 60)}`
  return `d:${Math.floor(min / 1440)}`
}

/** One teammate's status. Before the song is out nobody can have streamed,
 *  so it's readiness only: ready (source saved and recording), quiet (saved,
 *  nothing recorded in 48 h) or nosource. After: streamed when an event
 *  stream has counted. */
export function isRecording(row, nowMs) {
  const last = Number(row.last_play)
  return Number.isFinite(last) && last > 0 && nowMs / 1000 - last <= RECORDING_HOURS * 3600
}
export function memberState(row, nowMs, pre) {
  const streams = (Number(row.lib_counted) || 0) + (Number(row.rap_counted) || 0)
  if (!pre && streams > 0) return 'streamed'
  if (!row.source_saved) return 'nosource'
  return isRecording(row, nowMs) ? 'ready' : 'quiet'
}

/** Rows from rc_lib_team_hub → the hub payload (no agent numbers). */
export function shapeHub(rows, { agentNo, names, socials, cfg, nowMs, pre, identity = false, closer = false }) {
  const each = cfg.invite.pointsEach
  const members = rows.map((r) => {
    const streams = (Number(r.lib_counted) || 0) + (Number(r.rap_counted) || 0)
    const streamPoints = Number(r.stream_points) || 0
    const qualified = Number(r.qualified) || 0
    const invitePoints = qualified * each
    const gdaPoints = r.gda ? GDA_POINT : 0
    // Closer to You (pre-release mission): only once it has started.
    const closerStreams = closer ? Number(r.closer) || 0 : 0
    const closerPoints = closer ? Number(r.closer_points) || 0 : 0
    const s = identity || r.socials_public ? socialsOf(socials.get(r.agent_no)) : {}
    return {
      mine: r.agent_no === agentNo,
      // Stable member key, for @mentions (never an agent number).
      key: r.member_key || null,
      codename: names.get(r.agent_no)?.name || 'Agent',
      avatar: names.get(r.agent_no)?.avatar || null,
      ...s,
      state: memberState(r, nowMs, pre),
      recording: isRecording(r, nowMs),
      lastPlay: lastPlayBucket(r.last_play, nowMs),
      sourceSaved: !!r.source_saved,
      gda: !!r.gda,
      streams, libStreams: Number(r.lib_counted) || 0, rapStreams: Number(r.rap_counted) || 0,
      streamPoints, invitePoints, gdaPoints, points: streamPoints + invitePoints + gdaPoints + closerPoints,
      ...(closer ? { closerStreams, closerPoints } : {}),
      invited: Number(r.invited) || 0, qualified,
    }
  }).sort((a, b) => (b.mine - a.mine) || (b.points - a.points) || (b.streams - a.streams) || a.codename.localeCompare(b.codename))
  const n = (f) => members.filter(f).length
  const sum = (k) => members.reduce((t, m) => t + m[k], 0)
  const totals = {
    members: members.length,
    streams: sum('streams'),
    streamed: n((m) => m.streams > 0),
    sourceSaved: n((m) => m.sourceSaved),
    recording: n((m) => m.sourceSaved && m.recording),
    ready: n((m) => m.state === 'ready' || m.state === 'streamed'),
    gda: n((m) => m.gda),
    invited: sum('invited'),
    qualified: sum('qualified'),
    points: { streaming: sum('streamPoints'), invites: sum('invitePoints'), gda: sum('gdaPoints'), ...(closer ? { closer: sum('closerPoints') } : {}) },
    ...(closer ? { closerStreams: sum('closerStreams') } : {}),
  }
  return { members, totals }
}

/** One of the caller's invites, for "Your invites": what the invitee has
 *  done so far and, if not qualified yet, exactly what is missing. Reads the
 *  same numbers the invite check uses (inviteUpdates: kept event-song plays
 *  and Love Is Blind plays from the tally), never changes them. `r` is the
 *  invitee's Team Hub row (null when they haven't picked a side). No agent
 *  numbers, exact times or review notes leave the server. */
export function inviteDetail(inv, r, { cfg, nowMs, pre, ended, closer, name, social }) {
  const min = cfg.invite.minPlays
  const minLib = cfg.invite.minLibPlays
  const plays = r ? (Number(r.lib) || 0) + (Number(r.rapline) || 0) : 0
  const lib = r ? Number(r.lib) || 0 : 0
  const st = inv.status === 'flagged' ? 'checking' : inv.status === 'rejected' ? 'notcounted' : inv.status === 'qualified' ? 'qualified' : r ? 'pending' : 'noside'
  const source = !!r?.source_saved
  const needPlays = Math.max(0, min - plays)
  const needLib = Math.max(0, minLib - lib)
  const s = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`
  let reason
  if (st === 'qualified') reason = `Qualified · +${cfg.invite.pointsEach} for your team`
  else if (st === 'notcounted') reason = 'Not counted after a check by the hosts.'
  else if (st === 'checking') reason = 'Enough streams. The hosts are checking this invite before it counts.'
  else if (st === 'noside') reason = 'Hasn’t picked a side yet. Their streams count once they join a team.'
  else if (pre) reason = source ? 'Ready. Qualifying starts when Love Is Blind is out (2:30 PM IST).' : 'No streaming source saved yet. They need one before Love Is Blind is out (2:30 PM IST).'
  else if (!needPlays && !needLib) reason = ended ? 'Enough streams. Confirming at the final count.' : 'Enough streams. Confirming at the next count (every 5 minutes).'
  else {
    const want = needPlays
      ? `${s(needPlays, 'more event-song stream')}${needLib ? `, including ${s(needLib, 'Love Is Blind stream')}` : ''}`
      : s(needLib, 'Love Is Blind stream')
    reason = ended ? `Streaming has closed. They were ${want} short.` : !source && !plays ? `No streaming source saved, so their streams can’t be counted yet. Needs ${want}.` : `Needs ${want}.`
  }
  return {
    codename: name?.name || 'New agent',
    avatar: name?.avatar || null,
    ...social,
    status: st,
    reason,
    team: r ? (r.team || null) : null,
    sourceSaved: source,
    lastPlay: r ? lastPlayBucket(r.last_play, nowMs) : null,
    recording: r ? isRecording(r, nowMs) : false,
    gda: !!r?.gda,
    closerStreams: closer && r ? Number(r.closer) || 0 : null,
    libStreams: pre ? null : lib,
    progress: { plays: pre ? 0 : plays, min, lib: pre ? 0 : lib, minLib },
    at: inv.attributed_at || null,
  }
}

export function createLibTeam(store, clock = () => Date.now(), config = async () => libConfig(await store.config())) {
  async function me(agentNo) {
    const m = agentNo ? await store.member(agentNo) : null
    return m?.team ? m : null
  }
  const chatOpen = (cfg, now) => cfg.enabled && now < Date.parse(cfg.trackingEndsAt)

  // ── Hub ─────────────────────────────────────────────────────────────

  /** Overview + Members for the caller's own side (cached per side). */
  async function teamHub(params) {
    const agentNo = agentOf(params)
    const cfg = await config()
    if (!cfg.enabled) return fail('event_off')
    const mine = await me(agentNo)
    if (!mine) return fail('team_required')
    if (!await store.throttle(`lib-hub:${agentNo}`, 40, 60)) return fail('slow_down')
    const now = clock()
    const pre = eventPhase(cfg, now) === 'pre'
    // Once the global social identity system is live, everyone's chosen
    // username shows and the event's own opt-in switch goes away.
    const identity = !!await store.socialIdentityLive?.()
    const { rows, names, socials } = await store.teamHubData(mine.team, identity)
    const closer = now >= closerStartMs()
    const { members, totals } = shapeHub(rows, { agentNo, names, socials, cfg, nowMs: now, pre, identity, closer })
    const own = identity ? {} : socialsOf((await store.socials([agentNo])).get(agentNo))
    return {
      success: true,
      team: mine.team,
      pre,
      closer,
      members,
      totals,
      // The opt-in switch stays until the global social identity system is live.
      socials: identity ? { identity: true, on: true, has: {} } : { on: !!mine.socials_public, has: { instagram: !!own.instagram, x: !!own.x } },
    }
  }

  /** "Your invites", in detail (Event Pass → Invite). The caller's own
   *  invites only. Reads the two sides' Team Hub data (cached 60 s, shared
   *  with the Team Hub) and one batch of names for invitees without a side:
   *  no per-invitee queries. */
  async function inviteDetails(params) {
    const agentNo = agentOf(params)
    const cfg = await config()
    if (!cfg.enabled) return fail('event_off')
    const mine = await me(agentNo)
    if (!mine) return fail('team_required')
    if (!await store.throttle(`lib-inv:${agentNo}`, 30, 60)) return fail('slow_down')
    const now = clock()
    const phase = eventPhase(cfg, now)
    const pre = phase === 'pre'
    const ended = phase === 'finalizing' || phase === 'final'
    const invites = (await store.invitesBy(agentNo)).slice(0, 200)
    if (!invites.length) return { success: true, pre, invites: [] }
    const identity = !!await store.socialIdentityLive?.()
    const rows = new Map(); const names = new Map(); const socials = new Map()
    for (const team of ['love', 'people']) {
      const d = await store.teamHubData(team, identity)
      for (const r of d.rows) rows.set(r.agent_no, { ...r, team })
      for (const [k, v] of d.names) names.set(k, v)
      for (const [k, v] of d.socials) socials.set(k, v)
    }
    const missing = invites.map((i) => i.invitee).filter((a) => !names.has(a))
    if (missing.length) for (const [k, v] of await store.profiles(missing)) names.set(k, v)
    const closer = now >= closerStartMs()
    const list = invites.map((inv) => {
      const r = rows.get(inv.invitee) || null
      // Usernames follow the same rule as the Team Hub; none without a side.
      const social = r && (identity || r.socials_public) ? socialsOf(socials.get(inv.invitee)) : {}
      return inviteDetail(inv, r, { cfg, nowMs: now, pre, ended, closer, name: names.get(inv.invitee), social })
    })
    return { success: true, pre, ended, closer, invites: list }
  }

  // ── Chat ────────────────────────────────────────────────────────────

  /** What getLibEvent carries for the Team tab badge (own side only). */
  async function teamChatSummary(cfg, now, member, agentNo) {
    if (!member?.team) return null
    const room = await store.room()
    const [unread, mentions] = await Promise.all([store.teamUnread(member.team, Number(member.team_read_id) || 0, agentNo, UNREAD_CAP), mentionBell(member, agentNo)])
    return { topic: room?.team_topics?.[member.team] || null, unread, mentions, open: chatOpen(cfg, now) && !room?.team_paused }
  }

  /** The bell's "mentioned you" list: newest unread mentions (after the read
   *  marker) of this agent, still visible, own side. One indexed read, and
   *  two small ones only when there is something to show. */
  async function mentionBell(member, agentNo) {
    if (!store.unreadMentions) return []
    const ids = await store.unreadMentions(agentNo, Number(member.team_read_id) || 0, MENTION_BELL_MAX)
    if (!ids.length) return []
    const rows = (await store.teamMessagesByIds(ids)).filter((m) => m.team === member.team && m.status === 'visible' && m.agent_no !== agentNo)
    const names = await store.profiles(rows.map((m) => m.agent_no))
    return rows.sort((a, b) => b.id - a.id).map((m) => ({ id: m.id, by: names.get(m.agent_no)?.name || 'Agent', snippet: String(m.body).slice(0, 70) }))
  }

  /** The bell's count after a doorbell ring: own side's unread messages
   *  from others (same capped count getLibEvent carries). Two small reads. */
  async function teamUnreadCount(params) {
    const agentNo = agentOf(params)
    if (!await store.throttle(`lib-tun:${agentNo}`, 6, 60)) return fail('slow_down')
    const mine = await me(agentNo)
    if (!mine?.team) return { success: true, unread: 0 }
    const [unread, mentions] = await Promise.all([store.teamUnread(mine.team, Number(mine.team_read_id) || 0, agentNo, UNREAD_CAP), mentionBell(mine, agentNo)])
    return { success: true, unread, mentions }
  }

  async function shape(rows, agentNo, team) {
    const ids = [...new Set(rows.map((m) => m.agent_no))]
    const replyIds = [...new Set(rows.map((m) => m.reply_to).filter(Boolean))]
    const [profiles, repliesRaw, reacts, ments] = await Promise.all([store.profiles(ids), store.teamMessagesByIds(replyIds), store.teamReactions(rows.map((m) => m.id), agentNo), store.teamMentions ? store.teamMentions(rows.map((m) => m.id)) : []])
    // Mentions show the member's current codename (stored by member key).
    const missing = [...new Set(ments.map((x) => x.agent_no))].filter((a) => !profiles.has(a))
    const mnames = missing.length ? await store.profiles(missing) : new Map()
    const mentionsOf = new Map()
    for (const x of ments) {
      const list = mentionsOf.get(Number(x.message_id)) || []
      list.push({ pos: Number(x.pos), len: Number(x.len), key: x.member_key, name: (profiles.get(x.agent_no) || mnames.get(x.agent_no))?.name || 'Agent', me: x.agent_no === agentNo })
      mentionsOf.set(Number(x.message_id), list)
    }
    // Belt and braces: a reply can only ever show a message of this side.
    const replies = repliesRaw.filter((m) => m.team === team)
    const rp = await store.profiles(replies.map((m) => m.agent_no))
    const byId = new Map(replies.map((m) => [m.id, m]))
    return rows.filter((m) => m.team === team).map((m) => {
      const re = m.reply_to ? byId.get(m.reply_to) : null
      return {
        id: m.id, team: m.team, body: m.body, at: m.created_at, mine: m.agent_no === agentNo,
        codename: profiles.get(m.agent_no)?.name || 'Agent', avatar: profiles.get(m.agent_no)?.avatar || null,
        reactions: reacts.counts.get(m.id) || {},
        myReactions: reacts.mine.get(m.id) || [],
        ...(mentionsOf.has(m.id) ? { mentions: mentionsOf.get(m.id).sort((a, b) => a.pos - b.pos) } : {}),
        replyTo: re ? { id: re.id, codename: rp.get(re.agent_no)?.name || 'Agent', body: re.status === 'visible' ? String(re.body).slice(0, 80) : null } : null,
      }
    })
  }

  /** Newest messages of the caller's side (or only those after `after`).
   *  Fetching the newest marks them read. */
  async function teamChatFeed(params) {
    const agentNo = agentOf(params)
    const now = clock()
    const cfg = await config()
    if (!cfg.enabled) return fail('event_off')
    const mine = await me(agentNo)
    if (!mine) return fail('team_required')
    const after = idOf(params?.after)
    const [rows, hidden, room] = await Promise.all([
      // Overlap re-reads the last ids (a lower id can commit after a higher one).
      store.teamMessages(mine.team, after ? Math.max(0, after - TEAM_OVERLAP) : null, TEAM_FEED_LIMIT),
      store.teamHiddenIds(mine.team),
      store.room(),
    ])
    const messages = await shape(rows, agentNo, mine.team)
    const newest = messages.length ? messages[messages.length - 1].id : 0
    const readBefore = Number(mine.team_read_id) || 0
    if (newest > readBefore) await store.teamRead(agentNo, newest)
    const pins = teamPinsOf(room, mine.team)
    return {
      success: true,
      team: mine.team,
      open: chatOpen(cfg, now),
      paused: !!room?.team_paused,
      closesAt: cfg.trackingEndsAt,
      serverNow: new Date(now).toISOString(),
      mutedUntil: mine.chat_muted_until && Date.parse(mine.chat_muted_until) > now ? mine.chat_muted_until : null,
      pins,
      pin: pins[0] ? { body: pins[0].body, at: pins[0].at } : null,
      // Where the "new" line goes: the first message after what you'd read.
      readBefore,
      messages,
      reactions: after ? Object.fromEntries((await store.teamReactions(await store.teamRecentIds(mine.team, 40), agentNo)).counts) : undefined,
      hidden,
      more: !after && rows.length === TEAM_FEED_LIMIT,
    }
  }

  async function teamChatSend(params) {
    const agentNo = agentOf(params)
    const cfg = await config()
    if (!cfg.enabled) return fail('event_off')
    if (!chatOpen(cfg, clock())) return fail('room_closed')
    const picks = Array.isArray(params?.mentions) && params.mentions.length ? await mentionPicks(params.mentions, agentNo) : { team: null, list: [] }
    const text = withMentions(params?.body, picks.list)
    if (!text.ok) return fail('chat_text', { reason: text.reason })
    const res = await store.teamSend({ agentNo, body: text.value, replyTo: idOf(params?.replyTo), closesAt: cfg.trackingEndsAt })
    if (!res?.ok) return fail(res?.error || 'server_error', { ...(res?.wait ? { wait: Number(res.wait) } : {}), ...(res?.until ? { until: res.until } : {}) })
    if (text.mentions.length && picks.team) {
      await store.insertMentions(text.mentions.map((x) => ({ message_id: res.id, member_key: x.key, agent_no: x.agentNo, team: picks.team, pos: x.pos, len: x.len }))).catch(() => {})
    }
    return { success: true, id: res.id }
  }

  /** The teammates picked from the @ list: own side only, not yourself, at
   *  most MENTION_MAX, and each label must be "@" + their codename now. */
  async function mentionPicks(raw, agentNo) {
    const mine = await me(agentNo)
    if (!mine?.team) return { team: null, list: [] }
    const want = []
    for (const p of raw.slice(0, MENTION_MAX * 2)) {
      const key = String(p?.key || '').toLowerCase()
      const label = String(p?.label || '')
      if (!KEY_RE.test(key) || !label.startsWith('@') || label.length > 64 || want.some((w) => w.key === key)) continue
      if (key === String(mine.member_key || '').toLowerCase()) continue
      want.push({ key, label })
      if (want.length >= MENTION_MAX) break
    }
    if (!want.length) return { team: mine.team, list: [] }
    const rows = await store.membersByKeys(mine.team, want.map((w) => w.key))
    const byKey = new Map(rows.map((r) => [String(r.member_key).toLowerCase(), r.agent_no]))
    const names = await store.profiles([...byKey.values()])
    const list = want.filter((w) => byKey.has(w.key) && w.label === `@${names.get(byKey.get(w.key))?.name || ''}`)
      .map((w) => ({ ...w, agentNo: byKey.get(w.key) }))
    return { team: mine.team, list }
  }

  async function teamChatReact(params) {
    const agentNo = agentOf(params)
    const id = idOf(params?.messageId)
    if (!id || !TEAM_REACTIONS.includes(params?.emoji)) return fail('bad_request')
    const cfg = await config()
    if (!cfg.enabled) return fail('event_off')
    const res = await store.teamReact({ agentNo, messageId: id, emoji: params.emoji, closesAt: cfg.trackingEndsAt })
    return res?.ok ? { success: true, on: !!res.on } : fail(res?.error || 'server_error')
  }

  async function teamChatReport(params) {
    const agentNo = agentOf(params)
    const id = idOf(params?.messageId)
    if (!id || !TEAM_REPORT_REASONS.includes(params?.reason)) return fail('bad_request')
    if (!await store.throttle(`lib-treport:${agentNo}`, 20, 3600)) return fail('slow_down')
    const res = await store.teamReport(agentNo, id, params.reason)
    return res?.ok ? { success: true, hidden: !!res.hidden } : fail(res?.error || 'server_error')
  }

  // ── Admin (admin key) ───────────────────────────────────────────────

  async function adminTeamChat(team) {
    const [rows, reports, room] = await Promise.all([store.adminTeamMessages(team, 300), store.openTeamReports(), store.room()])
    const profiles = await store.profiles([...new Set(rows.map((m) => m.agent_no))])
    const reportsBy = new Map()
    for (const x of reports) { const l = reportsBy.get(x.message_id) || []; l.push(x.reason); reportsBy.set(x.message_id, l) }
    const pins = teamPinsOf(room, team)
    return {
      success: true,
      room: `team-${team}`,
      team,
      paused: !!room?.team_paused,
      pins,
      pin: pins[0] ? { body: pins[0].body, at: pins[0].at } : null,
      pinLimit: PIN_LIMIT,
      messages: rows.map((m) => ({
        id: m.id, agentNo: m.agent_no, codename: profiles.get(m.agent_no)?.name || 'Agent', team: m.team, body: m.body,
        status: m.status, at: m.created_at, reports: (reportsBy.get(m.id) || []).length, reasons: [...new Set(reportsBy.get(m.id) || [])],
      })),
    }
  }

  async function adminTeamModerate(id, action) {
    const team = await store.setTeamMessageStatus(id, action === 'remove' ? 'removed' : 'visible')
    if (!team) return fail('not_found')
    await store.resolveTeamReports(id)
    await store.teamPing(team)
    await store.audit('admin', `team_message_${action}`, { messageId: id, team })
    return { success: true }
  }

  /** Pin (or clear) one admin message for a side; pause / resume team rooms. */
  async function adminTeamRoom(params, room) {
    const patch = {}
    if (typeof params?.teamPaused === 'boolean') patch.team_paused = params.teamPaused
    const pinTeam = params?.pinTeam
    if (pinTeam !== undefined) {
      if (!['love', 'people'].includes(pinTeam)) return { error: 'bad_request' }
      const at = new Date(clock()).toISOString()
      let list = teamPinsOf(room, pinTeam)
      if (params?.unpin != null) list = list.filter((p) => p.id !== String(params.unpin))
      else if (params?.pinMessage != null) {
        // Pin a message from the chat itself (with a jump back to it).
        const id = idOf(params.pinMessage)
        const m = id ? (await store.teamMessagesByIds([id]))[0] : null
        if (!m || m.team !== pinTeam || m.status !== 'visible') return { error: 'not_found' }
        if (list.some((p) => p.messageId === id)) return { error: 'already_pinned' }
        if (list.length >= PIN_LIMIT) return { error: 'pin_limit' }
        const by = (await store.profiles([m.agent_no])).get(m.agent_no)?.name || 'Agent'
        list = [{ id: `m${id}`, body: String(m.body).slice(0, PIN_MAX), at, messageId: id, by }, ...list]
      } else {
        // A typed announcement; an empty one clears this side's pins.
        const body = params?.pin == null ? '' : String(params.pin).trim().slice(0, PIN_MAX)
        if (!body) list = []
        else if (list.length >= PIN_LIMIT) return { error: 'pin_limit' }
        else list = [{ id: `t${clock().toString(36)}`, body, at, messageId: null, by: null }, ...list]
      }
      const pins = { ...(room?.team_pins || {}) }
      if (list.length) pins[pinTeam] = list
      else delete pins[pinTeam]
      patch.team_pins = pins
    }
    return { patch, pinTeam }
  }

  return { teamHub, inviteDetails, teamChatSummary, teamUnreadCount, teamChatFeed, teamChatSend, teamChatReact, teamChatReport, adminTeamChat, adminTeamModerate, adminTeamRoom }
}
