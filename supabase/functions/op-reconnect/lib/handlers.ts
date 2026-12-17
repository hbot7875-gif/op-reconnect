// Route handlers — orchestration + response shaping only. Game math lives in
// derive.ts / districts.ts / transmission.ts. Codenames are public; agent
// numbers never appear in responses beyond echoing the caller's own request.

import { helpSignal } from './guide-help-rules.js'
import { guideEligibility } from './community-tags-rules.js'
import { guideHelpFreshAt } from './guide-home-base.ts'
import { getOwnSocial } from './social-identity.ts'
import { socialPhase, noticeCurrent } from './social-identity-rules.js'
import type { GameContent, SupabaseDB, DistrictRow } from './config.ts'
import { loadContent, rankFor, xpRules, restorationDays, streamsPerXpFor, PERSONAL_COUNT_CAP, trackArtistOverrides } from './config.ts'
import { ensureDailyRollups, computeStreak, awardStreakBadges, totalXp, spendableXp, goalXpCountForDate } from './derive.ts'
import { awardDailySideMissionXp, awardWeeklySideMissionXp, buildSideMissions, sweepDeductionConfig, sweepDeductionView } from './side-missions.ts'
import { albumForState } from './album.ts'
import { runAmiTesterForState } from './run-ami.ts'
import { normalizeMamaLive } from './mama-live-rules.js'
import { warQuestPassForState } from './war-quest-pass.ts'
import { warUnlockForState } from './war-of-cards.ts'
import { freezeGoals, computeBaseline, districtProgress, districtDeadline, districtDeadlineExtraDays, filesRevealedCount, albumGoalStreamTotal, lapseChoiceOpen, LAPSE_CHOICE_DAYS, DEADLINE_EXTENSION_DAYS } from './districts.ts'
import { recordDistrictLapse } from './district-lapse-store.ts'
import { latestLapsesByDistrict } from './district-lapse.js'
import { resolveReconnectStatus } from './reconnect-goal.ts'
import { todayKst, nextKstMidnightUtc, kstDateOf } from './kst.ts'
import { getBombView, launchDefuse } from './bomb.ts'
import { getEraTimeline } from './era-timeline.ts'
import { evaluateSavedInvites } from './quest-invites.ts'
import { runQueueOnRestore } from './quest-queue.ts'
import { savedInviteDue, pendingQuestInvite } from './quest-invite-rules.js'
import { getMyInvites, getMyRecruitMissions, countWaitingAgents, getReconnectMatchAlerts, getTeamBoostOverlay, extendQuestsWithAttempt } from './reconnect-missions.ts'
import { creditChargeCells, resolveWalletCells, STREAMS_PER_CHARGE_CELL } from './charge-economy.ts'
import { getAgentChargeView } from './agent-charge.ts'
import { levelFor, applyLevelUpIfNeeded, nextLevelRewards } from './leveling.ts'
import { getActiveBroadcasts, legalInfoNoticeDue, LEGAL_INFO_NOTICE_ID } from './broadcasts.ts'
import { logFeedEvent, getCityFeed, markOnline, getOnlineNow } from './feed.ts'
import { logEngagementEvent } from './engagement.ts'
import { awardBadge, resolveEquippedBadges } from './badge-profile.ts'
import { helpStateFor } from './help.ts'
import { connectAddsFor } from './connect-adds.ts'
import { districtBadgeProgress } from './badge-rules.js'
import { getBackupOverlay, districtBackupPassChance } from './backup-pass.ts'
import { getVmaBanner } from './vma-voting.ts'
import { getVotingBanner } from './vote-campaign.ts'
import { isBadgeEditor } from './badge-admin.ts'
import { getDistrictMessageSummary } from './district-presence.ts'
import { getModeVolumeReview } from './mode-guard.ts'
import { activationDayBounds, activationDayCounts } from './activation-window.ts'
import { activeLeave, leaveStatus, frozenDistrictDates } from './leave.ts'
import { awardCollectibleXp, questKeys } from './collectible-rewards.ts'
import { cardLiveFor, cardLiveChanged, cardSerial } from './agent-card-rules.js'
import { districtPercent } from '../../../../js/district-progress.js'
import { bulletinFreshAt } from './bulletin-fresh.ts'
import { ambassadorNews } from './ambassador-news.ts'


// rc_agents (migration 016) is this season's own account table — a clean
// break from the old site's `agents`. Migrations 019/020 added the columns
// that let an agent pick lb / direct-scrobble (webhook + ListenBrainz-like)
// / stats.fm / musicat as their counted source, mirrored into
// AgentSourceRow's shape.
export async function getAgent(supabase: SupabaseDB, agentNo: string) {
  const { data } = await supabase
    .from('rc_agents')
    .select('agent_no, handle, lb_username, stream_source_preference, statsfm_username, musicat_public_id, social_notice_at')
    .eq('agent_no', String(agentNo).trim().toUpperCase())
    .maybeSingle()
  if (!data) return null
  return {
    agent_no: data.agent_no,
    handle: data.handle,
    lb_username: data.lb_username,
    stream_source_preference: data.stream_source_preference,
    statsfm_username: data.statsfm_username,
    musicat_public_id: data.musicat_public_id,
    social_notice_at: data.social_notice_at ?? null,
  }
}

// Letters/digits only, lowercased — so "Jane.Doe_23" and "janedoe23" read as
// the same identity for the codename-can't-match-your-other-names check
// below, the same way a human eyeballing the two would call them a match.
const bareIdentity = (s: string) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

// Shared by joinGame (set once, onboarding) and updateCodename (Settings,
// any time after) — one place for what makes a codename acceptable, so the
// two entry points can never quietly drift apart on the rule. Returns an
// error code, or null if `codename` is fine.
export function validateCodename(codename: string, agentNo: string, handle: string | null): string | null {
  if (!/^[\p{L}\p{N} ._-]{3,24}$/u.test(codename)) return 'codename_invalid'
  if (/^\d+$/.test(codename) || /^agent\s*\d+$/i.test(codename)) return 'codename_invalid'
  // The codename is public — every other agent sees it. The agent number and
  // the Instagram handle on file are the two identifiers this game promises
  // to keep out of that spotlight (see ui-auth.js's "keep it to yourself"
  // warning and settings copy), so letting either through as the codename
  // itself would undo that promise the moment someone picks it.
  const bareCodename = bareIdentity(codename)
  if (bareCodename && (bareCodename === bareIdentity(agentNo) || bareCodename === bareIdentity(handle || ''))) {
    return 'codename_invalid'
  }
  return null
}

/** The chosen streaming source has its username / ID (the client's
 *  uplinkBroken rule). 'direct' needs a PIN, which isn't on this row: treated
 *  as ready, since choosing it creates one. */
function sourceReady(agent: any) {
  const src = agent?.stream_source_preference || 'lb'
  return src === 'lb' ? !!agent?.lb_username : src === 'statsfm' ? !!agent?.statsfm_username : src === 'musicat' ? !!agent?.musicat_public_id : true
}

export async function getPlayer(supabase: SupabaseDB, agentNo: string) {
  const { data } = await supabase.from('rc_players').select('*')
    .eq('agent_no', String(agentNo).trim().toUpperCase()).maybeSingle()
  return data
}

export function wardStates(content: GameContent, restored: Set<string>) {
  const unlockedWards = new Set<string>()
  const sorted = [...content.wards].sort((a, b) => a.sort_order - b.sort_order)
  for (let i = 0; i < sorted.length; i++) {
    if (i === 0) { unlockedWards.add(sorted[i].id); continue }
    const prev = sorted[i - 1]
    const prevDistricts = content.districts.filter((d) => d.ward_id === prev.id && !d.is_centerpiece)
    if (prevDistricts.length > 0 && prevDistricts.every((d) => restored.has(d.id))) unlockedWards.add(sorted[i].id)
  }
  return unlockedWards
}

// Per-phase wall-clock timings for the test account only (AGENT001, see
// docs/test-account-and-session-tokens.md) — how the 12s→? poll work was
// measured. Never emitted for a real agent.
const TIMING_AGENT = 'AGENT001'

// One write to the player row per poll: last_seen_at (the "online now"
// signal, feed.ts markOnline) carries the Agent Card snapshot with it when
// that changed, at the end of the poll. If the poll fails first, the plain
// online write still goes out, as it always did.
async function buildState(supabase: SupabaseDB, content: GameContent, agent: any, player: any, manualSync = false) {
  const online = { done: false }
  try {
    return await buildStateInner(supabase, content, agent, player, manualSync, online)
  } finally {
    if (!online.done) markOnline(supabase, player.agent_no).catch(() => {})
  }
}

