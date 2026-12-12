// Pure rule for the City Bulletin map dot (see bulletin-fresh.ts).

/** @typedef {{ at: string, x: string, a: string, bw?: string[] }} FreshEntry */

/**
 * Newest post time (ISO) this agent should hear about: not their own, not
 * expired, not from someone they're blocked with either way. Entries come
 * newest first. Edits don't move `at` (it's the creation time).
 * @param {FreshEntry[]} entries
 * @param {string} me
 * @returns {string | null}
 */
export function newestFreshAt(entries, me, now = Date.now()) {
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || e.a === me) continue
    if (!(Date.parse(e.x) > now)) continue
    if (Array.isArray(e.bw) && e.bw.includes(me)) continue
    return e.at
  }
  return null
}
