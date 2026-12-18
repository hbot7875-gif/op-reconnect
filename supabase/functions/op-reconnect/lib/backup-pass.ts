// Backup Pass: spend a Pack item to open ONE of your own active track/album
// goals to exactly one helper. See migration 20260819110000 for the schema
// and the atomic rc_backup_open/join/close/complete functions this file
// calls — all state transitions that touch the consumed item or the
// same-pair-same-goal history happen there, locked, so this file never has
// to worry about a duplicate request racing itself.
//
// Deliberately does NOT mutate rc_player_districts.goals — the boosted
// target is an overlay computed fresh each call (getBackupOverlay) and fed
// into districts.ts's districtProgress() as an extra argument. A closed
// request's banked_credit is the one thing that becomes permanent, and even
// that lives on rc_backup_requests, never written back into the frozen
// goal snapshot itself.
import { identityMap } from './social-identity.ts'
import { logFeedEvent } from './feed.ts'
import type { GameContent, SupabaseDB } from './config.ts'
import { contributionTotals } from './reconnect-missions.ts'
import { goalKeyGroups, goalProgressFromTotals } from './backup-goal-progress.js'

interface BackupConfig { target_multiplier: number; request_ttl_days: number }
function backupConfig(content: GameContent): BackupConfig {
  return { target_multiplier: 1.2, request_ttl_days: 5, ...(content.config.backup_pass || {}) }
}

/** How often restoring a district also yields a Backup Pass. A chance, not a
 *  guarantee: the site owner's brief was "not always, not for every
 *  district". 0.2 is about one district in five. The roll itself happens in
 *  rc_award_district_backup_pass (migration 20260925090000), which records
 *  losses as well as wins so a re-poll can't keep rerolling until it wins. */
export function districtBackupPassChance(content: GameContent): number {
  const raw = Number((content.config.backup_pass || {}).district_drop_chance)
  if (!Number.isFinite(raw)) return 0.2
  return Math.max(0, Math.min(1, raw))
}

/** The owner's own frozen goal this request refers to — track goals and
 *  album goals live in different arrays with different shapes, so this is
 *  the one place that normalizes both into {label, keys, target, groups}.
 *  An Album goal's target is in album passes, so its songs stay separate
 *  (`groups`, one per song): progress is the least-streamed song, the same
 *  passesDone districts.ts shows (backup-goal-progress.js). */
export interface FrozenGoal { kind: string; label: string; keys: string[]; target: number; groups: string[][] }
export function findFrozenGoal(pd: any, goalKind: string, goalRef: string): FrozenGoal | null {
  const goals = pd?.goals || {}
  if (goalKind === 'track') {
    const g = (goals.trackGoals || []).find((t: any) => t.id === goalRef)
    return g ? { kind: 'track', label: g.label, keys: g.keys || [], target: g.target, groups: goalKeyGroups('track', g) } : null
  }
  if (goalKind === 'album') {
    const a = (goals.albumGoals || []).find((al: any) => al.id === goalRef)
    if (!a) return null
    const keys = (a.tracks || []).flatMap((t: any) => t.keys || [])
    return { kind: 'album', label: a.label, keys, target: a.target, groups: goalKeyGroups('album', a) }
  }
  return null
}

/** The human-readable songs behind a goal — what a helper needs to know to
 *  actually help. findFrozenGoal answers "which plays count"; this answers
 *  "what do I put on". A track goal is one song; an album goal is all of its
 *  tracks, any of which counts. */
export function goalTrackNames(pd: any, goalKind: string, goalRef: string): string[] {
  const goals = pd?.goals || {}
  if (goalKind === 'track') {
    const g = (goals.trackGoals || []).find((t: any) => t.id === goalRef)
    return g ? [g.label] : []
  }
  if (goalKind === 'album') {
    const a = (goals.albumGoals || []).find((al: any) => al.id === goalRef)
    return a ? (a.tracks || []).map((t: any) => t.label).filter(Boolean) : []
  }
  return []
}

export async function myActivePd(supabase: SupabaseDB, agentNo: string, districtId: string) {
  const { data } = await supabase.from('rc_player_districts')
    .select('status, goals, activated_at').eq('agent_no', agentNo).eq('district_id', districtId).maybeSingle()
  return data || null
}