async function buildStateInner(supabase: SupabaseDB, content: GameContent, agent: any, player: any, manualSync: boolean, online: { done: boolean }) {
  const timing: Record<string, number> | null = player.agent_no === TIMING_AGENT ? {} : null
  let tPrev = Date.now()
  const mark = (label: string) => { if (timing) { const now = Date.now(); timing[label] = now - tPrev; tPrev = now } }
  const rules = xpRules(content)
  // Personal counting is uncapped — see config.ts's PERSONAL_COUNT_CAP.
  const cap = PERSONAL_COUNT_CAP
  const allowlist: string[] = content.config.bts_artists || []
  const today = todayKst()
  // City Bulletin map dot: shared cached list, started now so it overlaps
  // the other reads (see bulletin-fresh.ts). Never throws.
  const bulletinFreshP = bulletinFreshAt(supabase, player.agent_no)
  // Ambassador Hub news for the bell: same shared-cache pattern (ambassador-news.ts).
  const ambassadorNewsP = ambassadorNews(supabase, player.agent_no)
  // The real "online now" signal — see feed.ts's markOnline for why this,
  // not raw_streams, is what makes "who's here right now" trustworthy. It is
  // written at the END of the poll now, in the same update as the Agent
  // Card snapshot (see buildState), never as a separate write.

  // A level-up's timed personal boost, if still active — the only
  // multiplier real XP still gets (the ARMY Bomb's shared community
  // multiplier was retired from XP entirely, see below).
  const personalBoostMult = player.boost_expires_at && new Date(player.boost_expires_at).getTime() > Date.now()
    ? Number(player.boost_multiplier) || 1
    : 1

  // Personal Charge decides this player's own district survival. The shared
  // Bomb is read after ensureDailyRollups below so a manual Sync persists the
  // newest timestamped listens before Red Zone evaluates its exact window.
  // Batch 1 — four calls that need only (supabase, content, agent_no) and
  // none of each other's results. getAgentChargeView is the only one that
  // writes, and it writes rc_agent_charge, this agent's own rc_players row
  // and rc_player_districts; none of the other three read any of those for
  // this agent (eraTimeline reads rc_daily_activity, invites reads the
  // reconnect tables plus OTHER agents' codenames, alerts reads
  // rc_reconnect_match_alerts), so concurrency here cannot change what any
  // of them returns.
  //
  // Ordering that must NOT be folded in here:
  //  * the rc_player_districts read below — getAgentChargeView's blackout
  //    soft/full reset DELETEs from that exact table, so the read has to
  //    observe those deletes. Run concurrently it could hand the rest of
  //    this function an activePd that a reset is in the middle of removing.
  //  * ensureDailyRollups, which needs goalXpScope from that read.
  //  * getBombView, which must follow the rollups so a manual Sync's
  //    listens are persisted before Red Zone evaluates its exact window.
  // Promise.all rejects on the first failing branch, so an error in any of
  // these still propagates exactly as it did when they were sequential.
  const timed = <T,>(label: string, p: Promise<T>): Promise<T> => {
    if (!timing) return p
    const t0 = Date.now()
    return p.then((v) => { timing[`  ${label}`] = Date.now() - t0; return v })
  }
  const [agentCharge, eraTimeline, { invites }, reconnectAlerts, reconnectHelping] = await Promise.all([
    timed('agentCharge', getAgentChargeView(supabase, content, player.agent_no)),
    timed('eraTimeline', getEraTimeline(supabase, content)),
    // Pending reconnect-mission invites — small, agent-scoped, cheap to
    // recompute every poll (unlike eraTimeline's network-wide scan, this is
    // just this one agent's own rc_reconnect_participants rows).
    timed('invites', getMyInvites(supabase, content, player.agent_no)),
    timed('alerts', getReconnectMatchAlerts(supabase, content, player.agent_no)),
    // ReConnect teams this agent joined as a recruit from another district.
    timed('helping', getMyRecruitMissions(supabase, content, player.agent_no)),
  ])
  mark('batch1_charge_era_invites_alerts')
  // Sequential on purpose: see the reset-DELETE note above.
  const { data: pdRows } = await supabase.from('rc_player_districts').select('*')
    .eq('agent_no', player.agent_no).order('activated_at')
  const restored = new Set<string>((pdRows || []).filter((r: any) => r.status === 'restored').map((r: any) => r.district_id))
  const activePd = (pdRows || []).find((r: any) => r.status === 'active') || null
  const goalXpScope = activePd
    ? { goals: activePd.goals, baseline: activePd.baseline || {}, activatedAt: activePd.activated_at }
    : null
  mark('pd_rows')
  // Background polls reuse a stream fetch under 3 minutes old; a manual Sync
  // always fetches (see ensureDailyRollups's maxStaleMs).
  const rollups = await ensureDailyRollups(supabase, agent, player, content, personalBoostMult, goalXpScope, manualSync ? 0 : 180_000)
  mark('ensureDailyRollups')
  // Red Zone (target/contribution/reward) is network-wide. Reading it after
  // the current agent's rollup/source refresh prevents the Red Zone card
  // from lagging one Sync behind the district progress shown beside it.
  // bomb.multiplier remains display-only and is never fed into XP.
  const bomb = await getBombView(supabase, content, player.agent_no, manualSync, player.joined_at || null)
  mark('bombView')
  const todayRow = rollups.find((r) => String(r.kst_date) === today) || null
  if ((todayRow?.raw_streams || todayRow?.counted_streams || 0) > 0) {
    logEngagementEvent(supabase, {
      agentNo: player.agent_no,
      eventType: 'stream_detected',
      metadata: { rawStreams: todayRow?.raw_streams || 0, countedStreams: todayRow?.counted_streams || 0 },
      dedupKey: `stream:${player.agent_no}:${today}`,
    }).catch(() => {})
  }
  // `allowlist` is this function's own bts_artists list (above); Signal
  // Sweep's SWIM track is artist-guarded against it — see side-missions.ts's
  // countTrack. The other three tracks ignore both arguments entirely.
  // The missed-day deduction shown in Signal Sweep follows today's locked
  // mode (the rollup row's, as settlement will) — config and rows already
  // in hand, no extra read.
  const sweepDeduction = sweepDeductionView(sweepDeductionConfig(content.config),
    (rollups.find((r: any) => String(r.kst_date) === today) as any)?.mode || player.mode, today)
  const sideMissions = buildSideMissions(rollups, today, allowlist, trackArtistOverrides(content), sweepDeduction)
  await awardDailySideMissionXp(supabase, player.agent_no, today, sideMissions)
  await awardWeeklySideMissionXp(supabase, player.agent_no, sideMissions)
  // The Album (album.ts): finishing today's Signal Sweep also brings one
  // album cover the agent doesn't have yet, once per KST day.
  const album = await albumForState(supabase, player.agent_no, today, !!sideMissions.todayDone)
  // Whether the app shows War of Cards' way in (the server gate is run-ami.ts).
  const runAmiTester = await runAmiTesterForState(supabase, player.agent_no)
  // A temporary War of Cards quest pass (Bangtan Seven Bridge), if any.
  const warQuestPass = await warQuestPassForState(supabase, player.agent_no)
  // The one-time "War of Cards unlocked" pop-up (war-of-cards.ts), for a
  // full album, never a tester, until it has been shown on any device.
  const warUnlockDue = await warUnlockForState(supabase, player.agent_no, album, runAmiTester)

  // ── Active district progress (+ completion latch) ──────────
  let activeDistrict: any = null
  let restoredNow = false
  let expiredDistrict: { id: string; name: string } | null = null
  // Cells credited by THIS request, for the "+N earned" toast only.
  let chargeCellsEarnedNow = 0
  // The authoritative wallet, and the only number any surface may render.
  //
  // This used to be reconstructed as `player.charge_cells + chargeCellsEarnedNow`,
  // because `player` was fetched before the credit landed. That arithmetic is
  // what AGENT047 reported: getAgentChargeView had already read the wallet at
  // its PRE-credit value, so one response told the Pack W+D and the ARMY Bomb
  // W, and two overlapping polls could hand back W after W+D and look like the
  // cells had vanished.
  //
  // getAgentChargeView cannot simply be moved after the credit — its blackout
  // reset DELETEs from rc_player_districts and the read below has to observe
  // that, which is why it stays in batch 1. So the credit RPC now returns the
  // post-credit balance instead (migration 20261009100000), and that value
  // overrides what the charge view read earlier. When nothing is credited the
  // charge view's own figure already IS the truth, including any auto-feed it
  // spent, so it stands.
  let walletCells = agentCharge.chargeCells
  // Lifetime contribution totals only ever go up — start from the baked-in
  // total, add whatever's live below. A just-completed district's
  // contribution gets baked in this same pass, so it's added once, not
  // twice, whether or not restoredNow ends up true.
  const resources = { signal: player.lifetime_signal || 0, fuel: player.lifetime_fuel || 0, intel: player.lifetime_intel || 0 }
  if (activePd) {
    const districtRow = content.districts.find((d) => d.id === activePd.district_id)
    const activationDate = kstDateOf(Math.floor(new Date(activePd.activated_at).getTime() / 1000))
    const { data: windowRollups } = await supabase.from('rc_daily_activity')
      .select('kst_date, track_counts, transmission')
      .eq('agent_no', player.agent_no).gte('kst_date', activationDate).order('kst_date')
    // Charge Cells (BOTZ redesign Phase 2) — same album-goal stream data this
    // request already fetched for districtProgress, no extra query.
    const credited = await creditChargeCells(supabase, content, player.agent_no, activePd, windowRollups || [])
    chargeCellsEarnedNow = credited.delta
    // null means the RPC was never reached, so nothing moved after the charge
    // view read the wallet and its figure is still correct. Never add the
    // delta to a row read earlier — that is the defect being fixed.
    walletCells = resolveWalletCells(walletCells, credited)
    const albumGoalStreams = albumGoalStreamTotal(activePd.goals, activePd.baseline || {}, windowRollups || [], activePd.activated_at, content)
    const chargeCellStreams = albumGoalStreams % STREAMS_PER_CHARGE_CELL
    // "Today" resets on this district's own activation clock, not KST
    // midnight (see activation-window.ts) — precise to the second via raw
    // rc_scrobbles, since rc_daily_activity's whole-KST-day buckets can't
    // answer an arbitrary-time-of-day window.
    const todayWindow = activationDayBounds(activePd.activated_at)
    // Batch 2 — five reads that need only this agent + district and none of
    // each other's results (they hit rc_backup_passes, the reconnect tables,
    // rc_scrobbles, rc_player_leaves; resolveReconnectStatus's own writes
    // touch rc_reconnect_participants, which none of the others read).
    // They used to run one after another: five round trips for the price
    // of one. Team Boost (reconnect-missions.ts) is a second, independent
    // overlay source using the exact same { target, bonus } shape Backup
    // Pass established — spread together so districtProgress() sees one
    // merged map; where they would ever collide, the later key wins.
    // Leave days freeze the district: frozenDates are skipped by
    // districtProgress only — Charge Cells above still count album streams.
    const [backupOverlay, teamBoostOverlay, todayWindowCounts, frozenDates, reconnect] = await Promise.all([
      getBackupOverlay(supabase, player.agent_no, activePd.district_id),
      getTeamBoostOverlay(supabase, player.agent_no, activePd.district_id),
      activationDayCounts(supabase, player.agent_no, todayWindow.fromSec, todayWindow.toSec),
      frozenDistrictDates(supabase, player.agent_no, activePd.activated_at),
      // districtProgress().complete only covers solo track+album goals — the
      // reconnect goal (if any was frozen in) needs its own live resolution
      // (mission/puzzle-attempt rows), layered on rather than inside
      // districts.ts's pure, DB-free districtProgress().
      resolveReconnectStatus(supabase, content, player.agent_no, activePd.district_id, activePd.goals.reconnect),
    ])
    const progress = districtProgress(activePd.goals, activePd.baseline || {}, windowRollups || [], activePd.activated_at, content, { ...backupOverlay, ...teamBoostOverlay }, todayWindowCounts, frozenDates)
    const deadline = districtDeadline(activePd.activated_at, restorationDays(content), districtDeadlineExtraDays(activePd))
    const badgeProgress = districtBadgeProgress(progress, reconnect)
    for (const templateId of badgeProgress.templateIds) {
      await awardBadge(supabase, player.agent_no, templateId, activePd.district_id)
    }
    if (reconnect?.done && !reconnect?.skipped) await awardBadge(supabase, player.agent_no, 'mission_bond')
    const districtComplete = progress.complete && (!reconnect || reconnect.done)

    // The week ran out before restoration finished — the attempt lapses.
    // Deleting the row (rather than some 'expired' status) is deliberate:
    // nothing was ever baked into lifetime resources for an in-progress
    // district (see the "still in progress" branch below), so there's
    // nothing to unwind — the district just goes back to available and
    // the agent can start it again.
    //
    // Unless the agent could still rescue it. AGENT107 lost a district while
    // sitting on 21 unused Extension Charges: the button only lives inside
    // the final 2 days, and they never saw it. Now an agent holding a charge
    // gets asked instead — use one (+3 days from that tap) or reset — and the
    // attempt waits for that answer for up to LAPSE_CHOICE_DAYS.
    const lapsed = !districtComplete
      && lapseChoiceOpen(deadline, !!activePd.deadline_extended, player.deadline_extension_charges || 0)
    if (!districtComplete && deadline.expired && !lapsed) {
      // Keep what the attempt reached before it goes (rc_district_lapses).
      await recordDistrictLapse(supabase, content, player.agent_no, activePd, deadline.expiresAt, 'deadline', { progress, reconnect })
      await supabase.from('rc_player_districts').delete()
        .eq('agent_no', player.agent_no).eq('district_id', activePd.district_id).eq('status', 'active')
      expiredDistrict = { id: activePd.district_id, wardId: districtRow?.ward_id || null, name: districtRow?.name || activePd.district_id }
    } else {

    const { data: fileRows } = await supabase.from('rc_files').select('slot, title, body')
      .eq('district_id', activePd.district_id).order('slot')
    const files = fileRows || []
    const completedGoals = progress.trackGoals.filter((g) => g.done).length
    const revealed = districtComplete ? files.length
      : filesRevealedCount(completedGoals, progress.trackGoals.length, files.length)

    let xpAwarded: number | null = null
    let itemDropped: any = null
    let backupPassDropped = false

    if (districtComplete) {
      await supabase.from('rc_player_districts')
        .update({ status: 'restored', completed_at: new Date().toISOString() })
        .eq('agent_no', player.agent_no).eq('district_id', activePd.district_id).eq('status', 'active')
      restored.add(activePd.district_id)
      restoredNow = true
      // Ward badge when every non-centerpiece district in the ward is restored
      const ward = content.districts.filter((d) => d.ward_id === districtRow?.ward_id && !d.is_centerpiece)
      const wardJustCompleted = ward.length > 0 && ward.every((d) => restored.has(d.id))
      if (wardJustCompleted) {
        // The restoration-row database trigger awards the ward badge in the
        // same transaction. This feed entry remains the player-facing reveal.
        await logFeedEvent(supabase, player.agent_no, 'ward_completed',
          { wardName: content.wards.find((w) => w.id === districtRow?.ward_id)?.name || null },
          `ward-badge:${player.agent_no}:${districtRow?.ward_id}`)
      }

      // A ReConnect goal completing is the one moment two DIFFERENT agents
      // achieve something together — the whole point of this feed. Both
      // partners independently reach districtComplete on their own poll, so
      // this can log once per side (each naming the other), dedup'd the
      // same as the district-restore event so neither side repeats it.
      if (reconnect?.done && reconnect.mission?.participants) {
        const partner = reconnect.mission.participants.find((p: any) => !p.isMe)
        if (partner) {
          // Each member's own record (Dear Diary). missionId keeps it out of
          // City News, which announces the quest once (reconnect_team).
          await logFeedEvent(supabase, player.agent_no, 'reconnect_completed',
            { partnerCodename: partner.codename, missionId: reconnect.mission.id || null },
            `reconnect:${player.agent_no}:${activePd.district_id}`)
        }
      }

      // District-completion XP, once — dedup_key means a re-poll of this
      // same completion (before the client acknowledges restoredNow)
      // can't double-award.
      xpAwarded = rules.districtXp
      await supabase.from('rc_xp_ledger').upsert(
        { agent_no: player.agent_no, amount: xpAwarded, source: 'district',
          dedup_key: `district:${player.agent_no}:${activePd.district_id}`, meta: { districtId: activePd.district_id } },
        { onConflict: 'dedup_key', ignoreDuplicates: true })

      // Live City Feed — no district name, no guardian handle, no memory,
      // just "someone restored an area" plus the ward's now-current
      // percentage. Piggybacks the same district dedup_key as the XP award
      // above, so this can never double-log on a re-poll.
      // restoredTotal: City News announces the 5th, 10th, 25th… restore.
      await logFeedEvent(supabase, player.agent_no, 'district_restored', { restoredTotal: restored.size },
        `district:${player.agent_no}:${activePd.district_id}`)
      if (ward.length > 0) {
        await logFeedEvent(supabase, player.agent_no, 'ward_progress',
          { wardName: content.wards.find((w) => w.id === districtRow?.ward_id)?.name || null,
            restoredCount: ward.filter((d) => restored.has(d.id)).length, totalCount: ward.length },
          `ward:${player.agent_no}:${activePd.district_id}`)
      }

      // The drop — one item, once per district, as a single row-locked unit
      // (rc_drop_district_item, migration 049): check for an existing drop,
      // roll, and insert without ever letting go between the three. This was
      // a select-then-insert with no lock in between, which is a race, not a
      // guard — two polls landing together both read "no drop yet" and both
      // inserted. Two agents really did collect a second free item that way,
      // 455ms and 171ms apart. Returns null when a drop already existed.
      const { data: droppedId } = await supabase.rpc('rc_drop_district_item', {
        p_agent_no: player.agent_no, p_district_id: activePd.district_id,
      })
      if (droppedId) {
        const { data: itemRow } = await supabase.from('rc_items').select('*').eq('id', droppedId).maybeSingle()
        if (itemRow) {
          itemDropped = { itemId: itemRow.id, name: itemRow.name, kind: itemRow.kind, era: itemRow.era, rarity: itemRow.rarity, blurb: itemRow.blurb }
          // Rarity only, never the item's name — same "don't spoil it"
          // reasoning as everything else the feed omits.
          await logFeedEvent(supabase, player.agent_no, 'item_dropped',
            { rarity: itemRow.rarity || null }, `item:${player.agent_no}:${activePd.district_id}`)
        }
      }

      // A second, independent roll: sometimes a restoration also yields a
      // Backup Pass. Kept out of the collectible pool above on purpose — a
      // Pack utility can't be a placed keepsake, and riding that path would
      // satisfy rc_drop_district_item's own "already dropped?" check and
      // cost the agent their collectible. The RPC records the roll win or
      // lose under a row lock, so polling this district again can't reroll
      // it into an eventual guaranteed win (migration 20260925090000).
      const { data: passRoll } = await supabase.rpc('rc_award_district_backup_pass', {
        p_agent_no: player.agent_no,
        p_district_id: activePd.district_id,
        p_chance: districtBackupPassChance(content),
      })
      backupPassDropped = !!passRoll?.awarded

      // Bake this district's resource contribution into the lifetime total.
      const trackProg = progress.trackGoals.reduce((s, g) => s + Math.min(g.progress, g.target), 0)
      const fuelProg = progress.albums.reduce((s, a) => s + Math.min(a.passesDone, a.target), 0)
      const intelProg = 1 + files.length
      resources.signal += trackProg
      resources.fuel += fuelProg
      resources.intel += intelProg
      await supabase.rpc('rc_add_resources', { p_agent_no: player.agent_no, p_signal: trackProg, p_fuel: fuelProg, p_intel: intelProg })
    } else {
      // Still in progress — live contribution, not yet baked in anywhere.
      resources.signal += progress.trackGoals.reduce((s, g) => s + Math.min(g.progress, g.target), 0)
      resources.fuel += progress.albums.reduce((s, a) => s + Math.min(a.passesDone, a.target), 0)
      resources.intel += revealed
    }

    activeDistrict = {
      id: activePd.district_id,
      wardId: districtRow?.ward_id || null,
      name: districtRow?.name || activePd.district_id,
      echoOf: districtRow?.echo_of || null,
      activatedAt: activePd.activated_at,
      expiresAt: deadline.expiresAt,
      daysLeft: Math.ceil(deadline.msLeft / 86400000),
      deadlineExtended: !!activePd.deadline_extended,
      deadlineExtensionHours: Number(activePd.deadline_extension_hours) || 0,
      // Set only while a lapsed attempt waits on "extend or reset".
      lapsed: lapsed ? {
        expiredAt: deadline.expiresAt,
        choiceEndsAt: new Date(new Date(deadline.expiresAt).getTime() + LAPSE_CHOICE_DAYS * 86400000).toISOString(),
        charges: player.deadline_extension_charges || 0,
      } : null,
      restoredNow,
      xpAwarded,
      itemDropped,
      backupPassDropped,
      trackGoals: progress.trackGoals,
      albums: progress.albums,
      chargeCellProgress: {
        streams: chargeCellStreams,
        required: STREAMS_PER_CHARGE_CELL,
        remaining: STREAMS_PER_CHARGE_CELL - chargeCellStreams,
        totalAlbumStreams: albumGoalStreams,
        earnedThisDistrict: Math.floor(albumGoalStreams / STREAMS_PER_CHARGE_CELL),
        earnedNow: chargeCellsEarnedNow,
      },
      reconnect,
      files: files.map((f: any, i: number) => i < revealed
        ? { slot: f.slot, title: f.title, body: f.body, revealed: true }
        : { slot: f.slot, title: 'ENCRYPTED', revealed: false }),
      memory: districtComplete ? districtRow?.memory || null : null,
    }
    }
  }

  // ── Ended attempts ─────────────────────────────────────────
  // The newest lapsed attempt per district this agent isn't on now, so the
  // district screen can say what it reached and what was missing instead of
  // a bare 0% (district-lapse.js). An attempt deleted by this very request
  // is already recorded above and shows at once.
  const { data: lapseRows } = await supabase.from('rc_district_lapses')
    .select('district_id, activated_at, deadline_at, lapsed_at, reason, summary')
    .eq('agent_no', player.agent_no).order('lapsed_at', { ascending: false }).limit(30)
  const onDistrict = new Set<string>(restored)
  if (activePd && !expiredDistrict) onDistrict.add(activePd.district_id)
  const districtLapses = latestLapsesByDistrict(lapseRows || [], onDistrict)

  // ── Map ────────────────────────────────────────────────────
  const unlockedWards = wardStates(content, restored)
  const wards = [...content.wards].sort((a, b) => a.sort_order - b.sort_order).map((w) => {
    const districts = content.districts.filter((d) => d.ward_id === w.id && !d.is_centerpiece)
    const restoredCount = districts.filter((d) => restored.has(d.id)).length
    const complete = districts.length > 0 && restoredCount === districts.length
    // Built from the actual is_centerpiece rows, not rc_wards.centerpiece_name
    // — that column only ever held one name, which broke the moment Echo
    // Quarter's migration seeded four (one per season-one team). This is
    // ward-count-agnostic: a ward with one centerpiece returns a one-item
    // array, same shape either way, so the client never special-cases count.
    const centerpieces = content.districts
      .filter((d) => d.ward_id === w.id && d.is_centerpiece)
      .map((d) => ({ name: d.name, lit: complete }))
    return {
      id: w.id, name: w.name,
      status: complete ? 'restored' : unlockedWards.has(w.id) ? 'active' : 'locked',
      centerpieces,
      restoredCount, totalCount: districts.length,
    }
  })
  const completedAtByDistrict = new Map<string, string>(
    (pdRows || []).filter((r: any) => r.completed_at).map((r: any) => [r.district_id, r.completed_at]))
  const districts = content.districts.map((d) => {
    let status = 'locked'
    if (d.is_centerpiece) {
      const wardComplete = wards.find((w) => w.id === d.ward_id)?.status === 'restored'
      status = wardComplete ? 'centerpiece_lit' : 'centerpiece_dark'
    } else if (restored.has(d.id)) status = 'restored'
    else if (activePd?.district_id === d.id && !restored.has(d.id)) status = 'active'
    else if (unlockedWards.has(d.ward_id)) status = 'available'
    return {
      id: d.id, wardId: d.ward_id, sequence: d.sequence, name: d.name,
      echoOf: d.echo_of, status,
      memory: status === 'restored' || status === 'centerpiece_lit' ? d.memory : null,
      completedAt: completedAtByDistrict.get(d.id) || null,
    }
  })

  mark('district_block')
  // ── Player / today ─────────────────────────────────────────
  const xp = await totalXp(supabase, player.agent_no)
  // The spendable wallet (Skip Quest); level/rank keep using `xp` above.
  const walletXp = await spendableXp(supabase, player.agent_no)
  const level = levelFor(content, xp)
  // agentCharge.freezeChargesRemaining (agent-charge.ts), not
  // player.streak_freeze_charges — the latter is a snapshot from before
  // getAgentChargeView ran above and may have already spent from this same
  // pooled counter via a blackout rescue. Both applyLevelUpIfNeeded and
  // computeStreak below spend from it too (the former unconditionally
  // overwrites the column on every level-up); starting either from the
  // stale pre-request count would silently erase whatever the rescue just
  // spent.
  const levelUp = await applyLevelUpIfNeeded(supabase, content, player, xp, agentCharge.freezeChargesRemaining, player.deadline_extension_charges || 0)
  if (levelUp) {
    await logFeedEvent(supabase, player.agent_no, 'level_up', { level: levelUp.level, name: levelUp.name },
      `level:${player.agent_no}:${levelUp.level}`)
  }
  const freezeChargesAvailable = agentCharge.freezeChargesRemaining + (levelUp?.streakFreezeGranted || 0)
  const joinedDate = kstDateOf(Math.floor(new Date(player.joined_at).getTime() / 1000))
  const streak = await computeStreak(supabase, player.agent_no, content, cap, freezeChargesAvailable, joinedDate)
  await awardStreakBadges(supabase, player.agent_no, streak.current)
  mark('xp_levelup_streak')

  // A review hint only. Provider totals cannot prove device count, so this
  // must never change the player or rewrite their frozen district goals.
  // AGENT120 asked not to receive the automatic mode-review interruption.
  // Keep the underlying self-check available in Moon Station; this only
  // suppresses the unsolicited sheet returned with normal game-state polls.
  // Batch 3 — every remaining read is independent: each touches its own
  // table(s) and none consumes another's result. The only ordering that
  // matters is that they all run AFTER awardStreakBadges / the district
  // block's awardBadge calls above (badgeRows must see those inserts), which
  // the await on this batch preserves. Twelve round trips become one.
  // Help portal: unread team replies (bell), and AGENT000's open requests.
  // Started alongside the batch below and awaited after it.
  const helpPending = timed('help', helpStateFor(supabase, player.agent_no).catch(() => ({ replyUnread: 0, inboxOpen: 0 })))
  // ARMY Connect: who added this agent's username (bell). Alongside help.
  const connectAddsPending = timed('connectAdds', connectAddsFor(supabase, player.agent_no).catch(() => null))
  // Social identity notice: only while the notice period / live phase is on
  // and this agent hasn't confirmed it yet (agent.social_notice_at comes with
  // getAgent's existing read). One small read for those agents only.
  const socialPh = socialPhase(content.config?.social_identity)
  const socialNoticePending = socialPh.phase === 'off' || noticeCurrent(agent?.social_notice_at, socialPh)
    ? Promise.resolve(null)
    : timed('socialNotice', getOwnSocial(supabase, player.agent_no, content).catch(() => null))
  const [
    modeReview, { data: badgeRows }, { data: itemRows }, broadcasts, cityFeed,
    waitingAgents, onlineNow, districtMessages, equippedMap, isBadgeVaultEditor, leaveInfo, vma,
    { data: backupOpenRows }, { data: backupMineRow }, { data: backupHelpingRow }, voting, { data: catalogRows },
  ] = await Promise.all([
    // A review hint only — see the note above getModeVolumeReview's caller.
    player.agent_no === 'AGENT120' ? Promise.resolve(null) : timed('modeReview', getModeVolumeReview(supabase, player.agent_no, player.mode)),
    timed('badges', supabase.from('rc_badges').select('badge_id').eq('agent_no', player.agent_no)),
    // The shelf + Pack collection
    timed('items', supabase.from('rc_player_items')
      .select('id, item_id, district_id, used_at, rc_items(name, kind, era, rarity, blurb)')
      .eq('agent_no', player.agent_no)),
    // Site-owner announcements — folded into the response every screen's
    // poll already fetches rather than a separate mechanism (lib/broadcasts.ts).
    timed('broadcasts', getActiveBroadcasts(supabase)),
    // Live City Feed — same "folded into the normal poll" shape (feed.ts).
    timed('cityFeed', getCityFeed(supabase, player.agent_no, content)),
    // "N agents are waiting for a partner" — a standing state recomputed per
    // poll, scoped to the agent's own active district.
    activePd ? timed('waiting', countWaitingAgents(supabase, player.agent_no, activePd)) : Promise.resolve(0),
    // Who's genuinely here right now — a standing headcount, read together
    // with cityFeed: "12 online now" + what they've been doing recently.
    timed('onlineNow', getOnlineNow(supabase, content)),
    timed('districtMessages', getDistrictMessageSummary(supabase, player.agent_no)),
    // (13) Real Badge Collection artwork resolved server-side; legacy ids
    // resolve to null here and fall through to badges.js unchanged.
    timed('equippedBadge', resolveEquippedBadges(supabase, [{ agentNo: player.agent_no, badgeId: player.equipped_badge_id || null }])),
    // Same check badge-admin.html's gate does, surfaced so Settings can show
    // the Badge Vault row without a second call.
    timed('badgeEditor', isBadgeEditor(supabase, player.agent_no)),
    timed('leave', leaveStatus(supabase, player.agent_no)),
    timed('vma', getVmaBanner(supabase, content, player.agent_no)),
    // Backup Passes other agents have open right now — one small indexed
    // read so the Pack tab can show a dot without the client polling a
    // second endpoint. latestAt drives "new since you last looked".
    timed('backupHelp', supabase.from('rc_backup_requests')
      .select('opened_at').eq('status', 'open').neq('owner_agent_no', player.agent_no)
      .gt('expires_at', new Date().toISOString())
      .order('opened_at', { ascending: false }).limit(50)),
    // This agent's OWN Backup Pass once someone has joined it. Drives the
    // bell — their goal's target rises and a stranger's streams start pooling
    // into it the moment this lands, so they need telling directly.
    timed('backupMine', supabase.from('rc_backup_requests')
      .select('id, district_id, goal_ref, goal_kind, helper_agent_no, joined_at, boosted_target, original_target')
      .eq('owner_agent_no', player.agent_no).eq('status', 'joined').maybeSingle()),
    // Whether this agent is out on a job for someone else. The Helping Zone
    // on the city map lights up for it, so it has to ride the same poll
    // every screen already makes rather than a second endpoint.
    // Appended LAST on purpose: inserting a read mid-array shifts every
    // binding after it, which silently handed `vma` the backup rows once.
    timed('backupHelping', supabase.from('rc_backup_requests')
      .select('id').eq('helper_agent_no', player.agent_no).eq('status', 'joined').maybeSingle()),
    // Voting campaign summary for the World-screen card (MAMA 2026 first).
    // Null outside a voting window. Last, for the same reason as above.
    timed('voting', getVotingBanner(supabase, player.agent_no)),
    // Which badge templates make up the Badge Collection. The HUD count and
    // the unlock reveal used a hand-kept list in js/badges.js that fell
    // behind every new event (eight event badges, 370 awards, never got a
    // reveal or a count). The catalog the Drawer reads is the one source.
    // Last, for the same reason as above.
    timed('badgeCatalog', supabase.from('rc_badge_catalog').select('id').eq('active', true)),
  ])
  const help = await helpPending
  const connectAdds = await connectAddsPending
  const equippedBadgeArtwork = equippedMap.get(player.agent_no) || null
  // One extra read only when someone is actually helping — the codename is
  // what makes the bell read as a person rather than a status change.
  const backupHelperName = backupMineRow?.helper_agent_no
    ? (await supabase.from('rc_players').select('codename')
        .eq('agent_no', backupMineRow.helper_agent_no).maybeSingle()).data?.codename || null
    : null
  mark('batch3_tail')
  const items = (itemRows || []).map((r: any) => ({
    id: r.id,
    itemId: r.item_id,
    name: r.rc_items?.name,
    kind: r.rc_items?.kind,
    era: r.rc_items?.era,
    rarity: r.rc_items?.rarity,
    blurb: r.rc_items?.blurb,
    districtId: r.district_id,
    districtName: r.district_id ? (content.districts.find((d) => d.id === r.district_id)?.name || null) : null,
    usedAt: r.used_at,
  }))
  // Weekly collectible XP (collectible-rewards.ts): pays at most once per
  // collectible per week, only for districts this player restored and only
  // in a restoring week. Added to this response's XP so the HUD and the Pack
  // agree; a level-up it causes is picked up on the next poll.
  const collection = await timed('collection', awardCollectibleXp(supabase, {
    agentNo: player.agent_no, today, items, restored, rollups, activePd, pdRows: pdRows || [],
    helpingQuests: (reconnectHelping || []).filter((h: any) => !h.expired && h.goalId)
      .map((h: any) => ({ keys: questKeys(content.goals.find((g) => g.id === h.goalId)?.config || {}) })),
  })).catch((e: unknown) => { console.error('collectible XP failed:', e instanceof Error ? e.message : e); return null })
  const xpNow = xp + (collection?.awardedXp || 0)

  const bucket = todayRow?.track_counts || {}
  const counted = goalXpCountForDate(bucket, today, allowlist, cap, goalXpScope, trackArtistOverrides(content))

  // Quest invitations. Saved invites are only looked at by an agent with no
  // active district who has some (both read from the player row this poll
  // already has), right after a district ends or at most every 30 minutes.
  const stillActive = !!activePd && !restoredNow && !expiredDistrict
  const districtJustEnded = restoredNow ? activePd?.district_id : (expiredDistrict?.id || null)
  // Queued to Join: only in the refresh that just RESTORED a district (a
  // lapse never joins), and only reads anything for an agent with a queue
  // (one indexed read on a restore, which is rare). On a join, the next
  // refresh shows the team's district as active.
  let queueJoin: any = null
  if (restoredNow) {
    queueJoin = await timed('questQueue', runQueueOnRestore(supabase, content, player, async (no: string, d: string) => {
      const self = no === player.agent_no
      const [who, whoAgent] = self ? [player, agent] : await Promise.all([getPlayer(supabase, no), getAgent(supabase, no)])
      if (!who || !whoAgent) return { ok: false as const, error: 'not_joined' }
      const r = await prepareDistrictStart(supabase, content, whoAgent, who, d)
      return r.ok ? { ok: true as const, frozen: r.frozen, baseline: r.baseline } : { ok: false as const, error: r.error }
    })).catch((e: unknown) => { console.error('quest queue failed:', e instanceof Error ? e.message : e); return null })
  }
  const queueRow = queueJoin
    ? (await supabase.from('rc_players').select('quest_queue, quest_queue_notes').eq('agent_no', player.agent_no).maybeSingle()).data
    : null
  let savedInviteAlert = stillActive ? null : (player.saved_invite_alert || null)
  if (!queueJoin?.joined && savedInviteDue({ hasActiveDistrict: stillActive, savedUntil: player.saved_invites_until, checkedAt: player.saved_invites_checked_at, districtJustEnded: !!districtJustEnded })) {
    savedInviteAlert = await timed('savedInvites', evaluateSavedInvites(supabase, content, player, restored, { districtJustEnded }))
      .catch((e: unknown) => { console.error('saved invites failed:', e instanceof Error ? e.message : e); return null }) || savedInviteAlert
  }

  // Agent Card: what OTHER agents' cards show for this agent (streak and
  // district %), stored from the numbers this poll has just computed, so a
  // card never recomputes anyone's streak or progress. It rides on the
  // poll's existing last_seen_at write (one row update either way, no read,
  // no extra write), and only when a value changed or once a day.
  // Fire-and-forget, like the online write always was.
  const nowIso = new Date().toISOString()
  const cardLive = cardLiveFor(streak.current, stillActive ? activePd?.district_id : null,
    stillActive && activeDistrict ? districtPercent(activeDistrict) : null, nowIso)
  const seen: Record<string, unknown> = { last_seen_at: nowIso }
  if (cardLiveChanged(player.card_live, cardLive)) seen.card_live = cardLive
  online.done = true
  Promise.resolve(supabase.from('rc_players').update(seen).eq('agent_no', player.agent_no))
    .then((r: any) => { if (r?.error) console.error('last_seen/card_live write failed:', r.error.message) })
    .catch((e: unknown) => console.error('last_seen/card_live write failed:', e instanceof Error ? e.message : e))

  // The HT Guide rule, from rows this poll already read.
  const guideOk = guideEligibility({ restored: restored.size, createdAt: agent?.created_at || player.joined_at || null }).ok
  return {
    success: true,
    joined: true,
    questInvite: pendingQuestInvite(player.quest_invite),
    savedInviteAlert,
    questQueue: queueRow ? queueRow.quest_queue || null : (player.quest_queue || null),
    questQueueNotes: queueRow ? queueRow.quest_queue_notes || null : (player.quest_queue_notes || null),
    player: {
      codename: player.codename, mode: player.mode, xp: xpNow, spendableXp: walletXp + (collection?.awardedXp || 0),
      rank: rankFor(content, xpNow),
      level: { ...(xpNow === xp ? level : levelFor(content, xpNow)), nextRewards: nextLevelRewards(content, level.level,
        levelUp?.backupPassLevel ?? (player.last_backup_pass_level || 0)) },
      streakFreezeCharges: streak.freezeChargesRemaining,
      deadlineExtensionCharges: (player.deadline_extension_charges || 0) + (levelUp?.extensionChargeGranted || 0),
      boost: levelUp
        ? { multiplier: levelUp.boostMultiplier, expiresAt: levelUp.boostExpiresAt }
        : (player.boost_expires_at && new Date(player.boost_expires_at).getTime() > Date.now()
          ? { multiplier: player.boost_multiplier, expiresAt: player.boost_expires_at }
          : null),
      streak,
      badges: (badgeRows || []).map((b: any) => b.badge_id),
      badgeCollectionTemplates: (catalogRows || []).map((c: any) => c.id),
      equippedBadgeId: player.equipped_badge_id || null,
      equippedBadgeArtwork,
      avatarCrop: player.avatar_crop || null,
      // Agent Card fields, from the player row this poll already read. The
      // card key is the agent's own public id; their agent number is never
      // part of anyone else's card.
      card: {
        cardKey: player.card_key || null,
        serial: cardSerial(player.card_key),
        bio: player.card_bio || null,
        bioHidden: !!player.card_bio_hidden_at,
        favBadgeId: player.card_fav_badge || null,
        skin: player.card_skin || 'holo',
        showDistrict: player.card_show_district !== false,
        shareCharge: player.card_share_charge === true,
      },
      // Friends (Phase 2): counts for the bell and the Pack header, kept on
      // this same row by rc_friend_action — no extra read. {f friends, r
      // requests waiting, rAt latest, s sent, acc recent accepts [{k card
      // key, c codename, at}]}: never an agent number.
      friendSignal: player.friend_signal || null,
      // City Bulletin bell: [{i, k, e, at, d, n}] per open post with activity.
      bulletinSignal: player.bulletin_signal || null,
      // Community tag milestone XP not yet announced (rc_ct_award_xp): one
      // combined pop-up, cleared by ackTagRewards. Same row, no extra read.
      tagRewards: player.tag_reward_signal || null,
      // City Bulletin map dot: newest post another agent made that this one
      // may see (creation time only; the device keeps its own seen mark).
      bulletinNewAt: await bulletinFreshP,
      // New Ambassador Hub posts by other agents ({ i, c, p, at }, newest
      // first); the device keeps its own seen time. One grouped bell entry.
      ambassadorNews: await ambassadorNewsP,
      // Instagram account decisions for the bell ({ i, k, p, h, m, at }[]);
      // same row, no extra read. Seen marks live on the device.
      ambassadorSignal: player.ambassador_signal || null,
      // HT Guide help: this agent's own live case and chats with something new
      // (guide_signal, same row, no extra read; expired ones dropped here).
      guideHelp: helpSignal(player.guide_signal),
      // Beginner card (City), only until Home Base is restored: is the chosen
      // streaming source filled in? From the agent row already in hand.
      beginner: restored.has('relay-zero-hq') ? null : { source: sourceReady(agent) },
      // Registration time, for the pop-up queue: launch announcements are
      // only for agents who joined before that launch. From the row in hand.
      joinedAt: player.joined_at || null,
      // HT Guide invite for the bell: eligible (the Guide rule, from rows
      // this poll already has) but Happy to help is off. No extra read; the
      // device keeps its own seen mark.
      guideInvite: player.guide_optin !== true && guideOk,
      // Helping Zone red dot for Guides with Happy to help on: when a new
      // agent on Home Base last asked for help in public (shared cache, no
      // per-agent read). The device keeps when it last opened the Zone.
      guideHelpAt: player.guide_optin === true && guideOk ? await guideHelpFreshAt(supabase, content, player.agent_no) : null,
      // BOTZ redesign Phase 2 — see charge-economy.ts / magic-shop.ts.
      chargeCells: walletCells,
      wings: player.wings || 0,
      tickets: player.tickets || 0,
      isBadgeVaultEditor,
      // Leave / pause (lib/leave.ts): the leave in force, and when the next
      // one may start (null = right now).
      backupHelp: {
        open: (backupOpenRows || []).length,
        latestAt: (backupOpenRows || [])[0]?.opened_at || null,
      },
      // The map marker only needs "are you on a job"; the Post's own sheet
      // fetches who, what to play and how it's going.
      backupHelping: !!backupHelpingRow,
      backupMine: backupMineRow ? {
        requestId: backupMineRow.id,
        districtId: backupMineRow.district_id,
        goalRef: backupMineRow.goal_ref,
        goalKind: backupMineRow.goal_kind,
        helperCodename: backupHelperName || 'An agent',
        joinedAt: backupMineRow.joined_at,
        originalTarget: backupMineRow.original_target,
        boostedTarget: backupMineRow.boosted_target,
      } : null,
      leave: leaveInfo.leave,
      leaveAvailableAt: leaveInfo.availableAt,
    },
    levelUp,
    modeReview,
    map: { wards, districts },
    activeDistrict,
    expiredDistrict,
    districtLapses,
    resources,
    items,
    bomb,
    // One balance, both surfaces. agentCharge read the wallet in batch 1,
    // before the credit above could land, so its own figure is stale whenever
    // anything was credited this request. chargeCellsSpent is derived
    // (earned all-time minus what is still held), so it has to move with it
    // or the sheet contradicts itself — "19 earned · 0 fed" while holding 19
    // is the exact confusion migration 20260812080000 set out to remove.
    agentCharge: {
      ...agentCharge,
      chargeCells: walletCells,
      chargeCellsSpent: Math.max(0, agentCharge.chargeCellsEarned - walletCells),
    },
    eraTimeline,
    invites,
    reconnectAlerts,
    reconnectHelping,
    collection,
    broadcasts,
    // The one-time legal-pages notice: the notice's own id for an agent who
    // predates the release, otherwise null. Deliberately not joined_at —
    // eligibility is decided here so no registration timestamp is added to
    // the player-facing state. See lib/broadcasts.ts.
    legalNotice: legalInfoNoticeDue(player.joined_at) ? LEGAL_INFO_NOTICE_ID : null,
    socialNotice: await socialNoticePending,
    // Phase + switch-on date for every agent (no read: content config is
    // already loaded) — the City card and the announcement order use it.
    socialPhase: (({ phase, liveAt }) => ({ phase, liveAt }))(socialPhase(content.config?.social_identity)),
    vma,
    voting,
    ...(timing ? { timing } : {}),
    cityFeed,
    waitingAgents,
    onlineNow,
    districtMessages,
    sideMissions,
    album,
    runAmiTester,
    // MAMA live voting popup (mama-live-rules.js): state only, no per-agent data.
    mamaLive: normalizeMamaLive(content.config.mama_live),
    warQuestPass,
    warUnlockDue,
    help,
    connectAdds,
    today: {
      kstDate: today,
      countedStreams: counted,
      rawStreams: todayRow?.raw_streams || 0,
      varietyCap: cap,
      // Today's own frozen mode (see derive.ts's dayMode), not the player's
      // live mode — matches whatever rate today's XP actually got awarded
      // at, even if the player has since switched modes.
      xpToday: Math.floor(counted / streamsPerXpFor(content, todayRow?.mode || player.mode)),
      resetsAtUtc: nextKstMidnightUtc(),
    },
  }
}

