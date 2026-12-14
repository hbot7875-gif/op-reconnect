// Admin agent lookup — support tooling only. Read-only: this looks up and
// diagnoses an account, it does not edit one. Adapted from the per-self
// patterns settings.ts's getAccount and handlers.ts's getAgent/getPlayer
// already use, generalized to look up BY handle or agent number instead of
// trusting a caller's own session.

import type { SupabaseDB } from './config.ts'
import { loadContent, rankFor, limits, restorationDays } from './config.ts'
import { totalXp } from './derive.ts'
import { levelFor } from './leveling.ts'
import { districtDeadline, DEADLINE_EXTENSION_DAYS } from './districts.ts'
import { fetchStreamRows } from './streams.ts'
import { flagStreamRows, findPossibleAlts, modesByAgentNo, IDENTITY_FIELDS, flagExcessStreamDays, countIngestionDuplicates } from './police-check.ts'
import { suggestedModeFor } from './mode-guard.ts'
import { sendMail, bombReminderEmail, mailerConfigured } from './mailer.ts'
import { reminderPlan } from './inactive-reminder-rules.js'
import { instagramOf } from './social-identity-rules.js'
import { adminReconnectHealthForAgent } from './reconnect-missions.ts'
import { buildAgentDiary } from './admin-diary.js'

/** j***@gmail.com — enough to confirm "yes that's their address" without
 *  displaying it in full. This is sensitive, support-only data. */
function maskEmail(email: string | null): string | null {
  if (!email) return null
  const at = email.indexOf('@')
  if (at <= 0) return email
  const user = email.slice(0, at)
  const domain = email.slice(at + 1)
  return `${user[0]}${'*'.repeat(Math.max(user.length - 1, 3))}@${domain}`
}

/** Ported verbatim from reconnect/js/settings-streams.js's uplinkBroken —
 *  the exact logic behind this game's single most common support issue
 *  (that file's own header comment: sign-up treats ListenBrainz as
 *  optional, but skipping it with nothing else configured left agents
 *  earning zero XP with no explanation). Column names per settings.ts's
 *  setStreamSource: stream_source_preference, lb_username,
 *  statsfm_username, musicat_public_id. */
function uplinkBroken(agent: any): boolean {
  const src = agent.stream_source_preference || 'lb'
  if (src === 'lb') return !agent.lb_username
  if (src === 'statsfm') return !agent.statsfm_username
  if (src === 'musicat') return !agent.musicat_public_id
  if (src === 'direct') return !agent.scrobble_pin
  return true
}

/** Shared by every admin tool that looks an agent up by whatever an admin
 *  happens to have on hand — an AGENT### number or a handle. Pulled out of
 *  adminGetAgent so adminGetAgentTracks doesn't duplicate it. */
async function findAgentByQuery(supabase: SupabaseDB, rawQuery: string): Promise<any | null> {
  const q = rawQuery.trim()
  if (!q) return null
  if (/^AGENT\d+$/i.test(q)) {
    const { data } = await supabase.from('rc_agents').select('*').eq('agent_no', q.toUpperCase()).maybeSingle()
    if (data) return data
  }
  const { data } = await supabase.from('rc_agents').select('*').ilike('handle', q).maybeSingle()
  return data || null
}

/** Admin: every agent, one row each — the "All Agents" tab. Distinct from
 *  adminGetAgent (one agent, deep diagnostic detail) and from
 *  rc_inactive_agent_candidates (a deletion-risk shortlist, excludes
 *  AGENT001/retired) — this is the plain browse/audit log, everyone
 *  included, so "how many agents do we actually have and who are they" has
 *  a real answer without a SQL console. */