/** One agent's progress on a Backup Pass goal since `sinceIso`, in the
 *  goal's own unit: streams of the song (Track) or complete album passes
 *  (Album). The owner is read from their district activation, the helper
 *  from when they joined. Same single read as before (contributionTotals on
 *  the goal's keys); only the arithmetic differs by goal kind. Raw, without
 *  districtProgress()'s day windowing: good enough for the go/no-go checks
 *  here, and it can only ever trigger slightly early, never late. */
export async function ownerRawProgress(supabase: SupabaseDB, agentNo: string, sinceIso: string, goal: FrozenGoal | null): Promise<number> {
  if (!goal || !goal.keys.length || !sinceIso) return 0
  const totals = await contributionTotals(supabase, agentNo, sinceIso, false, null, goal.keys)
  return goalProgressFromTotals(goal, totals)
}

/** Re-derives one request's real state: closes it (banking or refunding,
 *  via the atomic SQL functions) if the helper hit the boosted target, the
 *  owner independently hit the original target solo, the owner's district
 *  is gone, or the request expired. Called from every read path so nothing
 *  needs a cron sweep — same read-time-interpretation philosophy
 *  reconnect-missions.ts already uses for its own expiry. */
async function refreshBackupRequest(supabase: SupabaseDB, req: any): Promise<any> {
  if (req.status !== 'open' && req.status !== 'joined') return req

  if (new Date(req.expires_at).getTime() <= Date.now()) {
    const helperContribution = req.status === 'joined'
      ? await ownerRawProgress(supabase, req.helper_agent_no, req.joined_at, req._goal)
      : 0
    const ownerProgress = req.status === 'joined' ? await ownerRawProgress(supabase, req.owner_agent_no, req._activatedAt, req._goal) : 0
    const { data } = await supabase.rpc('rc_backup_close', {
      p_request_id: req.id, p_reason: 'expired', p_owner_progress: ownerProgress, p_helper_contribution: helperContribution,
    })
    return { ...req, status: data?.status || 'expired' }
  }

  const ownerPd = await myActivePd(supabase, req.owner_agent_no, req.district_id)
  const goal = ownerPd ? findFrozenGoal(ownerPd, req.goal_kind, req.goal_ref) : null
  if (!ownerPd || ownerPd.status !== 'active' || !goal) {
    // Owner lost the district (or the goal itself vanished, e.g. an era
    // change) — close out whatever the helper had already contributed.
    const helperContribution = req.status === 'joined'
      ? await ownerRawProgress(supabase, req.helper_agent_no, req.joined_at, req._goal)
      : 0
    const { data } = await supabase.rpc('rc_backup_close', {
      p_request_id: req.id, p_reason: 'district_ended', p_owner_progress: 0, p_helper_contribution: helperContribution,
    })
    return { ...req, status: data?.status || 'cancelled' }
  }

  if (req.status !== 'joined') return req // still waiting for a helper — nothing else to check

  const ownerProgress = await ownerRawProgress(supabase, req.owner_agent_no, ownerPd.activated_at, goal)
  if (ownerProgress >= req.original_target) {
    // Owner finished solo — bank whatever the helper had, goal's done either way.
    const helperContribution = await ownerRawProgress(supabase, req.helper_agent_no, req.joined_at, goal)
    const { data } = await supabase.rpc('rc_backup_close', {
      p_request_id: req.id, p_reason: 'goal_complete', p_owner_progress: ownerProgress, p_helper_contribution: helperContribution,
    })
    return { ...req, status: data?.status || 'banked', banked_credit: data?.bankedCredit ?? req.banked_credit }
  }

  const helperContribution = await ownerRawProgress(supabase, req.helper_agent_no, req.joined_at, goal)
  if (ownerProgress + helperContribution >= req.boosted_target) {
    const { data } = await supabase.rpc('rc_backup_complete', { p_request_id: req.id })
    // City News: the helper carried someone over the line. Once per request.
    if ((data?.status || 'complete') === 'complete' && req.helper_agent_no) {
      await logFeedEvent(supabase, req.helper_agent_no, 'backup_success', { owner: req.owner_agent_no },
        `backup-success:${req.id}`).catch(() => {})
    }
    return { ...req, status: data?.status || 'complete' }
  }
  return { ...req, _liveHelperContribution: helperContribution, _liveOwnerProgress: ownerProgress }
}

