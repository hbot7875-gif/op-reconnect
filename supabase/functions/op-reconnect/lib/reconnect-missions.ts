// Co-op variants of the `reconnect` goal kind — 'connect' (invite a specific
// agent who's also restoring this district; once they accept, everyone
// contributes toward their own frozen track/album goals, or a shared track
// target if the goal carries one — see refreshMission) and 'invite' (same
// direct-ask shape, satisfied on acceptance alone, no streaming required).
// Both variants pair up the same way now: one person invites, the other
// accepts. There used to be an open-matchmaking shortcut for 'connect'
// (tap "join" and get paired with whoever else tapped it) — removed per
// the site owner: two strangers ending up 'joined' with no invite ever
// sent between them looked like (and functionally was) an unrequested
// auto-accept.
//
// Folded in from the old post-restoration "Reconnect Mission" bonus stage —
// same underlying rc_reconnect_missions/rc_reconnect_participants tables,
// but this now GATES restoration instead of following it. Config always
// comes from the CALLER's own frozen `rc_player_districts.goals.reconnect`
// (set once at activation by districts.ts's freezeGoals(), never a live
// rc_goals re-read) — a district can host several reconnect goals with
// different configs at once, so every mission is scoped by goal_id, not
// just district_id: agents only ever match within the same frozen goal
// instance. See migration 037_rc_reconnect_goal_kind.sql.
//
// Reward is NOT awarded here — completion just flips mission status to
// 'complete'; handlers.ts's buildState() awards XP/Fuel once, when the
// WHOLE district (solo goals + reconnect) completes, avoiding a double
// payout from two separate reward pipelines. That district-completion
// reward is a flat amount (config.ts's xpRules().districtXp) — the same
// for every district whether or not it happens to carry a reconnect goal.
// There used to be a separate rc_config 'reconnect_rewards' row (xp/fuel)
// from back when reconnect was its own post-restoration bonus stage; it
// went unread the moment this became a gate instead, and was deleted
// outright (not just left dormant) after confirming with the site owner
// that reconnect should stay a pure requirement — no bonus on top of the
// district's own reward, same as any other goal here.

import { cardField, identityMap, socialField } from './social-identity.ts'
import { blockedBetween, blockedSet, blockedWithTeam, agentNoByCardKey, friendNos } from './social-blocks.ts'
import type { SupabaseDB, GameContent } from './config.ts'
import { restorationDays } from './config.ts'
import type { FrozenReconnectGoal } from './districts.ts'
import { districtDeadline, DEADLINE_EXTENSION_DAYS, freezeGoals } from './districts.ts'
import { activeLeave } from './leave.ts'
import { openWards } from './quest-invite-rules.js'
import { kstDateOf, todayKst, addDaysStr, kstDayBounds } from './kst.ts'
import { ONLINE_WINDOW_MS, logQuestTeam } from './feed.ts'
import { normKeyFull, normalizeKey, goalKeyPlays, ARTIST_KEY_SEP, bucketArtist } from './text.ts'
import { safeText, messageProblem, selectionProblem, publicQuest } from './quest-share-rules.js'
import {
  sharedTracksConfig, pooledTrackPlays, memberSharedPlays, sharedTracksView, sharedTracksDone, publicSharedTracks,
  solvedSet, quizAnswerMatches, sharedTracksKeys, isAnswerable,
} from './reconnect-shared-tracks.js'
import { eraCardsConfig, memberEraCards, eraCardsTeamProgress } from './reconnect-era-cards.ts'
import { logEngagementEvent } from './engagement.ts'
import {
  reconnectHealthFlags, reconnectPrimaryStatus, reconnectRecommendedAction,
  suggestedReconnectRoster,
} from './reconnect-health.js'
import {
  INVITE_ACTIVE_DAYS, isActiveForInvite, rankInviteCandidates, streamedDaysAgo,
} from './reconnect-active.js'
import { seatRule, countSeats, hasSeatFor, overSeats, seatError, composeTeams } from './reconnect-seats.ts'
import type { SeatCounts } from './reconnect-seats.ts'
import { hasWarStage, warStageStep, warStageView } from './reconnect-war-stage.js'
import { warPlayedAgents } from './war-quest-pass.ts'
import { extendedQuestExpiry } from './quest-extension.js'

/** Wrong-guess budget for a mission's cipher phase (see submitReconnect
 *  MissionCipherAnswer) — one shared pool per cipher, not per agent, so the
 *  team has to actually agree on an answer before spending a guess. Reset
 *  to this every time the team advances to the next cipher in the sequence. */
const CIPHER_ATTEMPTS = 3

/** How long a teammate can go without streaming anything before the person
 *  carrying the mission may drop them.
 *
 *  Deliberately measured as "has streamed nothing at all recently", not "is
 *  contributing less than me". Rate of contribution is a terrible basis for
 *  removal here: modes legitimately scale effort (a Hard-mode agent needs 30
 *  streams per XP against an Easy agent's 10), people have different amounts
 *  of time, and letting someone be kicked for being slower invites exactly
 *  the resentment and pressure this is meant to prevent — including being
 *  dropped right before completion after doing real work. Going quiet for
 *  days is objective, is what "stuck" actually looks like, and is the only
 *  case where one agent is genuinely holding another back. */
const IDLE_DAYS = 2

/** How long an unanswered invite stays live before it stops counting.
 *
 *  A pending invite makes its recipient unavailable to everyone else
 *  (isSpokenFor), so an invite nobody answers quietly takes an agent off the
 *  board — for up to the mission's full 7 days, since nothing below the
 *  mission level ever expired. That is the one place waiting genuinely costs
 *  an ACTIVE player something: the invitee may never have opened the app,
 *  while everyone who could have paired with them sees them as taken.
 *
 *  Deliberately not applied to missions themselves. Agents sit unpaired here
 *  for days while streaming every single day (17 of 20 checked were active
 *  that same day), so expiring their mission would delete the state of the
 *  most active players and reset the contribution their pooled progress is
 *  counted from — see contributionSince/joined_at. An invite going stale
 *  costs nobody anything; a mission going stale costs the person still
 *  playing. */
const INVITE_TTL_MS = 24 * 60 * 60 * 1000

/** An 'invited' row nobody answered inside INVITE_TTL_MS. Treated as gone
 *  everywhere it is read, whether or not the cleanup delete has run yet —
 *  the delete only happens when someone loads that specific mission, so
 *  read-time interpretation (same philosophy as derive.ts's rollups) is what
 *  actually guarantees a stale invite can never block anyone. */
export function inviteExpired(row: { status?: string; joined_at?: string } | null | undefined): boolean {
  if (!row || row.status !== 'invited' || !row.joined_at) return false
  return Date.now() - new Date(row.joined_at).getTime() > INVITE_TTL_MS
}

/** The caller's own active restoration attempt on this district (and
 *  whatever reconnect goal was frozen into it, if any) — the only source of
 *  truth for "what mission am I even trying to do." */
export async function myActivePd(supabase: SupabaseDB, agentNo: string, districtId: string) {
  const { data } = await supabase.from('rc_player_districts')
    // activated_at drives the restoration deadline, which decides how long
    // this agent can afford to wait on a quiet teammate — see idleThresholdFor.
    .select('status, goals, activated_at, deadline_extended, deadline_extension_hours')
    .eq('agent_no', agentNo).eq('district_id', districtId).maybeSingle()
  return data || null
}

/** How many days of silence make a teammate droppable, for THIS agent right
 *  now. Normally IDLE_DAYS — but that is useless on the last day of a
 *  restoration: wait two days to earn the right to drop someone and the
 *  district has already lapsed, which is the exact outcome the drop exists
 *  to prevent. Inside the final day the bar drops to one day of silence.
 *
 *  It never reaches zero: a teammate who has streamed today is protected no
 *  matter how close the deadline is, because they are helping. */
function idleThresholdFor(pd: { activated_at?: string; deadline_extended?: boolean; deadline_extension_hours?: number } | null, restoreDays: number): number {
  if (!pd?.activated_at) return IDLE_DAYS
  const extraDays = (pd.deadline_extended ? DEADLINE_EXTENSION_DAYS : 0)
    + Math.max(0, Number(pd.deadline_extension_hours) || 0) / 24
  const msLeft = districtDeadline(pd.activated_at, restoreDays, extraDays).msLeft
  return msLeft <= 86400000 ? 1 : IDLE_DAYS
}

export function myReconnectGoal(pd: any): FrozenReconnectGoal | null {
  const r = pd?.goals?.reconnect
  return r && (r.variant === 'connect' || r.variant === 'invite') ? r : null
}

/** One open mission this agent participates in, optionally narrowed to a
 *  specific goal_id and/or participant status. Scoped by goal_id when
 *  looking up "my own" mission (an agent's frozen goal_id is singular per
 *  district); left district-wide when checking an INVITEE, since they may
 *  have a different reconnect goal (or none) of their own.
 *
 *  An agent is only ever SUPPOSED to hold one open-mission membership per
 *  goal, but nothing before this actually enforced that — accepting a new
 *  invite never checked whether the invitee already had a real one going
 *  (see respondReconnectInvite's own new guard for the fix), and years of
 *  that gap left dozens of agents sitting in half a dozen or more open
 *  memberships each for the same goal at once. When that happens, always
 *  picking the most-recently-joined one (the old, only rule here) could
 *  land on a stray solo mission instead of the real, active, jointly-
 *  progressing one — which is exactly what happened to one half of a pair
 *  who could see each other's shared progress from one side but not the
 *  other. Now: prefer whichever candidate this agent is genuinely PAIRED
 *  in (someone else also 'joined' there) over one where they're sitting
 *  alone; only fall back to "most recent" among ties or when none are
 *  paired. Doesn't clean up the extra rows — see foldAwayDanglingMissions
 *  for that — just makes sure the right one is ever seen. */
export async function findMyMission(
  supabase: SupabaseDB, agentNo: string, districtId: string,
  opts: { goalId?: string; status?: 'invited' | 'joined' } = {},
) {
  let mq = supabase.from('rc_reconnect_missions').select('id').eq('district_id', districtId).eq('status', 'open')
  if (opts.goalId) mq = mq.eq('goal_id', opts.goalId)
  const { data: openMissions } = await mq
  const missionIds = (openMissions || []).map((m: any) => m.id)
  if (!missionIds.length) return null

  let pq = supabase.from('rc_reconnect_participants').select('mission_id').eq('agent_no', agentNo).in('mission_id', missionIds)
  // 'left' rows are kept so the team keeps the leaver's pooled streams
  // (quest-skip.ts), but the leaver is no longer IN the mission — without
  // this they'd be told 'already_in_mission' and could never start another.
  if (opts.status) pq = pq.eq('status', opts.status)
  else pq = pq.neq('status', 'left')
  const { data: rows } = await pq.order('joined_at', { ascending: false })
  if (!rows || !rows.length) return null

  let bestMissionId = rows[0].mission_id
  if (rows.length > 1) {
    const { data: allParticipants } = await supabase.from('rc_reconnect_participants')
      .select('mission_id, status').in('mission_id', rows.map((r: any) => r.mission_id))
    const joinedCount = new Map<string, number>()
    for (const p of allParticipants || []) {
      if (p.status !== 'joined') continue
      joinedCount.set(p.mission_id, (joinedCount.get(p.mission_id) || 0) + 1)
    }
    const paired = rows.find((r: any) => (joinedCount.get(r.mission_id) || 0) > 1)
    if (paired) bestMissionId = paired.mission_id
  }

  const { data: mission } = await supabase.from('rc_reconnect_missions').select('*').eq('id', bestMissionId).maybeSingle()
  return mission
}

/** A mission this agent has ALREADY completed for this specific goal, if
 *  any. findMyMission only ever looks at 'open' missions — correct for
 *  every WRITE path here (you can't invite into, get removed from, or
 *  respond to an invite on a mission that's already resolved), but wrong
 *  for "what's my current status," which is exactly what getMissionStatus
 *  and getReconnectMission use this for.
 *
 *  Checked BEFORE findMyMission at both call sites, not just as its
 *  fallback — a goal, once complete, must never look open again, but years
 *  of dangling solo missions (opened before a partner showed up, then never
 *  cleaned up — foldAwayDanglingMissions only runs on the ACCEPTING side of
 *  a later invite, never for the agent who just goes on to open or get
 *  invited into a separate mission the normal way) mean plenty of agents
 *  still hold an open membership for this same goal_id alongside their real
 *  completed one. findMyMission's "prefer paired" rule (see its own doc
 *  comment) only tells genuinely-active pairs apart from solo stragglers
 *  AMONG OPEN missions — it has no idea a completed one exists, and two
 *  people who each still have a stray open row can even look "paired" to
 *  each other there purely by accident, which is exactly what happened to
 *  AGENT015 and AGENT030: both had already finished Haegeum's reconnect
 *  goal together in one mission, but each also still had a leftover 'joined'
 *  row in an old dangling mission from days earlier — and because both rows
 *  were in the SAME old mission, findMyMission read it as a real pairing and
 *  returned it before this fallback ever ran, making their finished goal
 *  look freshly reset back to open.
 *
 *  Before this file's very first version of the fallback (findMyMission
 *  first, this only as a backstop when nothing open existed at all), a
 *  genuinely finished reconnect goal disappeared the instant its mission
 *  left 'open' if the agent had no other open row: the very next poll found
 *  nothing, sent them back to "team up," and let them re-open a mission and
 *  redo the whole shared-track grind — with a brand-new joined_at, so none
 *  of their already-earned contribution carried over either. Some agents
 *  did this three, four, even six times over. Checking here first closes
 *  both that gap and the "shadowed by a stray open row" gap in one rule:
 *  complete always wins once it exists, full stop. */
export async function findMyCompletedMission(supabase: SupabaseDB, agentNo: string, districtId: string, goalId: string) {
  const { data: completeMissions } = await supabase.from('rc_reconnect_missions')
    .select('id').eq('district_id', districtId).eq('goal_id', goalId).eq('status', 'complete')
  const missionIds = (completeMissions || []).map((m: any) => m.id)
  if (!missionIds.length) return null

  const { data: rows } = await supabase.from('rc_reconnect_participants')
    .select('mission_id').eq('agent_no', agentNo).eq('status', 'joined').in('mission_id', missionIds).limit(1)
  const row: any = (rows || [])[0]
  if (!row) return null

  const { data: mission } = await supabase.from('rc_reconnect_missions').select('*').eq('id', row.mission_id).maybeSingle()
  return mission
}

/** Every key from a participant's OWN frozen track/album goals — this is
 *  what "connect" checks against, not one fixed shared track. */
export function ownGoalKeys(pd: any): string[] {
  const g = pd?.goals || {}
  const keys: string[] = []
  for (const t of g.trackGoals || []) keys.push(...(t.keys || []))
  for (const a of g.albumGoals || []) for (const t of a.tracks || []) keys.push(...(t.keys || []))
  return keys
}

/** rc_daily_activity buckets by KST calendar day, not UTC — a plain
 *  isoString.slice(0, 10) reads the UTC date instead, which is one day
 *  EARLY for any joined_at between 15:00 and 23:59 UTC (that whole window
 *  is already tomorrow in KST). That's not a rare edge case — it's over a
 *  third of the day — and the effect is real: a participant joining then
 *  would get their "since I joined" window silently backdated a full KST
 *  day, crediting hours of streams from before they ever joined. */
function kstDateOfIso(iso: string): string {
  return kstDateOf(Math.floor(new Date(iso).getTime() / 1000))
}

const CONTRIBUTION_PAGE_SIZE = 1_000

/** Every counted play since the exact moment `sinceIso` names, normalized
 *  key -> count — the shared primitive behind contributionSince and
 *  checklistProgressSince below.
 *
 *  Every KST day strictly AFTER the since-day reads from rc_daily_activity's
 *  already-normalized bucket, same cheap sum as before. The since-day
 *  ITSELF is read from raw rc_scrobbles with an exact `listened_at >=`
 *  cutoff instead — reported live: an agent who joined a mission (or
 *  activated a district) partway through a KST day they'd already streamed
 *  matching tracks on came back "streamed since joining" the instant they
 *  joined, day-bucket sums having no idea WHEN in that day a play landed.
 *  Real plays that happened before the moment being measured must not
 *  satisfy anything gated on "since then" — this is the one place that
 *  precision actually matters (everywhere else a day-bucket sum reads,
 *  district goal progress included, a same-day activation baseline already
 *  handles the equivalent problem its own way — see districts.ts's
 *  computeBaseline). Paginated the same defensive way bomb.ts's Red Zone
 *  scrobble read is, even though one agent's one day is never realistically
 *  going to need a second page. */
export async function contributionTotals(
  supabase: SupabaseDB, agentNo: string, sinceIso: string, strict = false, untilIso: string | null = null,
  // Artist-qualified goal keys (text.ts artistOnlyKey) to total as well —
  // only their credited artists' plays, under the qualified key itself.
  qualifiedKeys: string[] = [],
): Promise<Map<string, number>> {
  const totals = new Map<string, number>()
  const qualified = qualifiedKeys.filter((k) => k.includes(ARTIST_KEY_SEP))
  const sinceDate = kstDateOfIso(sinceIso)
  const sinceSec = Math.ceil(new Date(sinceIso).getTime() / 1000)
  const today = todayKst()
  // `untilIso` (optional) ends the window at an exact moment — a member who
  // left a pooled quest keeps the plays they made while on it, and only
  // those. The until-day is read from raw scrobbles, same precision rule as
  // the since-day.
  const untilDate = untilIso ? kstDateOfIso(untilIso) : null
  const untilSec = untilIso ? Math.floor(new Date(untilIso).getTime() / 1000) : null
  if (untilSec !== null && untilSec <= sinceSec) return totals

  const lastFullDay = untilDate ?? today
  if (sinceDate < lastFullDay) {
    let q = supabase.from('rc_daily_activity')
      .select('track_counts').eq('agent_no', agentNo).gt('kst_date', sinceDate)
    if (untilDate) q = q.lt('kst_date', untilDate)
    const { data, error } = await q
    if (strict && error) throw new Error(`contribution_daily_unavailable:${error.message}`)
    for (const row of data || []) {
      const bucket = row.track_counts || {}
      for (const key of Object.keys(bucket)) totals.set(key, (totals.get(key) || 0) + (bucket[key]?.n || 0))
      for (const q of qualified) totals.set(q, (totals.get(q) || 0) + goalKeyPlays(bucket, q))
    }
  }

  const rawWindows: [number, number][] = []
  const sinceEnd = kstDayBounds(sinceDate).toTs
  rawWindows.push([sinceSec, untilSec !== null ? Math.min(sinceEnd, untilSec) : sinceEnd])
  if (untilDate && untilSec !== null && untilDate > sinceDate) rawWindows.push([kstDayBounds(untilDate).fromTs, untilSec])
  for (const [fromSec, toSec] of rawWindows) {
    for (let offset = 0; ; offset += CONTRIBUTION_PAGE_SIZE) {
      const { data, error } = await supabase.from('rc_scrobbles')
        .select(qualified.length ? 'track_name, artist_name' : 'track_name').eq('agent_no', agentNo)
        .gte('listened_at', fromSec).lt('listened_at', toSec)
        .range(offset, offset + CONTRIBUTION_PAGE_SIZE - 1)
      if (error) {
        if (strict) throw new Error(`contribution_scrobbles_unavailable:${error.message}`)
        break
      }
      if (!data?.length) break
      for (const row of data) {
        const key = normKeyFull(row.track_name)
        if (key) totals.set(key, (totals.get(key) || 0) + 1)
        if (key && qualified.length) {
          const one = { [key]: { n: 1, a: { [bucketArtist(row.track_name, row.artist_name)]: 1 } } }
          for (const q of qualified) if (goalKeyPlays(one, q)) totals.set(q, (totals.get(q) || 0) + 1)
        }
      }
      if (data.length < CONTRIBUTION_PAGE_SIZE) break
    }
  }
  return totals
}

/** Real play count of a specific track's keys, since the exact moment this
 *  participant joined — see contributionTotals' own doc comment for why
 *  that's now precise to the timestamp, not just the KST day. Uncapped,
 *  matching how every other personal count works now (see config.ts's
 *  PERSONAL_COUNT_CAP). Both refreshMission's shared and per-agent qualify
 *  checks run off this, and its return value is what ends up as each
 *  roster row's "N streams" (see shape()). */
export async function contributionSince(
  supabase: SupabaseDB, agentNo: string, sinceIso: string, keys: string[], strict = false,
): Promise<number> {
  if (!keys.length) return 0
  const totals = await contributionTotals(supabase, agentNo, sinceIso, strict, null, keys)
  return keys.reduce((sum, k) => sum + (totals.get(k) || 0), 0)
}

/** Per-track completion for a fixed checklist (config.checklist, when a
 *  'connect' goal carries one instead of a sharedTrack) — which of the
 *  list's tracks THIS agent has personally played at least once since they
 *  joined, one boolean per track in the same order as `tracks`, plus the
 *  done count. One contributionTotals call for the whole list rather than
 *  one per track (a 49-track checklist would otherwise be 49 round trips
 *  per participant on every poll), checked per-track instead of summed
 *  across all of them (a person who streams one track 50 times must not
 *  look like they've cleared 50 different tracks). The per-track array is
 *  what lets a teammate's roster row expand into an actual tick-list, not
 *  just a bare "21/48" nobody can act on. */
export async function checklistProgressSince(
  supabase: SupabaseDB, agentNo: string, sinceIso: string, tracks: { label: string; keys: string[] }[], strict = false,
): Promise<{ done: number; perTrack: boolean[] }> {
  if (!tracks.length) return { done: 0, perTrack: [] }
  const totals = await contributionTotals(supabase, agentNo, sinceIso, strict)
  const perTrack = tracks.map((t) => (t.keys || []).some((k) => (totals.get(k) || 0) > 0))
  return { done: perTrack.filter(Boolean).length, perTrack }
}

/** Pooled per-track plays for a config.sharedTracks quest (see
 *  reconnect-shared-tracks.js). Joined members count from when they joined;
 *  a member who left counts the plays they made between joining and
 *  leaving, so the rest of the team never loses ground. One
 *  contributionTotals read per member for the whole list. */
async function sharedTracksPlays(
  supabase: SupabaseDB, participants: any[], st: { target: number; tracks: any[] }, solvedTracks: any = [], strict = false,
): Promise<{ plays: number[]; byMember: Map<string, Map<string, number>> }> {
  const totals: Map<string, number>[] = []
  const byMember = new Map<string, Map<string, number>>()
  // Artist-qualified keys (White Christmas = V's version) are totalled too.
  const keys = sharedTracksKeys(st)
  for (const p of participants) {
    if (p.status === 'joined' && p.joined_at) {
      const t = await contributionTotals(supabase, p.agent_no, p.joined_at, strict, null, keys)
      totals.push(t)
      byMember.set(p.agent_no, t)
    } else if (p.status === 'left' && p.joined_at && p.left_at) {
      totals.push(await contributionTotals(supabase, p.agent_no, p.joined_at, strict, p.left_at, keys))
    }
  }
  return { plays: pooledTrackPlays(st.tracks, totals, solvedSet(solvedTracks), st.target), byMember }
}

