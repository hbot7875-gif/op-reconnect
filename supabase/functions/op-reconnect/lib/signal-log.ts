// BOTZ in-game — "now playing" + recent streams, from whatever source the
// agent already has linked. Reuses fetchStreamRows (same source resolution
// startDistrict/getGameState already use) rather than a second ingest path.

import { frozenDistrictDates } from './leave.ts'
import type { SupabaseDB } from './config.ts'
import { loadContent, limits, trackArtistOverrides } from './config.ts'
import { fetchStreamRows, streamFreshness } from './streams.ts'
import type { StreamRow } from './streams.ts'
import { normalizeKey, normKeyFull, countedArtistPlays, bucketArtist } from './text.ts'
import { todayKst, kstDateOf, kstDayBounds } from './kst.ts'
import { districtProgress } from './districts.ts'
import { getBackupOverlay } from './backup-pass.ts'
import { BIRTHDAY_ERA_EVENTS, BIRTHDAY_LIGHTS_PER_TRACK, birthdayTrackEntries, isBirthdayEventDate } from './birthday-eras.ts'
import { allocateTrackHits } from './era-match.js'
import { annotateBotzStreams, botzDistrictStillNeeded, botzSourceSetup, botzTrackingState } from './botz-rules.js'
import { resolveReconnectStatus } from './reconnect-goal.ts'
import { flagStreamRows, findPossibleAlts, flagExcessStreamDays, countIngestionDuplicates, canonicalStreamResult } from './police-check.ts'
import { suggestedModeFor } from './mode-guard.ts'
import { resolveEquippedBadges } from './badge-profile.ts'
import { RECELEBRATE_EVENT_ID } from './recelebrate-tracks.js'

