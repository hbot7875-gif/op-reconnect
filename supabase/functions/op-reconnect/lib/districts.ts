// District mechanics: freezing goal snapshots at activation, computing
// progress from daily activity rollups, and the one-week restoration
// deadline. A district's checklist is FROZEN when the player starts it —
// later goal edits never change an in-flight district.

import { goalKeys } from './transmission.ts'
import type { DayBucket } from './transmission.ts'
import type { GameContent, DistrictRow, GoalRow } from './config.ts'
import { modeMultiplier, PERSONAL_COUNT_CAP } from './config.ts'
import { kstDateOf, todayKst } from './kst.ts'
import { goalKeyPlays } from './text.ts'

export interface FrozenReconnectGoal {
  id: string
  variant: 'sotd' | 'cipher' | 'memory' | 'connect' | 'invite'
  // Puzzle variants (sotd/cipher/memory) carry prompt+answerKeys; connect/
  // invite carry requiredAgents. Frozen verbatim at activation time, same
  // "later edits don't retroactively change an in-flight district"
  // invariant as trackGoals/albumGoals.
  config: Record<string, any>
}

export interface FrozenGoals {
  trackGoals: { id: string; label: string; artist: string | null; target: number; keys: string[] }[]
  albumGoals: { id: string; label: string; target: number; tracks: { label: string; keys: string[] }[] }[]
  reconnect: FrozenReconnectGoal | null
  meta: { mode: string; multiplier: number; tutorial?: boolean }
}

export interface RollupRow {
  kst_date: string
  track_counts: DayBucket
  transmission: { templateId?: number } | null
}

/** The exact target a goal will freeze at for a newly-started district.
 *  Exported so player-facing planning tools can show the same numbers the
 *  game will actually use instead of maintaining a second, drifting copy of
 *  the mode/flat/exam rules. */
export function goalTargetForMode(content: GameContent, mode: string, goal: GoalRow): number {
  if (goal.config?.flatTarget) return goal.target
  if (mode === 'exam' && goal.config?.examTarget != null) return goal.config.examTarget
  return Math.max(1, Math.round(goal.target * modeMultiplier(content, mode)))
}