/** Fresh, fail-closed evidence for a Quest exit decision. This deliberately
 * reads the same raw scrobbles/daily buckets as mission progress instead of
 * trusting participants.streamed_at, which is only a display cache updated
 * when somebody opens the Quest. The service passes this evidence into the
 * row-locked SQL transaction; a missing participant entry blocks the exit. */
export async function questExitContributionEvidence(
  supabase: SupabaseDB,
  mission: any,
  variant: 'connect' | 'invite',
  config: any,
): Promise<Record<string, number>> {
  const { data: joined, error } = await supabase.from('rc_reconnect_participants')
    .select('agent_no, joined_at').eq('mission_id', mission.id).eq('status', 'joined')
  if (error) throw new Error(`participant_evidence_unavailable:${error.message}`)

  const evidence: Record<string, number> = {}
  for (const p of joined || []) {
    if (variant !== 'connect') {
      // Invite-only missions have no streaming contribution requirement.
      evidence[p.agent_no] = 0
    } else if (eraCardsConfig(config)) {
      // Era Explorers: different Era Cards completed since joining.
      const { data: rows, error: litError } = await supabase.from('rc_agent_lit_eras')
        .select('era_id, lit_at').eq('agent_no', p.agent_no).gte('lit_at', p.joined_at)
      if (litError) throw new Error(`era_cards_unavailable:${litError.message}`)
      evidence[p.agent_no] = Math.min(memberEraCards(rows || [], p.joined_at).length, eraCardsConfig(config)!.perMember)
    } else if (sharedTracksConfig(config)) {
      const st = sharedTracksConfig(config)!
      const totals = await contributionTotals(supabase, p.agent_no, p.joined_at, true, null, sharedTracksKeys(st))
      evidence[p.agent_no] = memberSharedPlays(st.tracks, totals, st.target)
    } else if (config?.checklist?.tracks?.length) {
      evidence[p.agent_no] = (await checklistProgressSince(
        supabase, p.agent_no, p.joined_at, config.checklist.tracks, true,
      )).done
    } else if (config?.sharedTrack?.keys?.length) {
      evidence[p.agent_no] = await contributionSince(
        supabase, p.agent_no, p.joined_at, config.sharedTrack.keys, true,
      )
    } else {
      const pd = await myActivePd(supabase, p.agent_no, mission.district_id)
      const keys = pd?.status === 'active' ? ownGoalKeys(pd) : []
      evidence[p.agent_no] = keys.length
        ? await contributionSince(supabase, p.agent_no, p.joined_at, keys, true)
        : 0
    }
  }
  return evidence
}

/** Team Boost — a reward layered on TOP of a plain 'connect' mission's own
 *  completion (no separate qualify branch in refreshMission: with no
 *  sharedTrack/checklist configured, "9 joined + everyone streamed once"
 *  is already the default connect completion rule). Once complete, the
 *  TEAM — any one of them, once, for everyone — may spend its pick: up to
 *  `maxPicks` of the district's own TRACK goals (album pooling isn't
 *  modeled — an album's own "passes" metric doesn't have an obvious pooled
 *  equivalent the way a track's play count does) get a raised, SHARED
 *  target, and every joined member's real plays toward that track from the
 *  moment of the pick count for every other member too — same shape as an
 *  ordinary sharedTrack mission, just applied on top of each member's own
 *  already-frozen track goal instead of a separate mission-level counter.
 *  Picked once for the whole mission (stored on rc_reconnect_missions, not
 *  per-participant) because "drag a goal" was described as a team action,
 *  not nine separate personal ones. */
interface TeamBoostConfig { maxPicks?: number; poolFactor?: number }
const TEAM_BOOST_DEFAULT_POOL_FACTOR = 0.4
interface TeamBoostPick { ref: string; label: string; keys: string[]; originalTarget: number; pooledTarget: number }

/** Sum of every OTHER joined-and-still-on-the-district member's real plays
 *  of `keys` since the pick was activated — deliberately excluding the
 *  caller, whose own windowed plays districtProgress() already counts via
 *  `total`; adding them again here would double-count the one contributor
 *  every overlay consumer already has covered. A dropped member
 *  (leftDistrict) still keeps whatever they already contributed — nothing
 *  here retroactively removes a play that already happened — but stops
 *  accruing more, same as every other mission mechanic's dropped-teammate
 *  handling. */
async function teamContributionExcluding(
  supabase: SupabaseDB, missionId: string, excludeAgentNo: string, sinceIso: string, keys: string[],
): Promise<number> {
  const { data: joined } = await supabase.from('rc_reconnect_participants')
    .select('agent_no').eq('mission_id', missionId).eq('status', 'joined')
  let total = 0
  for (const p of joined || []) {
    if (p.agent_no === excludeAgentNo) continue
    total += await contributionSince(supabase, p.agent_no, sinceIso, keys)
  }
  return total
}

/** What districts.ts's districtProgress() should add on top of a goal's own
 *  numbers for this agent — same `{ target, bonus }` overlay shape
 *  getBackupOverlay uses (handlers.ts spreads both together): `target` here
 *  is the raised, TEAM-WIDE pooledTarget (not falsy like a pure-bonus
 *  overlay would be — Team Boost genuinely does raise what's needed, per
 *  the site owner), and `bonus` is the rest of the team's live combined
 *  progress toward it, recomputed fresh every call — there is nothing
 *  cached to go stale. */
export async function getTeamBoostOverlay(
  supabase: SupabaseDB, agentNo: string, districtId: string,
): Promise<Record<string, { target: number; bonus: number }>> {
  const pd = await myActivePd(supabase, agentNo, districtId)
  const reconnect = pd?.status === 'active' ? myReconnectGoal(pd) : null
  if (!reconnect?.config?.teamBoost) return {}
  const mission = await findMyCompletedMission(supabase, agentNo, districtId, reconnect.id)
  const picks: TeamBoostPick[] = mission?.team_boost_picks || []
  if (!mission || !picks.length || !mission.team_boost_activated_at) return {}
  const overlay: Record<string, { target: number; bonus: number }> = {}
  for (const pick of picks) {
    overlay[pick.ref] = {
      target: pick.pooledTarget,
      bonus: await teamContributionExcluding(supabase, mission.id, agentNo, mission.team_boost_activated_at, pick.keys),
    }
  }
  return overlay
}

/** Read-only: what this team could pick right now (or, once picked, its
 *  live combined progress) — the client can show the picker only once
 *  there's genuinely something to pick, and everyone on the team (not just
 *  whoever submits) can see the same pooled numbers via this same call. */
export async function getTeamBoostStatus(supabase: SupabaseDB, params: any) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const districtId = String(params.districtId || '')
  const pd = await myActivePd(supabase, agentNo, districtId)
  const reconnect = pd?.status === 'active' ? myReconnectGoal(pd) : null
  const cfg: TeamBoostConfig | undefined = reconnect?.config?.teamBoost
  if (!reconnect || !cfg) return { success: true, available: false }
  const mission = await findMyCompletedMission(supabase, agentNo, districtId, reconnect.id)
  if (!mission) return { success: true, available: false, missionComplete: false }

  const maxPicks = cfg.maxPicks || 3
  const picks: TeamBoostPick[] = mission.team_boost_picks || []
  if (picks.length) {
    const progress = []
    for (const pick of picks) {
      const myOwn = await contributionSince(supabase, agentNo, mission.team_boost_activated_at, pick.keys)
      const others = await teamContributionExcluding(supabase, mission.id, agentNo, mission.team_boost_activated_at, pick.keys)
      progress.push({ ref: pick.ref, label: pick.label, target: pick.pooledTarget, progress: Math.min(myOwn + others, pick.pooledTarget) })
    }
    return { success: true, available: true, missionComplete: true, maxPicks, alreadyPicked: true, picks: progress }
  }

  const goals = (pd!.goals?.trackGoals || []).map((g: any) => ({ ref: g.id, label: g.label, target: g.target }))
  return {
    success: true, available: true, missionComplete: true,
    maxPicks, alreadyPicked: false, goals,
    poolFactor: cfg.poolFactor ?? TEAM_BOOST_DEFAULT_POOL_FACTOR,
    requiredAgents: mission.required_agents,
  }
}

/** Spend the team's one-shot pick — a plain compare-and-set
 *  (`.is('team_boost_activated_at', null)`) keeps two teammates tapping
 *  Apply at once from both writing: only one wins the null→non-null
 *  transition, the loser's update affects zero rows and reports the same
 *  'already_picked' error a genuine repeat attempt would. Any joined
 *  member may submit — this is the team's shared decision, not the
 *  creator's alone. */
export async function pickTeamBoostGoals(supabase: SupabaseDB, params: any) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const districtId = String(params.districtId || '')
  const picks = Array.isArray(params.picks) ? params.picks : []

  const pd = await myActivePd(supabase, agentNo, districtId)
  if (pd?.status !== 'active') return { success: false, error: 'not_eligible' }
  const reconnect = myReconnectGoal(pd)
  const cfg: TeamBoostConfig | undefined = reconnect?.config?.teamBoost
  if (!reconnect || !cfg) return { success: false, error: 'not_available' }
  const mission = await findMyCompletedMission(supabase, agentNo, districtId, reconnect.id)
  if (!mission) return { success: false, error: 'mission_not_complete' }

  const maxPicks = cfg.maxPicks || 3
  const refs = [...new Set(picks.map((p: any) => String(p?.ref || '')))].filter(Boolean)
  if (!refs.length || refs.length > maxPicks) return { success: false, error: 'invalid_pick_count' }

  const trackGoals = pd.goals?.trackGoals || []
  const poolFactor = cfg.poolFactor ?? TEAM_BOOST_DEFAULT_POOL_FACTOR
  const requiredAgents = mission.required_agents || 1
  const resolved: TeamBoostPick[] = []
  for (const ref of refs) {
    const goal = trackGoals.find((g: any) => g.id === ref)
    if (!goal) return { success: false, error: 'invalid_goal' }
    resolved.push({
      ref: goal.id, label: goal.label, keys: goal.keys || [], originalTarget: goal.target,
      pooledTarget: Math.max(goal.target, Math.round(goal.target * requiredAgents * poolFactor)),
    })
  }

  const { data: updated, error } = await supabase.from('rc_reconnect_missions')
    .update({ team_boost_picks: resolved, team_boost_activated_at: new Date().toISOString() })
    .eq('id', mission.id).is('team_boost_activated_at', null).select('id').maybeSingle()
  if (error) return { success: false, error: error.message }
  if (!updated) return { success: false, error: 'already_picked' }
  return { success: true, picks: resolved }
}

/** codename lookup for a set of agent numbers — same "agent numbers never
 *  leave the caller's own request" rule getMyInvites already follows below,
 *  now applied to the mission roster too: another participant's raw
 *  agent_no has no reason to reach the client, only their codename does. */
export async function codenameMap(supabase: SupabaseDB, agentNos: string[]): Promise<Map<string, string>> {
  if (!agentNos.length) return new Map()
  const { data } = await supabase.from('rc_players').select('agent_no, codename').in('agent_no', agentNos)
  return new Map((data || []).map((p: any) => [p.agent_no, p.codename]))
}

const MAX_MESSAGE_LEN = 240

/** A mission's shared thread, oldest first — an invite's optional note and
 *  the ongoing "team chat" once paired up are the same feature (see the
 *  migration's own comment): the note is just message #1. Capped at the
 *  most recent 50 so a long-running mission's thread can't grow unbounded;
 *  nobody's realistically scrolling past that on a phone screen anyway.
 *  Only called for the interactive panel (getReconnectMission,
 *  openReconnectMission, removeReconnectParticipant) — getMissionStatus's
 *  hot polling path has no use for message history, so it skips this. */
async function missionMessages(supabase: SupabaseDB, missionId: string, meAgentNo: string) {
  const { data } = await supabase.from('rc_reconnect_messages')
    .select('agent_no, body, created_at').eq('mission_id', missionId)
    .order('created_at', { ascending: false }).limit(50)
  const rows = (data || []).reverse()
  const names = await codenameMap(supabase, [...new Set(rows.map((r: any) => r.agent_no))])
  return rows.map((r: any) => ({
    codename: names.get(r.agent_no) || r.agent_no,
    isMe: r.agent_no === meAgentNo,
    body: r.body,
    at: r.created_at,
  }))
}

/** The numbers a Quest share and an invite page show, from a refreshed
 *  mission and its participants. openSpots leaves out spots a live invite
 *  is holding (retained stale joined rows still occupy roster slots until
 *  explicitly removed). streamsDone is the streaming goal on its own; a
 *  quest with codes is only complete once those are cracked too. */
export function questNumbers(mission: any, variant: string, participants: any[]) {
  const joined = participants.filter((p:any)=>p.status==='joined')
  const reserved = participants.filter((p:any)=>p.status==='invited' && !inviteExpired(p)).length
  const complete = mission.status === 'complete'
  const checklist = mission.checklistProgress
  const multi = mission.sharedTracksProgress
  const countingType = checklist ? 'checklist' : mission.sharedTrackProgress || multi ? 'pooled' : variant === 'invite' ? 'team' : 'signals'
  const progress = checklist ? joined.filter((p:any)=>p.contribution>=checklist.total).length
    : mission.sharedTrackProgress ? mission.sharedTrackProgress.progress
    : multi ? multi.progress
    : variant === 'invite' ? joined.length : joined.filter((p:any)=>p.streamed_at).length
  const target = mission.sharedTrackProgress?.target || multi?.goal || mission.required_agents
  return {
    countingType, progress, target, complete,
    joined: joined.length,
    openSpots: complete || mission.status !== 'open' ? 0 : Math.max(0, mission.required_agents - joined.length - reserved),
    streamsDone: complete || mission.phase === 'cipher',
  }
}

/** Authenticated share-only projection. Never reused by the public endpoint.
 * Returns selectable IDs without exposing original author/roster identifiers.
 * Internal context is checked again when the player creates a public snapshot. */
export async function getQuestShareSource(supabase: SupabaseDB, params: any) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const districtId = String(params.districtId || '')
  const pd = await myActivePd(supabase, agentNo, districtId)
  if (!pd || !['active','restored'].includes(pd.status)) return {success:false,error:'Quest sharing is unavailable for this district.'}
  const goal = myReconnectGoal(pd)
  if (!goal) return {success:false,error:'This Quest cannot be shared.'}
  let mission = await findMyCompletedMission(supabase,agentNo,districtId,goal.id)
    || await findMyMission(supabase,agentNo,districtId,{goalId:goal.id})
  if (!mission || !['open','complete'].includes(mission.status)) return {success:false,error:'This Quest is no longer available.'}
  const {data: membership} = await supabase.from('rc_reconnect_participants').select('status').eq('mission_id',mission.id).eq('agent_no',agentNo).maybeSingle()
  if (membership?.status !== 'joined') return {success:false,error:'Join the Quest before sharing it.'}
  mission = await refreshMission(supabase,mission,goal.variant as 'connect' | 'invite',goal.config)
  if (!['open','complete'].includes(mission.status)) return {success:false,error:'This Quest has ended.'}
  const participants = await participantsFor(supabase,mission)
  const n = questNumbers(mission, goal.variant, participants)
  const [{data: definition}, {data: place}] = await Promise.all([
    supabase.from('rc_goals').select('label').eq('id',goal.id).maybeSingle(),
    supabase.from('rc_districts').select('name, ward_id').eq('id',districtId).maybeSingle(),
  ])
  const title = mission.sharedTrackProgress?.label || definition?.label || 'ReConnect Quest'
  const quest = publicQuest({title,countingType:n.countingType,
    districtId, districtName: place?.ward_id==='relay-zero' ? 'Home Base' : (place?.name || ''), wardId: place?.ward_id || '',progress:n.progress,target:n.target,complete:n.complete,
    joined:n.joined,capacity:mission.required_agents,availableSeats:n.openSpots,
    streamsDone:n.streamsDone,
    codes:Array.isArray(goal.config?.ciphers)&&goal.config.ciphers.length?{total:goal.config.ciphers.length,solved:n.complete?goal.config.ciphers.length:mission.phase==='cipher'?Number(mission.cipher_index)||0:0}:null,
    capturedAt:new Date().toISOString(),messages:[]})
  if(params.skipMessages===true)return {success:true,quest,messages:[],missionId:mission.id}
  const {data: rows,error} = await supabase.from('rc_reconnect_messages').select('id,agent_no,body,created_at')
    .eq('mission_id',mission.id).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(50)
  if(error) return {success:false,error:'Could not load shareable messages. Please retry.'}
  const authors = [...new Set([agentNo,...(rows||[]).map((m:any)=>m.agent_no),...participants.map((p:any)=>p.agent_no)])]
  const [{data: players,error:playerError},{data: accounts,error:accountError}] = await Promise.all([
    supabase.from('rc_players').select('codename').in('agent_no',authors),
    supabase.from('rc_agents').select('handle,lb_username,statsfm_username,musicat_public_id').in('agent_no',authors),
  ])
  if(playerError || accountError) return {success:false,error:'Could not check message privacy. Please retry.'}
  const protectedWords = [...authors,...(players||[]).map((p:any)=>p.codename),...(accounts||[]).flatMap((a:any)=>Object.values(a)),
    ...(goal.config.ciphers||[]).flatMap((c:any)=>c.answerKeys||[])].filter(Boolean)
  const labels = new Map<string,string>()
  const messages = (rows||[]).reverse().map((m:any)=>{
    if(m.agent_no!==agentNo && !labels.has(m.agent_no)) labels.set(m.agent_no,labels.size===0?'AGENT':`AGENT ${labels.size+1}`)
    return {id:String(m.id),label:m.agent_no===agentNo?'YOU':labels.get(m.agent_no),body:m.body,
      problem:messageProblem(m.body,protectedWords)}
  })
  return {success:true,quest,messages,missionId:mission.id}
}

export async function selectedQuestShareData(supabase: SupabaseDB, params: any) {
  const source:any = await getQuestShareSource(supabase,{...params,skipMessages:params.includeChat!==true})
  if(!source.success) return source
  const ids = params.messageIds
  if(!Array.isArray(ids) || ids.length>5 || ids.some((id:any)=>typeof id!=='string' || !/^\d+$/.test(id)) || new Set(ids).size!==ids.length)
    return {success:false,error:'Choose up to five messages.'}
  if(ids.length && params.includeChat !== true) return {success:false,error:'Enable Include chat moment before selecting messages.'}
  const selected = source.messages.filter((m:any)=>ids.includes(m.id))
  if(selected.length!==ids.length) return {success:false,error:'A selected message is no longer available. Update the selection.'}
  const blocked = selected.find((m:any)=>m.problem)
  if(blocked) return {success:false,error:blocked.problem,messageId:blocked.id}
  // Relabel only selected authors, in conversation order; no source IDs stored.
  const labels = new Map<string,string>()
  const messages = selected.map((m:any)=>{
    if(m.label!=='YOU' && !labels.has(m.label)) labels.set(m.label,labels.size===0?'AGENT':`AGENT ${labels.size+1}`)
    return {label:m.label==='YOU'?'YOU':labels.get(m.label),body:safeText(m.body,150)}
  })
  const error = selectionProblem(messages)
  if(error) return {success:false,error:error.reason,messageId:selected[error.index]?.id}
  return {success:true,data:publicQuest({...source.quest,messages}),missionId:source.missionId}
}

/** Lightweight unread input for the normal game-state poll. Counts only
 * messages written by OTHER teammates, so sending your own reply never
 * creates a false unread badge. */
async function missionMessageCount(supabase: SupabaseDB, missionId: string, meAgentNo: string) {
  const { count } = await supabase.from('rc_reconnect_messages')
    .select('id', { count: 'exact', head: true })
    .eq('mission_id', missionId).neq('agent_no', meAgentNo)
  return count || 0
}

/** Prefers the rows refreshMission already fetched and annotated with
 *  .contribution (see its doc comment) over a second identical select —
 *  only re-queries when there's no mission, or it was never refreshed this
 *  call (already 'complete'/'expired' at entry, so refreshMission returned
 *  before fetching anything). */
export async function participantsFor(supabase: SupabaseDB, mission: any) {
  if (!mission) return []
  if (mission._participants) return mission._participants
  const { data } = await supabase.from('rc_reconnect_participants').select('*').eq('mission_id', mission.id)
  return data || []
}

/** meAgentNo is the CALLER's own agent number, used only to flag their own
 *  row (isMe) and whether they're the creator (isCreator) — never echoed
 *  back for anyone else. invitedBy is dropped from the response outright:
 *  nothing client-side reads it. agentNo IS included per participant again
 *  (it briefly wasn't) because removeReconnectParticipant needs to target
 *  someone specific — same "travels as data, never rendered as text" rule
 *  getInviteCandidates already follows for exactly the same reason. */
