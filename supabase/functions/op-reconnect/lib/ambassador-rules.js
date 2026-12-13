// HT Ambassador (Community Tags, Phase 3): the pure parts, shared by the edge
// function, the game client and the tests. No database, no DOM.
//
// Owner decisions (2026-12-13):
//   • Stars at 1 / 5 / 15 / 30 / 50 approved posts — content only, never
//     followers, likes or views. No engagement rewards, no embeds.
//   • Original Instagram posts/reels and X posts promoting HT.
//   • An agent's first 3 approved posts are reviewed by the HT team. After
//     that, posts approve themselves only when ownership is proven: today
//     that is X, whose public oEmbed names the real author (the username in
//     an X link is not checked by X, so the link alone proves nothing).
//     Instagram links carry no author at all, so Instagram is always
//     reviewed.
//   • Extra fan accounts can be added once verified (X: a post containing
//     the agent's code, checked through oEmbed; Instagram: the code in the
//     bio, checked by the HT team). One verified owner per account in HT.
//   • One submission per post across HT, ever, whatever the link spelling.
//   • 3 submissions a day, 10 a week.

export const AMB_DAY = 3
export const AMB_WEEK = 10
export const TRUST_AFTER = 3          // approved posts before auto-approval
export const REJECT_PAUSE = 3         // rejections in 30 days pause trust
export const REPORT_HIDE = 2          // distinct reports that hide a post
export const ACCOUNTS_MAX = 5
export const CAPTION_MAX = 100
export const HUB_PAGE = 20
export const PLATFORM_LABEL = Object.freeze({ ig: 'Instagram', x: 'X' })
export const REPORT_REASONS = Object.freeze({ not_ht: 'Not about HT', spam: 'Spam or repost', not_theirs: 'Not their post' })
export const REJECT_REASONS = Object.freeze({
  not_ht: 'It isn’t about HT',
  not_theirs: 'We couldn’t confirm it’s your post',
  not_original: 'It’s a repost, not original',
  unavailable: 'The post is private or deleted',
  other: 'It doesn’t fit the Ambassador rules',
})

const IG_HOSTS = new Set(['instagram.com', 'www.instagram.com', 'm.instagram.com', 'instagr.am', 'www.instagr.am'])
const X_HOSTS = new Set(['x.com', 'www.x.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com',
  'fxtwitter.com', 'vxtwitter.com', 'fixupx.com', 'fixvx.com'])
const IG_KINDS = new Set(['p', 'reel', 'reels', 'tv'])
const IG_CODE = /^[A-Za-z0-9_-]{5,40}$/
const X_ID = /^\d{1,20}$/

/** A pasted link → { platform, id, key, url } or { error }. The key is the
 *  duplicate check: the same post in any spelling gives the same key. */
export function parsePostUrl(raw) {
  let s = String(raw ?? '').trim()
  if (!s) return { error: 'empty' }
  if (s.length > 500) return { error: 'bad_link' }
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`
  let u
  try { u = new URL(s) } catch { return { error: 'bad_link' } }
  const host = u.hostname.toLowerCase()
  const parts = u.pathname.split('/').filter(Boolean)
  if (IG_HOSTS.has(host)) {
    if (parts[0] === 'stories') return { error: 'ig_story' }
    // /p/CODE, /reel/CODE, /reels/CODE, /tv/CODE, or /<username>/p/CODE
    const at = IG_KINDS.has(parts[0]) ? 0 : IG_KINDS.has(parts[1]) ? 1 : -1
    const code = at >= 0 ? parts[at + 1] : null
    if (!code || !IG_CODE.test(code)) return { error: 'bad_link' }
    return { platform: 'ig', id: code, key: `ig:${code}`, url: `https://www.instagram.com/p/${code}/` }
  }
  if (X_HOSTS.has(host)) {
    // /<user>/status/ID, /<user>/statuses/ID, /i/status/ID, /i/web/status/ID
    const i = parts.findIndex((p) => p === 'status' || p === 'statuses')
    const id = i >= 1 ? parts[i + 1] : null
    if (!id || !X_ID.test(id)) return { error: 'bad_link' }
    const n = id.replace(/^0+/, '') || '0'
    return { platform: 'x', id: n, key: `x:${n}`, url: `https://x.com/i/status/${n}` }
  }
  return { error: 'bad_host' }
}