export async function getGameState(supabase: SupabaseDB, params: any) {
  // Batch 0 — three independent reads. loadContent reads the four content
  // tables, getAgent reads rc_agents, getPlayer reads rc_players: no shared
  // rows, no writes, and none of them consumes another's result, so running
  // them together only removes waiting. The one behaviour worth naming: an
  // unknown agent now also costs a getPlayer read that used to be skipped.
  // It is a read of a row that cannot exist, discarded by the guard below,
  // and the guard order itself is unchanged — 'Agent not found' still wins
  // over the not-joined branch.
  const [content, agent, player] = await Promise.all([
    loadContent(supabase),
    getAgent(supabase, params.agentNo),
    getPlayer(supabase, params.agentNo),
  ])
  if (!agent) return { success: false, error: 'Agent not found' }
  if (!player) {
    return {
      success: true, joined: false,
      intro: content.config.intro || {},
      modes: content.config.modes || {},
      ranks: content.config.ranks || [],
    }
  }
  // manualSync: true only from ui-hud.js's explicit "sync now" tap, never
  // the 90s poll or tab-focus refresh — see getBombView's own doc comment
  // for why this needs to bypass Red Zone's short progress-refresh cache.
  return buildState(supabase, content, agent, player, !!params.manualSync)
}

export async function joinGame(supabase: SupabaseDB, params: any) {
  const content = await loadContent(supabase)
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const agent = await getAgent(supabase, agentNo)
  if (!agent) return { success: false, error: 'Agent not found' }
  if (await getPlayer(supabase, agentNo)) return { success: false, error: 'already_joined' }

  const codename = String(params.codename || '').trim()
  const codenameErr = validateCodename(codename, agentNo, agent.handle)
  if (codenameErr) return { success: false, error: codenameErr }
  const mode = ['easy', 'steady', 'medium', 'hard', 'exam'].includes(params.mode) ? params.mode : 'easy'

  const { error: insErr } = await supabase.from('rc_players')
    .insert({ agent_no: agentNo, codename, mode })
  if (insErr) {
    return { success: false, error: String(insErr.code) === '23505' ? 'codename_taken' : insErr.message }
  }
  const player = await getPlayer(supabase, agentNo)

  // Auto-activate the tutorial district with a frozen mini-checklist.
  const tutorial = content.districts.find((d) => d.is_tutorial)
  if (tutorial) {
    const rollups = await ensureDailyRollups(supabase, agent, player, content)
    const todayRow = rollups.find((r) => String(r.kst_date) === todayKst())
    const frozen = freezeGoals(content, mode, tutorial)
    // Baselines are uncapped too, same as ongoing goal progress — see
    // config.ts's PERSONAL_COUNT_CAP.
    const xpCap = PERSONAL_COUNT_CAP
    const goalCap = PERSONAL_COUNT_CAP
    const baseline = computeBaseline(todayRow?.track_counts || {}, frozen, goalCap, xpCap)
    // Plain insert, not an ignoreDuplicates upsert: the already_joined guard
    // above means joinGame can only ever run once per agent_no, so a
    // conflicting row here can't be a legitimate retry — it can only be a
    // leftover row from a DIFFERENT, deleted account that happened to reuse
    // this agent_no (several agent-scoped tables predate a real FK to
    // rc_agents — see admin-agent.ts's adminDeleteAgent — so a manual row
    // delete in the Supabase dashboard doesn't cascade the way it would if
    // they did). ignoreDuplicates:true used to silently swallow exactly
    // that: a brand-new agent invisibly inherited a stranger's stale
    // district — wrong goals, wrong progress, sometimes already 'restored'
    // — with no error and nothing to show anything had gone wrong. This
    // should never happen; if it does, it needs a human, not a silent,
    // wrong success.
    const { error: tutorialErr } = await supabase.from('rc_player_districts')
      .insert({ agent_no: agentNo, district_id: tutorial.id, status: 'active', goals: frozen, baseline })
    if (tutorialErr) return { success: false, error: `tutorial_activation_conflict: ${tutorialErr.message}` }
  }
  return buildState(supabase, content, agent, player)
}

