// BOTZ redesign Phase 3 — the ARMY Bomb's charge, per agent. Replaces
// bomb.ts's shared network-wide pool (see docs/botz-network-redesign.md
// decision 1): each agent maintains their own charge, fed by their own
// Charge Cells or by lighting up a whole era's tracks in a week, and it's
// THEIR OWN restored districts at risk if it runs dark too long — not
// the network's shared multiplier.
//
// charged_until is an absolute expiry, not a decaying counter, computed at
// read time — no background job ever decrements anything. A brand-new agent
// who's never fed the Bomb (charged_until still null) is never "dark": the
// blackout clock only starts once there's been a real charge to lose.

import type { SupabaseDB, GameContent } from './config.ts'
import { leaveOverlapMs } from './leave.ts'
import { trackArtistOverrides, restorationDays } from './config.ts'
import { districtDeadline, districtDeadlineExtraDays } from './districts.ts'
import { recordDistrictLapse } from './district-lapse-store.ts'
import { todayKst, kstWeekKey } from './kst.ts'
import { countedArtistPlays } from './text.ts'
import { ERA_CATALOG, allocateEraMatches, eraCatalogTrackDone, eraTrackTitle } from './era-timeline.ts'
import { allocateTrackHits } from './era-match.js'
import { logFeedEvent } from './feed.ts'
import {
  LIB_SPECIAL_ERA_ID, LIB_SPECIAL_XP_MARKER, LIB_SPECIAL_END, LIB_SPECIAL_HOURS, LIB_SPECIAL_START, LIB_SPECIAL_XP,
  isLibSpecialDay, libSpecialDayKey, libSpecialTarget, libStreamsInBucket,
} from './lib-special-era.ts'
import { BIRTHDAY_ERA_EVENTS, BIRTHDAY_LIGHTS_PER_TRACK, activeWeeklyBirthdayEras, birthdayTrackEntries, isWeeklyBirthdayEraId, isBirthdayEventDate, isBirthdayGiftClaimDate } from './birthday-eras.ts'

export const HOURS_PER_CHARGE_CELL = 2
export const HOURS_PER_LIT_ERA = 10
const SOFT_RESET_DAYS = 7   // dark this long → abandon the active district, back to Home Base
const FULL_RESET_DAYS = 14  // dark this long → every restored district reverts (XP stays banked)

const HOUR_MS = 3600_000
const DAY_MS = 86400_000

interface ChargeRow {
  agent_no: string
  charged_until: string | null
  auto_feed: boolean
  blackout_started_at: string | null
  soft_reset_at: string | null
  full_reset_at: string | null
}

async function getOrCreateRow(supabase: SupabaseDB, agentNo: string): Promise<ChargeRow> {
  const { data } = await supabase.from('rc_agent_charge').select('*').eq('agent_no', agentNo).maybeSingle()
  if (data) return data
  const fresh: ChargeRow = {
    agent_no: agentNo, charged_until: null, auto_feed: false,
    blackout_started_at: null, soft_reset_at: null, full_reset_at: null,
  }
  await supabase.from('rc_agent_charge').insert(fresh)
  return fresh
}

/** Spend `freezesAvailable` streak-freeze charges (1 day covered each) only
 *  down to just under `thresholdDays` — a reactive rescue at the moment an
 *  agent's blackout would otherwise trip a consequence, not a proactive
 *  front-load that burns charges before they're actually needed. Mutates
 *  and persists rc_players.streak_freeze_charges directly. */
async function rescueWithFreezes(
  supabase: SupabaseDB, agentNo: string, freezesAvailable: number, daysDark: number, thresholdDays: number,
): Promise<{ daysDark: number; freezesLeft: number }> {
  if (daysDark < thresholdDays || freezesAvailable <= 0) return { daysDark, freezesLeft: freezesAvailable }
  const needed = Math.ceil(daysDark - thresholdDays + 1)
  const use = Math.min(needed, freezesAvailable)
  if (use <= 0) return { daysDark, freezesLeft: freezesAvailable }
  await supabase.from('rc_players').update({ streak_freeze_charges: freezesAvailable - use }).eq('agent_no', agentNo)
  return { daysDark: daysDark - use, freezesLeft: freezesAvailable - use }
}

/** Abandon whatever district is mid-restoration, same shape as the existing
 *  7-day restoration-deadline lapse in handlers.ts — nothing was ever baked
 *  into lifetime resources for an in-progress district, so there's nothing
 *  to unwind. */
async function softReset(supabase: SupabaseDB, content: GameContent, agentNo: string) {
  // Keep what it reached first (rc_district_lapses), so the district screen
  // can explain the 0% instead of showing it bare.
  const { data: active } = await supabase.from('rc_player_districts')
    .select('*').eq('agent_no', agentNo).eq('status', 'active')
  for (const pd of active || []) {
    const deadline = districtDeadline(pd.activated_at, restorationDays(content), districtDeadlineExtraDays(pd))
    await recordDistrictLapse(supabase, content, agentNo, pd, deadline.expiresAt, 'blackout')
  }
  await supabase.from('rc_player_districts').delete().eq('agent_no', agentNo).eq('status', 'active')
}

/** Every restored district reverts to unrestored. XP, badges and items are
 *  untouched — this only ever removes rc_player_districts rows, the same
 *  table that already defines "restored" purely by a row's presence. */
async function fullReset(supabase: SupabaseDB, agentNo: string) {
  await supabase.from('rc_player_districts').delete().eq('agent_no', agentNo).eq('status', 'restored')
}

export interface EraCardView {
  id: string
  name: string
  icon: string
  description: string
  albums: string[]
  done: number
  total: number
  remaining: number
  status: 'dark' | 'lit' | 'used' | 'keepsake'
  tracks: { title: string; done: boolean }[]
  isSpecial?: boolean
  // Birthday cards only: whose birthday it is, so the client can name them
  // in the popup and completion copy without hard-coding a member.
  member?: string
  // Birthday cards on the roomGift path: completion pays charge only; the
  // badges come from the room's Jimin Day Gift.
  roomGift?: boolean
  reward?: string
  // Personal progress toward event.encoreBadgeTemplateId (every track
  // counted ENCORE_THRESHOLD times) — null when this event has no encore
  // badge configured. Distinct from `done`/`total`, which track the base
  // 13/13 card.
  encoreProgress?: { done: number; total: number } | null
  // Daily Special Era cards (Love Is Blind): done/total are today's streams
  // against the agent's mode target; status 'used' = rewarded today.
  daily?: boolean
  mode?: string
}