/** What districts.ts's districtProgress() should add on top of a goal's own
 *  numbers for this owner right now — either a live pooled bonus (while
 *  'joined', target raised to boosted_target) or a permanent banked one
 *  (once 'banked', target back to normal). Both districtProgress() has no
 *  idea backups even exist, keeps it a pure function over its own inputs.
 *  One owner can only ever have one open/joined/recently-banked request at
 *  a time (see rc_backup_open), so this is at most one entry. */
export async function getBackupOverlay(
  supabase: SupabaseDB, agentNo: string, districtId: string,
): Promise<Record<string, { target: number; bonus: number }>> {
  const { data: rows } = await supabase.from('rc_backup_requests')
    .select('*').eq('owner_agent_no', agentNo).eq('district_id', districtId)
    .in('status', ['open', 'joined', 'banked', 'complete'])
  const overlay: Record<string, { target: number; bonus: number }> = {}
  for (const raw of rows || []) {
    if (raw.status === 'banked') {
      overlay[raw.goal_ref] = { target: raw.original_target, bonus: raw.banked_credit }
      continue
    }
    // A pass CARRIED to the boosted target stays satisfied, for the same
    // reason a banked one keeps its credit: the goal really was met, and the
    // helper's streams are why. 'complete' was missing from the status
    // filter above, so the equivalent branch further down could only ever
    // fire on the single poll that performed the transition — from the next
    // poll onward the row dropped out of this query entirely and the goal
    // silently reverted to the owner's solo progress against the ORIGINAL
    // target. The first pair it happened to: 24 own plays + 30 from the
    // helper, complete at the boosted 36, back to 24/30 next time she looked.
    // Handled here rather than after refreshBackupRequest because that
    // function returns a closed request untouched anyway — two queries to
    // learn nothing.
    if (raw.status === 'complete') {
      overlay[raw.goal_ref] = { target: raw.boosted_target, bonus: raw.boosted_target }
      continue
    }
    const pd = await myActivePd(supabase, agentNo, districtId)
    const goal = pd ? findFrozenGoal(pd, raw.goal_kind, raw.goal_ref) : null
    const req = { ...raw, _goal: goal, _activatedAt: pd?.activated_at }
    const fresh = await refreshBackupRequest(supabase, req)
    if (fresh.status === 'joined') {
      overlay[raw.goal_ref] = { target: raw.boosted_target, bonus: fresh._liveHelperContribution || 0 }
    } else if (fresh.status === 'banked') {
      overlay[raw.goal_ref] = { target: raw.original_target, bonus: fresh.banked_credit || 0 }
    } else if (fresh.status === 'complete') {
      overlay[raw.goal_ref] = { target: raw.boosted_target, bonus: raw.boosted_target } // fully satisfied either way
    }
    // 'open' with no helper yet — no bonus, target stays whatever
    // districtProgress() already uses on its own (original), nothing to add.
  }
  return overlay
}

export async function getBackupStatus(supabase: SupabaseDB, content: GameContent, params: Record<string, unknown>) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()

  const { data: rawOwnerRow } = await supabase.from('rc_backup_requests')
    .select('*').eq('owner_agent_no', agentNo).in('status', ['open', 'joined']).maybeSingle()
  // Re-evaluate before reporting. getBackupOverlay only ever refreshes
  // requests for the owner's CURRENT district, so an agent who moved on used
  // to see a stale "waiting for a helper" forever — with the pass they spent
  // never refunded and rc_backup_open refusing to let them open another.
  // Reading their own status is the natural moment to resolve that.
  let ownerRow = rawOwnerRow
  if (rawOwnerRow) {
    const pd = await myActivePd(supabase, agentNo, rawOwnerRow.district_id)
    const goal = pd ? findFrozenGoal(pd, rawOwnerRow.goal_kind, rawOwnerRow.goal_ref) : null
    const fresh = await refreshBackupRequest(supabase, {
      ...rawOwnerRow, _goal: goal, _activatedAt: pd?.activated_at,
    })
    ownerRow = ['open', 'joined'].includes(fresh.status) ? fresh : null
  }
  // Counted AFTER the refresh above: resolving an expired request refunds the
  // pass it consumed, and reading the count first would report the pre-refund
  // number — the agent would be told they have 0 passes in the very response
  // that just gave one back.
  const [{ count: passCount }, { data: helperRow }] = await Promise.all([
    supabase.from('rc_player_items')
      .select('id', { count: 'exact', head: true })
      .eq('agent_no', agentNo).eq('item_id', 'backup-pass').is('used_at', null),
    supabase.from('rc_backup_requests')
      .select('*').eq('helper_agent_no', agentNo).eq('status', 'joined').maybeSingle(),
  ])

  return {
    success: true,
    backupPasses: passCount || 0,
    asOwner: ownerRow ? shapeRequest(ownerRow, agentNo) : null,
    asHelper: helperRow ? shapeRequest(helperRow, agentNo) : null,
  }
}