/** Every check and computation startDistrict makes before it writes the
 *  attempt, shared with joining a team from an invite (quest-invites.ts),
 *  which writes the attempt and the team seat in one database transaction. */
export async function prepareDistrictStart(supabase: SupabaseDB, content: GameContent, agent: any, player: any, districtId: string) {
  const agentNo = player.agent_no
  const district = content.districts.find((d: DistrictRow) => d.id === districtId)
  if (!district || district.is_centerpiece) return { ok: false as const, error: 'district_unavailable' }

  const { data: pdRows } = await supabase.from('rc_player_districts').select('district_id, status')
    .eq('agent_no', agentNo)
  const restored = new Set<string>((pdRows || []).filter((r: any) => r.status === 'restored').map((r: any) => r.district_id))
  if ((pdRows || []).some((r: any) => r.status === 'active')) return { ok: false as const, error: 'district_already_active' }
  // A leave pauses the clocks of the attempt that was running when it began;
  // starting a fresh 7-day attempt mid-leave would just run down unpaused.
  if (await activeLeave(supabase, agentNo)) return { ok: false as const, error: 'on_leave' }
  if (restored.has(district.id)) return { ok: false as const, error: 'district_already_restored' }
  if (!wardStates(content, restored).has(district.ward_id)) return { ok: false as const, error: 'ward_locked' }
  // Tutorial districts source their checklist from config.tutorial.trackGoalId
  // (see freezeGoals), not district_id assignment — exempt from this check.
  // Requires a TRACK goal specifically, not just any goal: districtProgress's
  // allTracksDone is only ever true when trackGoals.length > 0, so a district
  // assigned only album/reconnect goals would otherwise be unwinnable.
  if (!district.is_tutorial && !content.goals.some((g) => g.kind === 'track' && g.district_id === district.id)) {
    return { ok: false as const, error: 'district_not_configured' }
  }

  const rollups = await ensureDailyRollups(supabase, agent, player, content)
  const todayRow = rollups.find((r) => String(r.kst_date) === todayKst())
  const frozen = freezeGoals(content, player.mode, district)
  // Baselines are uncapped too, same as ongoing goal progress — see
  // config.ts's PERSONAL_COUNT_CAP.
  const xpCap = PERSONAL_COUNT_CAP
  const goalCap = PERSONAL_COUNT_CAP
  const baseline = computeBaseline(todayRow?.track_counts || {}, frozen, goalCap, xpCap)
  return { ok: true as const, district, frozen, baseline, restored }
}

