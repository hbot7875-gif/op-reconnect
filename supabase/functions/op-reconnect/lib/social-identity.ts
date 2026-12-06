// Social identity — the Instagram / X username shown under a codename to
// signed-in agents (rules: social-identity-rules.js; data: the
// rc_player_identity view, migration 20261202120000).
//
// Only signed-in call sites use identityMap(). Public actions (getQuestInvite,
// getPublicBattle, share snapshots, getLibPublic, getPublicStats, …) keep
// their codename-only lookups, so a username cannot reach an unauthenticated
// response. social-identity-public.test.mjs checks this.
//
// Nothing is returned before the switch-on date (rc_config.social_identity
// noticeAt + 7 days). Cached payloads carry the rc_cache 'social_rev' and the
// phase they were built under (cachedJsonRev in cache.ts), and a database
// trigger bumps the revision on every change, so a stale username is never
// served from a cache.

import type { SupabaseDB, GameContent } from './config.ts'
import { loadContent } from './config.ts'
import { cachedJsonRev } from './cache.ts'
import {
  socialPhase, socialPayload, instagramOf, validateChoice, resolveSocial, hasChoice, defaultX, noticeCurrent,
} from './social-identity-rules.js'

export type Social = { ig?: string; x?: string }
export type Identity = { codename: string; social: Social | null; cardKey?: string | null }

/** 'off' | 'notice' | 'live', from the content config already loaded by most
 *  handlers (loadContent is cached per isolate). */
export async function socialState(supabase: SupabaseDB, content?: GameContent | null, now = Date.now()) {
  const c = content || await loadContent(supabase)
  return socialPhase(c?.config?.social_identity, now)
}

export async function socialLive(supabase: SupabaseDB, content?: GameContent | null): Promise<boolean> {
  return (await socialState(supabase, content)).phase === 'live'
}

// The resolved table — { agent_no: [codename, ig, x] } for every player —
// kept in rc_cache under the 'social_rev' stamp (cachedJsonRev). The view
// costs ~10 ms on production data (6.5 ms execution + 3.5 ms planning,
// measured 2026-12-02) while a cached row is one ~0.3 ms read, and the
// revision trigger fires on every change that can alter a row here
// (codename, sign-up, accounts, choice, retirement, voting accounts), so a
// stale or invalid username is never served. A missing agent (shouldn't
// happen: new players bump the revision too) falls back to the view.
// [codename, ig, x, card_key] (card_key since the Agent Card, migration
// 20261207120000 — the table moved to a new cache key with it).
type IdRow = [string, string | null, string | null, string | null]
const ID_TABLE_MS = 10 * 60_000

async function identityTable(supabase: SupabaseDB): Promise<Record<string, IdRow>> {
  return cachedJsonRev(supabase, 'social_identity_v2', ID_TABLE_MS, 'table', async () => {
    const { data, error } = await supabase.from('rc_player_identity').select('agent_no, codename, ig, x, card_key').range(0, 9999)
    if (error) throw new Error(error.message)
    const out: Record<string, IdRow> = {}
    for (const r of data || []) out[r.agent_no] = [r.codename, r.ig ?? null, r.x ?? null, r.card_key ?? null]
    return out
  })
}
const fromRow = (r: IdRow): Identity => ({ codename: r[0], social: socialPayload({ ig: r[1], x: r[2] }), cardKey: r[3] ?? null })

/** Codename + username for a set of agents — the drop-in for codenameMap /
 *  a direct rc_players codename read at signed-in call sites. One read in
 *  the usual case (the cached table). live=false (before switch-on)
 *  returns codenames only, from rc_players. */
export async function identityMap(
  supabase: SupabaseDB, agentNos: string[], opts: { live?: boolean; content?: GameContent | null } = {},
): Promise<Map<string, Identity>> {
  const list = [...new Set((agentNos || []).filter(Boolean).map(String))]
  const out = new Map<string, Identity>()
  if (!list.length) return out
  const live = opts.live ?? await socialLive(supabase, opts.content)
  if (!live) {
    const { data } = await supabase.from('rc_players').select('agent_no, codename, card_key').in('agent_no', list)
    for (const r of data || []) out.set(r.agent_no, { codename: r.codename, social: null, cardKey: r.card_key ?? null })
    return out
  }
  const table = await identityTable(supabase).catch(() => ({} as Record<string, IdRow>))
  const missing: string[] = []
  for (const no of list) table[no] ? out.set(no, fromRow(table[no])) : missing.push(no)
  if (missing.length) {
    const { data } = await supabase.from('rc_player_identity').select('agent_no, codename, ig, x, card_key').in('agent_no', missing)
    for (const r of data || []) out.set(r.agent_no, { codename: r.codename, social: socialPayload(r), cardKey: r.card_key ?? null })
  }
  return out
}