async function shape(
  supabase: SupabaseDB, m: any, participants: any[], meAgentNo: string, idleThreshold = IDLE_DAYS,
  ciphers?: { prompt: string; answerKeys: string[] }[] | null,
) {
  const [ids, messageCount] = await Promise.all([
    // Codename + chosen Instagram / X (signed-in only), one query.
    identityMap(supabase, participants.map((p) => p.agent_no)),
    missionMessageCount(supabase, m.id, meAgentNo),
  ])
  return {
    id: m.id,
    districtId: m.district_id,
    goalId: m.goal_id,
    requiredAgents: m.required_agents,
    status: m.status,
    createdAt: m.created_at,
    completedAt: m.completed_at,
    expiresAt: m.expires_at,
    isCreator: m.created_by === meAgentNo,
    // Count of messages from other teammates, included in the lightweight
    // game-state poll so the HUD can signal unread chat without loading the
    // full thread. Own messages are deliberately excluded.
    messageCount,
    // Only present when the frozen goal carries a sharedTrack — see
    // refreshMission. Pooled progress toward one specific track, everyone's
    // own plays (since they personally joined) counted together.
    sharedTrack: m.sharedTrackProgress || null,
    // Only present when the frozen goal carries a checklist instead — see
    // refreshMission. Per-participant progress (how many of `total` tracks
    // THEY'VE individually cleared) rides on each participant's own
    // `streams` field below, same repurposed count refreshMission already
    // stamps as p.contribution for every other 'connect' shape.
    checklist: m.checklistProgress || null,
    // Only present when the frozen goal carries sharedTracks — per-track
    // pooled progress. While hidden, a track nobody has streamed has no
    // label here at all (reconnect-shared-tracks.js's sharedTracksView).
    sharedTracks: m.sharedTracksProgress || null,
    // Only present when the frozen goal carries warOfCards — stage two of a
    // two-stage quest (reconnect-war-stage.js): who has finished a game.
    // Members carry the card key too, so the client matches them to
    // participants without agent numbers (Agent Card).
    warOfCards: m.warOfCardsProgress
      ? { ...m.warOfCardsProgress, members: (m.warOfCardsProgress.members || []).map((w: any) => ({ ...w, ...cardField(ids.get(w.agentNo)) })) }
      : null,
    // Only present for an Era Explorers quest: { perMember, progress, goal }.
    // Each teammate's own count rides on `streams`, their cards on `eraCards`.
    eraCards: m.eraCardsProgress || null,
    phase: m.phase || 'streaming',
    // Only present once the streaming target is hit and the goal actually
    // carries a cipher sequence — see refreshMission's phase transition.
    // Deliberately exposes only the CURRENT cipher's prompt, never the
    // full ciphers array (which carries answerKeys) or anything about
    // ciphers still ahead — same "never leak the answer" rule the solo
    // puzzle variants already follow (reconnect-puzzle.ts).
    cipher: (m.phase === 'cipher' && ciphers?.length) ? {
      index: m.cipher_index,
      total: ciphers.length,
      prompt: ciphers[m.cipher_index]?.prompt || '',
      attemptsLeft: m.cipher_attempts_left,
    } : null,
    participants: participants.map((p) => ({
      agentNo: p.agent_no, // not for display — see doc comment above
      codename: ids.get(p.agent_no)?.codename || p.agent_no, // fallback: retired/missing rc_players row
      ...socialField(ids.get(p.agent_no)),
      ...cardField(ids.get(p.agent_no)),
      isMe: p.agent_no === meAgentNo,
      status: p.status, joinedAt: p.joined_at, streamed: !!p.streamed_at,
      // An invite that ran past INVITE_TTL_MS unanswered. Still 'invited' in
      // the DB (it's kept, not deleted — see refreshMission) but counts for
      // nothing anywhere; the flag exists so the sender can be told what
      // happened instead of watching the name quietly disappear.
      inviteExpired: !!p._expired,
      // Joined, but their attempt on this district lapsed past its deadline
      // (see refreshMission). They contribute nothing and cannot see this
      // mission until they start the district again.
      leftDistrict: !!p._leftDistrict,
      // Why (leftReasonFor) — the client words the note to match.
      leftReason: p._leftDistrict ? (p._leftReason || 'lapsed') : null,
      leftFrom: p._leftDistrict ? (p._leftFrom || null) : null,
      // Joined and still on the district, but has streamed nothing at all for
      // long enough to count as stalled for whoever is looking — the bar
      // tightens on the final day of a restoration, see idleThresholdFor.
      // Shown so a teammate can tell "stalled" apart from "slower than me";
      // only the former is ever grounds for dropping someone.
      idle: typeof p._quietDays === 'number' && p._quietDays >= idleThreshold,
      quietDays: typeof p._quietDays === 'number' ? p._quietDays : 0,
      // Real contribution count, 'invite' variant. Only set once
      // refreshMission has actually computed one this call (see its own doc
      // comment) — null rather than 0 for "not counted this pass" (an
      // 'invited' row, or an 'invite'-variant mission with no streaming
      // requirement at all) so the client can tell "zero streams" apart
      // from "not applicable" instead of guessing from variant alone.
      streams: typeof p.contribution === 'number' ? p.contribution : null,
      // Per-track tick-list for checklist goals only — one boolean per
      // entry in config.checklist.tracks, same order, so a tapped roster
      // row can expand into an actual list instead of just a fraction.
      // Any teammate can see any other teammate's — the aggregate count
      // (streams, above) is already fully visible to the whole team today,
      // this is just the same information broken out per track.
      checklistTracks: Array.isArray(p._checklistTracks) ? p._checklistTracks : null,
      // Era Explorers only: the different Era Cards this teammate completed
      // since joining, earliest first ({ id, name, at }).
      eraCards: Array.isArray(p._eraCards) ? p._eraCards : null,
      // War of Cards stage only: finished a counted game since stage two opened.
      warPlayed: p._warPlayed === true,
      // Only meaningful alongside mission.isCreator — a participant who
      // hasn't contributed anything yet (still invited, or joined but never
      // streamed) can be removed to free their slot; one who's already
      // helped can't be unfairly bumped. Extended to cover someone who DID
      // help and has since gone quiet (idle) or lost the district entirely
      // (leftDistrict): the original rule made a single stream a permanent
      // seat, which left whoever was still playing with no way out at all.
      removable: p.agent_no !== meAgentNo && (
        p.status === 'invited'
        || (p.status === 'joined' && (
          !p.streamed_at
          || (typeof p._quietDays === 'number' && p._quietDays >= idleThreshold)
          || p._leftDistrict
        ))
      ),
      // Anyone can walk away from their own mission. Previously nobody could
      // — remove-self was refused outright and only the creator could remove
      // anyone else, so an agent who ACCEPTED an invite had no lever of any
      // kind and simply waited out the 7-day expiry.
      canLeave: p.agent_no === meAgentNo,
    })),
  }
}

/** shape() plus the mission's message thread — split out from shape()
 *  itself because getMissionStatus's hot polling path calls shape() far
 *  more often than anyone's actually looking at the panel, and has no use
 *  for message history. Every caller that feeds the interactive panel
 *  (getReconnectMission, openReconnectMission, removeReconnectParticipant)
 *  uses this instead. */
async function shapeWithMessages(
  supabase: SupabaseDB, m: any, participants: any[], meAgentNo: string, idleThreshold = IDLE_DAYS,
  ciphers?: { prompt: string; answerKeys: string[] }[] | null,
) {
  const shaped: any = await shape(supabase, m, participants, meAgentNo, idleThreshold, ciphers)
  shaped.messages = await missionMessages(supabase, m.id, meAgentNo)
  return shaped
}

/** Re-derives a mission's real state from source data: expire it if time's
 *  up, and for 'connect' check every joined participant's contribution
 *  since it's their own frozen goal config (config.sharedTrack, when set)
 *  that decides what "qualified" means:
 *   - sharedTrack set: pooled mode — every joined participant's own plays
 *     of that one track, counted from when THEY joined, add together;
 *     qualifies once the pool hits sharedTrack.target. One person could
 *     carry it alone, or it could be split any way — "combined," not "each."
 *   - sharedTrack unset: the original per-person rule — each joined
 *     participant just needs ANY stream of their own frozen track/album
 *     goals since joining.
 *  'invite' has no streaming check either way — acceptance alone qualifies.
 *  Settles (marks 'complete') the moment the required condition is met;
 *  does NOT award anything itself (see module comment).
 *
 *  Also stamps mission._participants with each joined row's own real
 *  contribution count (p.contribution) while it's already computing one for
 *  the qualify check — not persisted to the DB (there's no column for it,
 *  and it's cheap to re-derive), just carried on the in-memory object so
 *  shape()'s caller can show "GunJ — Ready · 22 streams" without a second
 *  round of the same per-agent counting. Callers should prefer
 *  mission._participants over a fresh select when it's present.
 *
 *  Still computes sharedTrackProgress/contribution for an already-'complete'
 *  mission (just skips the expiry check and the settle-to-complete write,
 *  both meaningless once it's done) — findMyCompletedMission's callers
 *  need a populated mission to actually show "Haegeum hit 100 between you,"
 *  not a bare status flag. 'expired'/'cancelled' missions skip everything;
 *  there's nothing live left to compute for those. */
export async function refreshMission(
  supabase: SupabaseDB, mission: any, variant: 'connect' | 'invite',
  config?: {
    requiredAgents?: number
    sharedTrack?: { label: string; keys: string[]; target: number } | null
    checklist?: { tracks: { label: string; keys: string[] }[]; playlistUrl?: string } | null
    sharedTracks?: { target: number; hidden?: boolean; tracks: { label: string; keys: string[]; group?: string }[] } | null
    // Era Explorers: each teammate completes perMember different Era Cards
    // (reconnect-era-cards.ts). Exclusive with the streaming shapes.
    eraCards?: { perMember: number } | null
    ciphers?: { prompt: string; answerKeys: string[] }[] | null
    // Other district ids whose active agents also count as legitimately
    // "on" this goal — see eligiblePoolForGoal's doc comment. Widens the
    // stillOn/_leftDistrict check the same way it widens who can be invited.
    crossDistrictEligible?: string[] | null
  },
) {
  if (mission.status !== 'open' && mission.status !== 'complete') return mission

  if (mission.status === 'open' && new Date(mission.expires_at).getTime() <= Date.now()) {
    await supabase.from('rc_reconnect_missions').update({ status: 'expired' }).eq('id', mission.id).eq('status', 'open')
    mission.status = 'expired'
    return mission
  }

  const { data: rawParticipants } = await supabase.from('rc_reconnect_participants')
    .select('*').eq('mission_id', mission.id)
  // Stale invites are KEPT here, flagged rather than deleted. They already
  // block nothing (isSpokenFor ignores them, getMyInvites hides them,
  // respondReconnectInvite refuses them), so the only thing the row still
  // does is tell the person who SENT it what became of it. Deleting it made
  // the invitee silently vanish from the inviter's roster with no
  // explanation — they'd have to notice someone was missing. The creator
  // clears it with the same Cancel invite button they already had.
  const participants = (rawParticipants || []).map((p: any) => (
    inviteExpired(p) ? { ...p, _expired: true } : p
  ))
  mission._participants = participants
  const joined = participants.filter((p: any) => p.status === 'joined')
  // Who on this roster still holds an active attempt here. A partner whose
  // attempt lapsed keeps their participant row but can contribute nothing,
  // and can't even see this mission (their own panel needs an active
  // attempt) — flagged so the person still playing is told why the team
  // stopped moving instead of watching a silent stall. isSpokenFor uses the
  // same distinction to stop a dropped partner from blocking them.
  const stillOn = await agentsStillOnDistrict(supabase, [mission.district_id, ...(config?.crossDistrictEligible || [])])
  for (const p of joined) p._leftDistrict = !stillOn.has(p.agent_no)
  // Why they stopped counting — it isn't always a lapse. A helper who joined
  // from Home Base and then FINISHED it was told they'd "run out of time"
  // (AGENT298, AGENT294, Nov 2026). Display only: nothing here changes who
  // counts.
  const droppedNos = joined.filter((p: any) => p._leftDistrict).map((p: any) => p.agent_no)
  if (droppedNos.length) {
    const why = await leftDistrictReasons(supabase, mission.district_id, config?.crossDistrictEligible || [], droppedNos)
    for (const p of joined) {
      const r = why.get(p.agent_no)
      if (r) { p._leftReason = r.reason; p._leftFrom = r.from }
    }
  }
  // Days since each teammate last streamed anything — surfaced so whoever is
  // carrying the mission can see WHY it stopped moving. Stored as a count
  // rather than a boolean because how much silence is tolerable depends on
  // how much time the VIEWER has left (see idleThresholdFor), which this
  // function has no way to know.
  const quiet = await quietDaysByAgent(supabase, joined.map((p: any) => p.agent_no))
  for (const p of joined) p._quietDays = quiet.get(p.agent_no) ?? 0

  const checklist = config?.checklist
  let checklistAllDone = false
  if (variant === 'connect' && checklist?.tracks?.length) {
    checklistAllDone = true
    for (const p of joined) {
      const { done, perTrack } = await checklistProgressSince(supabase, p.agent_no, p.joined_at, checklist.tracks)
      p.contribution = done
      p._checklistTracks = perTrack
      if (done < checklist.tracks.length) checklistAllDone = false
      if (done > 0 && !p.streamed_at) {
        await supabase.from('rc_reconnect_participants')
          .update({ streamed_at: new Date().toISOString() })
          .eq('mission_id', mission.id).eq('agent_no', p.agent_no)
        p.streamed_at = new Date().toISOString()
      }
    }
    // Every joined agent must have cleared the whole list — vacuously
    // "true" with zero joined participants would otherwise let an empty
    // roster read as done; the required-headcount check in the qualify
    // block below is what actually guards that, but this keeps the
    // exposed progress object honest on its own too.
    if (!joined.length) checklistAllDone = false
    mission.checklistProgress = { total: checklist.tracks.length }
  }

  // Era Explorers (reconnect-era-cards.ts): per-member DIFFERENT Era Cards
  // completed since joining, read from the completion records only — one
  // query for the whole roster, no stream recount.
  const eraCfg = variant === 'connect' && !checklist?.tracks?.length ? eraCardsConfig(config) : null
  let eraDone = false
  if (eraCfg) {
    const nos = joined.map((p: any) => p.agent_no)
    const since = joined.map((p: any) => p.joined_at).filter(Boolean).sort()[0]
    const { data: litRows } = nos.length && since
      ? await supabase.from('rc_agent_lit_eras').select('agent_no, era_id, lit_at').in('agent_no', nos).gte('lit_at', since)
      : { data: [] as any[] }
    const byAgent = new Map<string, any[]>()
    for (const r of litRows || []) {
      if (!byAgent.has(r.agent_no)) byAgent.set(r.agent_no, [])
      byAgent.get(r.agent_no)!.push(r)
    }
    const members: { cards: any[] }[] = []
    for (const p of joined) {
      const cards = memberEraCards(byAgent.get(p.agent_no) || [], p.joined_at)
      p._eraCards = cards
      p.contribution = Math.min(cards.length, eraCfg.perMember)
      members.push({ cards })
      if (cards.length > 0 && !p.streamed_at) {
        await supabase.from('rc_reconnect_participants')
          .update({ streamed_at: new Date().toISOString() })
          .eq('mission_id', mission.id).eq('agent_no', p.agent_no)
        p.streamed_at = new Date().toISOString()
      }
    }
    const team = eraCardsTeamProgress(members, eraCfg.perMember, mission.required_agents)
    eraDone = team.done
    mission.eraCardsProgress = { perMember: eraCfg.perMember, progress: team.progress, goal: team.goal }
  }

  // Several tracks, pooled per track, names optionally hidden until found
  // (reconnect-shared-tracks.js). Exclusive with sharedTrack and checklist.
  const multi = variant === 'connect' && !checklist?.tracks?.length && !eraCfg ? sharedTracksConfig(config) : null
  let multiDone = false
  if (multi) {
    const solvedTracks = mission.solved_tracks || []
    const { plays, byMember } = await sharedTracksPlays(supabase, participants, multi, solvedTracks)
    for (const p of joined) {
      const own = byMember.get(p.agent_no) || new Map()
      // Each roster row's "N streams": their plays across the list, capped
      // per track — the same number a Quest exit would freeze.
      p.contribution = memberSharedPlays(multi.tracks, own, multi.target)
      if (p.contribution > 0 && !p.streamed_at) {
        await supabase.from('rc_reconnect_participants')
          .update({ streamed_at: new Date().toISOString() })
          .eq('mission_id', mission.id).eq('agent_no', p.agent_no)
        p.streamed_at = new Date().toISOString()
      }
    }
    multiDone = sharedTracksDone(multi, plays, solvedSet(solvedTracks))
    mission._sharedTracksPlays = plays
    mission.sharedTracksProgress = sharedTracksView(multi, plays, { complete: mission.status === 'complete', solvedTracks })
  }

  const sharedTrack = config?.sharedTrack
  let sharedTotal = 0
  if (checklist?.tracks?.length || multi || eraCfg) {
    // Mutually exclusive with sharedTrack — already handled above.
  } else if (variant === 'connect' && sharedTrack?.keys?.length && sharedTrack.target > 0) {
    for (const p of joined) {
      const contributed = await contributionSince(supabase, p.agent_no, p.joined_at, sharedTrack.keys)
      p.contribution = contributed
      sharedTotal += contributed
      if (contributed > 0 && !p.streamed_at) {
        await supabase.from('rc_reconnect_participants')
          .update({ streamed_at: new Date().toISOString() })
          .eq('mission_id', mission.id).eq('agent_no', p.agent_no)
        p.streamed_at = new Date().toISOString()
      }
    }
    // Agents who paid to Skip Quest keep whatever they had already pooled —
    // frozen at their exit (rc_reconnect_participants.contribution_frozen), so
    // the teammates who stayed never lose ground because someone left.
    for (const p of participants) {
      if (p.status === 'left') sharedTotal += Number(p.contribution_frozen) || 0
    }
    mission.sharedTrackProgress = { label: sharedTrack.label, target: sharedTrack.target, progress: Math.min(sharedTotal, sharedTrack.target) }
  } else if (variant === 'connect') {
    for (const p of joined) {
      const pd = await myActivePd(supabase, p.agent_no, mission.district_id)
      if (!pd || pd.status !== 'active') { p.contribution = 0; continue } // dropped the district — not counted until back
      const keys = ownGoalKeys(pd)
      const contributed = await contributionSince(supabase, p.agent_no, p.joined_at, keys)
      p.contribution = contributed
      if (contributed > 0 && !p.streamed_at) {
        await supabase.from('rc_reconnect_participants')
          .update({ streamed_at: new Date().toISOString() })
          .eq('mission_id', mission.id).eq('agent_no', p.agent_no)
        p.streamed_at = new Date().toISOString()
      }
    }
  }

  // War of Cards stage (config.warOfCards, Bangtan Seven Bridge): hitting the
  // pooled target opens stage two instead of completing, and the quest
  // completes once every joined teammate has finished one game since then.
  // See reconnect-war-stage.js for the rules and the quest pass.
  if (variant === 'connect' && hasWarStage(config)) {
    const step0 = warStageStep({
      phase: mission.phase, status: mission.status, joinedCount: joined.length,
      requiredAgents: mission.required_agents, pooled: sharedTotal, target: sharedTrack!.target, playedCount: 0,
    })
    if (step0 === 'unlock') {
      const unlockedAt = new Date().toISOString()
      const { data: moved } = await supabase.from('rc_reconnect_missions')
        .update({ phase: 'cards', cards_unlocked_at: unlockedAt })
        .eq('id', mission.id).eq('status', 'open').eq('phase', 'streaming')
        .select('cards_unlocked_at').maybeSingle()
      if (moved) { mission.phase = 'cards'; mission.cards_unlocked_at = moved.cards_unlocked_at }
    }
    const playedAgents = mission.phase === 'cards' && mission.cards_unlocked_at
      ? await warPlayedAgents(supabase, joined.map((p: any) => p.agent_no), mission.cards_unlocked_at)
      : []
    for (const p of joined) p._warPlayed = playedAgents.includes(p.agent_no)
    mission.warOfCardsProgress = warStageView({
      phase: mission.phase, cardsUnlockedAt: mission.cards_unlocked_at || null,
      joined: joined.map((p: any) => p.agent_no), playedAgents, requiredAgents: mission.required_agents,
    })
    const step = warStageStep({
      phase: mission.phase, status: mission.status, joinedCount: joined.length,
      requiredAgents: mission.required_agents, pooled: sharedTotal, target: sharedTrack!.target,
      playedCount: playedAgents.length,
    })
    if (step === 'complete') {
      const { error } = await supabase.from('rc_reconnect_missions')
        .update({ status: 'complete', completed_at: new Date().toISOString() })
        .eq('id', mission.id).eq('status', 'open').eq('phase', 'cards')
      if (!error) { mission.status = 'complete'; await logQuestTeam(supabase, mission) }
    }
    return mission
  }

  // The cipher phase (see module const CIPHER_ATTEMPTS) only ever exists for
  // 'connect' missions whose goal carries config.ciphers — everything else
  // (including every mission created before this feature) has phase stuck at
  // its 'streaming' default and behaves exactly as before. Once a mission
  // has moved into 'cipher', this block has nothing left to decide — the
  // team either hasn't cracked the current one yet or has, and the latter is
  // handled by submitReconnectMissionCipherAnswer, not here — so it's
  // guarded to run only while still in the streaming phase.
  const ciphers = config?.ciphers
  if (mission.status === 'open' && mission.phase === 'streaming') {
    const qualified = variant === 'invite'
      ? joined.length >= mission.required_agents
      : checklist?.tracks?.length
        ? joined.length >= mission.required_agents && checklistAllDone
        : eraCfg
          ? joined.length >= mission.required_agents && eraDone
        : multi
          ? joined.length >= mission.required_agents && multiDone
        : sharedTrack?.keys?.length
          ? joined.length >= mission.required_agents && sharedTotal >= sharedTrack.target
          : joined.length >= mission.required_agents && joined.every((p: any) => p.streamed_at)

    if (qualified && variant === 'connect' && ciphers?.length) {
      const { error } = await supabase.from('rc_reconnect_missions')
        .update({ phase: 'cipher', cipher_index: 0, cipher_attempts_left: CIPHER_ATTEMPTS })
        .eq('id', mission.id).eq('status', 'open').eq('phase', 'streaming')
      if (!error) { mission.phase = 'cipher'; mission.cipher_index = 0; mission.cipher_attempts_left = CIPHER_ATTEMPTS }
    } else if (qualified) {
      const { error } = await supabase.from('rc_reconnect_missions')
        .update({ status: 'complete', completed_at: new Date().toISOString() })
        .eq('id', mission.id).eq('status', 'open')
      if (!error) { mission.status = 'complete'; await logQuestTeam(supabase, mission) }
    }
  }
  // Completing in this same pass reveals every hidden name.
  if (multi && mission.status === 'complete' && mission._sharedTracksPlays) {
    mission.sharedTracksProgress = sharedTracksView(multi, mission._sharedTracksPlays, { complete: true, solvedTracks: mission.solved_tracks || [] })
  }
  return mission
}

/** A waiver belongs to one district activation only. Keeping this lookup
 * shared avoids refreshing the live Quest twice when the player opens its
 * panel; ordinary polling remains as light as it was before Skip existed. */
export async function currentQuestWaiver(supabase: SupabaseDB, agentNo: string, districtId: string) {
  const { data: attempt } = await supabase.from('rc_player_districts')
    .select('activated_at').eq('agent_no', agentNo).eq('district_id', districtId)
    .in('status', ['active', 'restored']).maybeSingle()
  if (!attempt?.activated_at) return null
  const { data } = await supabase.from('rc_quest_skips')
    .select('id, free_reason, created_at').eq('agent_no', agentNo).eq('district_id', districtId)
    .eq('waives_requirement', true).gte('created_at', attempt.activated_at)
    .order('created_at', { ascending: false }).limit(1).maybeSingle()
  return data || null
}

export async function agentsWithCurrentWaiver(supabase: SupabaseDB, agentNos: string[], districtId: string) {
  if (!agentNos.length) return new Set<string>()
  const { data: attempts } = await supabase.from('rc_player_districts')
    .select('agent_no, activated_at').eq('district_id', districtId).eq('status', 'active')
    .in('agent_no', agentNos)
  const activated = new Map((attempts || []).map((r: any) => [r.agent_no, r.activated_at]))
  if (!activated.size) return new Set<string>()
  const { data: waivers } = await supabase.from('rc_quest_skips')
    .select('agent_no, created_at').eq('district_id', districtId).eq('waives_requirement', true)
    .in('agent_no', [...activated.keys()])
  return new Set((waivers || [])
    .filter((r: any) => r.created_at >= activated.get(r.agent_no))
    .map((r: any) => r.agent_no))
}

/** Called by reconnect-goal.ts's resolveReconnectStatus on every state poll
 *  — the caller's own frozen reconnect goal is already known (never
 *  re-derived live), so this just resolves live mission state against it. */