export async function startDistrict(supabase: SupabaseDB, params: any) {
  const content = await loadContent(supabase)
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const agent = await getAgent(supabase, agentNo)
  const player = await getPlayer(supabase, agentNo)
  if (!agent || !player) return { success: false, error: 'Not joined' }

  const prepared = await prepareDistrictStart(supabase, content, agent, player, String(params.districtId || ''))
  if (!prepared.ok) return { success: false, error: prepared.error }
  const { district, frozen, baseline } = prepared
  const { error: insErr } = await supabase.from('rc_player_districts')
    .insert({ agent_no: agentNo, district_id: district.id, status: 'active', goals: frozen, baseline })
  if (insErr) {
    // 23505 = unique_violation. Two shapes land here: this exact district
    // row already exists (agent_no, district_id PK), or — the race this
    // function's own pre-check above can't fully close — a DIFFERENT
    // district's insert won that race first and rc_player_districts_one_
    // active_per_agent (migrations/…_rc_fix_activation_and_mission_races.sql)
    // caught this one. Both are honestly "you already have something active."
    return { success: false, error: insErr.code === '23505' ? 'district_already_active' : 'district_already_started' }
  }

  return buildState(supabase, content, agent, player)
}

/** Spends one earned Extension Charge (migration 057 — a rare level-up
 *  reward that replaced Fuel, since nothing ever read or spent Fuel) for
 *  +3 days when a district attempt is genuinely about to lapse — see
 *  migrations/056_rc_district_deadline_extension.sql for the story that
 *  prompted this (an agent 99/100 combined streams into her ReConnect
 *  goal, reset by the clock with nothing left to show for it).
 *  Deliberately gated to the final 2 days (same "urgent" cutoff the
 *  district-deadline and mission-deadline banners already use) on top of
 *  needing a charge — this is a rescue for a close call, not a way to
 *  just always run every district 3 days longer. Still capped at one use
 *  per district attempt (deadline_extended) even for an agent sitting on
 *  several charges, so a single close call can't drain the whole stash. */