/** Freeze the current era's goals for a district activation. */
export function freezeGoals(content: GameContent, mode: string, district: DistrictRow): FrozenGoals {
  const multiplier = modeMultiplier(content, mode)

  const assignedTracks = content.goals.filter((g) => g.kind === 'track' && g.district_id === district.id)
  const assignedAlbums = content.goals.filter((g) => g.kind === 'album' && g.district_id === district.id && g.tracks)

  // Keep the original three-play tutorial only as a safe fallback for an
  // unconfigured Home Base. Assigned goals make it a real weekly district.
  if (district.is_tutorial && assignedTracks.length === 0 && assignedAlbums.length === 0) {
    const tut = content.config.tutorial || { trackGoalId: null, plays: 3 }
    const goal = content.goals.find((g) => g.id === tut.trackGoalId) || content.goals.find((g) => g.kind === 'track')
    return {
      trackGoals: goal
        ? [{ id: goal.id, label: goal.label, artist: goal.artist, target: tut.plays || 3, keys: goalKeys(goal) }]
        : [],
      albumGoals: [],
      reconnect: null,
      meta: { mode, multiplier: 1, tutorial: true },
    }
  }

  // Only goals explicitly assigned to THIS district — see migration
  // 036_rc_district_goals.sql. A goal with no district_id (or assigned
  // elsewhere) contributes nothing here; nothing is live anywhere until
  // the admin assigns it in the Goals tab. Album goals work the same as
  // track goals now — a district can carry more than one (each is its own
  // full-album-pass checklist), not just a single one.
  // config.flatTarget opts a specific goal out of mode scaling entirely —
  // same target on easy/medium/hard. config.examTarget is narrower: only
  // exam mode gets a hand-picked value (easy/medium/hard keep scaling off
  // the base target as usual) — for a goal whose base is tuned for the
  // 1.3x-scaled easy tier, exam's 1x multiplier alone doesn't always land
  // where a "lighter than easy" mode should.
  const trackGoals = assignedTracks
    .map((g) => ({ id: g.id, label: g.label, artist: g.artist, target: goalTargetForMode(content, mode, g), keys: goalKeys(g) }))

  const albumGoals = assignedAlbums
    .map((g) => ({
      id: g.id,
      label: g.label,
      target: goalTargetForMode(content, mode, g),
      tracks: (g.tracks || []).map((t) => ({ label: t.label, keys: goalKeys({ label: t.label, aliases: t.aliases || [] }) })),
    }))

  // A district can carry SEVERAL reconnect goals (different flavors) —
  // freezeGoals() rolls the dice once per agent per activation, so two
  // agents restoring the same district can land on genuinely different
  // reconnect missions. Puzzle variants' answers freeze verbatim (cipher/
  // memory precomputed into text-match keys, sotd as a plain video ID),
  // same reasoning as track/album goals: an admin editing the answer later
  // must never retroactively change what an already-active agent is being
  // asked to guess.
  const reconnectCandidates = content.goals.filter((g) => g.kind === 'reconnect' && g.district_id === district.id)
  let reconnect: FrozenReconnectGoal | null = null
  if (reconnectCandidates.length > 0) {
    const picked = reconnectCandidates[Math.floor(Math.random() * reconnectCandidates.length)]
    const variant = picked.variant as FrozenReconnectGoal['variant']
    const cfg = picked.config || {}
    const config = variant === 'connect' || variant === 'invite'
      // sharedTrack (optional) turns 'connect' from "everyone streams
      // anything of their own once" into a pooled target on one specific
      // track — every joined participant's own plays of it, counted from
      // when THEY joined, add together toward the same total. checklist
      // (optional, 'connect' only, mutually exclusive with sharedTrack) is
      // the opposite shape: a fixed list of tracks where EACH joined
      // participant must individually clear every one of them at least
      // once — nothing pools. ciphers (optional, 'connect' only) is a
      // second phase after the streaming target is hit: an ordered list of
      // {prompt, answerKeys} the whole team solves together before the
      // mission completes — see reconnect-missions.ts's refreshMission().
      // crossDistrictEligible (optional) widens WHO can be recruited beyond
      // this district's own active roster — any active agent on one of
      // those other listed districts also counts, regardless of their own
      // frozen reconnect goal (see eligiblePoolForGoal). teamBoost (optional,
      // 'connect' only) is a reward layered on top of plain completion, not
      // a qualify rule of its own: once the mission completes on its usual
      // terms, each participant may spend one pick — up to maxPicks of
      // their own track/album goals on this district — for a flat
      // bonusPercent% progress bonus each (see reconnect-missions.ts's
      // getTeamBoostOverlay/pickTeamBoostGoals). Frozen verbatim like
      // everything else here, so an admin editing it later never changes
      // what an already-open mission is chasing.
      ? {
          requiredAgents: cfg.requiredAgents, sharedTrack: cfg.sharedTrack || null,
          checklist: cfg.checklist || null, ciphers: cfg.ciphers || null,
          // sharedTracks (optional, 'connect' only): several tracks, pooled
          // per track, names hidden until the team finds them — see
          // reconnect-shared-tracks.js.
          sharedTracks: cfg.sharedTracks || null,
          crossDistrictEligible: cfg.crossDistrictEligible || null,
          // crossDistrictSeats (optional) makes the mix mandatory: exactly
          // this many seats go to recruits from crossDistrictEligible
          // districts, the rest to this district's own agents (see
          // reconnect-seats.ts).
          crossDistrictSeats: cfg.crossDistrictSeats || null,
          teamBoost: cfg.teamBoost || null,
          // warOfCards (optional, 'connect' + sharedTrack only): a second
          // stage after the pooled target — every teammate finishes one War
          // of Cards game, with a temporary quest pass to play it (see
          // reconnect-war-stage.js).
          warOfCards: cfg.warOfCards || null,
          // eraCards (optional, 'connect' only): Era Explorers — each
          // teammate completes perMember different Era Cards while on the
          // team (see reconnect-era-cards.ts).
          eraCards: cfg.eraCards || null,
        }
      : variant === 'sotd'
      // A YouTube-link guess, not a text guess — frozen verbatim so an
      // admin changing the answer later can't retroactively change what an
      // already-active agent is being asked to identify.
      ? { prompt: cfg.prompt, youtubeId: cfg.youtubeId }
      : {
          prompt: cfg.prompt,
          answerKeys: goalKeys({ label: cfg.answerLabel || '', aliases: cfg.answerAliases || [] }),
        }
    reconnect = { id: picked.id, variant, config }
  }

  const tutorialMeta = district.is_tutorial ? { tutorial: true } : {}
  return { trackGoals, albumGoals, reconnect, meta: { mode, multiplier, ...tutorialMeta } }
}