export interface GoldenCornerView {
  eventId: string
  name: string
  date: string
  communityLights: number
  target: number
  // Agents who have lit at least one track here today. Counted from the
  // same scan as communityLights, so it costs nothing extra and can never
  // disagree with it. This is "who helped light the room", not live
  // presence — the room is not a district, so there is no onlineNow feed
  // to say who is standing in it right now.
  agents: number
  // Agents who have lit EVERY track on the card today — the ones who
  // actually finished it, as opposed to the wider `agents` who have lit at
  // least one. Same single scan, so the two can never disagree.
  completed: number
  // The requesting agent's own contribution to communityLights — each
  // track is worth up to ENCORE_THRESHOLD lights (1 for the first counted
  // play, another for the second), same cap every other agent's
  // contribution uses. So this agent can see their own number next to the
  // shared total, not just the total itself.
  yourLightUnits: number
}

export interface BirthdayGiftView {
  // locked: room not at target yet | ready: claimable now | claimed: opened
  // ineligible: room complete but this agent added no light
  state: 'locked' | 'ready' | 'claimed' | 'ineligible'
  roomBadgeId: string
  cardBadgeId: string
  wings: number
  chargeCells: number
  badgeIds?: string[]
  cardComplete?: boolean
}

export type SerendipityRoomView = GoldenCornerView & {
  // live: inside the event window. After it, the view is only sent to an
  // agent whose gift is still waiting (the 7-day claim period).
  live: boolean
  // complete: the room's 100% is recorded in rc_birthday_room_completions
  // and can never fall back.
  complete: boolean
  gift: BirthdayGiftView
}

/** Personal weekly progress, separate from era-timeline.ts's community,
 * all-time display. Completing every track inserts a ready inventory card;
 * charge is added only when the agent deliberately uses that card. A used
 * row remains for the week so the same streams cannot mint it repeatedly. */