export async function extendDistrictDeadline(supabase: SupabaseDB, params: any) {
  const content = await loadContent(supabase)
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const districtId = String(params.districtId || '')

  const { data: activePd } = await supabase.from('rc_player_districts')
    .select('*').eq('agent_no', agentNo).eq('district_id', districtId).eq('status', 'active').maybeSingle()
  if (!activePd) return { success: false, error: 'not_eligible' }
  if (activePd.deadline_extended) return { success: false, error: 'already_extended' }

  const deadline = districtDeadline(activePd.activated_at, restorationDays(content), districtDeadlineExtraDays(activePd))
  if (deadline.msLeft > 2 * 86400000) return { success: false, error: 'too_early' }
  // Past the deadline, the attempt is only still here because getGameState
  // is holding it for this exact answer (lapseChoiceOpen). The +3 days then
  // run from this tap, not from the old deadline — the hours it sat lapsed
  // are added as support hours, which never move activated_at or its
  // stream-counting window.
  const lateHours = deadline.expired
    ? Math.ceil((Date.now() - new Date(deadline.expiresAt).getTime()) / 3600000)
    : 0
  if (deadline.expired && lateHours > LAPSE_CHOICE_DAYS * 24) return { success: false, error: 'already_expired' }
  const supportHours = Math.max(0, Number(activePd.deadline_extension_hours) || 0)

  const { data: playerRow } = await supabase.from('rc_players')
    .select('deadline_extension_charges').eq('agent_no', agentNo).maybeSingle()
  const charges = playerRow?.deadline_extension_charges || 0
  if (charges < 1) return { success: false, error: 'no_extension_charges' }

  // Both updates are scoped by the exact pre-read values (deadline_extended
  // = false, deadline_extension_charges = charges) as an optimistic-lock
  // guard — a concurrent double-tap loses the race on whichever request
  // lands second instead of spending two charges for one extension.
  const { data: charged, error: chargeErr } = await supabase.from('rc_players')
    .update({ deadline_extension_charges: charges - 1 })
    .eq('agent_no', agentNo).eq('deadline_extension_charges', charges)
    .select('deadline_extension_charges').maybeSingle()
  if (chargeErr) return { success: false, error: chargeErr.message }
  if (!charged) return { success: false, error: 'no_extension_charges' }

  const { data: extended, error } = await supabase.from('rc_player_districts')
    .update(lateHours > 0
      ? { deadline_extended: true, deadline_extension_hours: supportHours + lateHours }
      : { deadline_extended: true })
    .eq('agent_no', agentNo).eq('district_id', districtId).eq('status', 'active').eq('deadline_extended', false)
    .select('district_id').maybeSingle()
  if (error || !extended) {
    // Roll the spent charge back — the extension itself didn't land.
    await supabase.from('rc_players').update({ deadline_extension_charges: charges }).eq('agent_no', agentNo).eq('deadline_extension_charges', charges - 1)
    return { success: false, error: error?.message || 'already_extended' }
  }

  const newDeadline = districtDeadline(
    activePd.activated_at,
    restorationDays(content),
    districtDeadlineExtraDays({ ...activePd, deadline_extended: true, deadline_extension_hours: supportHours + lateHours }),
  )
  // The attempt's ReConnect quest keeps its own 7-day clock; give it the same
  // extra time (3 days, plus any hours the attempt sat lapsed), capped at the
  // new district deadline. Best effort: the extension itself already landed.
  let questsExtended: { missionId: string; expiresAt: string }[] = []
  try {
    questsExtended = await extendQuestsWithAttempt(supabase, agentNo, districtId,
      (DEADLINE_EXTENSION_DAYS * 24 + lateHours) * 3600000, newDeadline.expiresAt)
  } catch (_) { /* the district extension stands either way */ }
  return { success: true, expiresAt: newDeadline.expiresAt, daysLeft: Math.ceil(newDeadline.msLeft / 86400000), chargesRemaining: charges - 1, questsExtended }
}

