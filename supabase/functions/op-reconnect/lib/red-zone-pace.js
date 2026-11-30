// Red Zone pace — how fast counted streams are arriving against how fast
// they need to. Pure, shared by the server (bomb.ts saves the buckets on
// rc_defuse_events.pace) and the City screen / ARMY Bomb sheet, which work
// the numbers out at display time so "required" always uses the live clock.
//
// Buckets: counted progress added per PACE_BUCKET_SEC slice of listen time,
// exactly as countRedZoneRows added it (a defender's first `minimum` streams
// land together on the play that reaches the minimum — the same moment they
// enter the City total).
//
// Capture delay: plays reach HopeTrackers late — the hourly fleet sync,
// ListenBrainz/Musicat re-reads up to 24-48 h back. The newest
// PACE_LAG_HOURS are therefore left out of the measured window (they're
// still filling in), and pace is reported as unknown until there's at least
// PACE_MIN_SAMPLE_HOURS of settled data. Nothing is estimated or invented.

export const PACE_BUCKET_SEC = 900
export const PACE_LAG_HOURS = 1
export const PACE_WINDOW_HOURS = 3
export const PACE_MIN_SAMPLE_HOURS = 1

/** Counted streams per hour over the settled recent window, or null when
 *  there isn't enough settled data yet. */
export function currentPace(pace, nowSec) {
  if (!pace || !pace.buckets || !pace.startSec) return { perHour: null, sampleHours: 0 }
  const size = Number(pace.bucketSec) || PACE_BUCKET_SEC
  const to = Math.min(nowSec - PACE_LAG_HOURS * 3600, Number(pace.endSec) || nowSec)
  const from = Math.max(Number(pace.startSec), to - PACE_WINDOW_HOURS * 3600)
  const sampleHours = (to - from) / 3600
  if (sampleHours < PACE_MIN_SAMPLE_HOURS) return { perHour: null, sampleHours: Math.max(0, sampleHours) }
  let sum = 0
  for (const [k, n] of Object.entries(pace.buckets)) {
    const start = Number(k)
    // A bucket counts if it lies inside the window (bucket starts are
    // aligned, the window edges may not be: partial buckets count pro rata).
    const overlap = Math.min(start + size, to) - Math.max(start, from)
    if (overlap > 0) sum += (Number(n) || 0) * (overlap / size)
  }
  return { perHour: Math.round(sum / sampleHours), sampleHours: Math.round(sampleHours * 10) / 10 }
}

/** Streams per hour still needed to reach the target by the deadline. */
export function requiredPace(progress, target, endSec, nowSec) {
  const remaining = Math.max(0, (Number(target) || 0) - (Number(progress) || 0))
  if (!remaining) return 0
  const hoursLeft = Math.max(1 / 60, (endSec - nowSec) / 3600)
  return Math.ceil(remaining / hoursLeft)
}

/** 'ahead' | 'on_track' | 'behind', or null without a measured pace. */
export function paceStatus(current, required) {
  if (current == null) return null
  if (!required) return 'ahead'
  const r = current / required
  return r >= 1.1 ? 'ahead' : r >= 0.9 ? 'on_track' : 'behind'
}

export const PACE_LABEL = { ahead: 'Ahead of pace', on_track: 'On track', behind: 'Behind pace' }

/** At the measured pace: when the target would be reached (if before the
 *  deadline) and where the total would land by the deadline. */
export function projection(progress, target, perHour, endSec, nowSec) {
  if (perHour == null) return null
  const p = Number(progress) || 0, t = Math.max(1, Number(target) || 1)
  const hoursLeft = Math.max(0, (endSec - nowSec) / 3600)
  const atEnd = Math.round(p + perHour * hoursLeft)
  const finishSec = perHour > 0 && p < t ? nowSec + Math.ceil(((t - p) / perHour) * 3600) : null
  return {
    finishSec: finishSec != null && finishSec <= endSec ? finishSec : null,
    endTotal: atEnd,
    endPercent: Math.min(999, Math.round((atEnd / t) * 100)),
  }
}

/** Everything the City line and the sheet show, from the saved pace. */
export function paceView(defuse, nowSec) {
  const endSec = Math.floor(Date.parse(defuse.activeUntil || defuse.endsAt) / 1000)
  const cur = currentPace(defuse.pace, nowSec)
  const required = requiredPace(defuse.progress, defuse.target, endSec, nowSec)
  return {
    current: cur.perHour, sampleHours: cur.sampleHours, required,
    status: paceStatus(cur.perHour, required),
    projection: projection(defuse.progress, defuse.target, cur.perHour, endSec, nowSec),
  }
}

/** Average extra streams per ARMY to close the gap if `people` share it —
 *  an illustration, never a personal target. */
export function sharePerArmy(progress, target, people) {
  const remaining = Math.max(0, (Number(target) || 0) - (Number(progress) || 0))
  const n = Math.max(1, Math.floor(Number(people) || 0))
  return { remaining, each: Math.ceil(remaining / n), people: n }
}