export async function computeWeeklyEraCards(
  supabase: SupabaseDB, content: GameContent, agentNo: string, mode?: string | null,
): Promise<{ eraCards: EraCardView[]; newlyLitEraIds: string[] }> {
  const currentKstDate = todayKst()
  const weekKey = kstWeekKey(currentKstDate)
  const weeklyEras = [...ERA_CATALOG, ...activeWeeklyBirthdayEras(currentKstDate)]
  const libDayKey = libSpecialDayKey(currentKstDate)

  // One read for every claim row this view needs: this week's weekly cards,
  // each birthday keepsake (week_key event:<date>) and today's Love Is Blind
  // claim (week_key day:<date>). Previously one query plus one per birthday.
  const claimKeys = [...new Set([weekKey, libDayKey, ...BIRTHDAY_ERA_EVENTS.map((event) => `event:${event.date}`)])]
  const { data: claimRows } = await supabase.from('rc_agent_lit_eras')
    .select('era_id, week_key, lit_at, used_at').eq('agent_no', agentNo).in('week_key', claimKeys)
  const stored = new Map((claimRows || []).filter((r: any) => r.week_key === weekKey).map((r: any) => [r.era_id, r]))
  const birthdayRows = new Map<string, any>()
  for (const event of BIRTHDAY_ERA_EVENTS) {
    const data = (claimRows || []).find((r: any) => r.era_id === event.id && r.week_key === `event:${event.date}`)
    if (data) birthdayRows.set(event.id, data)
  }
  const libClaimRow = (claimRows || []).find((r: any) => r.era_id === LIB_SPECIAL_ERA_ID && r.week_key === libDayKey)
  const libXpRow = (claimRows || []).find((r: any) => r.era_id === LIB_SPECIAL_XP_MARKER && r.week_key === libDayKey)

  // Monday of this KST week through today — the week's own activity only.
  const { data: rows } = await supabase.from('rc_daily_activity')
    .select('kst_date, track_counts').eq('agent_no', agentNo).gte('kst_date', weekKey)
  const allow: string[] = content.config.bts_artists || []
  const overrides = trackArtistOverrides(content)
  const totals = new Map<string, number>()
  const birthdayTotalsByDate = new Map<string, Map<string, number>>()
  let libStreamsToday = 0
  for (const row of rows || []) {
    const bucket = row.track_counts || {}
    if (row.kst_date === currentKstDate) libStreamsToday = libStreamsInBucket(bucket)
    for (const key of Object.keys(bucket)) {
      const counted = countedArtistPlays(bucket[key]?.a, allow, key, overrides)
      if (counted) {
        totals.set(key, (totals.get(key) || 0) + counted)
        if (BIRTHDAY_ERA_EVENTS.some((event) => isBirthdayEventDate(event, row.kst_date))) {
          if (!birthdayTotalsByDate.has(row.kst_date)) birthdayTotalsByDate.set(row.kst_date, new Map())
          const eventTotals = birthdayTotalsByDate.get(row.kst_date)!
          eventTotals.set(key, (eventTotals.get(key) || 0) + counted)
        }
      }
    }
  }

  // Birthday albums that graduate into normal weekly cards join the same
  // allocator as the main catalog. One play therefore still cannot satisfy
  // two duplicated slots/cards in the same week.
  const matches = allocateEraMatches(weeklyEras, totals, 1)

  const newlyLitEraIds: string[] = []
  for (const era of weeklyEras) {
    const done = era.tracks.filter((_t, index) => eraCatalogTrackDone(matches, era.id, index)).length
    if (done < era.tracks.length || stored.has(era.id)) continue
    const { data: inserted, error } = await supabase.from('rc_agent_lit_eras')
      .insert({ agent_no: agentNo, era_id: era.id, week_key: weekKey })
      .select('era_id, lit_at, used_at').maybeSingle()
    if (!error && inserted) {
      stored.set(era.id, inserted)
      newlyLitEraIds.push(era.id)
      // The insert above only ever succeeds once per agent/era/week (see
      // the `stored.has(era.id)` skip guard just above), so this can't
      // double-log on a repoll either.
      await logFeedEvent(supabase, agentNo, 'era_lit', { eraName: era.name }, `era-lit:${agentNo}:${weekKey}:${era.id}`)
    }
  }

  const eraCards: EraCardView[] = weeklyEras.map((era) => {
    const tracks = era.tracks.map((t, index) => ({
      title: eraTrackTitle(t), done: eraCatalogTrackDone(matches, era.id, index),
    }))
    const done = tracks.filter((t) => t.done).length
    const row: any = stored.get(era.id)
    return {
      id: era.id, name: era.name, icon: era.icon, description: era.description,
      albums: era.albums, done, total: tracks.length, remaining: tracks.length - done,
      status: row ? (row.used_at ? 'used' : 'lit') : 'dark', tracks,
    }
  })

  // Dated birthday keepsakes use the same loop and one generic atomic RPC.
  // Future member birthdays are added to birthday-eras.ts rather than
  // copying this claim/progress/charge flow again.
  for (const event of BIRTHDAY_ERA_EVENTS) {
    const birthdayActive = isBirthdayEventDate(event, currentKstDate)
    const birthdayRow = birthdayRows.get(event.id)
    if (!birthdayActive && !birthdayRow) continue

    const birthdayEntries = birthdayTrackEntries(event)
    // A multi-day window pools every active day's plays together — someone
    // who streamed half the album on day one and the rest on day two still
    // gets full credit, not two partial days that never add up.
    const eventTotals = new Map<string, number>()
    for (const [date, dayTotals] of birthdayTotalsByDate) {
      if (!isBirthdayEventDate(event, date)) continue
      for (const [key, count] of dayTotals) eventTotals.set(key, (eventTotals.get(key) || 0) + count)
    }
    const birthdayMatches = allocateTrackHits(birthdayEntries, eventTotals, 1)
    let claimed = !!birthdayRow
    const birthdayTracks = event.tracks.map((title, index) => ({
      title,
      // Once earned, the permanent card must continue to look completed
      // after its one-day activity falls outside the current week's query.
      done: claimed || (birthdayMatches.get(`${event.id}:${index}`) || 0) >= 1,
    }))
    const birthdayDone = birthdayTracks.filter((track) => track.done).length
    if (birthdayActive && !claimed && birthdayDone === birthdayTracks.length && event.roomGift) {
      // roomGift events: the card pays its hours only (see birthday-eras.ts).
      const { data, error } = await supabase.rpc('rc_claim_birthday_charge', {
        p_agent_no: agentNo,
        p_event_id: event.id,
        p_event_date: event.date,
        p_era_name: event.cardName,
        p_reward_hours: event.rewardHours,
        p_event_date_end: event.dateEnd || event.date,
      })
      claimed = !error && data === true
      if (claimed) newlyLitEraIds.push(event.id)
    } else if (birthdayActive && !claimed && birthdayDone === birthdayTracks.length) {
      const { data, error } = await supabase.rpc('rc_claim_birthday_era', {
        p_agent_no: agentNo,
        p_event_id: event.id,
        p_event_date: event.date,
        p_era_name: event.cardName,
        p_badge_template_id: event.badgeTemplateId,
        p_reward_hours: event.rewardHours,
        p_event_date_end: event.dateEnd || event.date,
      })
      claimed = !error && data === true
      if (claimed) newlyLitEraIds.push(event.id)
    }
    // Encore — a second, rarer badge for anyone who keeps streaming past
    // their own 13/13: every track counted at least ENCORE_THRESHOLD times
    // within the same event window. rc_award_badge is idempotent, so this
    // just re-checks on every poll rather than needing its own claim/dedup
    // row the way the primary card does.
    let encoreProgress: { done: number; total: number } | null = null
    if (event.encoreBadgeTemplateId) {
      const encoreMatches = allocateTrackHits(birthdayEntries, eventTotals, BIRTHDAY_LIGHTS_PER_TRACK)
      const encoreDoneCount = birthdayEntries.filter(
        (entry) => (encoreMatches.get(entry.id) || 0) >= BIRTHDAY_LIGHTS_PER_TRACK,
      ).length
      encoreProgress = { done: encoreDoneCount, total: birthdayEntries.length }
      if (encoreDoneCount === birthdayEntries.length) {
        await supabase.rpc('rc_award_badge', {
          p_agent_no: agentNo, p_template_id: event.encoreBadgeTemplateId, p_scope_id: null,
        })
      }
    }
    eraCards.unshift({
      id: event.id,
      name: event.cardName,
      icon: event.icon,
      description: event.description,
      albums: event.albums,
      done: claimed ? event.tracks.length : birthdayDone,
      total: event.tracks.length,
      remaining: claimed ? 0 : event.tracks.length - birthdayDone,
      status: claimed ? 'keepsake' : 'dark',
      tracks: claimed ? birthdayTracks.map((track) => ({ ...track, done: true })) : birthdayTracks,
      isSpecial: true,
      member: event.member,
      ...(event.roomGift ? { roomGift: true } : {}),
      reward: event.roomGift
        ? `+${event.rewardHours}h ARMY Bomb charge`
        : `${event.member} Birthday Badge · +${event.rewardHours}h ARMY Bomb charge`,
      encoreProgress,
    })
  }

  // Love Is Blind Special Era: today's streams (already in `rows`) against
  // the agent's mode target. Reaching it credits +20 XP at once (one marker
  // row per agent per KST day, then the ledger's own per-day dedup key) and
  // makes the card ready ('lit'). The full charge is paid only when the
  // agent taps Use (useLitEra -> useLibSpecialEra) the same KST day; an
  // unused ready card expires at 00:00 KST, when the count starts from 0.
  if (mode !== undefined && isLibSpecialDay(currentKstDate)) {
    const target = libSpecialTarget(mode)
    const libClaimed = !!libClaimRow
    const goalMet = libStreamsToday >= target
    if (goalMet && !libXpRow) {
      const { data: marker, error: markerError } = await supabase.from('rc_agent_lit_eras')
        .insert({ agent_no: agentNo, era_id: LIB_SPECIAL_XP_MARKER, week_key: libDayKey, used_at: new Date().toISOString() })
        .select('era_id').maybeSingle()
      if (!markerError && marker) {
        await supabase.from('rc_xp_ledger').upsert({
          agent_no: agentNo, amount: LIB_SPECIAL_XP, source: 'lib_special_era',
          dedup_key: `lib-special:${agentNo}:${currentKstDate}`, meta: { kstDate: currentKstDate },
        }, { onConflict: 'dedup_key', ignoreDuplicates: true })
        if (!libClaimed) newlyLitEraIds.push(LIB_SPECIAL_ERA_ID)
      }
    }
    const libReady = !libClaimed && goalMet
    const specials = eraCards.filter((card) => card.isSpecial).length
    eraCards.splice(specials, 0, {
      id: LIB_SPECIAL_ERA_ID,
      name: 'Love Is Blind',
      icon: '🙈',
      description: 'Special Era · daily reset at 00:00 KST.',
      albums: ['Love Is Blind'],
      done: libClaimed ? target : Math.min(libStreamsToday, target),
      total: target,
      remaining: libClaimed ? 0 : Math.max(0, target - libStreamsToday),
      status: libClaimed ? 'used' : libReady ? 'lit' : 'dark',
      tracks: [{ title: 'Love Is Blind', done: libClaimed }],
      isSpecial: true,
      daily: true,
      mode: String(mode || 'easy'),
      reward: `+${LIB_SPECIAL_XP} XP · full ARMY Bomb charge`,
    })
  }
  return { eraCards, newlyLitEraIds }
}

