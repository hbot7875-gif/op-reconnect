// HT Guide · Home Base support (Helping Zone): the pure part. Which new
// agents a Guide sees, why, in what order, and what the client may know.
// Shared by the edge function (guide-home-base.ts) and the tests; no
// database, no DOM.
//
// Privacy, the one rule everything here follows: a reason built from an
// agent's district progress (deadline, % done, "stuck", team seats when they
// never posted) exists only when that agent shows their district on their
// card. An agent who hides it can appear only through what they posted
// themselves (a Backup Pass request, a Bulletin question or team post), and
// then it is ordered, filtered and counted by that public post alone. So a
// hidden agent's progress can't leak through a row, a chip count or the sort.

export const HB_STUCK_DAYS = 5          // on Home Base at least this long…
export const HB_STUCK_MAX_PCT = 20      // …with this much progress or less
export const HB_ALMOST_PCT = 70         // close, but goals still open
export const HB_SOON_MS = 48 * 3600_000 // yellow under 48 h
export const HB_URGENT_MS = 24 * 3600_000 // red under 24 h
export const HB_FIRST_ROWS = 3          // the Zone's first view
export const HB_PAGE = 30               // See all / a chip, per page

/** Chips, in display order. 'all' = most urgent first. */
export const HB_FILTERS = Object.freeze(['all', 'soon', 'team', 'almost', 'stuck', 'asked'])

// Tiers: smaller = more urgent. Each agent is listed once, under their most
// urgent reason; the other reasons still count toward the chips.
const TIER = { guideAsk: -1, urgent: 0, backup: 1, unanswered: 2, soon: 3, waiting: 4, teamPost: 4, almost: 5, stuck: 6, asked: 7, noTeam: 8 }
const FILTER_OF = { guideAsk: 'asked', urgent: 'soon', soon: 'soon', backup: 'asked', unanswered: 'asked', asked: 'asked', waiting: 'team', teamPost: 'team', noTeam: 'team', almost: 'almost', stuck: 'stuck' }

const t = (iso) => { const n = Date.parse(iso || ''); return Number.isFinite(n) ? n : null }
const DAY = 86_400_000

/**
 * One agent → their reasons (most urgent first), or [] when nothing to show.
 * input:
 *   shared       shows their district on their card (card_show_district)
 *   pct          card snapshot % for Home Base (null when unknown)
 *   activatedAt  Home Base start;  deadlineMs  ms left (null = unknown)
 *   team         { joined, total, since } open Home Base team, or null
 *   teamDone     their Home Base team quest is complete
 *   backup       { expiresAt, ... } open Home Base Backup Pass request, or null
 *   ask          { replies, createdAt, ... } open Bulletin question, or null
 *   teamPost     { createdAt, ... } open Home Base "Find teammates" post, or null
 *   guideAsk     { topic, note, at } asked an HT Guide for help here, or null
 */
export function hbReasons(a, now = Date.now()) {
  const out = []
  if (a.guideAsk) out.push({ k: 'guideAsk', key: t(a.guideAsk.at) ?? now })
  if (a.backup && (t(a.backup.expiresAt) ?? 0) > now) out.push({ k: 'backup', key: t(a.backup.expiresAt) })
  if (a.ask) out.push({ k: (Number(a.ask.replies) || 0) === 0 ? 'unanswered' : 'asked', key: t(a.ask.createdAt) ?? now })
  if (a.teamPost) out.push({ k: 'teamPost', key: t(a.teamPost.createdAt) ?? now })
  if (a.shared) {
    const left = Number.isFinite(a.deadlineMs) ? a.deadlineMs : null
    if (left != null && left > 0 && left < HB_URGENT_MS) out.push({ k: 'urgent', key: left })
    else if (left != null && left > 0 && left < HB_SOON_MS) out.push({ k: 'soon', key: left })
    if (!a.teamDone && !a.teamPost) {
      if (a.team && a.team.joined < a.team.total) out.push({ k: 'waiting', key: t(a.team.since) ?? now })
      else if (!a.team) out.push({ k: 'noTeam', key: t(a.activatedAt) ?? now })
    }
    const pct = Number.isFinite(a.pct) ? a.pct : null
    const days = t(a.activatedAt) != null ? (now - t(a.activatedAt)) / DAY : 0
    if (pct != null && pct >= HB_ALMOST_PCT && pct < 100) out.push({ k: 'almost', key: -pct })
    else if (pct != null && pct <= HB_STUCK_MAX_PCT && days >= HB_STUCK_DAYS) out.push({ k: 'stuck', key: t(a.activatedAt) ?? now })
  }
  return out.sort((x, y) => TIER[x.k] - TIER[y.k])
}

