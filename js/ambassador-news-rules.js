// Pure wording + seen logic for the Ambassador Hub bell entry (tested in
// node; ambassador-news.js adds the device storage).

export const PLATFORM_NAME = { ig: 'Instagram', x: 'X' }
const ms = (v) => { const t = Date.parse(v || ''); return Number.isFinite(t) ? t : 0 }

/** News newer than the seen time, newest first. */
export function unseenNews(news, seenAt) {
  const seen = ms(seenAt)
  return (Array.isArray(news) ? news : []).filter((n) => n && n.i && ms(n.at) > seen)
    .sort((a, b) => ms(b.at) - ms(a.at))
}

/** Newest time in the list (ISO), or null. */
export function newestAt(news) {
  const best = Math.max(0, ...(Array.isArray(news) ? news : []).map((n) => ms(n?.at)))
  return best ? new Date(best).toISOString() : null
}

/** "Instagram", "X", or "Instagram and X". */
export function platformsText(list) {
  const set = [...new Set(list.map((n) => n.p))].filter((p) => PLATFORM_NAME[p])
  return set.sort().map((p) => PLATFORM_NAME[p]).join(' and ')
}

/** One grouped line for any number of new posts. */
export function newsLine(list) {
  if (!list.length) return ''
  const names = [...new Set(list.map((n) => n.c || 'Agent'))]
  const on = platformsText(list)
  if (list.length === 1) return `${names[0]} shared a new post about HopeTrackers on ${on}. Let's help it reach more ARMYs. 💜`
  const who = names.length === 1 ? names[0]
    : names.length === 2 ? `${names[0]} and ${names[1]}`
    : `${names[0]}, ${names[1]} and ${names.length - 2} more`
  return `${who} shared ${list.length} new posts about HopeTrackers on ${on}. Let's help them reach more ARMYs. 💜`
}

/** "Just now", "5m ago", "2h ago", "3d ago". */
export function agoText(at, now = Date.now()) {
  const d = now - ms(at)
  if (!ms(at) || d < 60_000) return 'Just now'
  const m = Math.round(d / 60_000)
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`
}
