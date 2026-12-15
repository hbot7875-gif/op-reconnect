// HT Guide help (migration 20261222120000): the pure part, shared by the
// edge function, the game and the tests. No database, no DOM.
import { checkChatText, CHAT_ERRORS } from './battle-text-filter.js'

export const HELP_TOPIC = Object.freeze({
  connect: 'Connecting my streaming account',
  game: 'Understanding the game',
  goals: 'Track and Album goals',
  partner: 'Finding a partner',
  bomb: 'ARMY Bomb',
  other: 'Something else',
})
/** Short form for a Guide's list. */
export const HELP_TOPIC_SHORT = Object.freeze({
  connect: 'Connecting streams', game: 'Understanding the game', goals: 'Track and Album goals',
  partner: 'Finding a partner', bomb: 'ARMY Bomb', other: 'Something else',
})
export const HELP_NOTE_MAX = 140
export const HELP_TEXT_MAX = 300
export const HELP_MAX_AGENTS = 5
export const GUIDE_INTRO = 'Hii! I’m an HT Guide 💜 Just wanted to check if you need any help with Home Base or understanding how ReConnect works. Feel free to ask me!'
export const REPORT_REASONS = Object.freeze({ rude: 'Rude or unkind', spam: 'Spam', contact: 'Asking for private details', other: 'Something else' })

const H = 3600_000

/** How long an offer waits. Normally 48 h; 24 h when Home Base is about to
 *  run out, so another Guide can still step in. Never less: many new agents
 *  open the app once a day or less. An agent who hides their progress always
 *  gets the same 24 h, so the wait never hints at a deadline they hid. */
export function offerHours(leftMs, shared) {
  if (!shared) return 24
  if (!Number.isFinite(leftMs) || leftMs >= 72 * H) return 48
  return 24
}

const ms = (v) => { const n = Date.parse(v || ''); return Number.isFinite(n) ? n : 0 }

/** rc_players.guide_signal → only what is still running now. The stored copy
 *  can outlive an expiry; nothing expired ever leaves here. */
export function helpSignal(sig, now = Date.now()) {
  const h = sig?.h && ms(sig.h.e) > now ? sig.h : null
  const m = (Array.isArray(sig?.m) ? sig.m : []).filter((x) => ms(x.e) > now)
  return h || m.length ? { h, m } : null
}

/** A message a person typed → { ok, value } or { ok: false, error }. */
export function checkHelpText(raw, max = HELP_TEXT_MAX) {
  const r = checkChatText(raw, max)
  if (r.ok) return { ok: true, value: r.value }
  return { ok: false, error: r.reason }
}

export const isKitId = (v) => /^(guide|qa)-[a-z0-9]{1,20}$/.test(String(v || ''))

/** While a chat is open AND visible: how long until the next small "anything
 *  new?" read. 20 s, easing to 60 s after 3 quiet minutes, and stopping after
 *  10 (0 = stop). Any message, tap on refresh or return to the tab restarts it. */
export function chatRefreshMs(quietMs) {
  if (quietMs < 3 * 60_000) return 20_000
  if (quietMs < 10 * 60_000) return 60_000
  return 0
}

/** Guide's own list: waiting and helping first, then finished ones. */
export function sortMine(rows) {
  const rank = { active: 0, offered: 1, outside: 1 }
  return [...(rows || [])].sort((a, b) => (rank[a.status] ?? 2) - (rank[b.status] ?? 2) || ms(b.at) - ms(a.at))
}

export const HELP_ERRORS = Object.freeze({
  taken: 'Another Guide just offered to help them.',
  already_yours: 'You’re already helping them.',
  too_many: `You’re helping ${HELP_MAX_AGENTS} agents. Finish with one first.`,
  too_many_today: 'That’s enough for today. Try again tomorrow.',
  not_now: 'They don’t want help right now.',
  recently: 'You offered not long ago. Give them a little time.',
  asked_here: 'They asked for help on HT. Tap I’ll help to open the chat.',
  not_available: 'They can’t be helped right now.',
  not_found: 'This isn’t available any more.',
  closed: 'This chat is closed.',
  bad_state: 'This changed a moment ago. Open it again.',
  slow_down: 'That’s a lot of messages. Take a short break and try again.',
  already_open: 'You’ve already asked. A Guide will see it.',
  already_offered: 'A Guide has already offered to help you. Check your bell.',
  already_active: 'A Guide is already helping you.',
  not_guide: 'Turn on I’m happy to help to offer help.',
  no_social: 'They don’t show an account outside HT.',
  gift_used: 'They’ve already been gifted a Backup Pass.',
  gifted_today: 'You’ve gifted a pass today. You can gift another one tomorrow.',
  has_pass: 'They have a Backup Pass now. Suggest opening it instead.',
  pass_open: 'Their Backup Pass is already open.',
  pass_gone: 'They don’t have a Backup Pass any more.',
  no_pass: 'You don’t have a spare Backup Pass.',
  time_up: 'Their Home Base time has run out.',
  tipped_today: 'You’ve already sent a reminder today.',
  already_reported: 'You already reported this chat.',
  empty: 'Type a message first.',
  too_long: 'That’s too long. Make it a little shorter.',
  link: 'Links, @usernames and hashtags can’t be sent here.',
  blocked: 'That message can’t be sent.',
  impersonation: CHAT_ERRORS.impersonation,
  agent_number: 'Agent numbers stay private. Leave them out.',
})
export const helpError = (code) => HELP_ERRORS[code] || 'That didn’t work. Try again.'