export async function adminListAgents(supabase: SupabaseDB, _params: any) {
  const [{ data, error }, content, { data: socials }] = await Promise.all([
    supabase.rpc('rc_agent_roster'),
    loadContent(supabase),
    // Social profiles for the admin's clickable links (same call, no extra request).
    supabase.from('rc_agents').select('agent_no, handle, handle_source, x_handle, retired_at'),
  ])
  if (error) return { success: false, error: error.message }
  const social = new Map((socials || []).map((s: any) => [s.agent_no, s]))
  return {
    success: true,
    agents: (data || []).map((r: any) => {
      const supportHours = Math.max(0, Number(r.deadline_extension_hours) || 0)
      const extraDays = (r.deadline_extended ? DEADLINE_EXTENSION_DAYS : 0) + supportHours / 24
      const deadline = r.district_activated_at
        ? districtDeadline(r.district_activated_at, restorationDays(content), extraDays)
        : null
      return {
        agentNo: r.agent_no, handle: r.handle, email: maskEmail(r.email),
        instagram: instagramOf(social.get(r.agent_no)), x: social.get(r.agent_no)?.x_handle || (social.get(r.agent_no)?.handle_source === 'x' ? r.handle : null),
        codename: r.codename, mode: r.mode, joinedAt: r.joined_at,
        lastFedAt: r.last_fed_at, daysSinceFeed: r.days_since_feed,
        // Verified votes reset the cleanup clock too (migration 20261101090000).
        lastVoteAt: r.last_vote_at || null, daysInactive: r.days_inactive ?? r.days_since_feed,
        retiredAt: r.retired_at, lastSeenAt: r.last_seen_at,
        appearOffline: !!r.appear_offline, lastStreamAt: r.last_stream_at,
        currentDistrictId: r.current_district_id,
        currentDistrictName: r.current_district_name,
        districtActivatedAt: r.district_activated_at,
        districtExpiresAt: deadline?.expiresAt || null,
        districtExpired: deadline?.expired || false,
      }
    }),
  }
}

/** Admin: look up one agent by handle or agent number for support purposes.
 *  Returns enough to actually diagnose "why isn't this working for them" —
 *  account basics, level/XP/rank, which stream source is configured (or
 *  isn't), and a district/ward progress summary. Not an editing interface. */
export async function adminGetAgent(supabase: SupabaseDB, params: any) {
  const q = String(params.query || params.handle || params.agentNo || '').trim()
  if (!q) return { success: false, error: 'query_required' }

  const agent = await findAgentByQuery(supabase, q)
  if (!agent) return { success: false, error: 'agent_not_found' }

  const { data: player } = await supabase.from('rc_players').select('*').eq('agent_no', agent.agent_no).maybeSingle()

  let progress: any = null
  let xp = 0
  let level = 1
  let rank: string | null = null
  let reconnectHealth: any[] = []
  let content: any = null

  if (player) {
    content = await loadContent(supabase)
    xp = await totalXp(supabase, agent.agent_no)
    level = levelFor(content, xp).level
    rank = rankFor(content, xp).title

    const { data: pdRows } = await supabase.from('rc_player_districts')
      .select('district_id, status').eq('agent_no', agent.agent_no)
    const restored = (pdRows || []).filter((r: any) => r.status === 'restored').length
    const active = (pdRows || []).find((r: any) => r.status === 'active')
    const totalDistricts = content.districts.filter((d) => !d.is_centerpiece).length
    const wardsTotal = content.wards.length
    const wardsRestored = content.wards.filter((w) => {
      const ds = content.districts.filter((d) => d.ward_id === w.id && !d.is_centerpiece)
      return ds.length > 0 && ds.every((d) => (pdRows || []).some((r: any) => r.district_id === d.id && r.status === 'restored'))
    }).length

    progress = {
      mode: player.mode,
      codename: player.codename,
      joinedAt: player.joined_at,
      districtsRestored: restored,
      districtsTotal: totalDistricts,
      wardsRestored,
      wardsTotal,
      activeDistrict: active ? (content.districts.find((d) => d.id === active.district_id)?.name || active.district_id) : null,
    }
    reconnectHealth = await adminReconnectHealthForAgent(supabase, content, agent.agent_no)
  }

  // The diary is a read-only view over systems that already persist these
  // moments. A failed optional source must never break the support lookup:
  // older environments can still show the sources they do have.
  const [{ data: feedRows }, { data: xpRows }, { data: technicalRows }] = await Promise.all([
    supabase.from('rc_feed_events')
      .select('event_type, payload, dedup_key, created_at')
      .eq('agent_no', agent.agent_no).order('created_at', { ascending: false }).limit(160),
    supabase.from('rc_xp_ledger')
      .select('amount, source, created_at')
      .eq('agent_no', agent.agent_no).order('created_at', { ascending: false }).limit(400),
    supabase.from('rc_engagement_events')
      .select('event_type, screen, district_id, created_at')
      .eq('agent_no', agent.agent_no).order('created_at', { ascending: false }).limit(60),
  ])
  const districtNames = Object.fromEntries((content?.districts || []).map((district: any) => [district.id, district.name]))
  const gameDiary = buildAgentDiary({ feedRows: feedRows || [], xpRows: xpRows || [], districtNames })

  return {
    success: true,
    agent: {
      agentNo: agent.agent_no,
      handle: agent.handle,
      email: maskEmail(agent.email),
      createdAt: agent.created_at,
      lastLoginAt: agent.last_login_at,
      joined: !!player,
      xp, level, rank,
      streamSource: agent.stream_source_preference || 'lb',
      lbUsername: agent.lb_username,
      statsfmUsername: agent.statsfm_username,
      musicatPublicId: agent.musicat_public_id,
      hasPin: !!agent.scrobble_pin,
      uplinkBroken: uplinkBroken(agent),
      progress, reconnectHealth, gameDiary,
      technicalEvents: (technicalRows || []).map((row: any) => ({
        eventType: row.event_type, screen: row.screen, districtId: row.district_id, createdAt: row.created_at,
      })),
    },
  }
}

