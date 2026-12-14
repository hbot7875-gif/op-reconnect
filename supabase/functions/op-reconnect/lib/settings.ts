// Account settings — everything the in-game Settings screen reads and writes.
//
// All of these are session-verified at the router (index.ts), so none of them
// re-check the agent number against anything: by the time a handler runs, the
// caller has already proved they hold that agent's token. The two exceptions
// take a password anyway — changing a password and changing the recovery
// email are exactly the actions a stolen phone would be used for, so they ask
// for the one thing a thief with an unlocked phone still doesn't have.

import bcrypt from 'bcryptjs'
import type { SupabaseDB } from './config.ts'
import { getRcAgent, setPasswordAndRotate, normalizeEmail, EMAIL_RE, throttle } from './auth.ts'
import { normalizeXHandle } from './x-handle-rules.js'
import { getOwnSocial } from './social-identity.ts'

const SOURCES = ['lb', 'direct', 'statsfm', 'musicat']

/** Everything the Settings screen needs, in one call. The scrobble PIN is
 *  reported as present/absent rather than returned — revealing it is its own
 *  deliberate tap (getWebhookPin), the same way a game shows "••••" until you
 *  ask. */
export async function getAccount(supabase: SupabaseDB, params: Record<string, unknown>) {
  const agent = await getRcAgent(supabase, String(params.agentNo || ''))
  if (!agent) return { success: false, error: 'agent_not_found' }
  const [{ data: player }, social] = await Promise.all([
    supabase.from('rc_players').select('appear_offline, friend_reminders').eq('agent_no', agent.agent_no).maybeSingle(),
    // Which Instagram / X shows under the codename, and the choices (same
    // request Settings already makes — no extra call).
    getOwnSocial(supabase, agent.agent_no),
  ])
  return {
    success: true,
    account: {
      agentNo: agent.agent_no,
      handle: agent.handle,
      email: agent.email,
      createdAt: agent.created_at,
      lastLoginAt: agent.last_login_at,
      streamSource: agent.stream_source_preference || 'lb',
      lbUsername: agent.lb_username,
      statsfmUsername: agent.statsfm_username ?? null,
      musicatPublicId: agent.musicat_public_id ?? null,
      xHandle: agent.x_handle ?? null,
      hasPin: !!agent.scrobble_pin,
      appearOffline: !!player?.appear_offline,
      friendReminders: player?.friend_reminders !== false,
      social,
    },
  }
}

/** Presence privacy changes only what other players see. We keep recording
 *  last_seen_at for support/security diagnostics and merely exclude hidden
 *  players from public presence counts and ReConnect online indicators. */
export async function setAppearOffline(supabase: SupabaseDB, params: Record<string, unknown>) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const appearOffline = params.appearOffline === true
  const { error } = await supabase.from('rc_players')
    .update({ appear_offline: appearOffline }).eq('agent_no', agentNo)
  if (error) return { success: false, error: error.message }
  return { success: true, appearOffline }
}

/** Friends Phase 2: Friend reminders on/off. Off means friends get no
 *  Charge or Check in button for this agent (nothing about their charge or
 *  activity is hinted) and none arrive. Cheers, congrats, invites and
 *  Thanks still do. Friendships are untouched. */
export async function setFriendReminders(supabase: SupabaseDB, params: Record<string, unknown>) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const on = params.on !== false
  const { error } = await supabase.from('rc_players').update({ friend_reminders: on }).eq('agent_no', agentNo)
  if (error) return { success: false, error: 'save_failed' }
  return { success: true, friendReminders: on }
}

/** Add, change or clear the optional X (Twitter) username. No password:
 *  it's a profile detail (it can show under the codename, see
 *  social-identity.ts), not a way into the account. One agent per X
 *  username. Cached lists pick the change up through the social_rev
 *  trigger; a cleared X that was shown falls back to the other account. */
export async function updateXHandle(supabase: SupabaseDB, params: Record<string, unknown>) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const x = normalizeXHandle(params.xHandle)
  if (!x.ok) return { success: false, error: 'x_handle_invalid' }

  if (!await throttle(supabase, `xhandle:${agentNo}`, 10, 3600)) {
    return { success: false, error: 'rate_limited' }
  }

  if (x.value) {
    const { data: taken } = await supabase.from('rc_agents').select('agent_no')
      .eq('x_handle', x.value).neq('agent_no', agentNo).maybeSingle()
    if (taken) return { success: false, error: 'x_handle_taken' }
  }

  const { error } = await supabase.from('rc_agents').update({ x_handle: x.value }).eq('agent_no', agentNo)
  if (error) return { success: false, error: String(error.code) === '23505' ? 'x_handle_taken' : error.message }
  return { success: true, xHandle: x.value }
}