export async function getMissionStatus(supabase: SupabaseDB, agentNo: string, districtId: string, frozenReconnect: FrozenReconnectGoal) {
  const variant = frozenReconnect.variant as 'connect' | 'invite'
  const sharedTarget = Number(frozenReconnect.config.sharedTrack?.target) || 0
  const checklistTracks = frozenReconnect.config.checklist?.tracks?.length || 0
  const checklistRequired = Number(frozenReconnect.config.requiredAgents) || 0
  const checklistTarget = checklistTracks * checklistRequired
  const multi = sharedTracksConfig(frozenReconnect.config)
  const multiTarget = multi ? multi.target * multi.tracks.length : 0
  const eraCfg = eraCardsConfig(frozenReconnect.config)
  const eraTarget = eraCfg ? eraCfg.perMember * (Number(frozenReconnect.config.requiredAgents) || 0) : 0
  const reconnectTarget = sharedTarget || checklistTarget || multiTarget || eraTarget || 1

  // A paid Skip waives this player's third district criterion for this
  // activation only. It is deliberately NOT a completed mission: no mission
  // rewards, badge or co-op feed event. A later district attempt cannot reuse
  // the waiver because the skip must be newer than that attempt's activation.
  const waiver = await currentQuestWaiver(supabase, agentNo, districtId)
  if (waiver) {
    return {
      variant, done: true, skipped: true, skipReason: waiver.free_reason || 'paid',
      restorationProgress: { progress: reconnectTarget, target: reconnectTarget },
      mission: null,
    }
  }

  let mission = await findMyCompletedMission(supabase, agentNo, districtId, frozenReconnect.id)
    || await findMyMission(supabase, agentNo, districtId, { goalId: frozenReconnect.id })
  if (mission) mission = await refreshMission(supabase, mission, variant, frozenReconnect.config)
  const participants = await participantsFor(supabase, mission)
  const done = mission?.status === 'complete'
  const sharedProgress = Number(mission?.sharedTrackProgress?.progress) || 0
  // Checklist has no single pooled number — "combined plays toward a
  // target" doesn't apply when everyone must clear the SAME fixed list
  // individually. Approximated instead as (tracks cleared, summed and
  // capped per agent) out of (list length × required headcount), so the
  // shared restoration meter still climbs smoothly rather than sitting at
  // 0% until every last agent finishes their very last track.
  const checklistSum = checklistTracks > 0
    ? participants
      .filter((p: any) => p.status === 'joined')
      .reduce((s: number, p: any) => s + Math.min(Number(p.contribution) || 0, checklistTracks), 0)
    : 0
  return {
    variant, done,
    // The district's main restoration meter used to omit ReConnect entirely,
    // so it could announce 100% with pooled streams still outstanding. Keep
    // this small, answer-free summary beside the live mission data so every
    // client surface can measure the same blocker. Non-numeric invite/cipher
    // work is a single 0/1 completion unit.
    restorationProgress: sharedTarget > 0
      ? { progress: done ? sharedTarget : Math.min(sharedProgress, sharedTarget), target: sharedTarget }
      : checklistTarget > 0
        ? { progress: done ? checklistTarget : Math.min(checklistSum, checklistTarget), target: checklistTarget }
        : multiTarget > 0
          ? { progress: done ? multiTarget : Math.min(Number(mission?.sharedTracksProgress?.progress) || 0, multiTarget), target: multiTarget }
          : eraTarget > 0
            ? { progress: done ? eraTarget : Math.min(Number(mission?.eraCardsProgress?.progress) || 0, eraTarget), target: eraTarget }
            : { progress: done ? 1 : 0, target: 1 },
    mission: mission ? await shape(supabase, mission, participants, agentNo, IDLE_DAYS, frozenReconnect.config.ciphers) : null,
  }
}

/** Read-only, richer than getMissionStatus: for the interactive player
 *  panel. No more open-matchmaking preview here — pairing up now always
 *  means one specific person invites another (see getInviteCandidates),
 *  never "whoever taps join first gets paired with a stranger." Per the
 *  site owner: strangers ending up 'joined' together with no invite ever
 *  sent between them read as an unrequested auto-accept, which it
 *  effectively was from either player's point of view. */
/** How long a finished mission stays on a recruit's own screens (getGameState's
 *  reconnectHelping) before it drops off — long enough to see "complete". */
const RECRUIT_COMPLETE_SHOWN_MS = 3 * 86400000

/** The mission a RECRUIT has joined on `districtId`: a crossDistrictEligible
 *  helper (Urmi Terrace's Home Base seat) is a joined participant there
 *  without restoring the district, so they have no rc_player_districts row
 *  for it and every pd-gated path here turned them away. An open mission
 *  wins; otherwise their most recent completed one. The goal row supplies
 *  variant/config, as respondReconnectInvite already does for invitees. */
async function joinedRecruitMission(supabase: SupabaseDB, agentNo: string, districtId: string) {
  let mission = await findMyMission(supabase, agentNo, districtId, { status: 'joined' })
  if (!mission) {
    const { data: done } = await supabase.from('rc_reconnect_missions')
      .select('id').eq('district_id', districtId).eq('status', 'complete')
    const ids = (done || []).map((m: any) => m.id)
    if (ids.length) {
      const { data: rows } = await supabase.from('rc_reconnect_participants')
        .select('mission_id').eq('agent_no', agentNo).eq('status', 'joined').in('mission_id', ids)
      if (rows?.length) {
        const { data: latest } = await supabase.from('rc_reconnect_missions').select('*')
          .in('id', rows.map((r: any) => r.mission_id)).order('completed_at', { ascending: false }).limit(1)
        mission = (latest || [])[0] || null
      }
    }
  }
  if (!mission) return null
  const { data: goal } = await supabase.from('rc_goals').select('id, label, variant, config').eq('id', mission.goal_id).maybeSingle()
  if (goal?.variant !== 'connect' && goal?.variant !== 'invite') return null
  return { mission, goal }
}

/** getReconnectMission for a recruit. Before this they got {available:false}:
 *  their plays counted toward the pooled total while they saw none of it — no
 *  progress, no teammates, no chat. Same payload as a local member's, plus
 *  `recruit` so the panel drops what belongs to the district's own agents
 *  (inviting, removing, Quest Exit, Team Boost). */
async function recruitMissionView(supabase: SupabaseDB, content: any, agentNo: string, districtId: string) {
  const found = await joinedRecruitMission(supabase, agentNo, districtId)
  if (!found) return { success: true, available: false }
  const config = found.goal.config || {}
  const mission = found.mission.status === 'open'
    ? await refreshMission(supabase, found.mission, found.goal.variant, config)
    : found.mission
  const participants = await participantsFor(supabase, mission)
  return {
    success: true, available: true, variant: found.goal.variant, recruit: true,
    config: {
      requiredAgents: config.requiredAgents,
      sharedTrack: config.sharedTrack || null,
      checklist: config.checklist || null,
      sharedTracks: publicSharedTracks(config),
      teamBoost: null,
      seats: seatPanelInfo(config, content),
      openTo: openToInfo(config, content),
      cipherCount: Array.isArray(config.ciphers) ? config.ciphers.length : 0,
      warOfCards: hasWarStage(config),
      eraCards: eraCardsConfig(config),
    },
    idleThreshold: IDLE_DAYS,
    mission: await markSeats(supabase, await shapeWithMessages(supabase, mission, participants || [], agentNo, IDLE_DAYS, config.ciphers), config),
  }
}

/** A recruit leaves the team they joined. Free: Quest Exit is a priced skip
 *  of the leaver's own district quest, which a recruit doesn't have here.
 *  Their pooled plays stay with the team (rc_reconnect_recruit_leave freezes
 *  them), and the recruit seat opens for someone else. A scrobble landing
 *  between the snapshot and the RPC is ordinary, so retry with a fresh one. */
export async function leaveRecruitTeam(supabase: SupabaseDB, content: unknown, params: any) {
  const districtId = String(params.districtId || '')
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  if (!districtId) return { success: false, error: 'district_required' }

  const pd = await myActivePd(supabase, agentNo, districtId)
  if (pd?.status === 'active') return { success: false, error: 'use_quest_exit' }
  const found = await joinedRecruitMission(supabase, agentNo, districtId)
  if (!found || found.mission.status !== 'open') return { success: false, error: 'not_in_mission' }

  let lastError = 'leave_failed'
  for (let attempt = 0; attempt < 3; attempt++) {
    let contribution = 0
    let highWater = 0
    try {
      const { data: latest, error: latestError } = await supabase.from('rc_scrobbles')
        .select('id').order('id', { ascending: false }).limit(1).maybeSingle()
      if (latestError) return { success: false, error: 'contribution_unavailable' }
      highWater = Number(latest?.id) || 0
      const evidence = await questExitContributionEvidence(
        supabase, found.mission, found.goal.variant === 'invite' ? 'invite' : 'connect', found.goal.config || {},
      )
      if (!(agentNo in evidence)) return { success: false, error: 'contribution_unavailable' }
      contribution = Math.max(0, Number(evidence[agentNo]) || 0)
    } catch (_e) {
      return { success: false, error: 'contribution_unavailable' }
    }
    const { data, error } = await supabase.rpc('rc_reconnect_recruit_leave', {
      p_agent: agentNo, p_mission: found.mission.id,
      p_contribution: contribution, p_scrobble_high_water: highWater,
    })
    if (!error && data?.success) return { success: true, contributionKept: Number(data.contributionKept) || 0 }
    lastError = data?.error || error?.message || 'leave_failed'
    if (lastError !== 'contribution_changed') break
  }
  return { success: false, error: lastError }
}

/** Missions this agent is on as a recruit, for getGameState — without it a
 *  recruit had no way back to the team after accepting. Open ones, and
 *  completed or expired ones for RECRUIT_COMPLETE_SHOWN_MS. An expired team
 *  used to vanish the moment it ran out of time, leaving the recruit looking
 *  at a district meter that reads 0% (it isn't theirs) with no word about
 *  what happened (AGENT027, 2026-10). The caller drops the district the
 *  agent is itself restoring: that's a local seat, not this. */
export async function getMyRecruitMissions(supabase: SupabaseDB, content: GameContent, agentNo: string) {
  const { data: rows } = await supabase.from('rc_reconnect_participants')
    .select('mission_id').eq('agent_no', agentNo).eq('status', 'joined')
  const ids = [...new Set((rows || []).map((r: any) => r.mission_id))]
  if (!ids.length) return []
  const { data: missions } = await supabase.from('rc_reconnect_missions')
    .select('id, district_id, goal_id, status, completed_at, expires_at').in('id', ids).in('status', ['open', 'complete', 'expired'])
  const now = Date.now()
  const recent = (m: any) => m.status === 'open'
    || (m.status === 'complete' && m.completed_at && now - Date.parse(m.completed_at) < RECRUIT_COMPLETE_SHOWN_MS)
    || (m.status === 'expired' && m.expires_at && now - Date.parse(m.expires_at) < RECRUIT_COMPLETE_SHOWN_MS)
  // A newer open/complete team on the same district outranks an expired one.
  const settled = new Set((missions || []).filter((m: any) => m.status !== 'expired' && recent(m)).map((m: any) => m.district_id))
  const latestExpired = new Map<string, any>()
  for (const m of missions || []) {
    if (m.status !== 'expired' || !recent(m) || settled.has(m.district_id)) continue
    const prev = latestExpired.get(m.district_id)
    if (!prev || Date.parse(m.expires_at) > Date.parse(prev.expires_at)) latestExpired.set(m.district_id, m)
  }
  const live = (missions || []).filter((m: any) => m.status !== 'expired' ? recent(m) : latestExpired.get(m.district_id) === m)
  if (!live.length) return []
  // A recruit seat only exists on a district the agent is not restoring.
  const { data: local } = await supabase.from('rc_player_districts').select('district_id')
    .eq('agent_no', agentNo).eq('status', 'active').in('district_id', live.map((m: any) => m.district_id))
  const localDistricts = new Set((local || []).map((r: any) => r.district_id))
  return live
    .filter((m: any) => !localDistricts.has(m.district_id))
    .map((m: any) => {
      const district = content.districts.find((d) => d.id === m.district_id)
      const goal = content.goals.find((g) => g.id === m.goal_id)
      return {
        districtId: m.district_id,
        districtName: district?.name || m.district_id,
        wardId: district?.ward_id || null,
        goalId: m.goal_id,
        questLabel: goal?.label || 'ReConnect Quest',
        trackLabel: goal?.config?.sharedTrack?.label || null,
        complete: m.status === 'complete',
        expired: m.status === 'expired',
        expiredAt: m.status === 'expired' ? m.expires_at : null,
      }
    })
}

export async function getReconnectMission(supabase: SupabaseDB, content: any, params: any) {
  const districtId = String(params.districtId || '')
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  if (!districtId) return { success: false, error: 'district_required' }

  const pd = await myActivePd(supabase, agentNo, districtId)
  if (pd?.status !== 'active') return await recruitMissionView(supabase, content, agentNo, districtId)
  const reconnect = myReconnectGoal(pd)
  if (!reconnect) return { success: true, available: false }

  const waiver = await currentQuestWaiver(supabase, agentNo, districtId)
  if (waiver) {
    return {
      success: true, available: true, variant: reconnect.variant,
      // Not the raw frozen config: that carries cipher answers and, for a
      // hidden sharedTracks quest, the very names the team is meant to find.
      config: {
        requiredAgents: reconnect.config.requiredAgents,
        sharedTrack: reconnect.config.sharedTrack || null,
        checklist: reconnect.config.checklist || null,
        sharedTracks: publicSharedTracks(reconnect.config),
        eraCards: eraCardsConfig(reconnect.config),
      },
      done: true, skipped: true,
      skipReason: waiver.free_reason || 'paid', mission: null,
    }
  }

  let mission = await findMyCompletedMission(supabase, agentNo, districtId, reconnect.id)
    || await findMyMission(supabase, agentNo, districtId, { goalId: reconnect.id })
  if (mission) mission = await refreshMission(supabase, mission, reconnect.variant, reconnect.config)

  const participants = await participantsFor(supabase, mission)
  // This is the screen the Drop button actually renders on, so it's where the
  // deadline-aware threshold matters: on the final day, one day of silence is
  // already too much to wait out.
  const idleThreshold = idleThresholdFor(pd, restorationDays(content))

  return {
    success: true, available: true, variant: reconnect.variant,
    config: {
      requiredAgents: reconnect.config.requiredAgents,
      sharedTrack: reconnect.config.sharedTrack || null,
      // Track labels ride along (not just a count) so the panel can list
      // what's left even before a mission exists to compute per-agent
      // progress against.
      checklist: reconnect.config.checklist || null,
      // Slot count and day groups only while hidden — never a label or key.
      sharedTracks: publicSharedTracks(reconnect.config),
      // Era Explorers: { perMember } — cards each teammate needs.
      eraCards: eraCardsConfig(reconnect.config),
      teamBoost: reconnect.config.teamBoost || null,
      // A mixed-district team: how many seats are reserved for recruits, and
      // where those come from, so the panel can say "2 from here + 1 from
      // Home Base" instead of just "3 agents".
      seats: seatPanelInfo(reconnect.config, content),
      // Agents from other districts who MAY join (no reserved seat), and how
      // many team codes follow the streaming — so the quest can say so.
      // Only the count: the codes themselves stay on the server.
      openTo: openToInfo(reconnect.config, content),
      cipherCount: Array.isArray(reconnect.config.ciphers) ? reconnect.config.ciphers.length : 0,
      warOfCards: hasWarStage(reconnect.config),
    },
    idleThreshold,
    mission: mission ? await markSeats(supabase, await shapeWithMessages(supabase, mission, participants || [], agentNo, idleThreshold, reconnect.config.ciphers), reconnect.config) : null,
  }
}

/** Strips retired agents out of an eligibility list. Retiring only gates
 *  login (see auth.ts's retireAccount doc comment) — it deliberately leaves
 *  rc_player_districts untouched, so a retired agent's "active on this
 *  district" row lingers exactly as if they were still playing. Every
 *  eligible-agent list here was built from that same table with no such
 *  filter, so a retired agent could still surface as an inviteable
 *  candidate and even get invited (confirmed live: AGENT081 retired
 *  2026-08-20, then got invited into a Hopesize Station mission on
 *  2026-09-08 — an invite nobody could ever accept, since a retired
 *  agent's session/login is blocked). */
export async function excludeRetired(supabase: SupabaseDB, agentNos: string[]): Promise<string[]> {
  if (!agentNos.length) return agentNos
  const { data } = await supabase.from('rc_agents')
    .select('agent_no').in('agent_no', agentNos).not('retired_at', 'is', null)
  const retired = new Set((data || []).map((r: any) => r.agent_no as string))
  return retired.size ? agentNos.filter((a) => !retired.has(a)) : agentNos
}

/** A wildcard entry for a goal's `crossDistrictEligible` list meaning
 *  literally any active agent anywhere qualifies as a recruitable helper,
 *  not just a named set of other districts. Home Base's own reconnect goal
 *  (connect-2-agents) uses this: a brand-new agent's very first team-up
 *  step is exactly where they have the fewest teammates of their own to
 *  draw from, so widening it to the whole active population (rather than
 *  just Home Base's own — already large but not "anyone" — pool) is what
 *  actually makes it easy, not just less-hard. */
const ANY_DISTRICT = '*'

/** Who can be invited/counted toward this goal — normally just whoever is
 *  actively restoring the SAME district with THIS goal frozen into their
 *  own rc_player_districts row. `crossDistrictEligible` (optional, on the
 *  goal's own config — see districts.ts's freezeGoals) widens that: any
 *  agent active on one of those OTHER listed districts also counts (or,
 *  with the ANY_DISTRICT wildcard, any active agent at all), regardless of
 *  what THEIR own frozen reconnect goal is, since they're being recruited
 *  as a helper, not working their own copy of this one. A district that's
 *  nearly everyone's starting point (Home Base) is the obvious named
 *  candidate for this — reported live: a Hopesize Station mission stuck
 *  at 2/3 with its one non-retired, not-yet-done candidate pool on that
 *  district exhausted, while its two remaining members' own restoration
 *  deadlines kept ticking with no real prospect of a third Hopesize agent
 *  showing up in time. `stillOn` is returned alongside `eligible` since
 *  both callers (getInviteCandidates, countWaitingAgents) need the exact
 *  same active-agent set for isSpokenFor's dropped-partner check, and it
 *  must count a cross-district helper as "still on" too. */
export async function eligiblePoolForGoal(
  supabase: SupabaseDB, districtId: string, goalId: string,
  crossDistrictEligible: string[] | null | undefined, excludeAgentNo?: string,
): Promise<{ eligible: string[]; stillOn: Set<string> }> {
  // '*' means literally anyone, anywhere active — see ANY_DISTRICT's own
  // doc comment. A named district list still narrows the query with .in();
  // '*' has to skip that filter outright rather than list every district,
  // since new ones get added over time and a hardcoded list would go stale.
  let query = supabase.from('rc_player_districts').select('agent_no, district_id, goals').eq('status', 'active')
  if (!crossDistrictEligible?.includes(ANY_DISTRICT)) {
    query = query.in('district_id', [districtId, ...(crossDistrictEligible || [])])
  }
  const { data: activeRows } = await query
  const stillOn = new Set<string>((activeRows || []).map((r: any) => r.agent_no as string))
  const pool = new Set<string>()
  for (const r of activeRows || []) {
    if (excludeAgentNo && r.agent_no === excludeAgentNo) continue
    const sameDistrictSameGoal = r.district_id === districtId && r.goals?.reconnect?.id === goalId
    const recruitedHelper = r.district_id !== districtId
    if (sameDistrictSameGoal || recruitedHelper) pool.add(r.agent_no as string)
  }
  return { eligible: await excludeRetired(supabase, [...pool]), stillOn }
}

/** For a goal with crossDistrictSeats (see reconnect-seats.ts): which of these
 *  agents would sit in a helper seat. A helper is anyone NOT actively
 *  restoring the mission's own district — a recruit from one of the goal's
 *  crossDistrictEligible districts. */
export async function helperFlags(supabase: SupabaseDB, districtId: string, agentNos: string[]): Promise<Map<string, boolean>> {
  const unique = [...new Set(agentNos)]
  if (!unique.length) return new Map()
  const { data } = await supabase.from('rc_player_districts')
    .select('agent_no').eq('district_id', districtId).eq('status', 'active').in('agent_no', unique)
  const local = new Set<string>((data || []).map((r: any) => r.agent_no as string))
  return new Map(unique.map((a) => [a, !local.has(a)]))
}

/** A mixed-district team (crossDistrictSeats): tag each participant with the
 *  seat they fill — helper (a recruit from outside, e.g. Home Base) or local
 *  — so the lobby can label the seats and say who is still needed. The same
 *  lookup getInviteCandidates uses. No-op for an ordinary team. */
async function markSeats(supabase: SupabaseDB, shaped: any, config: Record<string, any>) {
  if (!shaped || !seatRule(config)) return shaped
  const flags = await helperFlags(supabase, shaped.districtId, shaped.participants.map((p: any) => p.agentNo))
  for (const p of shaped.participants) p.helper = !!flags.get(p.agentNo)
  return shaped
}

/** What the quest panel needs to describe a mixed-district team, or null for an
 *  ordinary one. The starter district is called "Home Base" everywhere players
 *  see it (js/ward-tiles.js's districtDisplayName), whatever its row is named. */
function seatPanelInfo(config: Record<string, any>, content: any) {
  const rule = seatRule(config)
  if (!rule) return null
  const names = (config.crossDistrictEligible || []).map((id: string) => {
    const d = (content?.districts || []).find((x: any) => x.id === id)
    return d?.is_tutorial ? 'Home Base' : (d?.name || id)
  })
  return { local: rule.localSeats, helper: rule.helperSeats, helperFrom: names.join(' or ') || 'another district' }
}

/** Who else may join an ordinary team (crossDistrictEligible without
 *  reserved seats): "any district", or the district names ("Home Base" for
 *  the starter district). Null when only this district's agents can join,
 *  or when seats are reserved (seatPanelInfo says it instead). */
function openToInfo(config: Record<string, any>, content: any): string | null {
  if (seatRule(config)) return null
  const eligible: string[] = config.crossDistrictEligible || []
  if (!eligible.length) return null
  if (eligible.includes('*')) return 'any district'
  return eligible.map((id) => {
    const d = (content?.districts || []).find((x: any) => x.id === id)
    return d?.is_tutorial ? 'Home Base' : (d?.name || id)
  }).join(' or ')
}

/** Helper/local seats already taken by JOINED members of a mission. Pending
 *  invites hold no seat — several can be out at once, exactly as for plain
 *  capacity — and the accept path re-checks, so two invitees can't both land
 *  in the same last seat. */
async function joinedSeatCounts(supabase: SupabaseDB, missionId: string, districtId: string): Promise<SeatCounts> {
  const { data: rows } = await supabase.from('rc_reconnect_participants')
    .select('agent_no').eq('mission_id', missionId).eq('status', 'joined')
  const joined = (rows || []).map((r: any) => r.agent_no as string)
  const flags = await helperFlags(supabase, districtId, joined)
  return countSeats(joined.map((a) => !!flags.get(a)))
}

/** Every open-mission participant row for this reconnect goal, grouped by
 *  mission id — the shared data both getInviteCandidates and
 *  inviteReconnectMission need to tell "genuinely paired up already" apart
 *  from "opened their own still-empty mission" (see isSpokenFor). */
export async function openMissionRosters(supabase: SupabaseDB, districtId: string, goalId: string) {
  const { data: openMissions } = await supabase.from('rc_reconnect_missions')
    .select('id').eq('district_id', districtId).eq('goal_id', goalId).eq('status', 'open')
  const missionIds = (openMissions || []).map((m: any) => m.id)
  const byMission = new Map<string, any[]>()
  if (!missionIds.length) return byMission
  const { data: rows } = await supabase.from('rc_reconnect_participants')
    .select('mission_id, agent_no, status, joined_at').in('mission_id', missionIds)
  for (const r of rows || []) {
    if (!byMission.has(r.mission_id)) byMission.set(r.mission_id, [])
    byMission.get(r.mission_id)!.push(r)
  }
  return byMission
}

