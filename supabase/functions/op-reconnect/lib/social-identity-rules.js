// Social identity: which registered Instagram / X username an agent shows
// under their codename. Pure, shared by the server (setSocialIdentity
// validation, notice options), the client (Settings preview, the line under
// a codename) and tests. The database view rc_player_identity applies the
// same rules (migration 20261202120000); social-identity-sql.test.mjs checks
// the two agree.
//
// Nothing shows before the switch-on date: rc_config.social_identity.noticeAt
// plus NOTICE_DAYS, or its liveAt when the owner set an earlier one
// (2026-12-02: brought forward so teammates can find each other during the
// Streaming Battle). changedAt is when that date changed: agents who saw the
// notice before then get a short correction once. With noticeAt unset the
// feature is off.

export const NOTICE_DAYS = 7
export const SHOW_VALUES = ['instagram', 'x', 'both']
export const IG_RE = /^[A-Za-z0-9._]{1,30}$/
export const X_RE = /^[a-z0-9_]{1,15}$/

const DAY = 86400_000

/** cfg = rc_config.social_identity → { phase: 'off' | 'notice' | 'live', noticeAt, liveAt } */
export function socialPhase(cfg, now = Date.now()) {
  const noticeMs = Date.parse(cfg?.noticeAt || '')
  if (!Number.isFinite(noticeMs)) return { phase: 'off', noticeAt: null, liveAt: null }
  const setLive = Date.parse(cfg?.liveAt || '')
  const liveMs = Number.isFinite(setLive) ? setLive : noticeMs + NOTICE_DAYS * DAY
  const changed = Date.parse(cfg?.changedAt || '')
  const t = typeof now === 'number' ? now : Date.parse(now)
  return {
    phase: t < noticeMs ? 'off' : t < liveMs ? 'notice' : 'live',
    noticeAt: new Date(noticeMs).toISOString(),
    liveAt: new Date(liveMs).toISOString(),
    ...(Number.isFinite(changed) ? { changedAt: new Date(changed).toISOString() } : {}),
  }
}

/** Seen the notice as it stands now: stamped, and not before the date changed. */
export function noticeCurrent(seenAt, phase) {
  const seen = Date.parse(seenAt || '')
  if (!Number.isFinite(seen)) return false
  const changed = Date.parse(phase?.changedAt || '')
  return !Number.isFinite(changed) || seen >= changed
}

/** The account's Instagram username, or null (X-only sign-ups have none). */
export function instagramOf(agent) {
  if (!agent || agent.retired_at) return null
  const src = agent.handle_source || 'instagram'
  const h = String(agent.handle || '')
  return src === 'instagram' && IG_RE.test(h) ? h : null
}

const RANK = { profile: 1, signup: 2, voting: 3 }

/** options: [{ x, origin: 'profile'|'signup'|'voting', contested }] (rows of
 *  rc_agent_x_options). The default X: profile, then sign-up, never voting,
 *  never contested. */
export function defaultX(options = []) {
  const ok = options.filter((o) => !o.contested && X_RE.test(o.x) && o.origin !== 'voting')
  ok.sort((a, b) => (RANK[a.origin] || 9) - (RANK[b.origin] || 9))
  return ok[0]?.x || null
}

/** Whether `x` may be chosen: one of the agent's own, valid, not contested. */
export function canChooseX(options = [], x) {
  return !!x && options.some((o) => o.x === x && !o.contested && X_RE.test(o.x))
}

/** What shows: { ig, x } (null = not shown). Same rules as the view:
 *  Instagram shows unless X-only was picked and a valid X exists; X shows
 *  when picked (or both) or when there is no Instagram. */
export function resolveSocial({ ig = null, options = [], show = null, x = null } = {}) {
  const igOk = ig && IG_RE.test(ig) ? ig : null
  const xOk = (canChooseX(options, x) ? x : null) || defaultX(options)
  const s = show || 'instagram'
  return {
    ig: igOk && (s === 'instagram' || s === 'both' || !xOk) ? igOk : null,
    x: xOk && (show === 'x' || show === 'both' || !igOk) ? xOk : null,
  }
}

/** Does the agent have a real choice to make (more than one account)? */
export function hasChoice(ig, options = []) {
  const xs = options.filter((o) => !o.contested && X_RE.test(o.x))
  return (!!ig && xs.length > 0) || xs.length > 1
}

/** Validates a setSocialIdentity request against the agent's own accounts.
 *  → { ok: true, show, x } or { ok: false, error } */
export function validateChoice({ ig = null, options = [] }, { show, x } = {}) {
  if (!SHOW_VALUES.includes(show)) return { ok: false, error: 'social_show_invalid' }
  const wantsIg = show === 'instagram' || show === 'both'
  const wantsX = show === 'x' || show === 'both'
  if (wantsIg && !ig) return { ok: false, error: 'social_no_instagram' }
  let chosen = null
  if (wantsX) {
    chosen = x ? String(x).trim().replace(/^@/, '').toLowerCase() : defaultX(options)
    if (!canChooseX(options, chosen)) return { ok: false, error: x ? 'social_x_unavailable' : 'social_x_required' }
  }
  return { ok: true, show, x: chosen }
}

/** Shape sent to clients for one agent: { ig?, x? } or null. */
export function socialPayload(row) {
  if (!row) return null
  const out = {}
  if (row.ig) out.ig = row.ig
  if (row.x) out.x = row.x
  return out.ig || out.x ? out : null
}

// Keys that carry a username in any response (social-identity.ts call sites).
export const SOCIAL_KEYS = ['social', 'fromSocial', 'ownerSocial', 'helperSocial']

/** Deep copy of a reply without any username keys — applied by the router to
 *  every public action as a second line of defence. */
export function stripSocial(value) {
  if (Array.isArray(value)) return value.map(stripSocial)
  if (!value || typeof value !== 'object' || value instanceof Date) return value
  const out = {}
  for (const [k, v] of Object.entries(value)) if (!SOCIAL_KEYS.includes(k)) out[k] = stripSocial(v)
  return out
}
