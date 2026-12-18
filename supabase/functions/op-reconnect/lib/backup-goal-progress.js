// How far one agent got on a Backup Pass goal, in the goal's own unit.
//
// A Track goal counts streams of its song. An Album goal counts album
// passes: one pass is every song on the album streamed once, so the passes
// done are the least-streamed song's count (districts.ts' passesDone). The
// Backup Pass used to total every stream of every album song and compare that
// with a target in passes, so a few streams "finished" a 3-pass album.
//
// Pure (no DB, no Deno), so the rule is unit-tested; backup-pass.ts reads
// the play totals once and hands them here.

/** The goal's songs as key groups: one group for a Track goal, one per song
 *  for an Album goal. */
export function goalKeyGroups(kind, frozen) {
  if (!frozen) return []
  if (kind === 'track') return [frozen.keys || []]
  if (kind === 'album') return (frozen.tracks || []).map((t) => t.keys || [])
  return []
}

/** Streams (Track) or complete album passes (Album) from per-key play totals
 *  (a Map or a plain object). */
export function goalProgressFromTotals(goal, totals) {
  const groups = goal?.groups || []
  if (!groups.length) return 0
  const get = (k) => Number((totals instanceof Map ? totals.get(k) : totals?.[k]) || 0)
  const perSong = groups.map((keys) => keys.reduce((s, k) => s + get(k), 0))
  return goal.kind === 'album' ? Math.min(...perSong) : perSong.reduce((s, n) => s + n, 0)
}

/** The owner-approved wording, shared by every Backup Pass sheet. */
export const BACKUP_REFUND_LINE = 'Your Backup Pass will be returned if your helper hasn’t added any progress to your goal. If they have contributed progress, their contribution stays counted and the pass is used.'
export const BACKUP_UNITS_LINE = 'Track goals count individual song plays. Album goals count complete album passes: every song on the album streamed once.'

/** "3 plays" / "1 album pass": a Backup Pass amount in its goal's unit. */
export const progressUnit = (n, kind) => `${n} ${kind === 'album' ? `album pass${n === 1 ? '' : 'es'}` : `play${n === 1 ? '' : 's'}`}`