/** Golden Corner is a read-only community view over the Birthday Era Card's
 * existing source of truth. Each agent can contribute at most one light per
 * configured track on the event date, so reopening the UI, repeated syncs,
 * and repeat streams cannot add anything extra. */
// Every Defender (1+ counted play during the event window) gets this once
// the CITY finishes the room, regardless of whether they personally
// completed their own 13/13 card — that's the separate, rarer
// event_jk_birthday_2026 badge. rc_award_badge is itself idempotent
// (upsert on agent_no+badge_id), so calling it again on every later poll
// once the condition holds is safe — no separate dedup needed here.
const GOLDEN_DEFENDER_BADGE_ID = 'event_jk_golden_defender_2026'
// Raised 2026-09-01 to 1000 (from 260, then 910) when the community total
// started also counting Encore-level replays (a track can now be worth up
// to ENCORE_THRESHOLD lights instead of a flat 1) — a deliberate round
// number the site owner picked, not derived from the new counting math.
const GOLDEN_CORNER_TARGET = 1000
// A fixed target, like Golden Corner: joining the event must only move the
// shared percentage forward. 1013 for 10/13, Jimin's birthday (site owner's
// call, 2026-10-13, raised from 500 before any completion was recorded).
const SERENDIPITY_ROOM_TARGET = 1013
// How many counted plays per track "streaming it again" needs for the
// Encore badge (see event.encoreBadgeTemplateId above).

async function computeBirthdayRoom(
  supabase: SupabaseDB, content: GameContent, agentNo: string,
  eventId: string, name: string, target: number, includeGiftClaimPeriod = false,
): Promise<{ view: GoldenCornerView; yourLit: number; live: boolean } | null> {
  const today = todayKst()
  // Golden Corner calls without includeGiftClaimPeriod: exactly the event
  // window, as before. Either way the activity read below is the event
  // window's own rows, so nothing after the event can add to it.
  const event = BIRTHDAY_ERA_EVENTS.find((entry) => entry.id === eventId &&
    (isBirthdayEventDate(entry, today) || (includeGiftClaimPeriod && isBirthdayGiftClaimDate(entry, today))))
  if (!event) return null

  const { data: rows } = await supabase.from('rc_daily_activity')
    .select('agent_no, track_counts')
    .gte('kst_date', event.date).lte('kst_date', event.dateEnd || event.date)
  const allow: string[] = content.config.bts_artists || []
  const overrides = trackArtistOverrides(content)

  // A multi-day window returns up to one row per agent per active day —
  // merge them before scoring, or someone active on both days would get
  // double-counted as two separate partial agents instead of one.
  const perAgentCounted = new Map<string, Map<string, number>>()
  for (const row of rows || []) {
    let bucket = perAgentCounted.get(row.agent_no)
    if (!bucket) { bucket = new Map(); perAgentCounted.set(row.agent_no, bucket) }
    for (const [key, value] of Object.entries(row.track_counts || {})) {
      const counted = countedArtistPlays((value as any)?.a, allow, key, overrides)
      if (counted) bucket.set(key, (bucket.get(key) || 0) + counted)
    }
  }

  const entries = birthdayTrackEntries(event)
  let communityLights = 0
  let agents = 0
  let completed = 0
  let yourLit = 0
  let yourLightUnits = 0
  for (const [countedAgentNo, totals] of perAgentCounted) {
    const matched = allocateTrackHits(entries, totals, 1)
    const lit = entries.filter((entry) => (matched.get(entry.id) || 0) >= 1).length
    // Extending the community total to count a second play too (not just
    // whether a track was ever lit): allocateTrackHits(..., ENCORE_THRESHOLD)
    // caps each entry's assigned count at ENCORE_THRESHOLD, so summing it
    // across all 13 tracks gives "how many lights this agent contributed"
    // (0-2 per track) without a separate cap of our own to get wrong.
    const encoreMatched = allocateTrackHits(entries, totals, BIRTHDAY_LIGHTS_PER_TRACK)
    const lightUnits = entries.reduce((sum, entry) => sum + (encoreMatched.get(entry.id) || 0), 0)
    communityLights += lightUnits
    if (lit > 0) agents++
    if (lit >= entries.length) completed++
    if (countedAgentNo === agentNo) { yourLit = lit; yourLightUnits = lightUnits }
  }

  return {
    view: {
      eventId: event.id,
      name,
      date: event.date,
      communityLights,
      target,
      agents,
      completed,
      yourLightUnits,
    },
    yourLit,
    live: isBirthdayEventDate(event, today),
  }
}