/** Admin: every group of 2+ agents sharing one external listening identity,
 *  across the whole roster — the proactive counterpart to findPossibleAlts
 *  above, for "who's worth a closer look" instead of "check this one agent
 *  I already suspect." One full-table read of the three identity columns,
 *  grouped in memory — fine at this game's scale, and avoids needing a raw
 *  SQL GROUP BY/HAVING through the client. */
export async function adminScanAltAccounts(supabase: SupabaseDB, _params: any) {
  const { data: agents, error } = await supabase.from('rc_agents')
    .select('agent_no, handle, lb_username, statsfm_username, musicat_public_id')
  if (error) return { success: false, error: error.message }

  const groups: { via: string; value: string; agents: { agentNo: string; handle: string }[] }[] = []
  for (const f of IDENTITY_FIELDS) {
    const byValue = new Map<string, { agentNo: string; handle: string }[]>()
    for (const a of agents || []) {
      const raw = (a as any)[f.col]
      const key = raw ? String(raw).trim().toLowerCase() : ''
      if (!key) continue
      const list = byValue.get(key) || []
      list.push({ agentNo: a.agent_no, handle: a.handle })
      byValue.set(key, list)
    }
    for (const [value, list] of byValue) {
      if (list.length > 1) groups.push({ via: f.label, value, agents: list })
    }
  }

  // X (Twitter): a profile X username (rc_agents.x_handle, unique) that a
  // different agent linked as an event voting account. See
  // police-check.ts's xHandleCrossMatches.
  const { data: xProfiles } = await supabase.from('rc_agents')
    .select('agent_no, handle, x_handle').not('x_handle', 'is', null)
  if (xProfiles?.length) {
    const { data: xVoting } = await supabase.from('rc_agent_x_handles')
      .select('agent_no, x_handle').in('x_handle', xProfiles.map((a: any) => a.x_handle))
    const handleOf = new Map((agents || []).map((a: any) => [a.agent_no, a.handle]))
    for (const p of xProfiles) {
      const list = [{ agentNo: p.agent_no, handle: p.handle }]
      for (const v of xVoting || []) {
        if (v.x_handle === p.x_handle && v.agent_no !== p.agent_no && !list.some((a) => a.agentNo === v.agent_no)) {
          list.push({ agentNo: v.agent_no, handle: handleOf.get(v.agent_no) || '' })
        }
      }
      if (list.length > 1) groups.push({ via: 'X', value: p.x_handle, agents: list })
    }
  }

  // Same corroborating-evidence use as findPossibleAlts's mode — one query
  // for every agent across every group instead of one per group.
  const allAgentNos = [...new Set(groups.flatMap((g) => g.agents.map((a) => a.agentNo)))]
  const modes = await modesByAgentNo(supabase, allAgentNos)
  const groupsWithMode = groups.map((g) => ({
    ...g,
    agents: g.agents.map((a) => ({ ...a, mode: modes.get(a.agentNo) || null })),
  }))

  return { success: true, groupCount: groupsWithMode.length, groups: groupsWithMode }
}