/** The bulk counterpart to findMyCompletedMission: everyone who has ALREADY
 *  finished this reconnect goal. Inviting one of them is a dead end — their
 *  own panel resolves findMyCompletedMission first (see its doc comment:
 *  "complete always wins once it exists"), so it renders "Done — you teamed
 *  up…" and never draws the Accept button at all. The invite still lands in
 *  their notification list (getMyInvites doesn't consult completed missions),
 *  giving them a badge they cannot act on, while the inviter waits on an
 *  acceptance that can never come and isSpokenFor marks the invitee
 *  unavailable to everyone else. Same class of trap as the 52 provably-dead
 *  missions swept in commit d12638b. */
export async function agentsDoneWithGoal(supabase: SupabaseDB, districtId: string, _goalId: string): Promise<Set<string>> {
  // District-wide since Dec 2026: one quest per district, done once, under
  // whichever version of its goal the agent played.
  const { data: completeMissions } = await supabase.from('rc_reconnect_missions')
    .select('id').eq('district_id', districtId).eq('status', 'complete')
  const missionIds = (completeMissions || []).map((m: any) => m.id)
  if (!missionIds.length) return new Set()
  const { data: rows } = await supabase.from('rc_reconnect_participants')
    .select('agent_no').eq('status', 'joined').in('mission_id', missionIds)
  return new Set((rows || []).map((r: any) => r.agent_no as string))
}

/** Everyone on this goal who is genuinely free to be invited right now, with
 *  how long they've been sitting there. Shared by getInviteCandidates (the
 *  pickable list) and countWaitingAgents (the "N agents are waiting" nudge)
 *  so the two can never disagree about who counts as waiting.
 *
 *  An agent can hold more than one stray open mission here (see
 *  foldAwayDanglingMissions' own comment on why those linger), so waitingSince
 *  is the EARLIEST joined_at across all of them — how long they've actually
 *  been waiting for a partner, not how recently they re-opened. */
export function freeAgentsWithWait(rosters: Map<string, any[]>, eligible: string[], done: Set<string>, stillOnDistrict: Set<string>) {
  const out: { agentNo: string; waitingSince: string | null }[] = []
  for (const agentNo of eligible) {
    if (done.has(agentNo)) continue
    if (isSpokenFor(rosters, agentNo, stillOnDistrict)) continue
    let since: string | null = null
    for (const participants of rosters.values()) {
      const mine = participants.find((p) => p.agent_no === agentNo)
      if (!mine?.joined_at) continue
      if (!since || mine.joined_at < since) since = mine.joined_at
    }
    out.push({ agentNo, waitingSince: since })
  }
  return out
}

/** "N other agents are waiting for a partner here" — the same free-agent set
 *  getInviteCandidates offers, counted for an agent who may not have opened a
 *  mission of their own yet. That's the whole point: the pickable list used to
 *  be reachable only AFTER opening a mission, so nobody standing at the
 *  "Open a mission" button could tell whether anyone was actually there to
 *  team up with. Returns 0 rather than erroring for anyone not eligible. */
export async function countWaitingAgents(supabase: SupabaseDB, agentNo: string, pd: any): Promise<number> {
  if (pd?.status !== 'active') return 0
  const reconnect = myReconnectGoal(pd)
  if (!reconnect) return 0
  const { eligible, stillOn } = await eligiblePoolForGoal(
    supabase, pd.district_id, reconnect.id, reconnect.config?.crossDistrictEligible, agentNo,
  )
  if (!eligible.length) return 0
  const rosters = await openMissionRosters(supabase, pd.district_id, reconnect.id)
  const done = await agentsDoneWithGoal(supabase, pd.district_id, reconnect.id)
  return freeAgentsWithWait(rosters, eligible, done, stillOn).length
}

/** True only when genuinely unavailable for a NEW invite on this goal:
 *  pending someone else's invite, or already paired with someone in an
 *  open mission. Being the sole, still-empty opener of your OWN mission
 *  does NOT count — accepting an invite elsewhere quietly folds that
 *  mission away (see respondReconnectInvite's cleanup).
 *
 *  Without this distinction every agent who took the obvious first step —
 *  "Open a mission" is the only button shown before you've teamed up —
 *  became invisible to every OTHER agent who'd done the same, since each
 *  one's own solo mission counted as "already in a mission." After the
 *  matchmaking-removal reset knocked ~140 formerly-2-person missions down
 *  to one participant each, that was most of the active population:
 *  dozens of agents each sitting in their own dead-end mission, mutually
 *  invisible, with nothing in the UI explaining why. */
export function isSpokenFor(rosters: Map<string, any[]>, agentNo: string, stillOnDistrict?: Set<string>): boolean {
  for (const participants of rosters.values()) {
    const mine = participants.find((p) => p.agent_no === agentNo)
    if (!mine) continue
    // A stale invite no longer holds anyone: see INVITE_TTL_MS. Without this
    // an unanswered invite kept its recipient off everyone else's list for
    // the mission's whole 7 days. `continue`, never `return false` — this
    // agent may still be genuinely paired in a DIFFERENT mission further
    // down the loop, and a dead invite here must not mask that.
    if (mine.status === 'invited') {
      if (inviteExpired(mine)) continue
      return true
    }
    // Only a partner who can still actually play this district counts as
    // pairing you up. An agent whose attempt ran past its 7-day deadline has
    // their rc_player_districts row DELETED (handlers.ts) but keeps their
    // participant row here — so without this check they'd go on holding
    // their partner hostage from every other pairing while contributing
    // nothing (refreshMission already zeroes a dropped agent's contribution)
    // and being unable to see the mission themselves, since their own panel
    // needs an active attempt to render at all. The mission is not deleted:
    // if they re-activate the district they simply start counting again.
    if (mine.status === 'joined' && participants.some((p) =>
      p.agent_no !== agentNo && p.status === 'joined' && (!stillOnDistrict || stillOnDistrict.has(p.agent_no))
    )) return true
  }
  return false
}

/** Everyone still holding an ACTIVE attempt on this district (or any of a
 *  goal's crossDistrictEligible districts — see eligiblePoolForGoal's doc
 *  comment) — the set isSpokenFor uses to tell a real partner from one who
 *  has dropped out. A recruited helper from a different district is
 *  exactly as "still on" as a native one; they just hold their active
 *  attempt somewhere else. */
/** For roster members no longer on an allowed district: what happened.
 *  'restored_here' — they finished this district; 'finished' — they joined
 *  from another allowed district (e.g. Home Base) and finished that one;
 *  'no_district' — an any-district team and they aren't restoring anything;
 *  'lapsed' — their attempt ended without restoring (deadline / reset). */
export function leftReasonFor(
  missionDistrictId: string, crossDistrictEligible: string[], restoredRows: { district_id: string }[],
): { reason: 'restored_here' | 'finished' | 'no_district' | 'lapsed'; from: string | null } {
  if (restoredRows.some((r) => r.district_id === missionDistrictId)) return { reason: 'restored_here', from: missionDistrictId }
  if (crossDistrictEligible.includes(ANY_DISTRICT)) return { reason: 'no_district', from: null }
  const cross = restoredRows.find((r) => crossDistrictEligible.includes(r.district_id))
  if (cross) return { reason: 'finished', from: cross.district_id }
  return { reason: 'lapsed', from: null }
}

async function leftDistrictReasons(
  supabase: SupabaseDB, missionDistrictId: string, crossDistrictEligible: string[], agentNos: string[],
): Promise<Map<string, { reason: string; from: string | null }>> {
  const ids = [missionDistrictId, ...crossDistrictEligible.filter((d) => d !== ANY_DISTRICT)]
  const { data } = await supabase.from('rc_player_districts').select('agent_no, district_id')
    .eq('status', 'restored').in('agent_no', agentNos).in('district_id', ids)
  const out = new Map<string, { reason: string; from: string | null }>()
  for (const a of agentNos) {
    out.set(a, leftReasonFor(missionDistrictId, crossDistrictEligible, (data || []).filter((r: any) => r.agent_no === a)))
  }
  return out
}

export async function agentsStillOnDistrict(supabase: SupabaseDB, districtId: string | string[]): Promise<Set<string>> {
  const ids = Array.isArray(districtId) ? districtId : [districtId]
  let query = supabase.from('rc_player_districts').select('agent_no').eq('status', 'active')
  if (!ids.includes(ANY_DISTRICT)) query = query.in('district_id', ids)
  const { data } = await query
  return new Set((data || []).map((r: any) => r.agent_no as string))
}

/** Of the agents given, which have logged NO streams at all in the last
 *  IDLE_DAYS days. One query for the whole roster rather than per-agent —
 *  refreshMission already runs on every poll and does enough round trips.
 *  Uses raw_streams (any listening at all), not counted-toward-this-goal:
 *  the question being answered is "has this person gone quiet", and someone
 *  streaming daily but on the wrong tracks is present and reachable, not
 *  stuck — that is a conversation for the team chat, not grounds for a kick. */
async function quietDaysByAgent(supabase: SupabaseDB, agentNos: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (!agentNos.length) return out
  const today = todayKst()
  const lookback = IDLE_DAYS + 1
  for (const a of agentNos) out.set(a, lookback) // nothing found in the window = at least this quiet
  const { data } = await supabase.from('rc_daily_activity')
    .select('agent_no, raw_streams, kst_date')
    .in('agent_no', agentNos).gte('kst_date', addDaysStr(today, -lookback))
  const lastActive = new Map<string, string>()
  for (const r of data || []) {
    if ((r.raw_streams || 0) <= 0) continue
    const prev = lastActive.get(r.agent_no)
    if (!prev || r.kst_date > prev) lastActive.set(r.agent_no, r.kst_date)
  }
  for (const [a, date] of lastActive) {
    let days = 0
    while (days < lookback && addDaysStr(today, -days) > date) days++
    out.set(a, days)
  }
  return out
}

/** Who the caller can actually invite — since agent numbers are never
 *  shown to players anymore (see shape()'s codename resolution), "invite
 *  by agent number" was a dead end: nothing in the game ever tells you
 *  anyone else's number. This is the fix — everyone else actively
 *  restoring the same district with the same frozen reconnect goal, who
 *  isn't genuinely spoken for elsewhere, so the player picks a codename
 *  instead of typing a number they can't know. agentNo still rides along
 *  per candidate (the invite call needs it) but is never meant to be
 *  displayed — same as shape()'s participants. */
/** Who has opened the app and streamed recently, for the invite list (see
 *  reconnect-active.js). Fails open: if this read breaks, nobody is hidden,
 *  because an empty list would block teams outright. */
export async function inviteActivity(supabase: SupabaseDB, agentNos: string[]) {
  const today = todayKst()
  const { data: players, error: seenError } = await supabase.from('rc_players')
    .select('agent_no, last_seen_at').in('agent_no', agentNos)
  const { data: days, error: streamError } = await supabase.from('rc_daily_activity')
    .select('agent_no, kst_date').in('agent_no', agentNos).gt('raw_streams', 0)
    .gte('kst_date', addDaysStr(today, -INVITE_ACTIVE_DAYS))
  if (seenError || streamError) return null
  const lastStreamDay = new Map<string, string>()
  for (const r of days || []) {
    const prev = lastStreamDay.get(r.agent_no)
    if (!prev || r.kst_date > prev) lastStreamDay.set(r.agent_no, r.kst_date)
  }
  const out = new Map<string, { active: boolean; streamedDaysAgo: number | null }>()
  const nowMs = Date.now()
  for (const p of players || []) {
    const day = lastStreamDay.get(p.agent_no) || null
    out.set(p.agent_no, {
      active: isActiveForInvite({ lastSeenAt: p.last_seen_at, lastStreamDay: day }, nowMs, today),
      streamedDaysAgo: day ? streamedDaysAgo(day, today) : null,
    })
  }
  return out
}

/** Of these agents, who holds a joined seat on a COMPLETED team for this
 *  district, under any of its ReConnect goals. Each district has one quest
 *  and it is done once: every invite and join path checks this. */
export async function finishedDistrictQuest(supabase: SupabaseDB, districtId: string, agentNos: string[]): Promise<Set<string>> {
  if (!agentNos.length) return new Set()
  const { data: complete } = await supabase.from('rc_reconnect_missions').select('id')
    .eq('district_id', districtId).eq('status', 'complete')
  const ids = (complete || []).map((m: any) => m.id)
  if (!ids.length) return new Set()
  const { data: rows } = await supabase.from('rc_reconnect_participants').select('agent_no')
    .in('mission_id', ids).eq('status', 'joined').in('agent_no', agentNos)
  return new Set((rows || []).map((r: any) => r.agent_no as string))
}

/** An agent between districts who could start this one and join the team:
 *  no active attempt, not on leave, ward open, not restored here, and the
 *  same quest version the team is on. */
export async function canStartForTeam(supabase: SupabaseDB, content: any, agentNo: string, districtId: string, goalId: string) {
  const district = content?.districts?.find((d: any) => d.id === districtId)
  if (!district || district.is_centerpiece) return false
  const [{ data: rows }, { data: player }, leave] = await Promise.all([
    supabase.from('rc_player_districts').select('district_id, status').eq('agent_no', agentNo),
    supabase.from('rc_players').select('mode').eq('agent_no', agentNo).maybeSingle(),
    activeLeave(supabase, agentNo),
  ])
  return startFitsTeam(content, districtId, goalId, rows || [], player, !!leave)
}

/** canStartForTeam's rule on rows already read: the invite path and the
 *  bell (getMyInvites) decide "could start this district and join" the
 *  same way. */
function startFitsTeam(content: any, districtId: string, goalId: string, rows: any[], player: any, onLeave: boolean) {
  const district = content?.districts?.find((d: any) => d.id === districtId)
  if (!district || district.is_centerpiece) return false
  if (!player || onLeave) return false
  if (rows.some((r: any) => r.status === 'active')) return false
  const restored = new Set<string>(rows.filter((r: any) => r.status === 'restored').map((r: any) => r.district_id))
  if (restored.has(districtId) || !openWards(content, restored).has(district.ward_id)) return false
  return (freezeGoals(content, player.mode, district)?.reconnect?.id || null) === goalId
}

/** True when `fromAgent` has a live invite out to `toAgent` for this quest:
 *  toAgent sits 'invited' on a team fromAgent is joined to. */
export async function liveInviteBetween(supabase: SupabaseDB, districtId: string, goalId: string, fromAgent: string, toAgent: string) {
  const rosters = await openMissionRosters(supabase, districtId, goalId)
  for (const rows of rosters.values()) {
    const to = rows.find((r: any) => r.agent_no === toAgent && r.status === 'invited' && !inviteExpired(r))
    if (to && rows.some((r: any) => r.agent_no === fromAgent && r.status === 'joined')) return true
  }
  return false
}

export async function localInviteCandidates(supabase: SupabaseDB, content: GameContent, params: any) {
  const districtId = String(params.districtId || '')
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  if (!districtId) return { success: false, error: 'district_required' }

  const pd = await myActivePd(supabase, agentNo, districtId)
  // getInviteCandidates reuses what this already read (no second query).
  const ctx = params.__ctx && typeof params.__ctx === 'object' ? params.__ctx : null
  if (ctx) ctx.pd = pd
  if (pd?.status !== 'active') return { success: true, candidates: [], emptyReason: 'district_not_active', alertActive: false }
  const reconnect = myReconnectGoal(pd)
  if (!reconnect) return { success: true, candidates: [], emptyReason: 'no_team_goal', alertActive: false }
  if (await currentQuestWaiver(supabase, agentNo, districtId)) {
    return { success: true, candidates: [], emptyReason: 'requirement_skipped', alertActive: false }
  }
  const { data: alertRow } = await supabase.from('rc_reconnect_match_alerts')
    .select('active').eq('agent_no', agentNo).eq('district_id', districtId).eq('goal_id', reconnect.id).maybeSingle()
  const alertActive = !!alertRow?.active
  // Counts only, for the drawer's "Why?": never names.
  const reasons: Record<string, number> = {}

  // Nearly every agent's very first district — auto-activated at join (see
  // handlers.ts's joinGame) — so almost the whole population passes through
  // it before reaching anywhere else. When this district's own pool is dry,
  // that's the honest reason more people are ON THE WAY: not a data problem,
  // just upstream of here. Skipped when the district being asked about IS
  // that one — "wait for Home Base to restore Home Base" says nothing.
  const homeBase = content.districts.find((d) => d.is_tutorial)
  let stillOnHomeBase = 0
  if (homeBase && homeBase.id !== districtId) {
    const { count } = await supabase.from('rc_player_districts')
      .select('agent_no', { count: 'exact', head: true }).eq('district_id', homeBase.id).eq('status', 'active')
    stillOnHomeBase = count || 0
  }

  const { eligible, stillOn } = await eligiblePoolForGoal(
    supabase, districtId, reconnect.id, reconnect.config?.crossDistrictEligible, agentNo,
  )
  if (!eligible.length) return {
    success: true, candidates: [], stillOnHomeBase, alertActive, reasons,
    emptyReason: stillOnHomeBase ? 'agents_still_on_home_base' : 'no_matching_agents',
  }

  const rosters = await openMissionRosters(supabase, districtId, reconnect.id)
  if (ctx) ctx.rosters = rosters
  const done = await agentsDoneWithGoal(supabase, districtId, reconnect.id)
  let free = freeAgentsWithWait(rosters, eligible, done, stillOn)
  reasons.onTeam = Math.max(0, eligible.filter((a: string) => !done.has(a)).length - free.length)
  const waived = await agentsWithCurrentWaiver(supabase, free.map((f) => f.agentNo), districtId)
  free = free.filter((f) => !waived.has(f.agentNo))
  if (!free.length) return {
    success: true, candidates: [], stillOnHomeBase, alertActive, reasons,
    emptyReason: eligible.every((candidate: string) => done.has(candidate)) ? 'everyone_completed' : 'everyone_busy',
  }

  // Only agents who have both opened the app and streamed lately. The count
  // of who was left out goes back so the panel can say why the list is short.
  const activity = await inviteActivity(supabase, free.map((f) => f.agentNo))
  const beforeActive = free.length
  if (activity) free = free.filter((f) => activity.get(f.agentNo)?.active)
  const hiddenInactive = beforeActive - free.length
  reasons.inactive = hiddenInactive
  if (!free.length) return { success: true, candidates: [], stillOnHomeBase, alertActive, reasons, hiddenInactive, emptyReason: 'nobody_active' }

  // A mixed-district team (crossDistrictSeats): only offer people who fit a
  // seat that is still open. Before the caller has opened a mission they are
  // its first local member, so the team they are about to build already has
  // one local seat taken.
  const rule = seatRule(reconnect.config)
  let helperOf = new Map<string, boolean>()
  if (rule) {
    helperOf = await helperFlags(supabase, districtId, free.map((f) => f.agentNo))
    const myMission = await findMyMission(supabase, agentNo, districtId, { goalId: reconnect.id })
    const counts = myMission ? await joinedSeatCounts(supabase, myMission.id, districtId) : { helpers: 0, locals: 1 }
    free = free.filter((f) => hasSeatFor(rule, counts, !!helperOf.get(f.agentNo)))
    if (!free.length) return {
      success: true, candidates: [], stillOnHomeBase, alertActive, reasons,
      hiddenInactive,
      emptyReason: hasSeatFor(rule, counts, true) ? 'no_free_helper' : 'no_free_local',
    }
  }

  const ids = await identityMap(supabase, free.map((f) => f.agentNo))
  // Who's actually online right now (same last_seen_at cutoff "N agents
  // active now" uses, see feed.ts's ONLINE_WINDOW_MS) — an invite to someone
  // already in the app has a real shot at getting answered in the next few
  // minutes; one to someone who hasn't opened it in days sits exactly as
  // pending as it would have anyway. Worth surfacing so the inviter can play
  // the odds instead of guessing from a name alone.
  const since = new Date(Date.now() - ONLINE_WINDOW_MS).toISOString()
  const { data: onlineRows } = await supabase.from('rc_players')
    .select('agent_no').in('agent_no', free.map((f) => f.agentNo))
    .eq('appear_offline', false).gte('last_seen_at', since)
  const online = new Set<string>((onlineRows || []).map((r: any) => r.agent_no as string))

  // Online first — that's the whole point — then whoever streamed most
  // recently, then longest-waiting: this is a queue of real people to help,
  // not a menu to pick from.
  const candidates = rankInviteCandidates(free
    .map((f) => ({
      agentNo: f.agentNo, codename: ids.get(f.agentNo)?.codename || f.agentNo, ...socialField(ids.get(f.agentNo)), ...cardField(ids.get(f.agentNo)),
      waitingSince: f.waitingSince, online: online.has(f.agentNo),
      // Null only when the activity read failed above and nobody was filtered.
      streamedDaysAgo: activity?.get(f.agentNo)?.streamedDaysAgo ?? null,
      // Only meaningful for a mixed-district team: this one would fill the helper seat.
      ...(rule ? { helper: !!helperOf.get(f.agentNo) } : {}),
    })))
  return { success: true, candidates, stillOnHomeBase, alertActive, reasons, hiddenInactive, emptyReason: null }
}

/** Who the caller can invite: agents restoring this district (and a
 *  quest's recruiting districts), then agents between districts who could
 *  start it and join. Each candidate says whether they already invited the
 *  caller, so the drawer offers Accept instead of crossing invites. */