/** Add or change the recovery address. Password-gated: whoever controls the
 *  email controls the account, so quietly repointing it is a full takeover. */
export async function updateEmail(supabase: SupabaseDB, params: Record<string, unknown>) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const email = normalizeEmail(params.email)
  const password = String(params.password || '')
  if (!EMAIL_RE.test(email)) return { success: false, error: 'email_invalid' }

  if (!await throttle(supabase, `email:${agentNo}`, 10, 3600)) {
    return { success: false, error: 'rate_limited' }
  }

  const agent = await getRcAgent(supabase, agentNo)
  if (!agent) return { success: false, error: 'agent_not_found' }
  if (!await bcrypt.compare(password, agent.password_hash)) {
    return { success: false, error: 'bad_credentials' }
  }

  const { data: taken } = await supabase.from('rc_agents').select('agent_no')
    .ilike('email', email).neq('agent_no', agentNo).maybeSingle()
  if (taken) return { success: false, error: 'email_taken' }

  const { error } = await supabase.from('rc_agents').update({ email }).eq('agent_no', agentNo)
  if (error) return { success: false, error: String(error.code) === '23505' ? 'email_taken' : error.message }
  return { success: true, email }
}

/** Change password from inside the game. Rotates the session, so the caller
 *  gets a fresh token back and every other device is signed out — which is
 *  the entire point of changing a password you think someone else has. */
export async function changePassword(supabase: SupabaseDB, params: Record<string, unknown>) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const current = String(params.currentPassword || '')
  const next = String(params.newPassword || '')
  if (next.length < 6) return { success: false, error: 'password_short' }

  if (!await throttle(supabase, `pwchange:${agentNo}`, 10, 900)) {
    return { success: false, error: 'rate_limited' }
  }

  const agent = await getRcAgent(supabase, agentNo)
  if (!agent) return { success: false, error: 'agent_not_found' }
  if (!await bcrypt.compare(current, agent.password_hash)) {
    return { success: false, error: 'bad_credentials' }
  }

  const res = await setPasswordAndRotate(supabase, agentNo, next)
  if (!res.ok) return { success: false, error: res.error }
  return { success: true, sessionToken: res.sessionToken }
}

/** Retirement Protocol — a soft delete, password-gated same as changing a
 *  password: this is the one action a stolen phone would use to grief an
 *  account, so it asks for the one thing a thief with an unlocked phone
 *  still doesn't have. Clears the session (kicks every device out, like
 *  logoutAgent) but deliberately touches nothing outside rc_agents —
 *  rc_players/rc_player_districts/badges/xp all survive untouched, since
 *  districts are named after real agents with no team to fold their spot
 *  into. auth.ts's verifySession/loginAgent both reject a retired_at agent
 *  from here on. */