/** The other answer to a lapsed attempt's "extend or reset" prompt: drop it
 *  now, exactly as an unrescuable lapse always has (see getGameState), so
 *  the agent can start any district fresh. Refuses anything still inside
 *  its deadline — this is never a way to abandon a live attempt. */
export async function resetLapsedDistrict(supabase: SupabaseDB, params: any) {
  const content = await loadContent(supabase)
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const districtId = String(params.districtId || '')

  const { data: activePd } = await supabase.from('rc_player_districts')
    .select('*').eq('agent_no', agentNo).eq('district_id', districtId).eq('status', 'active').maybeSingle()
  if (!activePd) return { success: false, error: 'not_eligible' }
  const deadline = districtDeadline(activePd.activated_at, restorationDays(content), districtDeadlineExtraDays(activePd))
  if (!deadline.expired) return { success: false, error: 'not_expired' }

  await recordDistrictLapse(supabase, content, agentNo, activePd, deadline.expiresAt, 'reset')
  await supabase.from('rc_player_districts').delete()
    .eq('agent_no', agentNo).eq('district_id', districtId).eq('status', 'active')
  return { success: true }
}

/** Admin: launch a red-zone attack on the ARMY Bomb. */
export async function adminLaunchDefuse(supabase: SupabaseDB, params: any) {
  const key = Deno.env.get('SYNC_ADMIN_KEY') || ''
  if (!key || params.adminKey !== key) return { success: false, error: 'Unauthorized' }
  return launchDefuse(supabase, params)
}

