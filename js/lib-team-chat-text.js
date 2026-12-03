// Team GC text helpers (pure): @mentions in messages and the @ list.
// Mentions are stored by member key and shown as the current codename.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
export const MENTION_ROWS = 6
const flat = (v) => String(v || '').toLowerCase().replace(/\s+/g, '')

/** Message text with its @mentions (stored by member key) shown as the
 *  member's current codename, in lavender. Everything else is escaped. */
export function bodyHtml(m) {
  const b = String(m?.body || '')
  const list = Array.isArray(m?.mentions) ? m.mentions : []
  if (!list.length) return esc(b)
  let out = ''
  let at = 0
  for (const x of list) {
    if (!(x.pos >= at) || x.pos + x.len > b.length || b[x.pos] !== '@') continue
    out += `${esc(b.slice(at, x.pos))}<span class="th-mention${x.me ? ' is-me' : ''}">@${esc(x.name)}</span>`
    at = x.pos + x.len
  }
  return out + esc(b.slice(at))
}

/** Teammates for the @ list: own side (the Team Members data), never
 *  yourself, matched on codename or Instagram / X username. */
export function mentionMatches(members, q, limit = MENTION_ROWS) {
  const f = flat(q)
  return (members || []).filter((m) => m && !m.mine && m.key)
    .filter((m) => !f || flat(m.codename).includes(f) || flat(m.instagram).includes(f) || flat(m.x).includes(f))
    .sort((a, b) => (f ? Number(!flat(a.codename).startsWith(f)) - Number(!flat(b.codename).startsWith(f)) : 0) || String(a.codename).localeCompare(String(b.codename)))
    .slice(0, limit)
}