/** Capped plays already accrued today — so activation-day streams from before
 *  the "Begin Restoration" tap never count toward the new district. */
export function computeBaseline(
  todayBucket: DayBucket,
  frozen: FrozenGoals,
  goalCap: number,
  xpCap = goalCap,
): Record<string, number> {
  const baseline: Record<string, number> = {}
  for (const g of frozen.trackGoals) {
    const plays = g.keys.reduce((s, k) => s + goalKeyPlays(todayBucket, k), 0)
    baseline[`t:${g.id}`] = Math.min(plays, goalCap)
  }
  for (const a of frozen.albumGoals) {
    for (const t of a.tracks) {
      const plays = t.keys.reduce((s, k) => s + goalKeyPlays(todayBucket, k), 0)
      baseline[`a:${a.id}:${t.label}`] = Math.min(plays, goalCap)
    }
  }
  // XP uses the union of all assigned track keys, not the sum of goals.
  // Persisting that same union prevents overlapping goals from double-
  // subtracting activation-day streams when XP is recalculated.
  const xpKeys = new Set<string>()
  for (const g of frozen.trackGoals) for (const key of g.keys) xpKeys.add(key)
  for (const a of frozen.albumGoals) for (const t of a.tracks) for (const key of t.keys) xpKeys.add(key)
  baseline['xp:goal-streams'] = [...xpKeys].reduce(
    (sum, key) => sum + Math.min(goalKeyPlays(todayBucket, key), xpCap), 0)
  return baseline
}

// Present only while a Backup Pass is active/banked on that goal — see
// lib/backup-pass.ts::getBackupOverlay.
interface BackupInfo { bonus: number; originalTarget: number; ownProgress?: number; ownPasses?: number }

export interface DistrictProgress {
  trackGoals: { id: string; label: string; artist: string | null; progress: number; target: number; done: boolean; today: number; backup: BackupInfo | null }[]
  albums: {
    id: string; label: string; passesDone: number; target: number; signalPct: number; done: boolean
    nextPassTracks: { label: string; have: number; need: number; today: number }[]
    tracks: { label: string; have: number; target: number; done: boolean }[]
    backup: BackupInfo | null
  }[]
  allTracksDone: boolean
  complete: boolean
}

/** Sum capped per-day plays for a set of keys across the activation window. */
function windowedPlays(
  keys: string[],
  rollups: RollupRow[],
  activationDate: string,
  baseline: number,
  cap: number,
  albumDouble: boolean,
): number {
  let total = 0
  for (const row of rollups) {
    let day = Math.min(keys.reduce((s, k) => s + goalKeyPlays(row.track_counts, k), 0), cap)
    if (row.kst_date === activationDate) day = Math.max(0, day - baseline)
    if (albumDouble && row.transmission?.templateId === 5) day *= 2
    total += day
  }
  return total
}

/** Plays credited to this district "today" — the 148 Protocol's "have you
 *  already hit today's pace" checkbox. "Today" is the district's own
 *  rolling day, anchored to the exact moment it was activated (site owner:
 *  "change it to district activation time"), not the KST calendar day —
 *  an agent who began restoration at, say, 9pm gets a fresh quota every
 *  9pm from then on, never at midnight. `todayWindowCounts` (from
 *  activation-window.ts's activationDayCounts, precise to the second via
 *  raw rc_scrobbles — rc_daily_activity's whole-KST-day buckets can't
 *  answer an arbitrary-time-of-day window) is what actually answers that;
 *  its very first window starts exactly at activation, so nothing before
 *  that moment can ever land in it — no separate baseline subtraction
 *  needed here the way the cumulative total still needs one for its own
 *  KST-day activation baseline.
 *
 *  Falls back to the old KST-day bucket lookup when no window map is
 *  supplied — every districtProgress() caller except handlers.ts's own
 *  buildState leaves `today` unread, so they're unaffected either way. */