async function computeGoldenCorner(
  supabase: SupabaseDB, content: GameContent, agentNo: string,
): Promise<GoldenCornerView | null> {
  const result = await computeBirthdayRoom(
    supabase, content, agentNo, 'jk-golden-birthday-2026', 'Golden Corner', GOLDEN_CORNER_TARGET,
  )
  if (!result) return null

  // The city-wide surprise: any Defender still gets a badge for having
  // helped, once the room the whole City was working on actually finishes.
  if (result.view.communityLights >= GOLDEN_CORNER_TARGET && result.yourLit > 0) {
    await supabase.rpc('rc_award_badge', {
      p_agent_no: agentNo, p_template_id: GOLDEN_DEFENDER_BADGE_ID, p_scope_id: null,
    })
  }

  return result.view
}

const JIMIN_BIRTHDAY_EVENT_ID = 'jimin-muse-birthday-2026'

/** Jimin Birthday Room: the same shared room computation as Golden Corner,
 * plus the roomGift path. The first time the community total reaches the
 * target, that is recorded once in rc_birthday_room_completions; from then
 * on the room reads complete no matter what the activity rows later say. */
async function computeSerendipityRoom(
  supabase: SupabaseDB, content: GameContent, agentNo: string,
): Promise<SerendipityRoomView | null> {
  const event = BIRTHDAY_ERA_EVENTS.find((entry) => entry.id === JIMIN_BIRTHDAY_EVENT_ID)
  if (!event?.roomGift) return null
  const result = await computeBirthdayRoom(
    supabase, content, agentNo, JIMIN_BIRTHDAY_EVENT_ID, 'Jimin Birthday Room', SERENDIPITY_ROOM_TARGET, true,
  )
  if (!result) return null

  let { data: completion } = await supabase.from('rc_birthday_room_completions')
    .select('community_lights').eq('event_id', event.id).maybeSingle()
  if (!completion && result.view.communityLights >= SERENDIPITY_ROOM_TARGET) {
    await supabase.from('rc_birthday_room_completions').upsert({
      event_id: event.id, community_lights: result.view.communityLights, target: SERENDIPITY_ROOM_TARGET,
    }, { onConflict: 'event_id', ignoreDuplicates: true })
    const reread = await supabase.from('rc_birthday_room_completions')
      .select('community_lights').eq('event_id', event.id).maybeSingle()
    completion = reread.data
  }
  const complete = !!completion

  const { data: claim } = await supabase.from('rc_birthday_gift_claims')
    .select('badge_ids, wings, charge_cells, card_complete').eq('event_id', event.id).eq('agent_no', agentNo).maybeSingle()
  const base = {
    roomBadgeId: event.roomGift.roomBadgeTemplateId, cardBadgeId: event.badgeTemplateId,
    wings: event.roomGift.wings, chargeCells: event.roomGift.chargeCells,
  }
  const gift: BirthdayGiftView = claim
    ? { ...base, state: 'claimed', badgeIds: claim.badge_ids || [], wings: claim.wings, chargeCells: claim.charge_cells, cardComplete: !!claim.card_complete }
    : !complete ? { ...base, state: 'locked' }
    : result.view.yourLightUnits > 0 ? { ...base, state: 'ready' }
    : { ...base, state: 'ineligible' }

  // After the event only an agent with an unopened gift still sees the room.
  if (!result.live && gift.state !== 'ready') return null

  return {
    ...result.view,
    communityLights: complete
      ? Math.max(result.view.communityLights, Number(completion?.community_lights) || 0, SERENDIPITY_ROOM_TARGET)
      : result.view.communityLights,
    live: result.live,
    complete,
    gift,
  }
}

/** Opens the agent's Jimin Day Gift. The client sends only its agent number;
 * the contribution passed to the RPC is this server's own computation from
 * the event window's activity, and the RPC itself checks the recorded room
 * completion, the claim period, the agent's own Era Card claim row, and any
 * existing claim (returned unchanged on a repeat). */
export async function claimBirthdayGift(supabase: SupabaseDB, content: GameContent, agentNo: string) {
  const event = BIRTHDAY_ERA_EVENTS.find((entry) => entry.id === JIMIN_BIRTHDAY_EVENT_ID)
  if (!event?.roomGift) return { success: false, error: 'no_gift' }
  const room = await computeSerendipityRoom(supabase, content, agentNo)
  if (!room) return { success: false, error: 'gift_unavailable' }
  if (room.gift.state === 'claimed') return { success: true, gift: room.gift }
  const { data, error } = await supabase.rpc('rc_claim_birthday_room_gift', {
    p_agent_no: agentNo,
    p_event_id: event.id,
    p_event_date: event.date,
    p_event_date_end: event.dateEnd || event.date,
    p_lights: room.yourLightUnits,
    p_room_badge_id: event.roomGift.roomBadgeTemplateId,
    p_card_badge_id: event.badgeTemplateId,
    p_wings: event.roomGift.wings,
    p_charge_cells: event.roomGift.chargeCells,
  })
  if (error) return { success: false, error: error.message }
  if (data?.state !== 'claimed') return { success: false, error: `gift_${data?.state || 'unavailable'}` }
  return {
    success: true,
    gift: {
      ...room.gift, state: 'claimed', badgeIds: data.badgeIds || [],
      wings: data.wings, chargeCells: data.chargeCells, cardComplete: !!data.cardComplete,
    },
  }
}

