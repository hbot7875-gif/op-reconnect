// Love Is Blind — Special Era (Dec 4-10 2026 KST). A daily Era Card: stream
// Love Is Blind (Code Kunst feat. Jung Kook) your mode's number of times on
// one KST day for +20 XP and a full (48h) ARMY Bomb charge, once per day.
//
// Pure rules only. agent-charge.ts reads the inputs it already has (today's
// rc_daily_activity row from the weekly Era Card read, the player's mode
// from the rc_players read, the claim row from the rc_agent_lit_eras read)
// and pays through rc_claim_lib_special_day, which is the duplicate guard.

export const LIB_SPECIAL_ERA_ID = 'lib-special'
// rc_agent_lit_eras row (week_key day:<date>) marking today's automatic
// +20 XP as credited, so a poll never writes it twice.
export const LIB_SPECIAL_XP_MARKER = 'lib-special-xp'
export const LIB_SPECIAL_START = '2026-12-04'
export const LIB_SPECIAL_END = '2026-12-10'
export const LIB_SPECIAL_XP = 20
export const LIB_SPECIAL_HOURS = 48

/** Streams needed per KST day, by difficulty mode (site owner, 2026-12-04). */
export const LIB_SPECIAL_TARGETS: Record<string, number> = {
  exam: 10, easy: 15, steady: 25, medium: 35, hard: 45,
}

// The daily rollup key for the song (normKeyFull of "Love Is Blind"). Only
// the exact key counts: remixes/instrumentals roll up under other keys.
const LIB_TRACK_KEY = 'love is blind'
// Same artist rule as the Dec 3 event tally (love-is-blind-tally.js
// classifyPlay): the play must be credited to Code Kunst or Jung Kook.
const LIB_ARTIST = /(^| )(code ?kunst|코드 ?쿤스트|jung ?kook|정국)( |$)/

export function isLibSpecialDay(kstDate: string): boolean {
  return kstDate >= LIB_SPECIAL_START && kstDate <= LIB_SPECIAL_END
}

export function libSpecialDayKey(kstDate: string): string {
  return `day:${kstDate}`
}

/** Unknown/missing mode falls back to Easy, the same default setMode uses. */
export function libSpecialTarget(mode: string | null | undefined): number {
  return LIB_SPECIAL_TARGETS[String(mode || '')] ?? LIB_SPECIAL_TARGETS.easy
}

/** Love Is Blind streams in one day's track_counts bucket. */
export function libStreamsInBucket(trackCounts: Record<string, any> | null | undefined): number {
  const artists = trackCounts?.[LIB_TRACK_KEY]?.a || {}
  let n = 0
  for (const [artist, count] of Object.entries(artists)) {
    if (LIB_ARTIST.test(String(artist).toLowerCase())) n += Number(count) || 0
  }
  return n
}