function todayCountFor(
  keys: string[],
  rollups: RollupRow[],
  todayDate: string,
  activationDate: string,
  baseline: number,
  cap: number,
  albumDouble: boolean,
  windowCounts?: Map<string, number>,
): number {
  if (windowCounts) {
    let today = Math.min(keys.reduce((s, k) => s + (windowCounts.get(k) || 0), 0), cap)
    // The activation-anchored window can still fall on a KST date whose
    // (legacy, retired) Daily Transmission already doubled album-goal plays
    // — keep that multiplier consistent with the cumulative total's own
    // math rather than silently dropping it here.
    if (albumDouble) {
      const row = rollups.find((r) => r.kst_date === todayDate)
      if (row?.transmission?.templateId === 5) today *= 2
    }
    return today
  }
  const row = rollups.find((r) => r.kst_date === todayDate)
  if (!row) return 0
  let today = Math.min(keys.reduce((s, k) => s + goalKeyPlays(row.track_counts, k), 0), cap)
  if (todayDate === activationDate) today = Math.max(0, today - baseline)
  if (albumDouble && row.transmission?.templateId === 5) today *= 2
  return today
}

/** The agent's OWN counted plays for a district attempt — the very same
 *  windowedPlays counting districtProgress uses (activation-day baseline,
 *  per-day cap, leave days skipped, album double days), but uncapped by the
 *  goal target and without any Backup Pass helper bonus. Album passes use
 *  the same bottleneck rule (fewest plays of any song, up to the target).
 *  Used for a restored district's "Your Contributions"; `rollups` must
 *  already end at the moment the district was restored. */
export function ownGoalTotals(
  frozen: FrozenGoals,
  baseline: Record<string, number>,
  rollups: RollupRow[],
  activatedAt: string,
  frozenDates: Set<string> = new Set(),
) {
  const cap = PERSONAL_COUNT_CAP
  const activationDate = kstDateOf(Math.floor(new Date(activatedAt).getTime() / 1000))
  const inWindow = rollups.filter((r) => r.kst_date >= activationDate && !frozenDates.has(String(r.kst_date)))
  const tracks = (frozen.trackGoals || []).map((g) => ({
    id: g.id, label: g.label, target: g.target,
    plays: windowedPlays(g.keys, inWindow, activationDate, baseline[`t:${g.id}`] || 0, cap, false),
  }))
  const albums = (frozen.albumGoals || []).map((a) => {
    const songs = a.tracks.map((t) => ({
      label: t.label,
      plays: windowedPlays(t.keys, inWindow, activationDate, baseline[`a:${a.id}:${t.label}`] || 0, cap, true),
    }))
    const fewest = songs.reduce((m, t) => Math.min(m, t.plays), Infinity)
    return { id: a.id, label: a.label, target: a.target, passes: Math.min(Number.isFinite(fewest) ? fewest : 0, a.target), songs }
  })
  return { tracks, albums }
}