export async function getSignalLog(supabase: SupabaseDB, params: Record<string, unknown>) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const [{ data: agentRow }, { data: playerRow }] = await Promise.all([
    supabase.from('rc_agents')
      .select('agent_no, lb_username, stream_source_preference, statsfm_username, musicat_public_id, scrobble_pin')
      .eq('agent_no', agentNo).maybeSingle(),
    supabase.from('rc_players')
      .select('equipped_badge_id, avatar_crop')
      .eq('agent_no', agentNo).maybeSingle(),
  ])
  if (!agentRow) return { success: false, error: 'Agent not found' }

  // BOTZ uses the same equipped Badge Collection artwork and framing as the
  // City HUD/Agent ID. Legacy icon-only badges intentionally resolve to null
  // and use BOTZ's normal fallback instead of pretending they have a photo.
  const equippedBadgeArtwork = playerRow?.equipped_badge_id
    ? (await resolveEquippedBadges(supabase, [{
        agentNo,
        badgeId: playerRow.equipped_badge_id,
      }])).get(agentNo) || null
    : null

  const content = await loadContent(supabase)
  const allowlist: string[] = content.config.bts_artists || []
  const overrides = trackArtistOverrides(content)
  const now = Math.floor(Date.now() / 1000)
  const from = now - 86400
  const today = todayKst()
  const earliestDate = kstDateOf(from)
  // Fetch from the start of the earliest visible KST day. This small hidden
  // lead-in lets attribution spend streams that happened earlier that day,
  // so a 23-hour-old row cannot be mislabeled as helping a target that had
  // already filled before the rolling 24h feed begins.
  const attributionFrom = kstDayBounds(earliestDate).fromTs

  const [{ rows, ok }, activeRes, rollupRes, battleRes] = await Promise.all([
    fetchStreamRows(supabase, agentRow, attributionFrom, now, limits(content).lbMaxPages),
    supabase.from('rc_player_districts')
      .select('district_id, goals, baseline, activated_at')
      .eq('agent_no', agentNo).eq('status', 'active').maybeSingle(),
    supabase.from('rc_daily_activity')
      .select('kst_date, track_counts, transmission')
      .eq('agent_no', agentNo).lte('kst_date', today).order('kst_date'),
    // The agent's own rows in the RE:CELEBRATE battle ledger. This is the
    // same ledger the scoreboard adds up, so a stream is tagged here only if
    // it actually counted for their side. Outside the event it comes back
    // empty and nothing is tagged.
    supabase.from('rc_recelebrate_battle_streams')
      .select('listened_at, track_name')
      .eq('event_id', RECELEBRATE_EVENT_ID).eq('agent_no', agentNo)
      .gte('listened_at', attributionFrom),
  ])
  rows.sort((a, b) => b.listened_at - a.listened_at)
  // BOTZ renders this list, and its "jams today" and 24h totals are counted
  // off it. Stats.fm reports one play twice -- once minute-truncated, once
  // second-precise -- so until now a player saw every Stats.fm play of
  // theirs listed twice, with a doubled jam count above it. Measured for
  // one agent on 2026-10-04: 546 stored rows in 24h, 232 of them the same
  // plays reported twice.
  //
  // Same classification the self-check and Moon Station already use, so the
  // three surfaces agree about what a play is. Nothing a player earns moves:
  // rc_daily_activity, XP, goals, districts and the campaign totals are all
  // derived from the rollups below and from rc_scrobbles directly, not from
  // this list.
  // crossSource: false — this list is BOTZ's, and BOTZ counts "jams today"
  // and its 24h totals off it. A play reported by two scrobblers really did
  // reach the ledger twice, and setting the second copy aside here would
  // quietly lower a number the player reads as their own activity. That
  // collapse is review evidence; it belongs to Moon Station, not here. The
  // Stats.fm precision pair still collapses, as it always has: one play
  // written at two precisions is one row of history by any reading.
  const canonical = canonicalStreamResult(rows, undefined, { crossSource: false })
  const ingestionDuplicates = rows.length - canonical.rows.length
  // Keyed on the ledger's own identity for a play: when it was heard, and
  // the track name as the source reported it.
  const battleHits = new Set((battleRes.data || []).map((r: any) => `${r.listened_at}|${r.track_name}`))
  /** True when this play is in the battle ledger under EITHER of its
   *  reported timestamps. The ledger holds the minute-aligned side for some
   *  plays and the second-precision side for others (measured: 1,803
   *  aligned of 26,880 rows), so checking only the surviving row would drop
   *  the RE:CELEBRATE badge from plays that are genuinely in it. */
  const inBattle = (r: StreamRow) =>
    battleHits.has(`${r.listened_at}|${r.track_name}`)
    || (canonical.twins.get(r) || []).some((t) => battleHits.has(`${t.listened_at}|${t.track_name}`))

  const allStreams: any[] = canonical.rows.map((r) => {
    const key = normKeyFull(r.track_name)
    const artistKey = bucketArtist(r.track_name, r.artist_name)
    const eligible = countedArtistPlays({ [artistKey]: 1 }, allowlist, key, overrides) > 0
    return {
      track: r.track_name,
      artist: r.artist_name || null,
      album: r.album_name || null,
      at: r.listened_at,
      key,
      artistKey,
      eligible,
      reason: eligible ? null : 'artist_not_eligible',
      source: botzSourceSetup(agentRow).source,
      recelebrate: inBattle(r)
        ? { id: RECELEBRATE_EVENT_ID, label: 'RE:CELEBRATE' } : null,
    }
  })

  const rollups: any[] = rollupRes.data || []
  const beforeWindow = rollups.filter((r) => r.kst_date < earliestDate)
  const activePd: any = activeRes.data
  let districtContext: any = null
  if (activePd?.goals) {
    const overlay = await getBackupOverlay(supabase, agentNo, activePd.district_id)
    const frozenDates = await frozenDistrictDates(supabase, agentNo, activePd.activated_at)
    const before = districtProgress(activePd.goals, activePd.baseline || {}, beforeWindow, activePd.activated_at, content, overlay, undefined, frozenDates)
    const district = content.districts.find((d) => d.id === activePd.district_id)
    districtContext = {
      id: activePd.district_id,
      label: district?.name || activePd.district_id,
      activeFrom: Math.floor(new Date(activePd.activated_at).getTime() / 1000),
      trackSlots: (activePd.goals.trackGoals || []).map((goal: any) => {
        const progress = before.trackGoals.find((g: any) => g.id === goal.id)
        return { keys: goal.keys, label: goal.label, remaining: Math.max(0, (progress?.target || goal.target) - (progress?.progress || 0)) }
      }),
      albums: (activePd.goals.albumGoals || []).map((album: any) => {
        const progress = before.albums.find((a: any) => a.id === album.id)
        return {
          label: album.label,
          target: progress?.target || album.target,
          cap: album.target,
          bonus: progress?.backup?.bonus || 0,
          slots: album.tracks.map((track: any) => ({
            keys: track.keys,
            label: track.label,
            have: progress?.tracks?.find((t: any) => t.label === track.label)?.have || 0,
          })),
        }
      }),
    }
  }

  const birthdayEvent = BIRTHDAY_ERA_EVENTS.find((event) => isBirthdayEventDate(event, today))
  let birthdayContext: any = null
  let birthdayProgress = 0
  if (birthdayEvent) {
    const entries = birthdayTrackEntries(birthdayEvent)
    const priorTotals = new Map<string, number>()
    for (const day of beforeWindow.filter((r) => r.kst_date >= birthdayEvent.date)) {
      for (const [key, value] of Object.entries(day.track_counts || {})) {
        priorTotals.set(key, (priorTotals.get(key) || 0) + countedArtistPlays((value as any)?.a, allowlist, key, overrides))
      }
    }
    const priorMatches = allocateTrackHits(entries, priorTotals, BIRTHDAY_LIGHTS_PER_TRACK)
    birthdayContext = {
      id: birthdayEvent.id,
      label: birthdayEvent.cardName,
      activeFrom: kstDayBounds(birthdayEvent.date).fromTs,
      activeTo: kstDayBounds(birthdayEvent.dateEnd || birthdayEvent.date).toTs - 1,
      slots: entries.map((entry: any) => ({
        keys: entry.keys,
        credited: priorMatches.get(entry.id) || 0,
        limit: BIRTHDAY_LIGHTS_PER_TRACK,
      })),
    }
  }

  const spent: any = {}
  annotateBotzStreams(allStreams, { district: districtContext, birthday: birthdayContext }, spent)
  const visibleStreams = allStreams.filter((stream) => stream.at >= from)
  const streams = visibleStreams.slice(0, 50)
    .map(({ key: _key, recelebrate: _rc, ...stream }) => stream)
  const todayStreams = allStreams.filter((stream) => kstDateOf(stream.at) === today)
  const helpedToday = todayStreams.filter((stream) => stream.attributions.length > 0)
  const missions: any[] = []
  if (birthdayEvent) {
    const eventTotals = new Map<string, number>()
    for (const day of rollups.filter((r) => r.kst_date >= birthdayEvent.date)) {
      for (const [key, value] of Object.entries(day.track_counts || {})) {
        eventTotals.set(key, (eventTotals.get(key) || 0) + countedArtistPlays((value as any)?.a, allowlist, key, overrides))
      }
    }
    birthdayProgress = [...allocateTrackHits(birthdayTrackEntries(birthdayEvent), eventTotals, 1).values()].filter((n) => n > 0).length
    missions.push({ kind: 'birthday', id: birthdayEvent.id, label: birthdayEvent.cardName, icon: birthdayEvent.icon, progress: birthdayProgress, total: birthdayEvent.tracks.length })
  }
  if (districtContext) {
    missions.push({
      kind: 'district', id: districtContext.id, label: districtContext.label, icon: '📍',
      today: helpedToday.filter((stream) => stream.attributions.some((a: any) => a.kind === 'district')).length,
      // What is left, so "goal already complete" on most jams reads as
      // "nearly there" instead of "BOTZ isn't counting". The team quest is
      // listed separately: it can hold a district open after every solo goal
      // is full, and that is exactly when the attempt lapses unnoticed.
      stillNeeded: botzDistrictStillNeeded(spent.district),
      teamQuestPending: activePd.goals.reconnect
        ? (await resolveReconnectStatus(supabase, content, agentNo, activePd.district_id, activePd.goals.reconnect).catch(() => null))?.done === false
        : false,
    })
  }
  const setup = botzSourceSetup(agentRow)
  const trackingState = botzTrackingState({ setupOk: setup.setupOk, checkOk: ok, hasRecent: visibleStreams.length > 0 })
  const sourceLabels: Record<string, string> = { listenbrainz: 'ListenBrainz', direct: 'Pano / Web Scrobbler', statsfm: 'Stats.fm', musicat: 'Musicat' }

  return {
    success: true,
    profile: {
      equippedBadgeArtwork,
      avatarCrop: playerRow?.avatar_crop || null,
    },
    tracking: { state: trackingState, source: setup.source, sourceLabel: sourceLabels[setup.source], lastReceivedAt: visibleStreams[0]?.at || null },
    lastPlayed: visibleStreams[0] ? { track: visibleStreams[0].track, artist: visibleStreams[0].artist, at: visibleStreams[0].at, source: setup.source } : null,
    nowPlaying: visibleStreams[0] ? { track: visibleStreams[0].track, artist: visibleStreams[0].artist, at: visibleStreams[0].at } : null,
    today: {
      btsJams: todayStreams.filter((stream) => stream.eligible).length,
      helpedMissions: helpedToday.length,
      trackedOnly: todayStreams.filter((stream) => stream.eligible && stream.attributions.length === 0).length,
    },
    missions,
    streams,
    totals: { streams24h: visibleStreams.length, counted24h: visibleStreams.filter((s) => s.eligible).length },
    // Said out loud so a shorter list never reads as lost history.
    ingestionDuplicates,
  }
}