export async function retireAccount(supabase: SupabaseDB, params: Record<string, unknown>) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const password = String(params.password || '')

  if (!await throttle(supabase, `retire:${agentNo}`, 5, 900)) {
    return { success: false, error: 'rate_limited' }
  }

  const agent = await getRcAgent(supabase, agentNo)
  if (!agent) return { success: false, error: 'agent_not_found' }
  if (!await bcrypt.compare(password, agent.password_hash)) {
    return { success: false, error: 'bad_credentials' }
  }

  // Retiring used to set retired_at and stop there: the agent file vanished
  // from the game while the email, the connected-service username, the
  // listening history and every message stayed in the database. That is a
  // deactivation, and calling it deletion in the Terms would have been untrue.
  //
  // It now runs the same purge the inactivity sweep runs — one function, so
  // the two paths cannot drift — and the account is gone for good. There is
  // no undo, which is why the password check above is not optional.
  const { data: purged, error } = await supabase
    .rpc('rc_purge_agent_data', { p_agent_no: agentNo, p_reason: 'retired_by_player' })

  if (!error) {
    if (purged === false) return { success: false, error: 'agent_not_found' }
    return { success: true, mode: 'deleted' }
  }

  // The purge function lives in the retention migration, which ships AFTER the
  // retirement-protection one. Between those two deployments the Edge Function
  // is running with the RPC not yet created, and a player who retires in that
  // window must not simply get an error — that would leave them unable to
  // leave at all, which is worse than the behaviour we are replacing.
  //
  // So it falls back to what retirement did before: mark the account retired
  // and clear the session. That still stops all collection, because the
  // ingestion guards and the database trigger key off retired_at, not off the
  // data being gone. The account is deactivated rather than erased until the
  // retention migration lands, which matches what the live UI says during that
  // window — the wording change ships with the client, later still.
  const missingFn = /rc_purge_agent_data|could not find the function|does not exist|PGRST202/i.test(error.message || '')
  if (!missingFn) return { success: false, error: error.message }

  const { error: fallbackErr } = await supabase.from('rc_agents')
    .update({ retired_at: new Date().toISOString(), session_token: null, session_expires_at: null })
    .eq('agent_no', agentNo)
  if (fallbackErr) return { success: false, error: fallbackErr.message }
  console.warn('retireAccount: rc_purge_agent_data unavailable, deactivated instead', agentNo)
  // `mode` is the whole point of the fallback being acceptable. Returning a
  // bare success would let the client tell someone their data had been erased
  // when it had only been switched off — the one outcome worse than either
  // behaviour on its own. Callers must read this, not just `success`.
  return { success: true, mode: 'deactivated' }
}

// ── Stream sources ────────────────────────────────────────────────
// Direct-scrobble PIN — authenticates Web Scrobbler's webhook and the
// ListenBrainz-like protocol (Pano Scrobbler). Same 8-char format as the old
// site's scrobble_pin for familiarity, but no password re-check on
// generation: unlike the old `agents` table, every op-reconnect action
// already runs through verifySession() at the router, so the session token
// itself is the gate — a second password prompt would just be redundant.

function newScrobblePin(): string {
  const bytes = new Uint8Array(6)
  crypto.getRandomValues(bytes)
  return Array.from(bytes)
    .map((b) => b.toString(36).toUpperCase())
    .join('')
    .replace(/[^A-Z0-9]/g, '0')
    .slice(0, 8)
}

export async function generateScrobblePin(supabase: SupabaseDB, params: Record<string, unknown>) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const pin = newScrobblePin()
  const { error } = await supabase.from('rc_agents').update({ scrobble_pin: pin }).eq('agent_no', agentNo)
  if (error) return { success: false, error: error.message }
  return { success: true, pin }
}

export async function getWebhookPin(supabase: SupabaseDB, params: Record<string, unknown>) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const agent = await getRcAgent(supabase, agentNo)
  if (!agent?.scrobble_pin) return { success: false, error: 'no_pin' }
  return { success: true, pin: agent.scrobble_pin }
}

// Musicat's own listening-history endpoint takes only the stable publicId
// (a UUID) — it 422s on anything else, including the handle shown on a
// profile URL (e.g. "soty_swim"). This lookup is how arirang-btsbackend's
// linkMusicat resolves either one to that UUID before it's ever stored, so
// a player pasting their handle (the natural thing to copy) doesn't end up
// with an ID that silently fetches nothing forever. Ported verbatim —
// same endpoint, same header shape.
async function resolveMusicatId(input: string): Promise<{ publicId: string } | { error: string }> {
  const res = await fetch(`https://api.musicat.fm/v1/users?user=${encodeURIComponent(input)}`, {
    headers: { Authorization: 'Bearer empty', 'User-Agent': 'HopeTracker/1.0', Accept: 'application/json' },
  }).catch(() => null)
  if (!res || !res.ok) {
    // 400 UNKNOWN_ITEM is Musicat's answer to input it cannot read as a user
    // (e.g. "musicat.fm/name" before stripWrapper handled it): not an outage.
    if (res?.status === 404 || res?.status === 400) return { error: 'musicat_user_not_found' }
    return { error: 'musicat_unreachable' }
  }
  const user = await res.json().catch(() => null)
  if (!user?.publicId) return { error: 'musicat_user_not_found' }
  return { publicId: user.publicId }
}