export async function getInviteCandidates(supabase: SupabaseDB, content: GameContent, params: any) {
  // A fresh context object: never one that arrived with the request.
  const ctx: { pd?: any; rosters?: Map<string, any[]> } = {}
  const base: any = await localInviteCandidates(supabase, content, { ...params, __ctx: ctx })
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const districtId = String(params.districtId || '')
  if (!base?.success || ['district_not_active', 'no_team_goal', 'requirement_skipped'].includes(base.emptyReason)) return base
  const pd = ctx.pd !== undefined ? ctx.pd : await myActivePd(supabase, agentNo, districtId)
  const reconnect = myReconnectGoal(pd)
  if (!reconnect) return base
  const listed = new Set<string>((base.candidates || []).map((c: any) => c.agentNo))
  listed.add(agentNo)
  // Anyone already holding a live invite for this quest is answering it,
  // as in the local list: never offered again as "can join".
  const rosters = ctx.rosters || await openMissionRosters(supabase, districtId, reconnect.id)
  for (const rows of rosters.values()) {
    for (const r of rows) if (r.status === 'invited' && !inviteExpired(r)) listed.add(r.agent_no)
  }
  let startable = await startableCandidates(supabase, content, districtId, reconnect.id, listed)
  const rule = seatRule(reconnect.config)
  if (rule && startable.length) {
    const mine = await findMyMission(supabase, agentNo, districtId, { goalId: reconnect.id })
    const counts = mine ? await joinedSeatCounts(supabase, mine.id, districtId) : { helpers: 0, locals: 1 }
    if (!hasSeatFor(rule, counts, false)) startable = []
  }
  let candidates = base.candidates || []
  if (startable.length) {
    const ids = await identityMap(supabase, startable.map((c) => c.agentNo))
    candidates = [...candidates, ...startable.map((c) => ({
      agentNo: c.agentNo, codename: ids.get(c.agentNo)?.codename || c.agentNo, ...socialField(ids.get(c.agentNo)), ...cardField(ids.get(c.agentNo)),
      waitingSince: null, online: false,
      streamedDaysAgo: c.streamedDaysAgo, startsHere: true,
    }))]
  }
  // Who already has a live invite out to the caller here.
  const inviters = new Set<string>()
  for (const rows of rosters.values()) {
    if (rows.some((r: any) => r.agent_no === agentNo && r.status === 'invited' && !inviteExpired(r))) {
      for (const r of rows) if (r.status === 'joined') inviters.add(r.agent_no)
    }
  }
  candidates = candidates.map((c: any) => (inviters.has(c.agentNo) ? { ...c, invitedYou: true } : c))
  // Blocked either way (Agent Card): never offered. Read only here, when the
  // drawer opens — never on the game poll's match-alert check.
  if (candidates.length) {
    // Friends (Phase 2) are tagged so the drawer can list them first; read
    // alongside the block list, so no extra round trip.
    const [blocked, friends] = await Promise.all([
      blockedSet(supabase, agentNo).catch(() => new Set<string>()),
      friendNos(supabase, agentNo).catch(() => new Set<string>()),
    ])
    if (blocked.size) candidates = candidates.filter((c: any) => !blocked.has(c.agentNo))
    if (friends.size) candidates = candidates.map((c: any) => (friends.has(c.agentNo) ? { ...c, isFriend: true } : c))
  }
  // Home Base takes helpers from any district. Tag them, so the "also
  // waiting" card only suggests agents sitting alone at Home Base itself.
  const district = content.districts.find((x: any) => x.id === districtId)
  const untagged = candidates.filter((c: any) => typeof c.helper !== 'boolean' && !c.startsHere)
  if (district?.is_tutorial && untagged.length) {
    const flags = await helperFlags(supabase, districtId, untagged.map((c: any) => c.agentNo))
    candidates = candidates.map((c: any) => (flags.has(c.agentNo) ? { ...c, helper: flags.get(c.agentNo) } : c))
  }
  return { ...base, candidates, emptyReason: candidates.length ? null : base.emptyReason }
}

/** Agents between districts who could start this one and join: seen in the
 *  last few days, no active attempt, ward open, not restored or finished
 *  here, not on leave, retired or excluded, on the same quest version, and
 *  streaming lately like everyone else listed. */
export async function startableCandidates(supabase: SupabaseDB, content: any, districtId: string, goalId: string, exclude: Set<string>) {
  const district = content?.districts?.find((d: any) => d.id === districtId)
  if (!district || district.is_centerpiece) return []
  const since = new Date(Date.now() - INVITE_ACTIVE_DAYS * 86400000).toISOString()
  const { data: seen } = await supabase.from('rc_players').select('agent_no, mode').gte('last_seen_at', since)
  const pool = (seen || []).filter((p: any) => !exclude.has(p.agent_no))
  if (!pool.length) return []
  const nos = pool.map((p: any) => p.agent_no)
  const [{ data: pds }, { data: retired }, { data: leaves }] = await Promise.all([
    supabase.from('rc_player_districts').select('agent_no, district_id, status').in('agent_no', nos),
    supabase.from('rc_agents').select('agent_no').in('agent_no', nos).not('retired_at', 'is', null),
    supabase.from('rc_player_leaves').select('agent_no').in('agent_no', nos).is('ended_at', null).gt('ends_at', new Date().toISOString()),
  ])
  const byAgent = new Map<string, any[]>()
  for (const r of pds || []) { if (!byAgent.has(r.agent_no)) byAgent.set(r.agent_no, []); byAgent.get(r.agent_no)!.push(r) }
  const out = new Set<string>([...(retired || []).map((r: any) => r.agent_no), ...(leaves || []).map((r: any) => r.agent_no)])
  const fits: string[] = []
  for (const p of pool) {
    if (out.has(p.agent_no)) continue
    const rows = byAgent.get(p.agent_no) || []
    if (rows.some((r) => r.status === 'active')) continue
    const restored = new Set(rows.filter((r) => r.status === 'restored').map((r) => r.district_id))
    if (restored.has(districtId) || !openWards(content, restored).has(district.ward_id)) continue
    if ((freezeGoals(content, p.mode, district)?.reconnect?.id || null) !== goalId) continue
    fits.push(p.agent_no)
  }
  if (!fits.length) return []
  const activity = await inviteActivity(supabase, fits)
  const active = activity ? fits.filter((a) => activity.get(a)?.active) : fits
  const finished = await finishedDistrictQuest(supabase, districtId, active)
  return active.filter((a) => !finished.has(a)).map((a) => ({ agentNo: a, streamedDaysAgo: activity?.get(a)?.streamedDaysAgo ?? null }))
}

/** The drawer's "Why?": how many recently seen agents with this district's
 *  ward open are busy restoring another district. Counts only, read only
 *  when the player opens "Why?". */
export async function getInviteReasons(supabase: SupabaseDB, content: GameContent, params: any) {
  const districtId = String(params.districtId || '')
  const district = content.districts.find((d: any) => d.id === districtId)
  if (!district) return { success: false, error: 'district_required' }
  const since = new Date(Date.now() - INVITE_ACTIVE_DAYS * 86400000).toISOString()
  const { data: seen } = await supabase.from('rc_players').select('agent_no').gte('last_seen_at', since)
  const nos = (seen || []).map((p: any) => p.agent_no)
  if (!nos.length) return { success: true, busyElsewhere: 0 }
  const { data: pds } = await supabase.from('rc_player_districts').select('agent_no, district_id, status').in('agent_no', nos)
  const byAgent = new Map<string, any[]>()
  for (const r of pds || []) { if (!byAgent.has(r.agent_no)) byAgent.set(r.agent_no, []); byAgent.get(r.agent_no)!.push(r) }
  let busyElsewhere = 0
  for (const [, rows] of byAgent) {
    const activeRow = rows.find((r) => r.status === 'active')
    if (!activeRow || activeRow.district_id === districtId) continue
    const restored = new Set(rows.filter((r) => r.status === 'restored').map((r) => r.district_id))
    if (restored.has(districtId) || !openWards(content, restored).has(district.ward_id)) continue
    busyElsewhere++
  }
  return { success: true, busyElsewhere }
}

/** Opt-in only: remember that this agent wants a bell alert when someone
 *  compatible becomes free. This never auto-pairs or exposes them to another
 *  player; it only makes their existing HUD poll say "someone is available". */
export async function setReconnectMatchAlert(supabase: SupabaseDB, content: GameContent, params: any) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const districtId = String(params.districtId || '')
  const active = params.active !== false
  const pd = await myActivePd(supabase, agentNo, districtId)
  const reconnect = myReconnectGoal(pd)
  if (pd?.status !== 'active' || !reconnect) return { success: false, error: 'not_available' }

  const { error } = await supabase.from('rc_reconnect_match_alerts').upsert({
    agent_no: agentNo, district_id: districtId, goal_id: reconnect.id,
    active, updated_at: new Date().toISOString(),
  }, { onConflict: 'agent_no,district_id,goal_id' })
  return error ? { success: false, error: error.message } : { success: true, active }
}

/** Alerts that have become actionable since the last normal game poll. */
export async function getReconnectMatchAlerts(supabase: SupabaseDB, content: GameContent, agentNo: string) {
  const { data: rows } = await supabase.from('rc_reconnect_match_alerts')
    .select('district_id, goal_id').eq('agent_no', agentNo).eq('active', true)
  const alerts: any[] = []
  for (const row of rows || []) {
    // The local list only, as before invitations: this runs on every game
    // poll, and the between-districts lookup is only worth it when someone
    // opens the invite drawer.
    const result = await localInviteCandidates(supabase, content, { agentNo, districtId: row.district_id })
    if (!result?.candidates?.length) continue
    alerts.push({
      districtId: row.district_id,
      districtName: content.districts.find((d: any) => d.id === row.district_id)?.name || row.district_id,
      available: result.candidates.length,
    })
  }
  return alerts
}

/** Opens a fresh mission for the caller's own frozen reconnect goal and
 *  auto-joins them as its first participant. */
export async function openReconnectMission(supabase: SupabaseDB, content: unknown, params: any) {
  const districtId = String(params.districtId || '')
  const agentNo = String(params.agentNo || '').trim().toUpperCase()

  const pd = await myActivePd(supabase, agentNo, districtId)
  if (pd?.status !== 'active') return { success: false, error: 'not_eligible' }
  const reconnect = myReconnectGoal(pd)
  if (!reconnect) return { success: false, error: 'not_available' }
  if (await currentQuestWaiver(supabase, agentNo, districtId)) return { success: false, error: 'requirement_skipped' }
  // Checked in this order (completed first) so an agent who also still has
  // a leftover dangling open mission for this same goal — see
  // findMyCompletedMission's doc comment — gets told the true, better
  // reason ("you already finished this") instead of the generic
  // "already_in_mission", which would read as if they still had something
  // left to do here.
  if (await findMyCompletedMission(supabase, agentNo, districtId, reconnect.id)
    || (await finishedDistrictQuest(supabase, districtId, [agentNo])).size) return { success: false, error: 'already_completed' }
  if (await findMyMission(supabase, agentNo, districtId)) return { success: false, error: 'already_in_mission' }

  // Capture the immutable price tier before creating anything. A missing or
  // invalid mode must fail the join rather than leave a joined row whose
  // eventual Skip price can be influenced by a later mode change.
  const { data: creatorMode, error: modeError } = await supabase.from('rc_players')
    .select('mode').eq('agent_no', agentNo).maybeSingle()
  if (modeError || !['exam', 'easy', 'steady', 'medium', 'hard'].includes(creatorMode?.mode)) {
    return { success: false, error: 'mode_unavailable' }
  }

  const { data: mission, error } = await supabase.from('rc_reconnect_missions').insert({
    district_id: districtId, goal_id: reconnect.id, required_agents: reconnect.config.requiredAgents,
    // Vestigial NOT NULL columns from the old shared-track design — no
    // longer read anywhere; kept populated only to satisfy the constraint.
    track_label: `reconnect:${reconnect.variant}`, track_artist: null, track_aliases: [],
    created_by: agentNo,
  }).select().single()
  if (error) return { success: false, error: error.message }

  // joined_mode locks the Skip Quest price to the mode they were on when they
  // joined — switching to a cheaper mode later must not lower the bill.
  const { error: participantError } = await supabase.from('rc_reconnect_participants').insert({
    mission_id: mission.id, agent_no: agentNo, status: 'joined', joined_mode: creatorMode.mode,
  })
  if (participantError) {
    await supabase.from('rc_reconnect_missions').update({ status: 'cancelled' }).eq('id', mission.id).eq('status', 'open')
    return { success: false, error: participantError.message }
  }
  // Refresh once even though nothing can have qualified yet — for
  // sharedTrack missions this is what puts the 0/target shape on the very
  // first response, instead of the caller having to poll again to see it.
  const fresh = await refreshMission(supabase, mission, reconnect.variant, reconnect.config)
  const participants = await participantsFor(supabase, fresh)
  return { success: true, mission: await shapeWithMessages(supabase, fresh, participants, agentNo, IDLE_DAYS, reconnect.config.ciphers) }
}

// Open-matchmaking join (joinReconnectMission / rc_reconnect_join_open)
// removed — pairing up now always goes through invite + accept, never a
// tap-to-join-a-stranger shortcut. See getReconnectMission's comment.

/** An agent already in their own open mission invites someone else who is
 *  also actively restoring this district (any reconnect variant, or none —
 *  confirmed with the user this is "recruit a real co-restorer," not an
 *  open invite to anyone registered). Sits as 'invited' until accepted. An
 *  optional params.message becomes the first line of the mission's shared
 *  thread — see the migration's own comment on why an invite note and the
 *  ongoing team chat are one feature, not two. */
export async function inviteReconnectMission(supabase: SupabaseDB, content: unknown, params: any) {
  const districtId = String(params.districtId || '')
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  // Clients name the invitee by card key (Agent Card); inviteeAgentNo is
  // still read for app versions loaded before that, logged so we can tell
  // when none are left and stop sending agent numbers in lobby lists.
  let inviteeAgentNo = String(params.inviteeAgentNo || '').trim().toUpperCase()
  if (params.inviteeCardKey) inviteeAgentNo = (await agentNoByCardKey(supabase, params.inviteeCardKey)) || ''
  else if (inviteeAgentNo) console.log('legacy_agent_no_param inviteReconnectMission')
  if (!inviteeAgentNo) return { success: false, error: 'invitee_required' }
  if (inviteeAgentNo === agentNo) return { success: false, error: 'cannot_invite_self' }
  // A block in either direction refuses the invite (Agent Card). The blocked
  // agent is never told why: they see the same answer as any other refusal.
  if (await blockedBetween(supabase, agentNo, inviteeAgentNo).catch(() => false)) {
    return { success: false, error: 'invitee_not_eligible' }
  }
  // Defense-in-depth alongside getInviteCandidates' own filter (see
  // excludeRetired) — this is the actual write path, so a stale candidate
  // list on the client, or any other caller, still can't land an invite
  // nobody can ever accept.
  if (!(await excludeRetired(supabase, [inviteeAgentNo])).length) return { success: false, error: 'invitee_retired' }
  if (await currentQuestWaiver(supabase, inviteeAgentNo, districtId)) {
    return { success: false, error: 'invitee_requirement_skipped' }
  }
  // Each district's quest is done once: never invite someone who finished it.
  if ((await finishedDistrictQuest(supabase, districtId, [inviteeAgentNo])).size) {
    return { success: false, error: 'invitee_completed' }
  }

  const pd = await myActivePd(supabase, agentNo, districtId)
  if (pd?.status !== 'active') return { success: false, error: 'not_eligible' }
  const reconnect = myReconnectGoal(pd)
  if (!reconnect) return { success: false, error: 'not_available' }
  // They already invited you: accept theirs instead of crossing invites.
  if (await liveInviteBetween(supabase, districtId, reconnect.id, inviteeAgentNo, agentNo)) {
    return { success: false, error: 'they_invited_you' }
  }

  let mission = await findMyMission(supabase, agentNo, districtId, { goalId: reconnect.id })
  if (!mission) return { success: false, error: 'not_in_mission' }
  mission = await refreshMission(supabase, mission, reconnect.variant, reconnect.config)
  if (mission.status !== 'open') return { success: false, error: 'mission_' + mission.status }
  // Same relaxed check getInviteCandidates uses — a lone opener sitting
  // alone in their own still-empty mission isn't "already in a mission" in
  // any sense that should block this invite; only genuinely being spoken
  // for (pending elsewhere, or already paired with someone) does.
  const crossDistrictEligible: string[] = reconnect.config?.crossDistrictEligible || []
  const eligibleDistricts = [districtId, ...crossDistrictEligible]
  const rosters = await openMissionRosters(supabase, districtId, reconnect.id)
  if (isSpokenFor(rosters, inviteeAgentNo, await agentsStillOnDistrict(supabase, eligibleDistricts))) {
    return { success: false, error: 'already_in_mission' }
  }

  const { data: participants } = await supabase.from('rc_reconnect_participants').select('*').eq('mission_id', mission.id)
  const joinedCount = (participants || []).filter((p: any) => p.status === 'joined').length
  if (joinedCount >= mission.required_agents) return { success: false, error: 'mission_full' }

  // Active on the goal's own district as usual, OR — when the goal names
  // other districts as a recruiting pool (crossDistrictEligible) — active
  // on one of those instead, or (the ANY_DISTRICT wildcard) active on
  // literally anything. A recruited helper's own frozen reconnect goal
  // doesn't have to match this one at all; they're helping, not working
  // their own copy of it.
  let inviteeEligible = false
  if (eligibleDistricts.includes(ANY_DISTRICT)) {
    const { data: anyPd } = await supabase.from('rc_player_districts')
      .select('district_id').eq('agent_no', inviteeAgentNo).eq('status', 'active').limit(1).maybeSingle()
    inviteeEligible = !!anyPd
  } else {
    for (const d of eligibleDistricts) {
      const inviteePd = await myActivePd(supabase, inviteeAgentNo, d)
      if (inviteePd?.status === 'active') { inviteeEligible = true; break }
    }
  }
  // Between districts: invited to start this district and join, which they
  // confirm on their side (respondReconnectInvite with start).
  let startsHere = false
  if (!inviteeEligible) {
    startsHere = await canStartForTeam(supabase, content, inviteeAgentNo, districtId, reconnect.id)
    inviteeEligible = startsHere
  }
  if (!inviteeEligible) return { success: false, error: 'invitee_not_eligible' }

  // Mixed-district team (crossDistrictSeats): the invitee must fit a seat of
  // their own kind that joined members have not already filled.
  const rule = seatRule(reconnect.config)
  if (rule) {
    const joinedNos = (participants || []).filter((p: any) => p.status === 'joined').map((p: any) => p.agent_no as string)
    const flags = await helperFlags(supabase, districtId, [...joinedNos, inviteeAgentNo])
    // Someone starting this district takes a local seat.
    const inviteeIsHelper = startsHere ? false : !!flags.get(inviteeAgentNo)
    if (!hasSeatFor(rule, countSeats(joinedNos.map((a) => !!flags.get(a))), inviteeIsHelper)) {
      return { success: false, error: seatError(inviteeIsHelper) }
    }
  }

  // An expired invite to this same person is deliberately kept as a record
  // for whoever sent it (see refreshMission), but (mission_id, agent_no) is
  // the primary key — so re-inviting them would collide with that dead row
  // and surface a raw Postgres duplicate-key error. Clear it first, scoped
  // by BOTH status and age so this can only ever remove a provably expired
  // invite: a still-live pending one and a joined member are untouchable.
  await supabase.from('rc_reconnect_participants').delete()
    .eq('mission_id', mission.id).eq('agent_no', inviteeAgentNo).eq('status', 'invited')
    .lt('joined_at', new Date(Date.now() - INVITE_TTL_MS).toISOString())

  const { error } = await supabase.from('rc_reconnect_participants')
    .insert({ mission_id: mission.id, agent_no: inviteeAgentNo, status: 'invited', invited_by: agentNo })
  if (error) return { success: false, error: error.message }

  const note = String(params.message || '').trim().slice(0, MAX_MESSAGE_LEN)
  if (note) await supabase.from('rc_reconnect_messages').insert({ mission_id: mission.id, agent_no: agentNo, body: note })

  // Codename, not the agent number the inviter just typed — same
  // agent-numbers-stay-server-side rule as everywhere else in this file,
  // and a friendlier confirmation ("Invited Euphoria") than an echo.
  const { data: inviteePlayer } = await supabase.from('rc_players').select('codename').eq('agent_no', inviteeAgentNo).maybeSingle()
  await supabase.from('rc_reconnect_match_alerts').update({ active: false, updated_at: new Date().toISOString() })
    .eq('agent_no', agentNo).eq('district_id', districtId).eq('goal_id', reconnect.id)
  await logEngagementEvent(supabase, { agentNo, eventType: 'invite_sent', districtId })
  return { success: true, inviteeCodename: inviteePlayer?.codename || inviteeAgentNo }
}

/** Post a line to the caller's own mission's shared thread — open to
 *  anyone currently 'invited' OR 'joined' there, not just the pair who've
 *  actually accepted, so someone can ask a question before deciding.
 *  Doesn't reshape/return the mission itself; the frontend already calls
 *  getReconnectMission right after (same pattern as invite/accept/remove),
 *  which picks up the new line via shapeWithMessages. */
export async function sendReconnectMessage(supabase: SupabaseDB, content: unknown, params: any) {
  const districtId = String(params.districtId || '')
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const body = String(params.message || '').trim().slice(0, MAX_MESSAGE_LEN)
  if (!body) return { success: false, error: 'message_required' }

  const pd = await myActivePd(supabase, agentNo, districtId)
  // A recruit (see joinedRecruitMission) chats with the team they joined.
  if (pd?.status !== 'active') {
    const found = await joinedRecruitMission(supabase, agentNo, districtId)
    if (!found) return { success: false, error: 'not_eligible' }
    if (found.mission.status !== 'open') return { success: false, error: 'mission_' + found.mission.status }
    const { error } = await supabase.from('rc_reconnect_messages')
      .insert({ mission_id: found.mission.id, agent_no: agentNo, body })
    if (error) return { success: false, error: error.message }
    return { success: true }
  }
  const reconnect = myReconnectGoal(pd)
  if (!reconnect) return { success: false, error: 'not_available' }

  const mission = await findMyMission(supabase, agentNo, districtId, { goalId: reconnect.id })
  if (!mission) return { success: false, error: 'not_in_mission' }
  if (mission.status !== 'open') return { success: false, error: 'mission_' + mission.status }

  const { error } = await supabase.from('rc_reconnect_messages')
    .insert({ mission_id: mission.id, agent_no: agentNo, body })
  if (error) return { success: false, error: error.message }
  return { success: true }
}

/** Any joined (or invited — same "can chat before deciding" reasoning
 *  sendReconnectMessage follows) participant submits a guess for the
 *  team's CURRENT cipher, once the mission has moved into its cipher phase
 *  (see refreshMission). A shared attempt pool, not one per agent — the
 *  whole point of putting this behind the team chat is that they discuss
 *  before guessing, and a per-person pool would let them just brute-force
 *  it individually instead. A correct answer advances the whole team to
 *  the next cipher (fresh CIPHER_ATTEMPTS) or, on the last one, completes
 *  the mission outright — same reward path as any other qualified mission
 *  (handlers.ts awards once the whole district finishes, not here). */
export async function submitReconnectMissionCipherAnswer(supabase: SupabaseDB, params: any) {
  const districtId = String(params.districtId || '')
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const answer = String(params.answer || '').trim()
  if (!answer) return { success: false, error: 'answer_required' }

  const pd = await myActivePd(supabase, agentNo, districtId)
  if (pd?.status !== 'active') return { success: false, error: 'not_eligible' }
  const reconnect = myReconnectGoal(pd)
  const ciphers = reconnect?.variant === 'connect' ? reconnect.config?.ciphers : null
  if (!reconnect || !ciphers?.length) return { success: false, error: 'not_available' }

  if (await findMyCompletedMission(supabase, agentNo, districtId, reconnect.id)) {
    return { success: false, error: 'already_completed' }
  }
  let mission = await findMyMission(supabase, agentNo, districtId, { goalId: reconnect.id })
  if (!mission) return { success: false, error: 'not_in_mission' }
  mission = await refreshMission(supabase, mission, reconnect.variant, reconnect.config)
  if (mission.status !== 'open') return { success: false, error: 'mission_' + mission.status }
  if (mission.phase !== 'cipher') return { success: false, error: 'no_active_puzzle' }
  if (mission.cipher_attempts_left <= 0) return { success: false, error: 'no_attempts_left' }

  const current = ciphers[mission.cipher_index]
  const solved = !!current && current.answerKeys.includes(normKeyFull(answer))

  if (!solved) {
    const attemptsLeft = Math.max(0, mission.cipher_attempts_left - 1)
    const { error } = await supabase.from('rc_reconnect_missions')
      .update({ cipher_attempts_left: attemptsLeft })
      .eq('id', mission.id).eq('status', 'open').eq('phase', 'cipher')
    if (error) return { success: false, error: error.message }
    return { success: true, solved: false, attemptsLeft, cipherIndex: mission.cipher_index, ciphersTotal: ciphers.length }
  }

  const nextIndex = mission.cipher_index + 1
  if (nextIndex >= ciphers.length) {
    const { error } = await supabase.from('rc_reconnect_missions')
      .update({ status: 'complete', completed_at: new Date().toISOString(), cipher_index: nextIndex })
      .eq('id', mission.id).eq('status', 'open').eq('phase', 'cipher')
    if (error) return { success: false, error: error.message }
    await logQuestTeam(supabase, mission)
    return { success: true, solved: true, allSolved: true, cipherIndex: nextIndex, ciphersTotal: ciphers.length }
  }
  const { error } = await supabase.from('rc_reconnect_missions')
    .update({ cipher_index: nextIndex, cipher_attempts_left: CIPHER_ATTEMPTS })
    .eq('id', mission.id).eq('status', 'open').eq('phase', 'cipher')
  if (error) return { success: false, error: error.message }
  return { success: true, solved: true, allSolved: false, cipherIndex: nextIndex, ciphersTotal: ciphers.length, attemptsLeft: CIPHER_ATTEMPTS }
}

