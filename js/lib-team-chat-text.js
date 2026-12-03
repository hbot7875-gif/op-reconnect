// Team GC text helpers (pure): @mentions in messages and the @ list, and
// Spotify / Apple Music links (the only links a Team GC allows) made tappable.
// Mentions are stored by member key and shown as the current codename.
import { MUSIC_LINK_RE, musicLinkLabel } from '../supabase/functions/op-reconnect/lib/love-is-blind-rules.js'
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
export const MENTION_ROWS = 6
const flat = (v) => String(v || '').toLowerCase().replace(/\s+/g, '')

/** Plain text, escaped, with Spotify / Apple Music links as short labelled
 *  links ("Spotify playlist") that open in a new tab. Nothing else links. */
export function textHtml(s) {
  const t = String(s ?? '')
  let out = ''
  let at = 0
  for (const m of t.matchAll(new RegExp(MUSIC_LINK_RE.source, 'g'))) {
    out += `${esc(t.slice(at, m.index))}<a class="th-link" href="${esc(m[0])}" target="_blank" rel="noopener noreferrer"><span aria-hidden="true">♫</span>${esc(musicLinkLabel(m[0]))}</a>`
    at = m.index + m[0].length
  }
  return out + esc(t.slice(at))
}

/** Message text with its @mentions (stored by member key) shown as the
 *  member's current codename, in lavender. Everything else is escaped. */
export function bodyHtml(m) {
  const b = String(m?.body || '')
  const list = Array.isArray(m?.mentions) ? m.mentions : []
  if (!list.length) return textHtml(b)
  let out = ''
  let at = 0
  for (const x of list) {
    if (!(x.pos >= at) || x.pos + x.len > b.length || b[x.pos] !== '@') continue
    out += `${textHtml(b.slice(at, x.pos))}<span class="th-mention${x.me ? ' is-me' : ''}">@${esc(x.name)}</span>`
    at = x.pos + x.len
  }
  return out + textHtml(b.slice(at))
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