/** Whole-table version for lists that already cover every player (Rankings). */
export async function identityAll(supabase: SupabaseDB, live: boolean): Promise<Map<string, Identity>> {
  const out = new Map<string, Identity>()
  if (!live) {
    const { data } = await supabase.from('rc_players').select('agent_no, codename, card_key').range(0, 9999)
    for (const r of data || []) out.set(r.agent_no, { codename: r.codename, social: null, cardKey: r.card_key ?? null })
    return out
  }
  for (const [no, r] of Object.entries(await identityTable(supabase))) out.set(no, fromRow(r))
  return out
}

/** `{ cardKey }` to spread into a row, or nothing. The card key is the only
 *  identifier another agent's client ever gets (Agent Card): it opens their
 *  card and nothing else. */
export function cardField(id: Identity | undefined | null): { cardKey?: string } {
  return id?.cardKey ? { cardKey: id.cardKey } : {}
}

/** `{ social }` to spread into a row, or nothing — no empty key on the wire. */
export function socialField(id: Identity | undefined | null): { social?: Social } {
  return id?.social ? { social: id.social } : {}
}

// ── The agent's own setting ───────────────────────────────────────────

async function ownOptions(supabase: SupabaseDB, agentNo: string) {
  const [{ data: agent }, { data: options }] = await Promise.all([
    supabase.from('rc_agents').select('agent_no, handle, handle_source, x_handle, retired_at, social_show, social_x, social_notice_at')
      .eq('agent_no', agentNo).maybeSingle(),
    supabase.from('rc_agent_x_options').select('x, origin, contested, rank').eq('agent_no', agentNo).order('rank').order('x'),
  ])
  return { agent, options: options || [] }
}

/** What Settings and the notice sheet need: the agent's accounts (contested
 *  ones left out — they can never show), the current choice and what shows. */
export function describeOwn(agent: any, options: any[], phase: { phase: string; liveAt: string | null; changedAt?: string }) {
  const ig = instagramOf(agent)
  const xs = options.filter((o) => !o.contested).map((o) => ({ x: o.x, origin: o.origin }))
  const show = agent?.social_show || null
  const shown = resolveSocial({ ig, options, show, x: agent?.social_x || null })
  return {
    phase: phase.phase,
    liveAt: phase.liveAt,
    instagram: ig,
    xAccounts: xs,
    choice: { show: show || (shown.ig ? 'instagram' : 'x'), x: shown.x || agent?.social_x || defaultX(options) },
    shown,
    hasChoice: hasChoice(ig, options),
    noticeSeen: noticeCurrent(agent?.social_notice_at, phase),
    // Saw the earlier announcement before the date changed: a short
    // correction shows instead of the full announcement.
    correction: !!agent?.social_notice_at && !noticeCurrent(agent?.social_notice_at, phase),
  }
}

/** For Settings (getAccount) and the notice in getGameState. */
export async function getOwnSocial(supabase: SupabaseDB, agentNo: string, content?: GameContent | null) {
  const [phase, { agent, options }] = await Promise.all([socialState(supabase, content), ownOptions(supabase, agentNo)])
  if (!agent) return null
  return describeOwn(agent, options, phase)
}

/** Settings / notice sheet / first-run: choose what shows, or just confirm
 *  the notice (ack). Only the agent's own, valid, uncontested accounts. */
export async function setSocialIdentity(
  supabase: SupabaseDB, params: Record<string, unknown>,
  deps: { throttle?: (sb: SupabaseDB, bucket: string, max: number, windowSeconds: number) => Promise<boolean> } = {},
) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  // Lazy: auth.ts imports this module (sign-up), and pulls in bcrypt.
  const throttle = deps.throttle || (await import('./auth.ts')).throttle
  if (!await throttle(supabase, `social:${agentNo}`, 20, 3600)) return { success: false, error: 'rate_limited' }
  const { agent, options } = await ownOptions(supabase, agentNo)
  if (!agent || agent.retired_at) return { success: false, error: 'agent_not_found' }
  const now = new Date().toISOString()
  const phase = await socialState(supabase)
  // Keep the first stamp unless it predates a date change (then this ack is
  // the correction being seen).
  const seenAt = noticeCurrent(agent.social_notice_at, phase) ? agent.social_notice_at : now
  let patch: Record<string, unknown>
  if (params.ack === true) {
    patch = { social_notice_at: seenAt }
  } else {
    const v = validateChoice({ ig: instagramOf(agent), options }, { show: params.show, x: params.x })
    if (!v.ok) return { success: false, error: v.error }
    patch = { social_show: v.show, social_x: v.x, social_notice_at: seenAt }
  }
  const { error } = await supabase.from('rc_agents').update(patch).eq('agent_no', agentNo)
  if (error) return { success: false, error: 'save_failed' }
  return { success: true, social: describeOwn({ ...agent, ...patch }, options, phase) }
}

/** Sign-up: which to show when both Instagram and X were given. Returns the
 *  columns to insert with the new rc_agents row (notice already seen — the
 *  form told them). */
export function signupSocialColumns(show: unknown, hasIg: boolean, hasX: boolean, noticeStarted = true) {
  const cols: Record<string, unknown> = noticeStarted ? { social_notice_at: new Date().toISOString() } : {}
  if (hasIg && hasX && (show === 'instagram' || show === 'x' || show === 'both')) cols.social_show = show
  return cols
}