/** A teammate's guess at a quiz track in a sharedTracks quest — a song the
 *  team can't stream (not on Spotify), so it's named instead. Any joined
 *  member may guess, as often as they like; a right answer marks the track
 *  solved for the whole team (rc_reconnect_missions.solved_tracks), which
 *  counts it as the full per-track target and reveals its name. The answer
 *  keys never leave the server; only right/wrong comes back. */
export async function answerReconnectSharedTrack(supabase: SupabaseDB, params: any) {
  const districtId = String(params.districtId || '')
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const n = Number(params.track)
  const answer = String(params.answer || '').trim().slice(0, 120)
  if (!answer) return { success: false, error: 'answer_required' }

  const pd = await myActivePd(supabase, agentNo, districtId)
  if (pd?.status !== 'active') return { success: false, error: 'not_eligible' }
  const reconnect = myReconnectGoal(pd)
  const st = reconnect?.variant === 'connect' ? sharedTracksConfig(reconnect.config) : null
  if (!st || !Number.isInteger(n) || !isAnswerable(st, n)) return { success: false, error: 'not_available' }

  if (await findMyCompletedMission(supabase, agentNo, districtId, reconnect!.id)) return { success: false, error: 'already_completed' }
  let mission = await findMyMission(supabase, agentNo, districtId, { goalId: reconnect!.id })
  if (!mission) return { success: false, error: 'not_in_mission' }
  const { data: me } = await supabase.from('rc_reconnect_participants').select('status')
    .eq('mission_id', mission.id).eq('agent_no', agentNo).maybeSingle()
  if (me?.status !== 'joined') return { success: false, error: 'not_in_mission' }
  if (mission.status !== 'open') return { success: false, error: 'mission_' + mission.status }

  if (solvedSet(mission.solved_tracks).has(n)) return { success: true, solved: true, already: true }
  if (!quizAnswerMatches(st, n, normKeyFull(answer))) return { success: true, solved: false }

  const { data: player } = await supabase.from('rc_players').select('codename').eq('agent_no', agentNo).maybeSingle()
  const solved = [...(Array.isArray(mission.solved_tracks) ? mission.solved_tracks : []),
    { n, by: player?.codename || 'A teammate', at: new Date().toISOString() }]
  const { error } = await supabase.from('rc_reconnect_missions')
    .update({ solved_tracks: solved }).eq('id', mission.id).eq('status', 'open')
  if (error) return { success: false, error: error.message }
  // Settle now: the guess may have been the last thing the team needed.
  mission = await refreshMission(supabase, { ...mission, solved_tracks: solved }, 'connect', reconnect!.config)
  return { success: true, solved: true, complete: mission.status === 'complete' }
}

/** The mission creator frees up a slot occupied by someone who hasn't
 *  contributed anything yet — still 'invited' (never accepted) or 'joined'
 *  but never streamed. Confirmed with the site owner: creator-only, and
 *  only against zero-contribution participants, so nobody who's actually
 *  helped can be unfairly bumped right before (or after) they contribute. */
export async function removeReconnectParticipant(supabase: SupabaseDB, content: unknown, params: any) {
  const districtId = String(params.districtId || '')
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  // targetCardKey for a teammate (Agent Card); targetAgentNo for yourself
  // (leaving) and for app versions loaded before card keys (logged).
  let targetAgentNo = String(params.targetAgentNo || '').trim().toUpperCase()
  if (params.targetCardKey) targetAgentNo = (await agentNoByCardKey(supabase, params.targetCardKey)) || ''
  else if (targetAgentNo && targetAgentNo !== agentNo) console.log('legacy_agent_no_param removeReconnectParticipant')
  if (!targetAgentNo) return { success: false, error: 'target_required' }
  // Removing YOURSELF is leaving, and is always allowed. It used to be
  // refused outright, which — combined with "only the creator may remove
  // anyone" below — meant an agent who accepted an invite had no way out of
  // a stalled pairing at all, short of waiting out the mission's 7 days.
  const isLeaving = targetAgentNo === agentNo
  // Self-exit is priced now (lib/quest-skip.ts). This route used to let an
  // agent remove themselves free, unconditionally, and it DELETED their row —
  // so the team also lost the streams they had pooled. Refusing it here is
  // what stops the old endpoint, a second tab or a direct API call from
  // bypassing Skip Quest's price, eligibility and cooldown. Owner and
  // moderator removal of OTHER agents is untouched below.
  if (isLeaving) return { success: false, error: 'use_quest_exit' }

  const pd = await myActivePd(supabase, agentNo, districtId)
  if (pd?.status !== 'active') return { success: false, error: 'not_eligible' }
  const reconnect = myReconnectGoal(pd)
  if (!reconnect) return { success: false, error: 'not_available' }

  let mission = await findMyMission(supabase, agentNo, districtId, { goalId: reconnect.id })
  if (!mission) return { success: false, error: 'not_in_mission' }
  if (!isLeaving && mission.created_by !== agentNo) return { success: false, error: 'not_mission_creator' }
  mission = await refreshMission(supabase, mission, reconnect.variant, reconnect.config)
  if (mission.status !== 'open') return { success: false, error: 'mission_' + mission.status }

  const { data: target } = await supabase.from('rc_reconnect_participants')
    .select('*').eq('mission_id', mission.id).eq('agent_no', targetAgentNo).maybeSingle()
  if (!target) return { success: false, error: 'not_in_mission' }
  // Having contributed once used to buy a permanent seat, so a teammate who
  // helped and then vanished could hold the mission (and the person still
  // playing) hostage until it expired. Someone who has gone quiet for
  // IDLE_DAYS, or lost the district outright, can now be dropped — but a
  // teammate who is still streaming stays protected no matter how much
  // slower they are than whoever is doing the removing. See IDLE_DAYS.
  if (!isLeaving && target.status === 'joined' && target.streamed_at) {
    const stillOn = await agentsStillOnDistrict(supabase, [districtId, ...(reconnect.config?.crossDistrictEligible || [])])
    const quiet = (await quietDaysByAgent(supabase, [targetAgentNo])).get(targetAgentNo) ?? 0
    // Threshold comes from the REMOVER's own deadline: on the last day of a
    // restoration there is no time left to wait out a second day of silence.
    const threshold = idleThresholdFor(pd, restorationDays(content as GameContent))
    if (stillOn.has(targetAgentNo) && quiet < threshold) {
      return { success: false, error: 'already_contributed' }
    }
  }

  let frozenContribution = 0
  let scrobbleHighWater = 0
  if (target.status === 'joined') {
    try {
      const { data: latest, error: latestError } = await supabase.from('rc_scrobbles')
        .select('id').order('id', { ascending: false }).limit(1).maybeSingle()
      if (latestError) return { success: false, error: 'contribution_unavailable' }
      scrobbleHighWater = Number(latest?.id) || 0
      const evidence = await questExitContributionEvidence(
        supabase, mission, reconnect.variant === 'invite' ? 'invite' : 'connect', reconnect.config,
      )
      if (!(targetAgentNo in evidence)) return { success: false, error: 'contribution_unavailable' }
      frozenContribution = Math.max(0, Number(evidence[targetAgentNo]) || 0)
    } catch (_e) {
      return { success: false, error: 'contribution_unavailable' }
    }
  }
  const { data: removal, error } = await supabase.rpc('rc_reconnect_remove_participant', {
    p_actor: agentNo,
    p_mission: mission.id,
    p_target: targetAgentNo,
    p_contribution: frozenContribution,
    p_scrobble_high_water: scrobbleHighWater,
  })
  if (error || !removal?.success) return { success: false, error: removal?.error || error?.message || 'remove_failed' }

  const { data: freshParticipants } = await supabase.from('rc_reconnect_participants').select('*').eq('mission_id', mission.id)

  return { success: true, mission: await shapeWithMessages(supabase, mission, freshParticipants || [], agentNo, IDLE_DAYS, reconnect.config.ciphers) }
}

/** The invited agent accepts (joins a real slot) or declines (row removed
 *  outright). Resolved district-wide, not goal-scoped — the invitee may
 *  have a different reconnect goal of their own (or none). */
export type PrepareStart = (agentNo: string, districtId: string) =>
  Promise<{ ok: true; frozen: any; baseline: any } | { ok: false; error: string }>

export async function respondReconnectInvite(supabase: SupabaseDB, content: unknown, params: any, prepareStart?: PrepareStart) {
  const districtId = String(params.districtId || '')
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const accept = !!params.accept

  let mission = await findMyMission(supabase, agentNo, districtId, { status: 'invited' })
  if (!mission) return { success: false, error: 'no_pending_invite' }

  // Checked BEFORE refreshMission below, which sweeps stale invites itself:
  // let it run first and the row is already gone by the time we'd look, so
  // the honest "this expired" answer degrades into the vaguer "you have no
  // pending invite here" — the one case this message exists for.
  const { data: earlyInvite } = await supabase.from('rc_reconnect_participants')
    .select('status, joined_at').eq('mission_id', mission.id).eq('agent_no', agentNo).eq('status', 'invited').maybeSingle()
  if (inviteExpired(earlyInvite)) {
    await supabase.from('rc_reconnect_participants').delete().eq('mission_id', mission.id).eq('agent_no', agentNo).eq('status', 'invited')
    return { success: false, error: 'invite_expired' }
  }

  const { data: goal } = await supabase.from('rc_goals').select('variant, config').eq('id', mission.goal_id).maybeSingle()
  const variant = goal?.variant === 'connect' || goal?.variant === 'invite' ? goal.variant : null
  if (!variant) return { success: false, error: 'no_pending_invite' }
  mission = await refreshMission(supabase, mission, variant, goal?.config)
  if (mission.status !== 'open') return { success: false, error: 'mission_' + mission.status }

  const { data: invite } = await supabase.from('rc_reconnect_participants')
    .select('*').eq('mission_id', mission.id).eq('agent_no', agentNo).eq('status', 'invited').maybeSingle()
  if (!invite) return { success: false, error: 'no_pending_invite' }

  if (!accept) {
    await supabase.from('rc_reconnect_participants').delete().eq('mission_id', mission.id).eq('agent_no', agentNo)
    return { success: true, joined: false }
  }

  // A block either way with the inviter or anyone on the team, made after
  // the invite was sent: the invite ends (never why) and can't be used.
  if (await blockedWithTeam(supabase, agentNo, mission.id, [invite.invited_by]).catch(() => true)) {
    await supabase.from('rc_reconnect_participants').delete().eq('mission_id', mission.id).eq('agent_no', agentNo).eq('status', 'invited')
    return { success: false, error: 'invite_ended' }
  }
  // Each district's quest is done once (the accept RPC checks this too).
  if ((await finishedDistrictQuest(supabase, districtId, [agentNo])).size) {
    return { success: false, error: 'already_completed' }
  }
  const { data: myActive } = await supabase.from('rc_player_districts')
    .select('district_id').eq('agent_no', agentNo).eq('status', 'active').maybeSingle()
  const helperFrom: string[] = goal?.config?.crossDistrictEligible || []
  if (!myActive) {
    // Invited while between districts: accepting starts this district and
    // takes the seat in one transaction, after the agent confirmed.
    // Pages loaded before invitations shipped never send `start` and show the
    // error text as-is: give them a sentence. New pages send true or false.
    if (params.start === undefined) return { success: false, error: 'This invite also starts the district. Reopen HopeTrackers, then accept it again.' }
    if (params.start !== true) return { success: false, error: 'needs_start' }
    if (!prepareStart) return { success: false, error: 'join_failed' }
    const prepared = await prepareStart(agentNo, districtId)
    if (!prepared.ok) return { success: false, error: prepared.error }
    const rule = seatRule(goal?.config)
    const { data, error } = await supabase.rpc('rc_quest_join', {
      p_agent: agentNo, p_mission: mission.id, p_start: { goals: prepared.frozen, baseline: prepared.baseline },
      p_respect_invites: false, p_invited_by: invite.invited_by || null,
      p_local_seats: rule ? rule.localSeats : null, p_helper_seats: rule ? rule.helperSeats : null,
    })
    if (error || !data?.joined) return { success: false, error: data?.error || 'join_failed' }
    await Promise.all([
      supabase.from('rc_players').update({ quest_invite: null, saved_invite_alert: null }).eq('agent_no', agentNo),
      supabase.from('rc_saved_quest_invites').delete().eq('agent_no', agentNo).eq('district_id', districtId),
    ])
    await refreshMission(supabase, mission, variant, goal?.config)
    await logEngagementEvent(supabase, { agentNo, eventType: 'invite_accepted', districtId })
    return { success: true, joined: true, started: true }
  }
  // Busy with another district that isn't one of this quest's recruiting
  // districts: they can't take a seat here without abandoning it.
  if (myActive.district_id !== districtId && !helperFrom.includes(ANY_DISTRICT) && !helperFrom.includes(myActive.district_id)) {
    return { success: false, error: 'district_already_active' }
  }

  // A waived ReConnect criterion cannot be reopened through a stale invite
  // or direct API call. Declining remains allowed so the pending row can be
  // cleaned up normally.
  if (await currentQuestWaiver(supabase, agentNo, districtId)) {
    return { success: false, error: 'requirement_skipped' }
  }

  // Nothing used to stop an agent from accepting a brand-new invite while
  // already genuinely paired in a DIFFERENT open mission for this exact
  // goal — years of that gap left dozens of agents holding half a dozen or
  // more simultaneous open memberships each, which could shadow their real,
  // actively-progressing pairing behind a stray one findMyMission happened
  // to resolve to instead (see its own doc comment). Block it here instead:
  // decline (or just ignore) the invite and stay with the team you're
  // already on rather than quietly duplicating yourself across missions.
  // Excludes THIS mission from the check — the agent's own pending invite
  // row here would otherwise always read as "spoken for" and block every
  // accept, including the legitimate first one.
  const rostersForGuard = await openMissionRosters(supabase, districtId, mission.goal_id)
  rostersForGuard.delete(mission.id)
  const stillOnForGuard = await agentsStillOnDistrict(supabase, [districtId, ...(goal?.config?.crossDistrictEligible || [])])
  if (isSpokenFor(rostersForGuard, agentNo, stillOnForGuard)) {
    return { success: false, error: 'already_paired_elsewhere' }
  }

  // Mixed-district team (crossDistrictSeats): this agent's kind of seat must
  // still be open. Pending invites hold no seat, so two Home Base agents may
  // both be invited; whoever accepts first takes the helper seat.
  const rule = seatRule(goal?.config)
  const iAmHelper = rule ? !!(await helperFlags(supabase, mission.district_id, [agentNo])).get(agentNo) : false
  if (rule && !hasSeatFor(rule, await joinedSeatCounts(supabase, mission.id, mission.district_id), iAmHelper)) {
    return { success: false, error: seatError(iAmHelper) }
  }

  // rc_reconnect_accept_invite re-checks the invite and capacity, and
  // flips the status, all as one row-locked unit — the old separate
  // count-then-update here let two invitees accepting a mission's last
  // slot within milliseconds of each other both land as 'joined'.
  const { data: rpcData, error: rpcError } = await supabase.rpc('rc_reconnect_accept_invite', {
    p_mission_id: mission.id, p_agent_no: agentNo,
  })
  const result = !rpcError && Array.isArray(rpcData) ? rpcData[0] : null
  if (rpcError || !result?.joined) return { success: false, error: result?.error || rpcError?.message || 'join_failed' }
  // The RPC locks on total capacity only. If two agents of the same kind
  // passed the check above in the same instant, the team is now over the
  // rule. Both racers run this, so both must agree on who stays: members of
  // that kind in joined_at order (agent_no breaks ties) keep their seats up to
  // the kind's limit, and only someone beyond it — the later accept — leaves.
  if (rule && overSeats(rule, await joinedSeatCounts(supabase, mission.id, mission.district_id))) {
    const { data: joinedRows } = await supabase.from('rc_reconnect_participants')
      .select('agent_no, joined_at').eq('mission_id', mission.id).eq('status', 'joined')
    const flags = await helperFlags(supabase, mission.district_id, (joinedRows || []).map((r: any) => r.agent_no))
    const sameKind = (joinedRows || [])
      .filter((r: any) => !!flags.get(r.agent_no) === iAmHelper)
      .sort((a: any, b: any) => String(a.joined_at).localeCompare(String(b.joined_at)) || String(a.agent_no).localeCompare(String(b.agent_no)))
    const limit = iAmHelper ? rule.helperSeats : rule.localSeats
    if (sameKind.findIndex((r: any) => r.agent_no === agentNo) >= limit) {
      await supabase.from('rc_reconnect_participants').delete()
        .eq('mission_id', mission.id).eq('agent_no', agentNo).eq('status', 'joined')
      return { success: false, error: seatError(iAmHelper) }
    }
  }
  // rc_reconnect_accept_invite captures joined_mode in the same row-locked
  // update as acceptance, so there is no fallible post-join price stamp.
  await foldAwayDanglingMissions(supabase, agentNo, mission.id, mission.goal_id)
  await supabase.from('rc_reconnect_match_alerts').update({ active: false, updated_at: new Date().toISOString() })
    .eq('agent_no', agentNo).eq('district_id', districtId)
  await refreshMission(supabase, mission, variant, goal?.config)
  await logEngagementEvent(supabase, { agentNo, eventType: 'invite_accepted', districtId })
  return { success: true, joined: true }
}

/** Accepting an invite can leave a DIFFERENT mission this same agent opened
 *  earlier — back when they had no better option — sitting around with
 *  them as its only participant. Nobody could ever join it now: they're
 *  the reason it existed, and isSpokenFor above already treats "joined
 *  here" as unavailable everywhere else once someone else joins THIS
 *  mission with them. Left alone it's just permanent clutter, so fold it
 *  away the moment they land somewhere real instead. Scoped to the same
 *  goal_id and to missions where they're still the ONLY joined
 *  participant — a mission they're genuinely paired up in elsewhere is
 *  none of this call's business.
 *
 *  Deleting that old mission outright would silently erase real progress:
 *  contribution counts run off joined_at (see contributionSince), and
 *  rc_reconnect_accept_invite just stamped a brand-new joined_at = now()
 *  on this agent's row in the mission they're landing in. Anyone who'd
 *  been streaming for days while sitting alone waiting for a partner would
 *  have that entire history zeroed out the moment someone finally invited
 *  them — punishing exactly the agent who did the most to get here. So
 *  this backdates the new row to the EARLIEST joined_at among whatever
 *  solo missions it's folding away, instead of leaving today's acceptance
 *  moment stand as if nothing happened before it. */
async function foldAwayDanglingMissions(supabase: SupabaseDB, agentNo: string, exceptMissionId: string, goalId: string) {
  const { data: myOtherRows } = await supabase.from('rc_reconnect_participants')
    .select('mission_id, joined_at').eq('agent_no', agentNo).eq('status', 'joined').neq('mission_id', exceptMissionId)
  let earliestJoinedAt: string | null = null
  for (const row of myOtherRows || []) {
    const { data: otherMission } = await supabase.from('rc_reconnect_missions')
      .select('id, goal_id, status').eq('id', row.mission_id).maybeSingle()
    if (!otherMission || otherMission.goal_id !== goalId || otherMission.status !== 'open') continue
    const { count } = await supabase.from('rc_reconnect_participants')
      .select('agent_no', { count: 'exact', head: true }).eq('mission_id', row.mission_id).eq('status', 'joined')
    if ((count || 0) <= 1) {
      if (!earliestJoinedAt || new Date(row.joined_at).getTime() < new Date(earliestJoinedAt).getTime()) {
        earliestJoinedAt = row.joined_at
      }
      await supabase.from('rc_reconnect_participants').delete().eq('mission_id', row.mission_id)
      await supabase.from('rc_reconnect_missions').delete().eq('id', row.mission_id)
    }
  }
  if (earliestJoinedAt) {
    await supabase.from('rc_reconnect_participants')
      .update({ joined_at: earliestJoinedAt })
      .eq('mission_id', exceptMissionId).eq('agent_no', agentNo)
  }
}

/** Every pending invite this agent hasn't answered yet — the notification
 *  bell's whole data source. Two plain queries + a JS merge rather than an
 *  embedded relational select, matching how the rest of this codebase joins
 *  (see communityStreams/awardStreakBadges) rather than depending on a
 *  guessed FK-constraint name. invited_by resolves to a codename, never the
 *  raw agent number — same "agent numbers never leave the caller's own
 *  request" rule handlers.ts documents at the top of this file's sibling. */
/** Of these districts, those whose quest this agent finished (a joined seat
 *  on a complete team): finishedDistrictQuest's rule for one agent and many
 *  districts in two reads, never one per district. */
async function finishedDistrictsFor(supabase: SupabaseDB, agentNo: string, districtIds: string[]): Promise<Set<string>> {
  if (!districtIds.length) return new Set()
  const { data: complete } = await supabase.from('rc_reconnect_missions').select('id, district_id')
    .in('district_id', districtIds).eq('status', 'complete')
  const byId = new Map<string, string>((complete || []).map((m: any) => [m.id, m.district_id]))
  if (!byId.size) return new Set()
  const { data: rows } = await supabase.from('rc_reconnect_participants').select('mission_id')
    .eq('agent_no', agentNo).eq('status', 'joined').in('mission_id', [...byId.keys()])
  return new Set((rows || []).map((r: any) => byId.get(r.mission_id) as string))
}