const HANDLE_RE = { ig: /^[a-z0-9._]{1,30}$/, x: /^[a-z0-9_]{1,15}$/ }
/** "@Name", "instagram.com/name/", "x.com/Name" → "name", or null. */
export function cleanHandle(platform, raw) {
  let s = String(raw ?? '').trim().toLowerCase()
  s = s.replace(/^https?:\/\//, '').replace(/^(www\.|m\.|mobile\.)/, '')
  s = s.replace(/^(instagram\.com|instagr\.am|x\.com|twitter\.com)\//, '').replace(/[/?#].*$/, '').replace(/^@/, '')
  return HANDLE_RE[platform]?.test(s) && !/^\.|\.$|\.\./.test(s) ? s : null
}

// Same alphabet as referral codes: no 0/O/1/I.
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export function newVerifyCode(rand = Math.random) {
  let c = ''
  for (let i = 0; i < 6; i++) c += ALPHA[Math.floor(rand() * ALPHA.length)]
  return `HT-${c}`
}
export const VERIFY_RE = /^HT-[A-HJ-NP-Z2-9]{6}$/

/** Does the post text talk about HT? Only a gate for auto-approval; a post
 *  that fails it simply goes to review. */
// Promotional content, for X auto-approval: the post's own words must name
// HopeTrackers (the name, #HopeTrackers, or a hopetrackers.org link, which X
// shows as its display text). "HT" alone is too common to count; a post
// without the name still goes to the HT team, who can approve it.
export function mentionsHT(text) {
  return /hope\s*trackers?\b|hopetrackers/i.test(String(text || ''))
}

/** The post's own text from an X oEmbed blockquote: only its <p> paragraphs,
 *  never the "— Name (@handle) date" line after them (a display name that
 *  says HopeTrackers isn't promotion). */
export function oembedText(html) {
  const paras = String(html || '').match(/<p\b[^>]*>[\s\S]*?<\/p>/gi) || []
  return paras.join(' ').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&mdash;/g, '—').replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim()
}
/** Lower-case handle from an oEmbed author_url ("https://x.com/Name"). */
export function oembedAuthor(authorUrl) {
  const m = /^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/?$/.exec(String(authorUrl || ''))
  return m ? m[1].toLowerCase() : null
}

/** Ready-to-share captions with the agent's own link. */
export function promoCaptions(link) {
  // Short form in captions: hopetrackers.org/j/CODE (Instagram and X link it).
  const l = String(link || 'https://hopetrackers.org').replace(/^https?:\/\//, '')
  return [
    `I’m restoring a city one stream at a time on HopeTrackers 💜 Come stream BTS with me: ${l}`,
    `Streaming BTS hits different when the whole city lights up. Join my team on HopeTrackers: ${l}`,
    `New agent wanted! Restore districts, collect badges and team up with ARMY on HopeTrackers ${l}`,
    `My streams are bringing the city back to life. Want in? ${l} #HopeTrackers #BTS`,
    `Looking for ARMY to stream with 🎧 We restore the city together on HopeTrackers: ${l}`,
    `If you stream BTS anyway, make it count. Join me on HopeTrackers 💜 ${l}`,
  ]
}

/** Owner-facing counts → progress text pieces (pure, for the sheet). */
export function ambassadorTrust({ approved = 0, rejected30 = 0, reviewAll = false } = {}) {
  if (reviewAll) return { trusted: false, reason: 'review_all' }
  if (rejected30 >= REJECT_PAUSE) return { trusted: false, reason: 'paused' }
  if (approved < TRUST_AFTER) return { trusted: false, reason: 'new', toGo: TRUST_AFTER - approved }
  return { trusted: true, reason: 'trusted' }
}

export const AMB_ERRORS = Object.freeze({
  empty: 'Paste a link to your post.',
  bad_link: 'That doesn’t look like an Instagram post/reel or an X post link.',
  bad_host: 'Only Instagram and X posts can be submitted.',
  ig_story: 'Stories disappear after a day, so they can’t be submitted. Share a post or reel instead.',
  duplicate: 'This post has already been submitted to HT.',
  day_limit: 'You’ve submitted 3 posts today. Try again tomorrow.',
  week_limit: 'You’ve submitted 10 posts this week. Try again in a few days.',
  not_yours: 'This post is from an account another agent has verified.',
  bad_caption: 'The caption can’t include links, @usernames or contact details.',
  bad_handle: 'That username doesn’t look right.',
  taken: 'Another agent has already verified this account.',
  accounts_full: 'You can add up to 5 accounts.',
  already_added: 'You’ve already added this account.',
  verify_failed: 'We couldn’t find your code in that post from this account. Check the post is public and try again.',
  bad_reason: 'Pick a reason.',
  not_found: 'This post isn’t available any more.',
  own_post: 'You can’t report your own post.',
  report_limit: 'You’ve sent a lot of reports today. Try again tomorrow.',
  slow_down: 'Too many tries in a short time. Try again in a little while.',
  pick_account: 'Choose which account posted it.',
})
export const ambErrorText = (e) => AMB_ERRORS[e] || 'Something went wrong. Try again.'