/** Admin: one agent's recent listening history, straight off whichever
 *  source they're configured on — the same fetchStreamRows derive.ts's
 *  daily rollup already uses, just called for an arbitrary agent instead of
 *  the caller's own. This is the "Moon Station" police-check tool's raw
 *  material — BOTZ's answer to the old site's Police Terminal, which only
 *  ever linked out to an agent's public Last.fm page for a human to read.
 *  op-reconnect's streams already live server-side, so this shows them
 *  directly instead of sending a reviewer somewhere else to look.
 *
 *  A `repeat` flag gets attached per row where the same track lands again
 *  inside the game's real minimum-gap rule (police-check.ts's
 *  REPEAT_MIN_GAP_SECONDS). Doesn't decide pass/fail — that stays a human
 *  call. This just makes the obvious violations easy to spot instead of
 *  reading a bare timeline.
 *
 *  Also runs findPossibleAlts alongside the track fetch — one timing-based
 *  check (is THIS agent's own history clean) and one identity-based check
 *  (is this agent secretly the same person as another one) covering two
 *  different ways "PL rules" get broken, in the one call a reviewer makes. */
export async function adminGetAgentTracks(supabase: SupabaseDB, params: any) {
  const q = String(params.query || params.handle || params.agentNo || '').trim()
  if (!q) return { success: false, error: 'query_required' }

  const agent = await findAgentByQuery(supabase, q)
  if (!agent) return { success: false, error: 'agent_not_found' }

  const days = Math.max(1, Math.min(30, Number(params.days) || 7))
  const toTs = Math.floor(Date.now() / 1000)
  const fromTs = toTs - days * 86400

  const content = await loadContent(supabase)
  const lim = limits(content)
  const [streamResult, possibleAlts, playerRow] = await Promise.all([
    fetchStreamRows(supabase, {
      agent_no: agent.agent_no,
      lb_username: agent.lb_username,
      stream_source_preference: agent.stream_source_preference,
      statsfm_username: agent.statsfm_username,
      musicat_public_id: agent.musicat_public_id,
    }, fromTs, toTs, lim.lbMaxPages),
    findPossibleAlts(supabase, agent, { includeX: true }),
    // This agent's own mode, so a reviewer can compare it against each
    // alt's mode inline instead of cross-referencing two separate lookups.
    supabase.from('rc_players').select('mode').eq('agent_no', agent.agent_no).maybeSingle(),
  ])

  const { rows, source: streamSource, partialReason } = streamResult
  const partialHistory = !streamResult.ok || !streamResult.complete
  const tracks = flagStreamRows(rows, { trustSequence: !partialHistory })
  const excessStreamDays = flagExcessStreamDays(rows, playerRow?.data?.mode || 'easy')

  return {
    success: true,
    agent: { agentNo: agent.agent_no, handle: agent.handle, mode: playerRow?.data?.mode || null },
    windowDays: days,
    fromDate: new Date(fromTs * 1000).toISOString(),
    toDate: new Date(toTs * 1000).toISOString(),
    trackCount: tracks.length,
    flaggedCount: tracks.filter((t) => t.flags.length > 0).length,
    tracks,
    streamSource,
    partialHistory,
    partialReason,
    possibleAlts,
    suggestedMode: excessStreamDays.length ? suggestedModeFor(playerRow?.data?.mode || 'easy') : null,
    excessStreamDays,
    // Context for the reviewer, so a collapsed row set never reads as
    // missing data: how many rows the canonical view set aside as the
    // confirmed Stats.fm precision artifact. They are still in
    // rc_scrobbles and still counted; they are just not evidence.
    ingestionDuplicates: countIngestionDuplicates(rows),
  }
}

/** Delete one account and everything belonging to it, by delegating to the
 *  canonical purge. Kept admin-only by index.ts's central route gate.
 *
 *  This used to carry its own list of tables to clear, and its docstring said
 *  the point was "exactly one place that knows how to fully remove an agent,
 *  not two that can drift apart". There were two, and they had drifted:
 *  rc_purge_agent_data arrived later (20260928060000) and is what voluntary
 *  retirement and the daily inactivity cron both call. Measured 2026-09-28,
 *  the list here:
 *
 *    * missed ten tables entirely -- rc_feed_events, rc_engagement_events,
 *      rc_reconnect_messages, rc_share_snapshots, rc_suggestions,
 *      rc_defuse_messages and four rc_recelebrate_* tables -- none of which
 *      cascades from rc_agents, so those rows simply stayed behind;
 *    * never called rc_queue_agent_proof_files, so an admin delete stranded
 *      that person's VMA proof screenshots in Storage permanently. The only
 *      record of their paths was in the rc_vma_votes rows it had just deleted,
 *      so nothing could ever find them again;
 *    * DELETED generated_playlists and rc_reconnect_missions where the
 *      canonical purge preserves them -- and deleting a mission cascades to
 *      every participant row and message on it, including other players'.
 *
 *  It was also not transactional: each table was a separate PostgREST call, so
 *  a failure part-way left an agent half-deleted with the log row already
 *  written. That happened twice for real (rc_vma_votes, then
 *  rc_backup_requests). rc_purge_agent_data is one function, one transaction,
 *  and takes `for update` on the agent row so two purges cannot interleave.
 *
 *  There is deliberately no fallback if the RPC is missing. settings.ts's
 *  retireAccount falls back to deactivation because a player pressing "retire"
 *  should not get an error; an admin delete that quietly does something less
 *  thorough than it claims is exactly what this change exists to stop, so it
 *  fails closed instead. */