export async function setMode(supabase: SupabaseDB, params: any) {
  const content = await loadContent(supabase)
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const agent = await getAgent(supabase, agentNo)
  const player = await getPlayer(supabase, agentNo)
  if (!agent || !player) return { success: false, error: 'Not joined' }
  if (!['easy', 'steady', 'medium', 'hard', 'exam'].includes(params.mode)) return { success: false, error: 'mode_invalid' }
  await supabase.from('rc_players').update({ mode: params.mode, updated_at: new Date().toISOString() })
    .eq('agent_no', agentNo)
  player.mode = params.mode
  return buildState(supabase, content, agent, player)
}

// Settings screen — the codename onboarding sets once turns out not to be
// forever. Same validateCodename() rule as joinGame (can't be numbers-only,
// can't be your own agent number or Instagram handle), plus the DB's unique
// index on rc_players.codename still catches a collision with someone
// else's — same 23505-to-codename_taken mapping joinGame already relies on.
export async function updateCodename(supabase: SupabaseDB, params: any) {
  const content = await loadContent(supabase)
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const agent = await getAgent(supabase, agentNo)
  const player = await getPlayer(supabase, agentNo)
  if (!agent || !player) return { success: false, error: 'Not joined' }

  const codename = String(params.codename || '').trim()
  const codenameErr = validateCodename(codename, agentNo, agent.handle)
  if (codenameErr) return { success: false, error: codenameErr }

  if (codename !== player.codename) {
    const { error: updErr } = await supabase.from('rc_players')
      .update({ codename, updated_at: new Date().toISOString() })
      .eq('agent_no', agentNo)
    if (updErr) {
      return { success: false, error: String(updErr.code) === '23505' ? 'codename_taken' : updErr.message }
    }
    player.codename = codename
  }
  return buildState(supabase, content, agent, player)
}