export async function getMyInvites(supabase: SupabaseDB, content: GameContent, agentNo: string) {
  const { data: allRows } = await supabase.from('rc_reconnect_participants')
    .select('mission_id, invited_by, status, joined_at').eq('agent_no', agentNo).eq('status', 'invited')
  // A stale invite must stop showing as a notification too, not just stop
  // blocking (isSpokenFor) — otherwise it stays a badge the agent can tap
  // forever with nothing behind it.
  const rows = (allRows || []).filter((r: any) => !inviteExpired(r))
  if (!rows.length) return { success: true, invites: [] }

  const missionIds = [...new Set(rows.map((r: any) => r.mission_id))]
  const [{ data: missions }, { data: joinedRows }] = await Promise.all([
    supabase.from('rc_reconnect_missions').select('id, district_id, goal_id, status, required_agents').in('id', missionIds),
    supabase.from('rc_reconnect_participants').select('mission_id').in('mission_id', missionIds).eq('status', 'joined'),
  ])
  const joinedCount = new Map<string, number>()
  for (const j of joinedRows || []) joinedCount.set(j.mission_id, (joinedCount.get(j.mission_id) || 0) + 1)
  // Only invites Accept (respondReconnectInvite) would still take: the team
  // is open with a free seat. A cancelled, expired, complete or full team's
  // invite stops showing instead of staying a badge that can only fail.
  const missionById = new Map<string, any>((missions || [])
    .filter((m: any) => m.status === 'open' && (joinedCount.get(m.id) || 0) < (Number(m.required_agents) || 0))
    .map((m: any) => [m.id, m]))
  const live = rows.filter((r: any) => missionById.has(r.mission_id))
  if (!live.length) return { success: true, invites: [] }

  const inviterNos = [...new Set<string>(live.map((r: any) => String(r.invited_by)))]
  // Only read when there are invites to show: whether accepting needs a
  // district start, which districts' quests this agent already finished,
  // and the goals' recruiting districts.
  const districtIds = [...new Set(live.map((r: any) => missionById.get(r.mission_id).district_id))] as string[]
  const goalIds = [...new Set(live.map((r: any) => missionById.get(r.mission_id).goal_id).filter(Boolean))] as string[]
  const [inviterIds, { data: pdRows }, finished, { data: goals }] = await Promise.all([
    identityMap(supabase, inviterNos, { content }),
    supabase.from('rc_player_districts').select('district_id, status').eq('agent_no', agentNo),
    finishedDistrictsFor(supabase, agentNo, districtIds),
    goalIds.length ? supabase.from('rc_goals').select('id, config').in('id', goalIds) : Promise.resolve({ data: [] as any[] }),
  ])
  const done = finished
  const active = (pdRows || []).find((r: any) => r.status === 'active') || null
  const helperFrom = new Map<string, string[]>((goals || []).map((g: any) => [g.id, g.config?.crossDistrictEligible || []]))
  // Between districts: the same "could start it and join" rule the invite
  // used (canStartForTeam), on rows read once for every invite.
  let player: any = null
  let onLeave = false
  if (!active) {
    const [{ data: p }, leave] = await Promise.all([
      supabase.from('rc_players').select('mode').eq('agent_no', agentNo).maybeSingle(),
      activeLeave(supabase, agentNo),
    ])
    player = p
    onLeave = !!leave
  }
  const stillFits = (m: any) => {
    if (!active) return startFitsTeam(content, m.district_id, m.goal_id, pdRows || [], player, onLeave)
    // Busy elsewhere: only a quest that recruits from their district (as Accept checks).
    const from = helperFrom.get(m.goal_id) || []
    return active.district_id === m.district_id || from.includes(ANY_DISTRICT) || from.includes(active.district_id)
  }

  const invites = live
    .filter((r: any) => stillFits(missionById.get(r.mission_id)))
    .map((r: any) => {
      const districtId = missionById.get(r.mission_id)?.district_id || ''
      const district = content.districts.find((d) => d.id === districtId)
      return {
        districtId,
        districtName: district?.ward_id === 'relay-zero' ? 'Home Base' : (district?.name || districtId),
        wardId: district?.ward_id || null,
        fromCodename: inviterIds.get(r.invited_by)?.codename || 'an agent',
        ...(inviterIds.get(r.invited_by)?.social ? { fromSocial: inviterIds.get(r.invited_by)!.social } : {}),
        // Invited while between districts: accepting starts this district.
        needsStart: !active,
      }
    })
    .filter((i: any) => i.districtId && !done.has(i.districtId))

  return { success: true, invites }
}

/* ── Admin ────────────────────────────────────────────────────────────── */

/** Fisher-Yates — every ordering equally likely, which is the entire point
 *  of "randomly assign" (a biased shuffle would quietly always favor
 *  whoever's agent_no sorts first). */
function shuffle<T>(arr: T[]): T[] {
  const a = arr.slice()
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/**
 * Admin: launch a whole series of missions for one reconnect goal at once —
 * every agent actively restoring the district WITH THIS EXACT GOAL frozen
 * in, who isn't already in a live mission there, gets shuffled and split
 * into full groups of the configured size. Each group becomes its own
 * mission, everyone in it already 'joined' (no matchmaking/invite step —
 * the admin already did the assigning). Leftover agents who don't make a
 * full group sit out this round; they're still free to open/join one
 * themselves, or catch the next batch-assign.
 */
export async function adminAutoAssignMissions(supabase: SupabaseDB, params: any) {
  const goalId = String(params.goalId || '')
  if (!goalId) return { success: false, error: 'goal_required' }

  const { data: goal } = await supabase.from('rc_goals').select('*').eq('id', goalId).maybeSingle()
  if (!goal || goal.kind !== 'reconnect' || (goal.variant !== 'connect' && goal.variant !== 'invite')) {
    return { success: false, error: 'not_available' }
  }
  const requiredAgents = goal.config?.requiredAgents
  if (!Number.isFinite(requiredAgents) || requiredAgents < 2) return { success: false, error: 'not_available' }
  const districtId = goal.district_id as string

  const { eligible } = await eligiblePoolForGoal(supabase, districtId, goalId, goal.config?.crossDistrictEligible)

  const { data: openMissions } = await supabase.from('rc_reconnect_missions')
    .select('id').eq('goal_id', goalId).eq('status', 'open')
  const openMissionIds = (openMissions || []).map((m: any) => m.id)
  const alreadyIn = new Set<string>()
  if (openMissionIds.length) {
    const { data: liveRows } = await supabase.from('rc_reconnect_participants')
      .select('agent_no').in('mission_id', openMissionIds)
    for (const r of liveRows || []) alreadyIn.add(r.agent_no)
  }

  // Never anyone who already finished this district's quest on some team.
  const finished = await finishedDistrictQuest(supabase, districtId, eligible)
  const available = shuffle(eligible.filter((a) => !alreadyIn.has(a) && !finished.has(a)))
  let groups: string[][] = []
  let leftover: number
  const rule = seatRule(goal.config)
  if (rule) {
    // Mixed-district team: every group gets exactly its local and helper seats.
    const flags = await helperFlags(supabase, districtId, available)
    const composed = composeTeams(rule, available.filter((a) => !flags.get(a)), available.filter((a) => !!flags.get(a)))
    groups = composed.teams
    leftover = composed.leftover
  } else {
    for (let i = 0; i + requiredAgents <= available.length; i += requiredAgents) {
      groups.push(available.slice(i, i + requiredAgents))
    }
    leftover = available.length - groups.length * requiredAgents
  }

  const created: string[] = []
  for (const group of groups) {
    const { data: mission, error } = await supabase.from('rc_reconnect_missions').insert({
      district_id: districtId, goal_id: goalId, required_agents: requiredAgents,
      track_label: `reconnect:${goal.variant}`, track_artist: null, track_aliases: [],
      created_by: '__admin__',
    }).select().single()
    if (error || !mission) continue
    const { data: groupModes } = await supabase.from('rc_players').select('agent_no, mode').in('agent_no', group)
    const modeOf = new Map((groupModes || []).map((r: any) => [r.agent_no, r.mode]))
    await supabase.from('rc_reconnect_participants').insert(
      group.map((agentNo) => ({
        mission_id: mission.id, agent_no: agentNo, status: 'joined', joined_mode: modeOf.get(agentNo) || 'hard',
      })))
    created.push(mission.id)
  }

  return { success: true, missionsCreated: created.length, agentsAssigned: groups.length * requiredAgents, agentsLeftOver: leftover }
}

function playerDistrictDeadline(pd: any, restoreDays: number) {
  if (!pd?.activated_at) return null
  const extraDays = (pd.deadline_extended ? DEADLINE_EXTENSION_DAYS : 0)
    + Math.max(0, Number(pd.deadline_extension_hours) || 0) / 24
  return districtDeadline(pd.activated_at, restoreDays, extraDays)
}

/** Admin's complete ReConnect health picture: incomplete co-op rosters,
 * unanswered invites, idle teammates, deadlines, active healthy teams, and
 * solo puzzles that have exhausted their attempts. Unlike the old endpoint,
 * a 2-of-3 or 4-of-5 team remains visible until it actually completes. */
export async function adminListStuckReconnects(supabase: SupabaseDB, content: GameContent) {
  const [{ data: openMissions }, { data: activeDistricts }] = await Promise.all([
    supabase.from('rc_reconnect_missions')
      .select('id, district_id, goal_id, required_agents, created_at, expires_at, phase, cipher_index, cipher_attempts_left')
      .eq('status', 'open'),
    supabase.from('rc_player_districts')
      .select('agent_no, district_id, status, goals, activated_at, deadline_extended, deadline_extension_hours')
      .eq('status', 'active'),
  ])
  const missions = openMissions || []
  const missionIds = missions.map((m: any) => m.id)
  const { data: participantRows } = missionIds.length
    ? await supabase.from('rc_reconnect_participants')
      .select('mission_id, agent_no, status, joined_at, streamed_at').in('mission_id', missionIds)
    : { data: [] }
  const participants = participantRows || []
  const byMission = new Map<string, any[]>()
  for (const p of participants) {
    if (!byMission.has(p.mission_id)) byMission.set(p.mission_id, [])
    byMission.get(p.mission_id)!.push(p)
  }

  const pdRows = activeDistricts || []
  const pdByAgentDistrict = new Map<string, any>()
  for (const pd of pdRows) pdByAgentDistrict.set(`${pd.agent_no}::${pd.district_id}`, pd)
  const allAgentNos = [...new Set<string>(pdRows.map((pd: any) => pd.agent_no as string))]
  const [names, quietDays, playerRows] = await Promise.all([
    codenameMap(supabase, allAgentNos),
    quietDaysByAgent(supabase, allAgentNos),
    allAgentNos.length
      ? supabase.from('rc_players').select('agent_no, last_seen_at, appear_offline').in('agent_no', allAgentNos)
      : Promise.resolve({ data: [] }),
  ])
  const since = new Date(Date.now() - ONLINE_WINDOW_MS).toISOString()
  const lastSeenByAgent = new Map((playerRows.data || []).map((r: any) => [r.agent_no, r.last_seen_at]))
  const onlineSet = new Set((playerRows.data || [])
    .filter((r: any) => !r.appear_offline && r.last_seen_at && r.last_seen_at >= since)
    .map((r: any) => r.agent_no))
  const districtNames = new Map(content.districts.map((d: any) => [d.id, d.name]))
  const goalById = new Map(content.goals.map((g: any) => [g.id, g]))
  const restoreDays = restorationDays(content)

  const goalKeys = [...new Set<string>(pdRows
    .filter((pd: any) => pd.goals?.reconnect?.id)
    .map((pd: any) => `${pd.district_id}::${pd.goals.reconnect.id}`))]
  const doneSets = new Map<string, Set<string>>()
  for (const key of goalKeys) {
    const [districtId, goalId] = key.split('::')
    doneSets.set(key, await agentsDoneWithGoal(supabase, districtId, goalId))
  }

  // Agents safe to place are either not in a mission or waiting alone. A
  // genuine multi-member team is protected from every suggested roster.
  const busyInTeam = new Set<string>()
  const liveInvitees = new Set<string>()
  for (const mission of missions) {
    const rows = byMission.get(mission.id) || []
    const joined = rows.filter((p: any) => p.status === 'joined'
      && pdByAgentDistrict.has(`${p.agent_no}::${mission.district_id}`))
    if (joined.length > 1) for (const p of joined) busyInTeam.add(`${p.agent_no}::${mission.district_id}::${mission.goal_id}`)
    for (const p of rows.filter((r: any) => r.status === 'invited' && !inviteExpired(r))) {
      liveInvitees.add(`${p.agent_no}::${mission.district_id}::${mission.goal_id}`)
    }
  }

  const cases: any[] = []
  for (const mission of missions) {
    const key = `${mission.district_id}::${mission.goal_id}`
    const done = doneSets.get(key) || new Set<string>()
    const rows = byMission.get(mission.id) || []
    const joined = rows.filter((p: any) => p.status === 'joined'
      && pdByAgentDistrict.has(`${p.agent_no}::${mission.district_id}`)
      && !done.has(p.agent_no))
    const invited = rows.filter((p: any) => p.status === 'invited' && !inviteExpired(p))
    if (!joined.length && !invited.length) continue
    const missingSeats = Math.max(0, mission.required_agents - joined.length)
    const oldestInviteHours = invited.length
      ? (Date.now() - Math.min(...invited.map((p: any) => new Date(p.joined_at).getTime()))) / 3600000
      : 0
    const activeDeadlines = joined
      .map((p: any) => playerDistrictDeadline(pdByAgentDistrict.get(`${p.agent_no}::${mission.district_id}`), restoreDays))
      .filter(Boolean)
    const earliestDeadline = activeDeadlines.sort((a: any, b: any) => a.expiresAt.localeCompare(b.expiresAt))[0] || null
    const deadlineHours = earliestDeadline ? earliestDeadline.msLeft / 3600000 : Number.POSITIVE_INFINITY
    const idle = joined.filter((p: any) => (quietDays.get(p.agent_no) ?? IDLE_DAYS + 1) >= IDLE_DAYS)
    const flags = reconnectHealthFlags({
      missionExpired: new Date(mission.expires_at).getTime() <= Date.now(),
      districtExpired: !!earliestDeadline?.expired,
      deadlineHours, idleTeammates: idle.length,
      missingSeats, pendingInvites: invited.length, oldestInviteHours,
      puzzleBlocked: mission.phase === 'cipher' && Number(mission.cipher_attempts_left) <= 0,
    })

    const eligible = pdRows
      .filter((pd: any) => pd.district_id === mission.district_id && pd.goals?.reconnect?.id === mission.goal_id)
      .map((pd: any) => pd.agent_no as string)
      .filter((agentNo: string) => !done.has(agentNo))
      .filter((agentNo: string) => !busyInTeam.has(`${agentNo}::${mission.district_id}::${mission.goal_id}`)
        || joined.some((p: any) => p.agent_no === agentNo))
      .filter((agentNo: string) => !liveInvitees.has(`${agentNo}::${mission.district_id}::${mission.goal_id}`))
      .sort((a: string, b: string) => {
        const onlineDiff = Number(onlineSet.has(b)) - Number(onlineSet.has(a))
        return onlineDiff || (quietDays.get(a) ?? 99) - (quietDays.get(b) ?? 99)
      })
    const suggestion = invited.length === 0
      ? suggestedReconnectRoster(joined.map((p: any) => p.agent_no), eligible, mission.required_agents)
      : []

    cases.push({
      kind: 'mission', missionId: mission.id, districtId: mission.district_id,
      districtName: districtNames.get(mission.district_id) || mission.district_id,
      goalId: mission.goal_id,
      goalLabel: (goalById.get(mission.goal_id) as any)?.label || 'ReConnect Quest',
      requiredAgents: mission.required_agents, joinedCount: joined.length,
      missingSeats, pendingInvites: invited.length,
      waitingSince: joined.map((p: any) => p.joined_at).sort()[0] || mission.created_at,
      missionExpiresAt: mission.expires_at, districtExpiresAt: earliestDeadline?.expiresAt || null,
      flags, primaryStatus: reconnectPrimaryStatus(flags),
      recommendedAction: reconnectRecommendedAction({ flags, missingSeats }),
      suggestedAgentNos: suggestion,
      suggestedAgents: suggestion.map((agentNo: string) => ({
        agentNo, codename: names.get(agentNo) || agentNo, online: onlineSet.has(agentNo),
      })),
      availableAgents: eligible
        .filter((agentNo: string) => !joined.some((p: any) => p.agent_no === agentNo))
        .map((agentNo: string) => ({
          agentNo, codename: names.get(agentNo) || agentNo, online: onlineSet.has(agentNo),
          quietDays: quietDays.get(agentNo) ?? IDLE_DAYS + 1,
        })),
      agents: joined.map((p: any) => ({
        agentNo: p.agent_no, codename: names.get(p.agent_no) || p.agent_no,
        online: onlineSet.has(p.agent_no), lastSeenAt: lastSeenByAgent.get(p.agent_no) || null,
        quietDays: quietDays.get(p.agent_no) ?? IDLE_DAYS + 1, streamed: !!p.streamed_at,
      })),
      invites: invited.map((p: any) => ({
        agentNo: p.agent_no, codename: names.get(p.agent_no) || p.agent_no,
        waitingSince: p.joined_at, online: onlineSet.has(p.agent_no),
      })),
    })
  }

  const { data: puzzleRows } = await supabase.from('rc_reconnect_puzzle_attempts')
    .select('agent_no, district_id, goal_id, attempts, updated_at').eq('solved', false).gte('attempts', 2)
  for (const puzzle of puzzleRows || []) {
    const pd = pdByAgentDistrict.get(`${puzzle.agent_no}::${puzzle.district_id}`)
    if (!pd || pd.goals?.reconnect?.id !== puzzle.goal_id) continue
    const deadline = playerDistrictDeadline(pd, restoreDays)
    const flags = reconnectHealthFlags({ puzzleBlocked: true, districtExpired: !!deadline?.expired, deadlineHours: deadline ? deadline.msLeft / 3600000 : Infinity })
    cases.push({
      kind: 'puzzle', missionId: null, districtId: puzzle.district_id,
      districtName: districtNames.get(puzzle.district_id) || puzzle.district_id,
      goalId: puzzle.goal_id, goalLabel: (goalById.get(puzzle.goal_id) as any)?.label || 'ReConnect Puzzle',
      requiredAgents: 1, joinedCount: 1, missingSeats: 0, pendingInvites: 0,
      waitingSince: puzzle.updated_at, districtExpiresAt: deadline?.expiresAt || null,
      flags, primaryStatus: reconnectPrimaryStatus(flags),
      recommendedAction: reconnectRecommendedAction({ flags }), suggestedAgentNos: [],
      suggestedAgents: [], availableAgents: [],
      agents: [{
        agentNo: puzzle.agent_no, codename: names.get(puzzle.agent_no) || puzzle.agent_no,
        online: onlineSet.has(puzzle.agent_no), lastSeenAt: lastSeenByAgent.get(puzzle.agent_no) || null,
        quietDays: quietDays.get(puzzle.agent_no) ?? IDLE_DAYS + 1,
      }], invites: [],
    })
  }

  const summary: Record<string, number> = { all: cases.length }
  for (const item of cases) for (const flag of item.flags) summary[flag] = (summary[flag] || 0) + 1
  cases.sort((a, b) => {
    const aDeadline = a.districtExpiresAt ? new Date(a.districtExpiresAt).getTime() : Number.MAX_SAFE_INTEGER
    const bDeadline = b.districtExpiresAt ? new Date(b.districtExpiresAt).getTime() : Number.MAX_SAFE_INTEGER
    return aDeadline - bDeadline || a.waitingSince.localeCompare(b.waitingSince)
  })

  // Legacy shape retained for any older cached admin page while the new
  // panel consumes `cases` and `summary`.
  const stuck = cases
    .filter((item) => item.kind === 'mission' && item.joinedCount === 1 && item.pendingInvites === 0)
    .map((item) => ({ ...item.agents[0], districtId: item.districtId, districtName: item.districtName,
      goalId: item.goalId, waitingSince: item.waitingSince, deadline: item.districtExpiresAt }))
  return { success: true, cases, summary, stuck }
}

export async function adminReconnectHealthForAgent(supabase: SupabaseDB, content: GameContent, agentNo: string) {
  const health = await adminListStuckReconnects(supabase, content)
  return (health.cases || []).filter((item: any) =>
    item.agents?.some((agent: any) => agent.agentNo === agentNo)
    || item.invites?.some((agent: any) => agent.agentNo === agentNo))
}

/** Admin: atomically complete a full required roster. `agentNos` must contain
 * every member (2, 3, 5, etc.); the database RPC protects real teams and
 * folds only solo leftovers. Old pair-shaped params remain compatible. */
export async function adminPairReconnect(supabase: SupabaseDB, params: any) {
  const districtId = String(params.districtId || '')
  const goalId = String(params.goalId || '')
  const agentNos = (Array.isArray(params.agentNos) ? params.agentNos : [params.agentA, params.agentB])
    .map((value: any) => String(value || '').trim().toUpperCase()).filter(Boolean)
  if (!districtId || !goalId || agentNos.length < 2) return { success: false, error: 'missing_params' }
  // Each district's quest is done once, admin fills included.
  if ((await finishedDistrictQuest(supabase, districtId, agentNos)).size) return { success: false, error: 'already_completed' }
  // Mixed-district team: an admin fill must still respect the seat rule,
  // counting whoever has already joined the target mission.
  const { data: goalRow } = await supabase.from('rc_goals').select('config').eq('id', goalId).maybeSingle()
  const rule = seatRule(goalRow?.config)
  if (rule) {
    let members = [...agentNos]
    if (params.missionId) {
      const { data: existing } = await supabase.from('rc_reconnect_participants')
        .select('agent_no').eq('mission_id', params.missionId).eq('status', 'joined')
      members = [...new Set([...members, ...(existing || []).map((r: any) => r.agent_no as string)])]
    }
    const flags = await helperFlags(supabase, districtId, members)
    if (overSeats(rule, countSeats(members.map((a) => !!flags.get(a))))) return { success: false, error: 'seat_rule_violation' }
  }
  const { data, error } = await supabase.rpc('rc_admin_fill_reconnect_team', {
    p_district_id: districtId, p_goal_id: goalId,
    p_target_mission_id: params.missionId || null, p_agent_nos: agentNos,
  })
  const result = !error && Array.isArray(data) ? data[0] : null
  if (error || !result?.success) return { success: false, error: result?.error || error?.message || 'pair_failed' }
  return { success: true, missionId: result.mission_id, agentsAssigned: agentNos.length }
}

/** An Extension Charge buys the attempt more time; give the agent's open
 *  ReConnect quest(s) on that district the same extra time, capped at the
 *  attempt's new deadline (quest-extension.js). Only quests the agent has
 *  joined, only still-open ones, and the update is guarded by the old expiry
 *  so a concurrent change is never overwritten. Returns the new expiries. */
export async function extendQuestsWithAttempt(
  supabase: SupabaseDB, agentNo: string, districtId: string, extraMs: number, attemptDeadline: string,
): Promise<{ missionId: string; expiresAt: string }[]> {
  const { data: rows } = await supabase.from('rc_reconnect_participants')
    .select('mission_id').eq('agent_no', agentNo).eq('status', 'joined')
  const ids = (rows || []).map((r: any) => r.mission_id)
  if (!ids.length) return []
  const { data: missions } = await supabase.from('rc_reconnect_missions')
    .select('id, expires_at').in('id', ids).eq('district_id', districtId).eq('status', 'open')
  const out: { missionId: string; expiresAt: string }[] = []
  for (const m of missions || []) {
    const next = extendedQuestExpiry(m.expires_at, extraMs, attemptDeadline)
    if (!next) continue
    const { data: moved } = await supabase.from('rc_reconnect_missions')
      .update({ expires_at: next })
      .eq('id', m.id).eq('status', 'open').eq('expires_at', m.expires_at)
      .select('id').maybeSingle()
    if (moved) out.push({ missionId: m.id, expiresAt: next })
  }
  return out
}