export function districtProgress(
  frozen: FrozenGoals,
  baseline: Record<string, number>,
  rollups: RollupRow[],
  activatedAt: string,
  content: GameContent,
  // Backup Pass overlay (lib/backup-pass.ts::getBackupOverlay), keyed by
  // trackGoals[].id / albumGoals[].id. Deliberately the ONLY way a Backup
  // Pass affects progress here — frozen never changes; this is read fresh
  // every call and applied on top, never written back anywhere.
  backupOverlay: Record<string, { target: number; bonus: number }> = {},
  // Precise counts for the district's CURRENT activation-anchored day (see
  // todayCountFor's doc comment) — undefined falls back to the old KST-day
  // bucket lookup, which is fine for every caller that never reads `today`.
  todayWindowCounts?: Map<string, number>,
  // KST dates to skip entirely — leave days (lib/leave.ts frozenDistrictDates):
  // the district is frozen, so plays on those days don't move it.
  frozenDates: Set<string> = new Set(),
): DistrictProgress {
  // District/album goal progress is uncapped — every real counted stream
  // moves the goal, same as the arirang mission. See config.ts's
  // PERSONAL_COUNT_CAP for what still keeps a real cap (the shared Bomb).
  const cap = PERSONAL_COUNT_CAP
  const activationDate = kstDateOf(Math.floor(new Date(activatedAt).getTime() / 1000))
  const inWindow = rollups.filter((r) => r.kst_date >= activationDate && !frozenDates.has(String(r.kst_date)))
  const todayDate = todayKst()
  if (frozenDates.has(todayDate)) todayWindowCounts = new Map()

  const trackGoals = frozen.trackGoals.map((g) => {
    const total = windowedPlays(g.keys, inWindow, activationDate, baseline[`t:${g.id}`] || 0, cap, false)
    const today = todayCountFor(
      g.keys, inWindow, todayDate, activationDate, baseline[`t:${g.id}`] || 0, cap, false, todayWindowCounts,
    )
    const backup = backupOverlay[g.id]
    const effectiveTarget = backup?.target || g.target
    const pooled = total + (backup?.bonus || 0)
    const done = total >= g.target || pooled >= effectiveTarget
    return {
      id: g.id, label: g.label, artist: g.artist,
      progress: Math.min(pooled, effectiveTarget), target: effectiveTarget, done, today,
      // Only present with an active/banked Backup Pass — lets the UI show
      // "your 82 + helper 20 = 102/180" instead of one merged number.
      backup: backup ? { ownProgress: Math.min(total, effectiveTarget), bonus: backup.bonus, originalTarget: g.target } : null,
    }
  })
  const allTracksDone = trackGoals.length > 0 && trackGoals.every((g) => g.done)

  const albums = frozen.albumGoals.map((a) => {
    const backup = backupOverlay[a.id]
    const perTrack = a.tracks.map((t) => ({
      label: t.label,
      keys: t.keys,
      total: windowedPlays(t.keys, inWindow, activationDate, baseline[`a:${a.id}:${t.label}`] || 0, cap, true),
    }))
    const originalTarget = a.target
    const target = backup?.target || originalTarget
    // Backup Pass bonus applies to the album's bottleneck (passesDone), not
    // per-track — matches how a helper "helping with the album" was framed
    // in design (any of its tracks), not a specific one.
    const passesDoneRaw = Math.min(perTrack.reduce((m, t) => Math.min(m, t.total), Infinity), originalTarget)
    const passesDone = Math.min((Number.isFinite(passesDoneRaw) ? passesDoneRaw : 0) + (backup?.bonus || 0), target)
    const capped = perTrack.reduce((s, t) => s + Math.min(t.total, originalTarget), 0)
    const signalPct = Math.min(100, Math.round((capped / (perTrack.length * originalTarget)) * 100))
    // Unsliced now — the 148 Protocol playlist builder (playlist.js's
    // remaining()) reads every entry here to know what to queue, so a
    // 5-item cap used to silently under-queue any album with more than 5
    // tracks still short of its next pass, not just truncate a display.
    // Per-track "need" stays against originalTarget — the boost is a flat
    // bonus on the aggregate passesDone below, never a higher per-track
    // requirement (a helper streaming one track doesn't change what every
    // OTHER track individually needs).
    const nextPassTracks = perTrack
      .filter((t) => t.total < originalTarget)
      .sort((a2, b2) => a2.total - b2.total)
      .map((t) => ({
        label: t.label,
        have: t.total,
        need: originalTarget - t.total,
        today: todayCountFor(
          t.keys, inWindow, todayDate, activationDate,
          baseline[`a:${a.id}:${t.label}`] || 0, cap, true, todayWindowCounts,
        ),
      }))
    // Full roster, done tracks included — lets the UI expand an album's
    // "X passes" summary into every track's own progress, not just the
    // ones still short (site owner: "expanded to all tracks in that album").
    const tracks = perTrack
      .map((t) => ({ label: t.label, have: Math.min(t.total, originalTarget), target: originalTarget, done: t.total >= originalTarget }))
      .sort((a2, b2) => Number(a2.done) - Number(b2.done) || a2.have - b2.have)
    return {
      id: a.id, label: a.label, passesDone: Number.isFinite(passesDone) ? passesDone : 0, target, signalPct,
      done: passesDone >= target, nextPassTracks, tracks,
      backup: backup ? { ownPasses: Number.isFinite(passesDoneRaw) ? passesDoneRaw : 0, bonus: backup.bonus, originalTarget } : null,
    }
  })

  const complete = allTracksDone && albums.every((a) => a.done)
  return { trackGoals, albums, allTracksDone, complete }
}

