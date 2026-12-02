// The Instagram / X username line under a codename (social identity). The
// server only ever sends what the agent chose to show — { ig?, x? } — and
// only to signed-in agents, after the switch-on date; this just draws it.
//
// fit: 'full'  — every username as text (rows with room: Rankings, rosters,
//                feeds, lists). Both networks sit side by side with a dot.
//      'tight' — the first username as text, a second one as an icon-only
//                link (seat tiles and other narrow tiles).
//      'icons' — icon-only links (one-line tickers).
// Always an <a>, so never put the line inside a <button>.

const PATHS = {
  ig: '<rect width="20" height="20" x="2" y="2" rx="5"/><path d="M16 11.4A4 4 0 1 1 12.6 8 4 4 0 0 1 16 11.4z"/><path d="M17.5 6.5h.01"/>',
  x: '<path d="M4 4l11.7 16H20L8.3 4z"/><path d="M4 20l6.77-6.77"/><path d="m20 4-6.77 6.77"/>',
}
const IG_RE = /^[A-Za-z0-9._]{1,30}$/
const X_RE = /^[A-Za-z0-9_]{1,15}$/
const escHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

export const socialIcon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${PATHS[k] || ''}</svg>`

/** The usernames as link items, invalid spellings dropped (defence in depth:
 *  the server already refuses them). */
export function socialItems(social) {
  const out = []
  if (social?.ig && IG_RE.test(social.ig)) out.push({ k: 'ig', h: social.ig, net: 'Instagram', url: `https://www.instagram.com/${social.ig}/` })
  if (social?.x && X_RE.test(social.x)) out.push({ k: 'x', h: social.x, net: 'X', url: `https://x.com/${social.x}` })
  return out
}

/** HTML for the line, or '' when there's nothing to show. */
export function socialLineHtml(social, { fit = 'full', codename = '' } = {}) {
  const items = socialItems(social)
  if (!items.length) return ''
  const link = (it, iconOnly) => `<a class="rc-soc is-${it.k}${iconOnly ? ' is-icon' : ''}" href="${escHtml(it.url)}" target="_blank" rel="noopener noreferrer" aria-label="${escHtml(codename ? `${codename} on ${it.net}, @${it.h}` : `@${it.h} on ${it.net}`)}">${socialIcon(it.k)}<span>@${escHtml(it.h)}</span></a>`
  const tight = fit === 'tight' || fit === 'icons'
  const html = items.map((it, i) => link(it, fit === 'icons' || (tight && i > 0))).join(tight ? '' : '<i class="rc-dot" aria-hidden="true"></i>')
  return `<span class="rc-social${tight ? ` is-${fit}` : ''}">${html}</span>`
}