/** Agent-facing self-check — the same "PL rules" flags and alt-identity
 *  check Moon Station gives an admin, but for your own account only. This
 *  is `auth: 'agent'` in index.ts, which verifies params.agentNo against
 *  params.sessionToken before this ever runs — so unlike adminGetAgentTracks
 *  (which can look up ANY agent given the admin key), this can only ever
 *  answer "is my own account clean, and does my own identity show up
 *  anywhere else." An agent can't use this to go looking for other
 *  agents' alts; they can only ever discover accounts that share THEIR
 *  identity specifically, which is a narrower, self-scoped exposure. */
export async function getMySelfCheck(supabase: SupabaseDB, params: Record<string, unknown>) {
  const agentNo = String(params.agentNo || '').trim().toUpperCase()
  const { data: agent } = await supabase
    .from('rc_agents')
    .select('agent_no, handle, lb_username, stream_source_preference, statsfm_username, musicat_public_id')
    .eq('agent_no', agentNo).maybeSingle()
  if (!agent) return { success: false, error: 'Agent not found' }

  const days = Math.max(1, Math.min(30, Number(params.days) || 7))
  const toTs = Math.floor(Date.now() / 1000)
  const fromTs = toTs - days * 86400

  const content = await loadContent(supabase)
  const lim = limits(content)
  const [streamResult, possibleAlts, { data: player }, { data: syncState }] = await Promise.all([
    fetchStreamRows(supabase, agent, fromTs, toTs, lim.lbMaxPages),
    findPossibleAlts(supabase, agent),
    supabase.from('rc_players').select('mode').eq('agent_no', agentNo).maybeSingle(),
    // Connection health, which is a different question from listening
    // activity. Only the polled sources have one: a pushed scrobble leaves
    // no record of the push having been attempted, so for those the newest
    // stream is the only evidence there is.
    supabase.from('rc_stream_sync_state')
      .select('source, last_success_at, consecutive_failures')
      .eq('agent_no', agentNo).maybeSingle(),
  ])
  const { rows, source: streamSource, partialReason } = streamResult
  // A capped or failed provider response can omit intervening songs and make
  // two same-title rows look consecutive when they were not. Keep known rows
  // as a lower bound, but never judge repeat timing or mode fit unless the
  // provider and stored window both confirmed complete coverage.
  const partialHistory = !streamResult.ok || !streamResult.complete
  const tracks = flagStreamRows(rows, { trustSequence: !partialHistory })
  const excessStreamDays = flagExcessStreamDays(rows, player?.mode || 'easy')

  // Three facts about freshness, kept apart because conflating any two of
  // them is how this surface told agents their account had a problem when
  // they had simply not listened that week:
  //
  //   connection    is the collector working (polled sources only)
  //   newest play   when a stream last arrived
  //   coverage      whether the window is fully known
  //
  // An empty week leaves connection on 'ok'. A broken connection does not
  // claim plays exist. And neither one is allowed to be read off the other.
  const freshness = streamFreshness({ source: streamSource, state: syncState || null })
  const newestStreamAt = rows.reduce((max, r) => Math.max(max, r.listened_at), 0)

  return {
    success: true,
    windowDays: days,
    fromDate: new Date(fromTs * 1000).toISOString(),
    toDate: new Date(toTs * 1000).toISOString(),
    trackCount: tracks.length,
    flaggedCount: tracks.filter((t) => t.flags.length > 0).length,
    tracks,
    streamSource,
    partialHistory,
    partialReason,
    // Freshness, as three separable facts — see the note above.
    connection: freshness.connection,
    sinceLastSuccessSeconds: freshness.sinceLastSuccessMs === null
      ? null : Math.max(0, Math.round(freshness.sinceLastSuccessMs / 1000)),
    pollGateSeconds: freshness.pollGateMs === null ? null : Math.round(freshness.pollGateMs / 1000),
    // When a stream last ARRIVED, which is a statement about listening and
    // never about the connection. Null means nothing in the window, which on
    // a healthy connection means a quiet week and nothing more.
    newestStreamAt: newestStreamAt ? new Date(newestStreamAt * 1000).toISOString() : null,
    possibleAlts,
    mode: player?.mode || null,
    suggestedMode: excessStreamDays.length ? suggestedModeFor(player?.mode || 'easy') : null,
    excessStreamDays,
    // See adminGetAgentTracks: the same count, so the agent sees the
    // same explanation an admin does.
    ingestionDuplicates: countIngestionDuplicates(rows),
  }
}