/** The reason a row shows under a chip: its most urgent reason that
 *  belongs to that chip (so "Need a teammate" never shows "Stuck"). */
export function shownReason(reasons, filter = 'all') {
  const list = reasons || []
  if (filter === 'all') return list[0] || null
  return list.find((k) => FILTER_OF[k] === filter) || list[0] || null
}

/** The filter chips one agent belongs to. */
export const hbFilters = (reasons) => [...new Set(reasons.map((r) => FILTER_OF[r.k]))]

/** Sort: tier, then agents still playing, then the tier's own key (sooner
 *  deadline, longer wait, higher %, …). `active` must already be neutral for
 *  agents who appear offline (the server passes false for them). */
export function hbCompare(a, b) {
  const ra = a.reasons[0], rb = b.reasons[0]
  // Someone is already helping them: still listed, after everyone waiting.
  return Number(!!a.assigned) - Number(!!b.assigned) || TIER[ra.k] - TIER[rb.k] || Number(!!b.active) - Number(!!a.active) || (ra.key ?? 0) - (rb.key ?? 0)
}

/**
 * Everyone → { counts, total, rows } for the client. `agents` items carry the
 * hbReasons input plus { cardKey, codename, social, active, backup, ask,
 * teamPost }. Only what the agent allows leaves this function.
 */
export function buildHomeBaseSupport(agents, now = Date.now()) {
  const listed = []
  for (const a of agents || []) {
    if (!a?.cardKey) continue
    const reasons = hbReasons(a, now)
    if (!reasons.length) continue
    listed.push({ a, reasons, active: !!a.active, assigned: !!a.assigned })
  }
  listed.sort(hbCompare)
  const counts = Object.fromEntries(HB_FILTERS.map((f) => [f, 0]))
  for (const l of listed) {
    counts.all++
    for (const f of hbFilters(l.reasons)) counts[f]++
  }
  const rows = listed.map(({ a, reasons }) => {
    const row = {
      cardKey: a.cardKey, codename: a.codename || 'Agent',
      reasons: reasons.map((r) => r.k), filters: hbFilters(reasons),
    }
    if (a.social) row.social = a.social
    if (a.guideAsk) row.guideAsk = { topic: a.guideAsk.topic, note: a.guideAsk.note || null, at: a.guideAsk.at }
    // { mine, id?, status?, by?, waiting? }: who is helping. A codename, never a number.
    if (a.assigned) row.assigned = a.assigned
    if (a.backup) row.backup = { requestId: a.backup.requestId, label: a.backup.label || null, from: a.backup.from, to: a.backup.to, expiresAt: a.backup.expiresAt }
    if (a.ask) row.ask = { postId: a.ask.postId, topic: a.ask.topic || null, body: a.ask.body || null, replies: Number(a.ask.replies) || 0, createdAt: a.ask.createdAt }
    if (a.teamPost) row.teamPost = { postId: a.teamPost.postId, createdAt: a.teamPost.createdAt, seats: a.teamPost.seats || null }
    if (a.shared) {
      row.shared = true
      if (Number.isFinite(a.pct)) row.pct = a.pct
      if (Number.isFinite(a.deadlineMs) && a.deadlineMs > 0) row.endsAt = new Date(now + a.deadlineMs).toISOString()
      if (t(a.activatedAt) != null) row.day = Math.max(1, Math.floor((now - (t(a.activatedAt) ?? now)) / DAY) + 1)
      if (a.team) row.team = { joined: a.team.joined, total: a.team.total, since: a.team.since }
      else if (!a.teamDone) row.team = null
      if (a.teamDone) row.teamDone = true
    } else if (a.teamPost?.seats) {
      // Seats from their own public post, nothing else.
      row.team = { joined: a.teamPost.seats.joined, total: a.teamPost.seats.total }
    }
    return row
  })
  return { counts, total: listed.length, rows }
}

