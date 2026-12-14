// Another agent's Home Base progress for a Guide's detail sheet, STRICTLY
// READ-ONLY. The game's own path (handlers.ts / district-lapse-store's
// attemptProgress) also settles state as it reads: getBackupOverlay →
// refreshBackupRequest can close, bank or complete a Backup Pass (rc_backup_close
// / rc_backup_complete: item refunds, credit, rewards), and
// resolveReconnectStatus → refreshMission can expire or complete a team and
// stamp streamed_at. A Guide looking must never do any of that, so this file
// works out the same numbers from the same reads and writes nothing:
//
//   Backup Pass   the outcome refreshBackupRequest would reach (banked,
//                 complete or live), as an overlay, without closing anything
//   Team Boost    getTeamBoostOverlay (reads only)
//   Leave days    frozenDistrictDates (reads only)
//   Team quest    the pooled shared-song total refreshMission would compute
//                 (joined teammates' streams since joining + frozen totals of
//                 those who left), without refreshing the mission
//
// Everything then goes through the game's own pure districtProgress().
import type { GameContent, SupabaseDB } from './config.ts'
import { districtProgress } from './districts.ts'
import { kstDateOf } from './kst.ts'
import { findFrozenGoal, ownerRawProgress } from './backup-pass.ts'
import { contributionSince, currentQuestWaiver, findMyCompletedMission, findMyMission, getTeamBoostOverlay } from './reconnect-missions.ts'
import { frozenDistrictDates } from './leave.ts'

type Overlay = Record<string, { target: number; bonus: number }>

/** What getBackupOverlay returns, minus refreshBackupRequest's writes. */
export async function backupOverlayReadOnly(supabase: SupabaseDB, agentNo: string, pd: any): Promise<Overlay> {
  const { data: rows } = await supabase.from('rc_backup_requests')
    .select('status, goal_kind, goal_ref, original_target, boosted_target, banked_credit, helper_agent_no, joined_at, expires_at')
    .eq('owner_agent_no', agentNo).eq('district_id', pd.district_id)
    .in('status', ['joined', 'banked', 'complete'])
  const overlay: Overlay = {}
  for (const r of (rows || []) as any[]) {
    if (r.status === 'banked') { overlay[r.goal_ref] = { target: r.original_target, bonus: r.banked_credit }; continue }
    if (r.status === 'complete') { overlay[r.goal_ref] = { target: r.boosted_target, bonus: r.boosted_target }; continue }
    // joined: the state the next settle would reach.
    const goal = findFrozenGoal(pd, r.goal_kind, r.goal_ref)
    if (!goal) continue
    const helper = await contributionSince(supabase, r.helper_agent_no, r.joined_at, goal.keys)
    if (helper <= 0) continue // would close with nothing banked
    if (new Date(r.expires_at).getTime() <= Date.now()) { overlay[r.goal_ref] = { target: r.original_target, bonus: helper }; continue }
    const owner = await ownerRawProgress(supabase, agentNo, pd.activated_at, goal.keys)
    if (owner >= r.original_target) overlay[r.goal_ref] = { target: r.original_target, bonus: helper }
    else if (owner + helper >= r.boosted_target) overlay[r.goal_ref] = { target: r.boosted_target, bonus: r.boosted_target }
    else overlay[r.goal_ref] = { target: r.boosted_target, bonus: helper }
  }
  return overlay
}

/** The team quest's restoration numbers, as getMissionStatus reports them,
 *  without refreshMission. Shared-song quests (Home Base's) get the pooled
 *  total; other quest shapes report done / not done only (null progress). */
export async function teamStatusReadOnly(supabase: SupabaseDB, agentNo: string, pd: any) {
  const frozen = pd?.goals?.reconnect
  if (!frozen) return null
  const shared = frozen.config?.sharedTrack
  const target = Number(shared?.target) || 0
  const doneOf = (t: number) => ({ done: true, restorationProgress: { progress: t || 1, target: t || 1 } })
  if (await currentQuestWaiver(supabase, agentNo, pd.district_id)) return doneOf(target)
  const mission = await findMyCompletedMission(supabase, agentNo, pd.district_id, frozen.id)
    || await findMyMission(supabase, agentNo, pd.district_id, { goalId: frozen.id })
  if (mission?.status === 'complete') return doneOf(target)
  if (!target || !shared?.keys?.length || frozen.variant !== 'connect') return { done: false, restorationProgress: null }
  if (!mission || mission.status !== 'open' || new Date(mission.expires_at).getTime() <= Date.now()) {
    return { done: false, restorationProgress: { progress: 0, target } }
  }
  const { data: parts } = await supabase.from('rc_reconnect_participants')
    .select('agent_no, status, joined_at, contribution_frozen').eq('mission_id', mission.id)
  let total = 0
  for (const p of (parts || []) as any[]) {
    if (p.status === 'joined') total += await contributionSince(supabase, p.agent_no, p.joined_at, shared.keys)
    else if (p.status === 'left') total += Number(p.contribution_frozen) || 0
  }
  return { done: false, restorationProgress: { progress: Math.min(total, target), target } }
}

/** districtProgress for another agent, read-only. */
export async function readOnlyProgress(supabase: SupabaseDB, content: GameContent, agentNo: string, pd: any) {
  const activationDate = kstDateOf(Math.floor(new Date(pd.activated_at).getTime() / 1000))
  const [{ data: rollups }, backup, teamBoost, frozenDates, reconnect] = await Promise.all([
    supabase.from('rc_daily_activity').select('kst_date, track_counts, transmission')
      .eq('agent_no', agentNo).gte('kst_date', activationDate).order('kst_date'),
    backupOverlayReadOnly(supabase, agentNo, pd),
    getTeamBoostOverlay(supabase, agentNo, pd.district_id),
    frozenDistrictDates(supabase, agentNo, pd.activated_at),
    teamStatusReadOnly(supabase, agentNo, pd),
  ])
  const progress = districtProgress(pd.goals, pd.baseline || {}, rollups || [], pd.activated_at, content, { ...backup, ...teamBoost }, undefined, frozenDates)
  return { progress, reconnect }
}