export interface AgentChargeView {
  hoursRemaining: number
  isDark: boolean
  autoFeed: boolean
  chargeCells: number
  // Lifetime totals, not just the current wallet balance — see
  // lifetimeChargeCellsEarned's own doc comment for why these exist. Two
  // agents in a row reported "Charge Cells not increasing" when the real
  // cause was auto-feed (or a manual feed) spending each cell within
  // moments of it being earned: the math was right, the wallet just never
  // sat above 0 long enough to look like it moved. chargeCells alone can't
  // tell that story; these two together can ("47 earned, 45 fed, 2 on
  // hand" instead of just "2").
  chargeCellsEarned: number
  chargeCellsSpent: number
  litEras: string[] // ready card ids; retained for older clients
  eraCards: EraCardView[]
  newlyLitEraIds: string[]
  // The real, current streak_freeze_charges count — after any blackout
  // rescue this same call already spent. handlers.ts's buildState reads
  // this instead of its own stale pre-request player.streak_freeze_charges
  // snapshot before calling computeStreak, which spends from (and blindly
  // overwrites) the same pooled counter: without it, a blackout rescue and
  // a streak-gap freeze landing in the same request would have one spend
  // silently erase the other, handing back a charge that was legitimately
  // spent moments earlier in the very same call.
  freezeChargesRemaining: number
  // Present once this agent is 7+ days since the Bomb was last fed
  // (or since joining, if it has never been fed once) — a
  // deliberately SEPARATE clock from isDark/blackout above. isDark tracks
  // charged_until running out, which Auto Feed alone can keep from ever
  // happening; this tracks the authoritative last_fed_at activity used by
  // the cleanup rule (see migrations/20260826140000_rc_atomic_last_fed_at.sql).
  // null once the 14-day mark passes — by then the nightly cleanup job has
  // either already deleted the account or is about to, and there's nothing
  // left for a warning to accomplish.
  deletionWarning: { daysInactive: number; daysLeft: number } | null
  // Always present while the agent file exists. This is the same
  // last_fed_at clock the cleanup job uses, exposed before the warning stage
  // so the City Bomb can act like a small health meter instead of surprising
  // an agent on day seven.
  feedHealth: { daysSinceFeed: number; daysLeft: number; lastFedAt: string } | null
  goldenCorner: GoldenCornerView | null
  serendipityRoom: SerendipityRoomView | null
}

/** Same authoritative rc_agent_charge.last_fed_at rule used by
 *  rc_inactive_agent_candidates() for the actual deletion. The timestamp is
 *  written inside each charge RPC's transaction, so a successful manual
 *  feed, auto-feed, or Lit Era use cannot be missed because a later activity
 *  feed insert failed (the bug that could falsely delete an active agent).
 *  The old bomb_fed event is retained only as a legacy fallback for rows that
 *  predate the atomic timestamp migration.
 *
 *  A verified vote proof also resets the clock (migration
 *  20261101090000): the days run from the later of the last charge and the
 *  last verified vote. lastFedAt stays the real charge time — the Bora
 *  meter's "FED 3D AGO" means fed. */