/** A cached pool entry + the agent's CURRENT settings (read on this
 *  request) → what a Guide may see. Hidden district: no %, deadline, days,
 *  team or team-done, whatever the pool holds. Appear offline: the same
 *  neutral "not playing" as everyone inactive. */
export function applyCurrentSettings(a, cur, now = Date.now()) {
  const shared = cur.card_show_district !== false
  return {
    no: a.no, cardKey: cur.card_key, codename: cur.codename || 'Agent', shared,
    pct: shared ? a.pct : null,
    activatedAt: shared ? a.activatedAt : null,
    deadlineMs: shared && a.endsAt ? Date.parse(a.endsAt) - now : null,
    team: shared ? a.team : null,
    teamDone: shared ? !!a.teamDone : false,
    active: !cur.appear_offline && a.playing === true,
    backup: a.backup || null, ask: a.ask || null,
    // Seats only as their own public team post shows them.
    teamPost: a.teamPost || null,
  }
}

/** One page of rows for a chip. `skipBackupIds`: Backup Pass requests the
 *  Zone already lists under Open calls, so the first view doesn't show the
 *  same request twice (See all and the chips still include them). */
export function pageRows(rows, { filter = 'all', offset = 0, limit = HB_PAGE, skipBackupIds = null } = {}) {
  const f = HB_FILTERS.includes(filter) ? filter : 'all'
  const list = (rows || []).filter((r) => (f === 'all' || r.filters.includes(f)) && !(skipBackupIds && r.backup && skipBackupIds.has(r.backup.requestId)))
  const start = Math.max(0, Math.floor(Number(offset) || 0))
  const page = list.slice(start, start + limit)
  return { filter: f, rows: page, nextOffset: start + page.length < list.length ? start + page.length : null }
}

/** What's left for the detail sheet, from buildLapseSummary's shape:
 *  each unfinished goal with streams still needed. */
export function remainingGoals(summary) {
  const out = []
  for (const g of summary?.trackGoals || []) {
    if (!g.done) out.push({ kind: 'track', label: g.label, have: g.progress, target: g.target, left: Math.max(0, g.target - g.progress) })
  }
  for (const a of summary?.albums || []) {
    if (a.done) continue
    out.push({
      kind: 'album', label: a.label, have: a.passesDone, target: a.target, left: Math.max(0, a.target - a.passesDone),
      tracks: (a.shortTracks || []).slice(0, 4).map((x) => ({ label: x.label, left: x.need })),
      moreTracks: Math.max(0, (a.shortTracks || []).length - 4),
    })
  }
  const team = summary?.reconnect
  if (team && !team.done) out.push({ kind: 'team', label: team.trackLabel || team.label, have: team.progress, target: team.target, left: Math.max(0, team.target - team.progress) })
  return out
}

// ── Helping Zone red dot ──────────────────────────────────────────────
// When a new agent on Home Base last asked for help in public: a Bulletin
// question, a Find teammates post or a Backup Pass call. Only public asks
// count, never progress or deadlines, so the dot says nothing about anyone
// who hides their district.
export const HB_FRESH_LIMIT = 8

/** Pool → newest public asks [{ at, a }], newest first. */
export function helpFreshEntries(pool = [], limit = HB_FRESH_LIMIT) {
  const ms = (v) => { const x = Date.parse(v || ''); return Number.isFinite(x) ? x : 0 }
  return pool.map((a) => ({ a: a.no, at: Math.max(ms(a.ask?.createdAt), ms(a.teamPost?.createdAt), ms(a.backup?.openedAt), ms(a.guideAsk?.at)) }))
    .filter((e) => e.at > 0).sort((x, y) => y.at - x.at).slice(0, limit)
    .map((e) => ({ a: e.a, at: new Date(e.at).toISOString() }))
}

/** Newest ask this Guide may see: not their own, not anyone they block or
 *  who blocks them (bw = agents the author is blocked with). ISO or null. */
export function newestHelpAt(entries = [], me) {
  const e = entries.find((x) => x.a !== me && !(x.bw || []).includes(me))
  return e ? e.at : null
}