function shapeRequest(r: any, meAgentNo: string) {
  return {
    id: r.id, districtId: r.district_id, goalKind: r.goal_kind, goalRef: r.goal_ref,
    originalTarget: r.original_target, boostedTarget: r.boosted_target, status: r.status,
    isOwner: r.owner_agent_no === meAgentNo, hasHelper: !!r.helper_agent_no,
    expiresAt: r.expires_at, joinedAt: r.joined_at,
  }
}

/** Other agents' open requests this agent could help with — an open
 *  broadcast, not an invite-by-codename flow like reconnect. Deliberate:
 *  the design this follows explicitly describes "AGENT NEEDS BACKUP — JOIN"
 *  as something any eligible agent can see and tap, not something the owner
 *  sends to one specific person. */
export async function listOpenBackupRequests(supabase: SupabaseDB, content: GameContent, params: Record<string, unknown>) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const { data: rows } = await supabase.from('rc_backup_requests')
    .select('id, owner_agent_no, district_id, goal_kind, goal_ref, original_target, boosted_target, expires_at')
    .eq('status', 'open').neq('owner_agent_no', agentNo).order('opened_at', { ascending: true }).limit(30)

  // Blocked either way: neither sees the other's request (rc_backup_join
  // refuses the same pairs). One read of this agent's blocks.
  const { data: blocks } = await supabase.from('rc_social_blocks').select('agent_no, blocked_no')
    .or(`agent_no.eq.${agentNo},blocked_no.eq.${agentNo}`)
  const blocked = new Set<string>((blocks || []).map((b: any) => (b.agent_no === agentNo ? b.blocked_no : b.agent_no)))
  const live = (rows || []).filter((r: any) => new Date(r.expires_at).getTime() > Date.now() && !blocked.has(r.owner_agent_no))
  const ownerNos = [...new Set(live.map((r: any) => r.owner_agent_no))]
  // Codename + chosen Instagram / X, one query (social-identity.ts).
  const names = await identityMap(supabase, ownerNos, { content })

  const requests = live.map((r: any) => {
    const pd = null // label resolved client-side isn't available here without another query; goalRef + kind is enough to key it
    return {
      id: r.id, ownerCodename: names.get(r.owner_agent_no)?.codename || 'an agent',
      ...(names.get(r.owner_agent_no)?.social ? { ownerSocial: names.get(r.owner_agent_no)!.social } : {}),
      districtId: r.district_id, goalKind: r.goal_kind, goalRef: r.goal_ref,
      originalTarget: r.original_target, boostedTarget: r.boosted_target, expiresAt: r.expires_at,
    }
  })
  return { success: true, requests }
}

export async function openBackupRequest(supabase: SupabaseDB, content: GameContent, params: Record<string, unknown>) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const districtId = String(params.districtId || '')
  const goalKind = String(params.goalKind || '')
  const goalRef = String(params.goalRef || '')
  if (!['track', 'album'].includes(goalKind)) return { success: false, error: 'bad_goal_kind' }

  const pd = await myActivePd(supabase, agentNo, districtId)
  if (!pd || pd.status !== 'active') return { success: false, error: 'not_eligible' }
  const goal = findFrozenGoal(pd, goalKind, goalRef)
  if (!goal) return { success: false, error: 'goal_not_found' }

  const progress = await ownerRawProgress(supabase, agentNo, pd.activated_at, goal)
  if (progress >= goal.target) return { success: false, error: 'goal_already_done' }

  const cfg = backupConfig(content)
  const boostedTarget = Math.ceil(goal.target * cfg.target_multiplier)

  const { data: result, error } = await supabase.rpc('rc_backup_open', {
    p_owner: agentNo, p_district_id: districtId, p_goal_kind: goalKind, p_goal_ref: goalRef,
    p_original_target: goal.target, p_boosted_target: boostedTarget, p_ttl_days: cfg.request_ttl_days,
  })
  if (error) return { success: false, error: error.message }
  if (!result?.success) return { success: false, error: result?.error || 'open_failed' }
  return { success: true, id: result.id, boostedTarget }
}