/** Total capped plays of this activation's album-goal tracks — the raw
 *  number charge-economy.ts converts into Charge Cells at 20:1. Deliberately
 *  NOT the same as albums[].passesDone (which floors at the slowest track
 *  and caps at target): every stream toward an album goal counts here, even
 *  past what a pass needs, the same way streaming doesn't stop mattering
 *  once you've technically finished. Shares windowedPlays() with
 *  districtProgress() rather than recomputing anything independently. */
export function albumGoalStreamTotal(
  frozen: FrozenGoals, baseline: Record<string, number>, rollups: RollupRow[], activatedAt: string, content: GameContent,
): number {
  // Goal progress is uncapped — same as districtProgress().
  const cap = PERSONAL_COUNT_CAP
  const activationDate = kstDateOf(Math.floor(new Date(activatedAt).getTime() / 1000))
  const inWindow = rollups.filter((r) => r.kst_date >= activationDate)
  let total = 0
  for (const a of frozen.albumGoals) {
    for (const t of a.tracks) {
      total += windowedPlays(t.keys, inWindow, activationDate, baseline[`a:${a.id}:${t.label}`] || 0, cap, true)
    }
  }
  return total
}

export interface DistrictDeadline { expiresAt: string; msLeft: number; expired: boolean }

// A one-time +3-day rescue, paid with a banked Deadline Extension Charge
// during the final 2 days — see migrations/056 and 057.
export const DEADLINE_EXTENSION_DAYS = 3

// How long a lapsed attempt waits for its owner's "use an extension or
// reset" answer before it resets on its own — see lapseChoiceOpen.
export const LAPSE_CHOICE_DAYS = 3

/** A lapsed attempt is held instead of deleted while its owner could still
 *  rescue it: they hold an Extension Charge, haven't used this attempt's one
 *  extension yet, and the deadline passed less than LAPSE_CHOICE_DAYS ago.
 *  Otherwise there is nothing to choose and it resets as it always has. */
export function lapseChoiceOpen(deadline: DistrictDeadline, deadlineExtended: boolean, charges: number): boolean {
  if (!deadline.expired || deadlineExtended || charges < 1) return false
  return Date.now() - new Date(deadline.expiresAt).getTime() < LAPSE_CHOICE_DAYS * 86400000
}

/** Administrative grace time is stored separately from activated_at so a
 * support extension never shifts the stream-counting window or its frozen
 * baseline. Player-bought extensions remain the existing one-time +3 days. */
export function districtDeadlineExtraDays(activePd: any): number {
  const supportHours = Math.max(0, Number(activePd?.deadline_extension_hours) || 0)
  return (activePd?.deadline_extended ? DEADLINE_EXTENSION_DAYS : 0) + supportHours / 24
}

/** A district's restoration window — exactly `days` (plus `extraDays` from
 *  a used one-time extension, see EXTENSION_DAYS) from activation. Checked
 *  against `!progress.complete` by the caller: a completion that lands on
 *  the buzzer still counts, since completion is evaluated before expiry. */
export function districtDeadline(activatedAt: string, days: number, extraDays = 0): DistrictDeadline {
  const deadlineMs = new Date(activatedAt).getTime() + (days + extraDays) * 86400000
  const msLeft = deadlineMs - Date.now()
  return { expiresAt: new Date(deadlineMs).toISOString(), msLeft: Math.max(0, msLeft), expired: msLeft <= 0 }
}

export function filesRevealedCount(completedTrackGoals: number, totalTrackGoals: number, seededFiles: number): number {
  if (totalTrackGoals === 0 || seededFiles === 0) return 0
  return Math.min(seededFiles, Math.round((completedTrackGoals / totalTrackGoals) * seededFiles))
}