export async function adminDeleteAgent(supabase: SupabaseDB, params: any) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  if (!/^AGENT\d{3,}$/.test(agentNo)) return { success: false, error: 'agent_no_invalid' }

  const { data: agent } = await supabase.from('rc_agents')
    .select('agent_no, handle, email, lb_username, created_at').eq('agent_no', agentNo).maybeSingle()
  if (!agent) return { success: false, error: 'agent_not_found' }

  // The deletion log is written INSIDE rc_purge_agent_data, before the rows it
  // reads from are gone. Writing one here as well would log every admin
  // deletion twice.
  const { data: purged, error: purgeErr } = await supabase
    .rpc('rc_purge_agent_data', { p_agent_no: agentNo, p_reason: params.reason || 'manual_admin' })
  if (purgeErr) return { success: false, error: `purge_failed:${purgeErr.message}` }
  // false means the function found no such agent -- it races the lookup above.
  if (!purged) return { success: false, error: 'agent_not_found' }
  return { success: true, deleted: { agentNo, handle: agent.handle } }
}

/** Automatic cleanup for agents who haven't fed the ARMY Bomb in
 *  p_inactive_days days straight (default 14) — "not charged" specifically,
 *  not general streaming/app activity, per the site owner. Since migration
 *  20261101090000 a verified vote proof counts as well, so active voters in
 *  a voting event aren't deleted. The candidate
 *  list itself lives in Postgres (migrations/053_rc_inactive_agent_cleanup
 *  .sql's rc_inactive_agent_candidates — already excludes AGENT001 and
 *  retired agents); this just loops it through the SAME adminDeleteAgent
 *  used for a manual one-off delete, so there is exactly one place that
 *  knows how to fully remove an agent, not two that can drift apart.
 *
 *  dryRun (default true) returns who WOULD be deleted without touching
 *  anything — the mode this is meant to be checked with before ever
 *  flipping it to actually run, and what the scheduled cron calls with
 *  dryRun explicitly set to false. Real deletion is permanent; there is no
 *  undo, unlike settings.ts's retireAccount(). */
export async function adminDeleteInactiveAgents(supabase: SupabaseDB, params: any) {
  const inactiveDays = Number.isFinite(parseInt(params.inactiveDays)) ? parseInt(params.inactiveDays) : 14
  const dryRun = params.dryRun !== false // opt OUT, not opt in — a missing/misspelled flag must never accidentally trigger real deletes

  const { data: candidates, error } = await supabase.rpc('rc_inactive_agent_candidates', { p_inactive_days: inactiveDays })
  if (error) return { success: false, error: error.message }
  const rows = candidates || []

  if (dryRun) {
    return {
      success: true, dryRun: true, count: rows.length,
      candidates: rows.map((r: any) => ({
        agentNo: r.agent_no, codename: r.codename, lastFedAt: r.last_fed_at, joinedAt: r.joined_at, daysInactive: r.days_inactive,
      })),
    }
  }

  const deleted: string[] = []
  const failed: { agentNo: string; error: string }[] = []
  for (const r of rows) {
    const result = await adminDeleteAgent(supabase, { agentNo: r.agent_no, reason: 'inactive_14d' })
    if (result.success) deleted.push(r.agent_no)
    else failed.push({ agentNo: r.agent_no, error: result.error })
  }
  return { success: true, dryRun: false, deletedCount: deleted.length, deleted, failed }
}