export async function joinBackupRequest(supabase: SupabaseDB, params: Record<string, unknown>) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const requestId = String(params.requestId || '')
  if (!requestId) return { success: false, error: 'request_required' }

  const { data: result, error } = await supabase.rpc('rc_backup_join', { p_request_id: requestId, p_helper: agentNo })
  if (error) return { success: false, error: error.message }
  if (!result?.success) return { success: false, error: result?.error || 'join_failed' }

  return { success: true }
}

/** The OWNER ends their own request. Until this existed only the helper
 *  could end a pairing: an owner whose helper joined and then went quiet was
 *  stuck for the full 5-day TTL — they couldn't remove them, couldn't get
 *  the pass back, and couldn't open another, because rc_backup_open refuses
 *  while one is open or joined. The only ways out were finishing the goal
 *  solo or waiting for expiry.
 *
 *  Settlement is deliberately the SAME rule every other close path uses, so
 *  this is an exit, not a loophole: a helper who streamed nothing means the
 *  pass comes back; a helper who streamed anything keeps their credit banked
 *  permanently (and their badge), and the pass stays spent. Ending early can
 *  never claw back help that was actually given. */
export async function closeMyBackupRequest(supabase: SupabaseDB, content: GameContent, params: Record<string, unknown>) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const { data: row } = await supabase.from('rc_backup_requests').select('*')
    .eq('owner_agent_no', agentNo).in('status', ['open', 'joined']).maybeSingle()
  if (!row) return { success: false, error: 'no_open_request' }

  const pd = await myActivePd(supabase, agentNo, row.district_id)
  const goal = pd ? findFrozenGoal(pd, row.goal_kind, row.goal_ref) : null
  const helperContribution = row.status === 'joined' && goal && row.joined_at
    ? await ownerRawProgress(supabase, row.helper_agent_no, row.joined_at, goal)
    : 0
  const ownerProgress = goal && pd ? await ownerRawProgress(supabase, agentNo, pd.activated_at, goal) : 0

  const { data, error } = await supabase.rpc('rc_backup_close', {
    p_request_id: row.id, p_reason: 'owner_ended',
    p_owner_progress: ownerProgress, p_helper_contribution: helperContribution,
  })
  if (error) return { success: false, error: error.message }
  if (!data?.success) return { success: false, error: data?.error || 'close_failed' }
  return {
    success: true,
    status: data.status,
    bankedCredit: data.bankedCredit || 0,
    // The pass only comes back when nothing was contributed — rc_backup_close
    // is the single place that decides this, for every path.
    refunded: data.status === 'expired' || data.status === 'cancelled',
  }
}

/** The helper explicitly leaves — one of the four things allowed to end a
 *  Backup Pass (never mere inactivity). Computes their real contribution so
 *  far and hands it to rc_backup_close, which decides refund vs. bank. */
export async function leaveBackupHelper(supabase: SupabaseDB, params: Record<string, unknown>) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const requestId = String(params.requestId || '')
  const { data: row } = await supabase.from('rc_backup_requests').select('*').eq('id', requestId).maybeSingle()
  if (!row) return { success: false, error: 'not_found' }
  if (row.helper_agent_no !== agentNo) return { success: false, error: 'not_your_backup' }
  if (row.status !== 'joined') return { success: false, error: 'not_active' }

  const ownerPd = await myActivePd(supabase, row.owner_agent_no, row.district_id)
  const goal = ownerPd ? findFrozenGoal(ownerPd, row.goal_kind, row.goal_ref) : null
  const helperContribution = goal ? await ownerRawProgress(supabase, agentNo, row.joined_at, goal) : 0
  const ownerProgress = goal && ownerPd ? await ownerRawProgress(supabase, row.owner_agent_no, ownerPd.activated_at, goal) : 0

  const { data: result, error } = await supabase.rpc('rc_backup_close', {
    p_request_id: requestId, p_reason: 'helper_left', p_owner_progress: ownerProgress, p_helper_contribution: helperContribution,
  })
  if (error) return { success: false, error: error.message }
  return { success: true, status: result?.status, bankedCredit: result?.bankedCredit || 0 }
}