// Same trap as musicat, seen in the wild for LB and stats.fm too: someone
// pastes their profile URL (or, once, this very API's own webhook URL)
// instead of the bare name, and it 404s forever with nobody ever told.
// Strips a leading '@' and, when the input parses as a URL, keeps only its
// last non-empty path segment — "https://listenbrainz.org/user/foo/" and
// "@foo" both become "foo". Not a validity check by itself; the live lookup
// below is what actually catches something this can't reduce to a name.
function stripWrapper(input: string): string {
  let s = input.trim().replace(/^@/, '')
  // A link pasted without its scheme ("musicat.fm/name", AGENT462 2026-12-14)
  // is still a link: a host with a dot, then a path. Plain usernames never
  // contain "/", so they are untouched.
  if (/^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+\/\S/i.test(s)) s = `https://${s}`
  try {
    if (/^https?:\/\//i.test(s)) {
      const segments = new URL(s).pathname.split('/').filter(Boolean)
      if (segments.length > 0) s = decodeURIComponent(segments[segments.length - 1])
    }
  } catch { /* not a URL — use as-is */ }
  return s.trim()
}

async function verifyListenBrainzUser(username: string): Promise<{ error: string } | null> {
  const res = await fetch(`https://api.listenbrainz.org/1/user/${encodeURIComponent(username)}/listens?count=1`, {
    headers: { 'User-Agent': 'HopeTracker/1.0' },
  }).catch(() => null)
  if (!res || !res.ok) return { error: res?.status === 404 ? 'lb_user_not_found' : 'lb_unreachable' }
  return null
}

async function verifyStatsFmUser(username: string): Promise<{ error: string } | null> {
  const res = await fetch(`https://api.stats.fm/api/v1/users/${encodeURIComponent(username)}/streams/recent?limit=1`).catch(() => null)
  if (!res || !res.ok) return { error: res?.status === 404 ? 'statsfm_user_not_found' : 'statsfm_unreachable' }
  return null
}

/**
 * Pick where counted streams come from. Validates that the source actually
 * has something to read before switching: silently accepting `statsfm` with
 * no username set is how an agent ends up staring at a game that counts
 * nothing and can't tell them why.
 */
export async function setStreamSource(supabase: SupabaseDB, params: Record<string, unknown>) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const pref = String(params.preference || '')
  if (!SOURCES.includes(pref)) return { success: false, error: 'invalid_preference' }

  const agent = await getRcAgent(supabase, agentNo)
  if (!agent) return { success: false, error: 'agent_not_found' }

  const patch: Record<string, unknown> = { stream_source_preference: pref }
  let lb = params.lbUsername !== undefined ? String(params.lbUsername || '').trim() : null
  let sfm = params.statsfmUsername !== undefined ? String(params.statsfmUsername || '').trim() : null
  let mus = params.musicatPublicId !== undefined ? String(params.musicatPublicId || '').trim() : null
  if (lb) {
    lb = stripWrapper(lb)
    const lbErr = await verifyListenBrainzUser(lb)
    if (lbErr) return { success: false, error: lbErr.error }
  }
  if (sfm) {
    sfm = stripWrapper(sfm)
    const sfmErr = await verifyStatsFmUser(sfm)
    if (sfmErr) return { success: false, error: sfmErr.error }
  }
  if (lb !== null) patch.lb_username = lb || null
  if (sfm !== null) patch.statsfm_username = sfm || null
  if (mus) {
    mus = stripWrapper(mus)
    const resolvedMus = await resolveMusicatId(mus)
    if ('error' in resolvedMus) return { success: false, error: resolvedMus.error }
    mus = resolvedMus.publicId
  }
  if (mus !== null) patch.musicat_public_id = mus || null

  const resolved = {
    lb: lb ?? agent.lb_username,
    statsfm: sfm ?? agent.statsfm_username,
    musicat: mus ?? agent.musicat_public_id,
  }
  if (pref === 'lb' && !resolved.lb) return { success: false, error: 'lb_username_required' }
  if (pref === 'statsfm' && !resolved.statsfm) return { success: false, error: 'statsfm_username_required' }
  if (pref === 'musicat' && !resolved.musicat) return { success: false, error: 'musicat_id_required' }
  if (pref === 'direct' && !agent.scrobble_pin) return { success: false, error: 'pin_required' }

  const { error } = await supabase.from('rc_agents').update(patch).eq('agent_no', agentNo)
  if (error) return { success: false, error: error.message }
  return { success: true, streamSource: pref }
}