/** Reminder email for agents approaching (but not yet past) the 14-day
 *  auto-delete cutoff — the only channel that can reach someone who
 *  hasn't opened the app in that long. minDays/maxDays bound the "getting
 *  close" band; default 9-14 catches anyone within 5 days of the cutoff
 *  without re-emailing someone who still has weeks of runway. Deliberately
 *  a separate query from rc_inactive_agent_candidates (which is p_inactive_days
 *  and up, no upper bound) rather than reusing it with a smaller threshold —
 *  this must never overlap with who the cron is about to actually delete. */
export async function sendInactiveReminders(supabase: SupabaseDB, params: any) {
  if (!mailerConfigured()) return { success: false, error: 'mail_not_configured' }
  const minDays = Number.isFinite(parseInt(params.minDays)) ? parseInt(params.minDays) : 9
  const maxDays = Number.isFinite(parseInt(params.maxDays)) ? parseInt(params.maxDays) : 14

  const { data: candidates, error } = await supabase.rpc('rc_inactive_agent_candidates', { p_inactive_days: minDays })
  if (error) return { success: false, error: error.message }
  if (!candidates?.length) return { success: true, sent: [], failed: [], skipped: [] }

  const agentNos = candidates.map((r: any) => r.agent_no)
  const [{ data: agents }, { data: warnings }] = await Promise.all([
    supabase.from('rc_agents').select('agent_no, handle, email').in('agent_no', agentNos),
    // What we have already sent. Without this a second run of the scheduled
    // job emails everyone in the band a second time the same morning.
    supabase.from('rc_inactivity_warnings').select('agent_no, last_attempt_at').in('agent_no', agentNos),
  ])

  // Who to write to, and what to tell them — extracted so every edge (the
  // band, a missing address, an agent the purge already removed, one already
  // written to today) is testable without a mailer or a database. See
  // inactive-reminder-rules.js.
  const { toSend, skipped, suppressed } = reminderPlan({
    candidates, agents: agents || [], warnings: warnings || [], minDays, maxDays,
  })
  if (toSend.length === 0) return { success: true, sent: [], failed: [], skipped, suppressed }

  const sent: string[] = []
  const failed: { agentNo: string; error: string }[] = []
  for (const r of toSend) {
    const { subject, text, html } = bombReminderEmail(r.agentNo, r.handle, r.daysLeft)
    const result = await sendMail(r.email, subject, html, text)

    // ACCEPTANCE, not a 2xx. A warning only counts once the provider has given
    // back an id for the message; a 200 with an unparseable body is not proof
    // of anything, and this record is what later authorises deleting somebody's
    // account. It is still only acceptance — the provider taking the message —
    // and never proof it reached an inbox. Nothing in this system can know
    // that, so nothing here pretends to.
    const accepted = !!result.ok && !!result.id
    const { error: recErr } = await supabase.rpc('rc_record_inactivity_warning', {
      p_agent_no: r.agentNo,
      p_ok: accepted,
      p_error: accepted ? null : (result.error || 'mail_not_accepted'),
    })

    if (accepted && !recErr) sent.push(r.agentNo)
    // No in-process retry on purpose: this runs daily, and an agent still
    // inside the band is picked up again tomorrow. Retrying here would let a
    // slow mail outage hold the whole job open.
    else failed.push({ agentNo: r.agentNo, error: recErr?.message || result.error || 'mail_not_accepted' })
  }
  return { success: true, sent, failed, skipped, suppressed }
}

/** Reset visible XP without deleting historical reward rows. A compensating
 * ledger entry prevents the next stream sync from recreating old XP. */
export async function adminResetAgentXp(supabase: SupabaseDB, params: any) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  if (!/^AGENT\d{3,}$/.test(agentNo)) return { success: false, error: 'agent_no_invalid' }
  const { data: agent } = await supabase.from('rc_agents')
    .select('agent_no').eq('agent_no', agentNo).maybeSingle()
  if (!agent) return { success: false, error: 'agent_not_found' }

  const previousXp = await totalXp(supabase, agentNo)
  if (previousXp !== 0) {
    const { error } = await supabase.from('rc_xp_ledger').insert({
      agent_no: agentNo,
      amount: -previousXp,
      source: 'admin_reset',
      dedup_key: `admin-xp-reset:${agentNo}:${Date.now()}`,
      meta: { previousXp },
    })
    if (error) return { success: false, error: `xp_reset_failed:${error.message}` }
  }
  await supabase.from('rc_players').update({
    last_level: 1, boost_multiplier: 1, boost_expires_at: null,
  }).eq('agent_no', agentNo)
  return { success: true, agentNo, previousXp, xp: 0, level: 1 }
}