async function bombFeedHealth(supabase: SupabaseDB, agentNo: string): Promise<{ daysSinceFeed: number; daysLeft: number; lastFedAt: string } | null> {
  const [{ data: charge }, { data: legacyLastFed }, { data: agent }, { data: lastVote }] = await Promise.all([
    supabase.from('rc_agent_charge').select('last_fed_at').eq('agent_no', agentNo).maybeSingle(),
    supabase.from('rc_feed_events')
      .select('created_at').eq('agent_no', agentNo).eq('event_type', 'bomb_fed')
      .order('created_at', { ascending: false }).limit(1).maybeSingle(),
    supabase.from('rc_agents').select('created_at').eq('agent_no', agentNo).maybeSingle(),
    supabase.from('rc_campaign_proofs')
      .select('verified_at, submitted_at').eq('agent_no', agentNo).eq('status', 'verified')
      .order('verified_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle(),
  ])
  const fedIso = charge?.last_fed_at || legacyLastFed?.created_at || agent?.created_at
  if (!fedIso) return null
  const voteIso = lastVote?.verified_at || lastVote?.submitted_at || null
  const sinceIso = voteIso && new Date(voteIso).getTime() > new Date(fedIso).getTime() ? voteIso : fedIso
  // Time on leave doesn't count — same exclusion rc_inactive_agent_candidates
  // applies, so the meter and the actual deletion rule can't disagree.
  const sinceMs = new Date(sinceIso).getTime()
  const onLeaveMs = await leaveOverlapMs(supabase, agentNo, sinceMs, Date.now())
  const daysInactive = Math.max(0, (Date.now() - sinceMs - onLeaveMs) / DAY_MS)
  return {
    daysSinceFeed: Math.floor(daysInactive),
    daysLeft: Math.max(0, Math.ceil(14 - daysInactive)),
    lastFedAt: fedIso,
  }
}

/** Lifetime Charge Cells earned, straight off rc_players — a counter that
 *  only ever grows, incremented inside the same locked unit that grants the
 *  cells (rc_credit_charge_cells, migration 049). The current wallet balance
 *  (rc_players.charge_cells) is the only thing that ever goes back down, and
 *  only ever from a feed (see the two rc_*_charge_feed RPCs — there is no
 *  other spend path and no refund path), which makes "spent so far" a pure
 *  subtraction: earned - on hand, no separate ledger needed.
 *
 *  This used to SUM rc_player_districts.charge_cells_awarded instead, which
 *  undercounted two ways. A district attempt that misses its 7-day deadline
 *  has its row deleted outright (handlers.ts) so the agent can start over
 *  with a clean insert — taking the awarded record with it while the granted
 *  cells stay in the wallet. And before rc_credit_charge_cells became atomic,
 *  overlapping polls could double-credit the wallet while the baseline
 *  advanced once. Four agents ended up holding more cells than the sum could
 *  account for, rendering as "18 earned all-time · 0 fed so far" next to a
 *  wallet of 19 — precisely the contradiction this display exists to remove.
 *  A counter that lives on the player, not on rows that get deleted, cannot
 *  drift from the wallet either way. */
async function lifetimeChargeCellsEarned(supabase: SupabaseDB, agentNo: string): Promise<{ earned: number; deducted: number }> {
  // sweep_cells_deducted: Signal Sweep missed-day deductions net of refunds
  // (rc_settle_sweep_day / rc_refund_sweep_day). They leave the wallet too,
  // but were never fed to the Bomb, so "fed so far" leaves them out.
  const { data } = await supabase.from('rc_players').select('lifetime_charge_cells, sweep_cells_deducted').eq('agent_no', agentNo).maybeSingle()
  return { earned: data?.lifetime_charge_cells || 0, deducted: data?.sweep_cells_deducted || 0 }
}

/**
 * The one function handlers.ts calls each poll: catches up auto-feed,
 * activates newly completed Era Cards, evaluates blackout consequences
 * (with the streak-freeze rescue), and returns the current view. Every
 * write here is idempotent — a repeat poll with nothing new to do just
 * re-reads the same state back.
 */
export async function getAgentChargeView(supabase: SupabaseDB, content: GameContent, agentNo: string): Promise<AgentChargeView> {
  // Two reads of different tables, neither depending on the other.
  const [row, { data: player }] = await Promise.all([
    getOrCreateRow(supabase, agentNo),
    supabase.from('rc_players').select('charge_cells, streak_freeze_charges, mode').eq('agent_no', agentNo).maybeSingle(),
  ])
  let cells = player?.charge_cells || 0
  let freezes = player?.streak_freeze_charges || 0
  const now = Date.now()
  let chargedUntilMs = row.charged_until ? new Date(row.charged_until).getTime() : null

  // Auto-feed: retroactively bridge the gap since it last ran dark, as if
  // it had been checked continuously — same "compute at read time" shape
  // as everything else here, not a live background process.
  //
  // chargedUntilMs === null means never fed even once, not "ran dark" —
  // this file's own header comment says so, and the UI promises auto-feed
  // only spends "the moment it runs dark." Requiring chargedUntilMs !== null
  // here (rather than treating null the same as expired) is what makes that
  // true: without it, a brand-new agent who has auto-feed on and earns
  // their first Charge Cell before ever manually feeding would have that
  // cell silently spent — Math.ceil(0 / X) || 1 still charges a full cell
  // for a zero-length gap — with no feed animation or toast, before they
  // were ever actually dark.
  // rc_auto_feed_charge (migrations/…_rc_atomic_charge_feed.sql) does the
  // gap math and the charge_cells/charged_until writes as one locked unit —
  // same "prevent double spends from two taps or devices" reasoning
  // rc_use_lit_era already gets below. This JS-side condition is just a
  // cheap early-exit so a poll that clearly has nothing to do skips the RPC
  // round-trip; the RPC re-checks all of it itself and is the real guard.
  if (row.auto_feed && cells > 0 && chargedUntilMs !== null && chargedUntilMs <= now) {
    const { data, error } = await supabase.rpc('rc_auto_feed_charge', {
      p_agent_no: agentNo, p_hours_per_cell: HOURS_PER_CHARGE_CELL,
    })
    const result = !error && Array.isArray(data) ? data[0] : null
    if (result?.did_feed) {
      chargedUntilMs = new Date(result.charged_until).getTime()
      cells = result.cells_remaining
    }
  }

  // The four reads below the blackout evaluation don't depend on it or on
  // each other: era cards read rc_daily_activity + rc_era_* rows, the
  // lifetime counter is a column the blackout path never touches, feed
  // health reads last_fed_at (the blackout path updates other columns of
  // that row), Golden Corner reads its own tables. Start them now and
  // await them after the blackout logic, which itself stays sequential.
  const laterReads = Promise.all([
    computeWeeklyEraCards(supabase, content, agentNo, player?.mode ?? null),
    lifetimeChargeCellsEarned(supabase, agentNo),
    bombFeedHealth(supabase, agentNo),
    computeGoldenCorner(supabase, content, agentNo),
    computeSerendipityRoom(supabase, content, agentNo),
  ])

  const isDark = chargedUntilMs === null ? false : chargedUntilMs <= now
  let blackoutStartMs = row.blackout_started_at ? new Date(row.blackout_started_at).getTime() : null
  let softResetAt = row.soft_reset_at
  let fullResetAt = row.full_reset_at

  if (isDark && chargedUntilMs !== null) {
    if (blackoutStartMs === null) {
      blackoutStartMs = chargedUntilMs
      await supabase.from('rc_agent_charge').update({ blackout_started_at: new Date(chargedUntilMs).toISOString() }).eq('agent_no', agentNo)
    }
    let daysDark = (now - blackoutStartMs) / DAY_MS

    if (!softResetAt) {
      const rescued = await rescueWithFreezes(supabase, agentNo, freezes, daysDark, SOFT_RESET_DAYS)
      freezes = rescued.freezesLeft
      daysDark = rescued.daysDark
      if (daysDark >= SOFT_RESET_DAYS) {
        await softReset(supabase, content, agentNo)
        softResetAt = new Date().toISOString()
        await supabase.from('rc_agent_charge').update({ soft_reset_at: softResetAt }).eq('agent_no', agentNo)
      }
    }

    if (!fullResetAt) {
      const rescued = await rescueWithFreezes(supabase, agentNo, freezes, daysDark, FULL_RESET_DAYS)
      freezes = rescued.freezesLeft
      daysDark = rescued.daysDark
      if (daysDark >= FULL_RESET_DAYS) {
        await fullReset(supabase, agentNo)
        fullResetAt = new Date().toISOString()
        await supabase.from('rc_agent_charge').update({ full_reset_at: fullResetAt }).eq('agent_no', agentNo)
      }
    }
  } else if (row.blackout_started_at) {
    // Charged again — clear the blackout record so the next dark spell
    // starts its own fresh clock instead of inheriting this one's age.
    await supabase.from('rc_agent_charge').update({ blackout_started_at: null, soft_reset_at: null, full_reset_at: null }).eq('agent_no', agentNo)
  }

  const [weekly, lifetime, feedHealth, goldenCorner, serendipityRoom] = await laterReads
  const earned = lifetime.earned
  const deletionWarning = feedHealth && feedHealth.daysSinceFeed >= 7 && feedHealth.daysLeft > 0
    ? { daysInactive: feedHealth.daysSinceFeed, daysLeft: feedHealth.daysLeft }
    : null

  return {
    hoursRemaining: chargedUntilMs ? Math.max(0, (chargedUntilMs - now) / HOUR_MS) : 0,
    isDark,
    autoFeed: row.auto_feed,
    chargeCells: cells,
    chargeCellsEarned: earned,
    chargeCellsSpent: Math.max(0, earned - cells - lifetime.deducted),
    litEras: weekly.eraCards.filter((e) => e.status === 'lit').map((e) => e.id),
    eraCards: weekly.eraCards,
    newlyLitEraIds: weekly.newlyLitEraIds,
    freezeChargesRemaining: freezes,
    deletionWarning,
    feedHealth,
    goldenCorner,
    serendipityRoom,
  }
}

/** Consume one ready weekly Era Card for emergency power. The database RPC
 * marks it used and extends charge in one transaction, preventing double
 * spends from two taps or devices. */
/** Use today's ready Love Is Blind Special Era Card: the full charge. The
 *  server recounts today's streams against the agent's current mode first,
 *  and rc_claim_lib_special_day pays at most once per agent per KST day. Its
 *  +XP insert shares the per-day dedup key with the automatic credit, so it
 *  never pays the 20 XP a second time. */
async function useLibSpecialEra(supabase: SupabaseDB, agentNo: string) {
  const today = todayKst()
  if (!isLibSpecialDay(today)) return { success: false, error: 'era_card_not_ready' }
  const [{ data: player }, { data: day }] = await Promise.all([
    supabase.from('rc_players').select('mode').eq('agent_no', agentNo).maybeSingle(),
    supabase.from('rc_daily_activity').select('track_counts').eq('agent_no', agentNo).eq('kst_date', today).maybeSingle(),
  ])
  if (libStreamsInBucket(day?.track_counts) < libSpecialTarget(player?.mode)) return { success: false, error: 'era_card_not_ready' }
  const { data, error } = await supabase.rpc('rc_claim_lib_special_day', {
    p_agent_no: agentNo, p_kst_date: today, p_start: LIB_SPECIAL_START, p_end: LIB_SPECIAL_END,
    p_xp: LIB_SPECIAL_XP, p_hours: LIB_SPECIAL_HOURS,
  })
  if (error) return { success: false, error: error.message }
  if (data !== true) return { success: false, error: 'era_card_not_ready' }
  const { data: charge } = await supabase.from('rc_agent_charge').select('charged_until').eq('agent_no', agentNo).maybeSingle()
  return { success: true, eraId: LIB_SPECIAL_ERA_ID, fullCharge: true, chargedUntil: charge?.charged_until || null }
}

export async function useLitEra(supabase: SupabaseDB, content: GameContent, agentNo: string, eraId: string) {
  eraId = String(eraId || '').trim().toLowerCase()
  if (eraId === LIB_SPECIAL_ERA_ID) return useLibSpecialEra(supabase, agentNo)
  const currentKstDate = todayKst()
  if (!ERA_CATALOG.some((e) => e.id === eraId) && !isWeeklyBirthdayEraId(eraId, currentKstDate)) {
    return { success: false, error: 'unknown_era' }
  }

  // A completion may have landed since the last game-state poll. Recompute
  // first so a genuinely completed card can be used immediately.
  await computeWeeklyEraCards(supabase, content, agentNo)
  const weekKey = kstWeekKey(todayKst())
  const { data, error } = await supabase.rpc('rc_use_lit_era', {
    p_agent_no: agentNo, p_era_id: eraId, p_week_key: weekKey, p_hours: HOURS_PER_LIT_ERA,
  })
  if (error) return { success: false, error: error.message }
  if (!data) return { success: false, error: 'era_card_not_ready' }
  return { success: true, eraId, hoursAdded: HOURS_PER_LIT_ERA, chargedUntil: data }
}

/** Spends Charge Cells to extend charged_until — stacks forward from
 *  whichever is later, current expiry or now, same "adding wood extends the
 *  fire further, doesn't reset it" logic as feeding an actual fire.
 *  rc_feed_charge does the check-and-spend atomically (same "prevent double
 *  spends from two taps or devices" reasoning as rc_use_lit_era) — a plain
 *  JS read-then-write here could otherwise lose a deduction to a
 *  concurrent auto-feed check landing at the same instant. */
export async function feedCharge(supabase: SupabaseDB, agentNo: string, cellsToSpend: number) {
  cellsToSpend = Math.max(0, Math.floor(cellsToSpend))
  if (!cellsToSpend) return { success: false, error: 'invalid_amount' }

  await getOrCreateRow(supabase, agentNo) // ensures a row exists for the RPC's upsert to find/update
  const { data, error } = await supabase.rpc('rc_feed_charge', {
    p_agent_no: agentNo, p_cells_to_spend: cellsToSpend, p_hours_per_cell: HOURS_PER_CHARGE_CELL,
  })
  if (error) return { success: false, error: error.message }
  const row = Array.isArray(data) ? data[0] : null
  if (!row) return { success: false, error: 'not_enough_charge_cells' }
  const hoursAdded = cellsToSpend * HOURS_PER_CHARGE_CELL
  // Unlike the feed's other event types, feeding is a real, repeatable
  // action (not a one-time completion) — rc_feed_charge's own atomicity is
  // what prevents a double-spend, so this dedup_key just needs to be unique
  // per call, not tied to a natural "only once ever" identity.
  await logFeedEvent(supabase, agentNo, 'bomb_fed', { hoursAdded },
    `bomb-fed:${agentNo}:${Date.now()}`)
  return { success: true, hoursAdded, chargedUntil: row.charged_until }
}

export async function setAutoFeed(supabase: SupabaseDB, agentNo: string, on: boolean) {
  await getOrCreateRow(supabase, agentNo)
  await supabase.from('rc_agent_charge').update({ auto_feed: on }).eq('agent_no', agentNo)
  return { success: true, autoFeed: on }
}

/** Read-only wrapper for the Personal Charge sheet's own refresh after
 *  feeding/toggling auto-feed — avoids re-fetching the entire getGameState
 *  payload just to redraw one small screen, same reasoning as
 *  magic-shop.ts's getMagicShop(). */
export async function getAgentCharge(supabase: SupabaseDB, content: GameContent, agentNo: string) {
  const view = await getAgentChargeView(supabase, content, agentNo)
  return { success: true, charge: view }
}
