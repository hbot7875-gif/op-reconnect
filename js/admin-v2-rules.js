// Pure helpers for the admin panel layout (admin.html): clickable agent and
// social links, IST times for the scheduled jobs, the Today "Needs you"
// list, ReConnect tags and the agent status colour. No DOM, no fetches.

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

const SAFE_NO = /^AGENT\d{3,}$/
const IG_RE = /^[a-z0-9._]{1,30}$/i
const X_RE = /^[a-z0-9_]{1,15}$/i
export const cleanSocial = (h) => String(h || '').trim().replace(/^@+/, '').replace(/^https?:\/\/(www\.)?(instagram\.com|x\.com|twitter\.com)\//i, '').replace(/[/?#].*$/, '')

/** Codename + agent number, each opening the agent's admin file. */
export function agentRef(agentNo, codename, { id = true } = {}) {
  const no = String(agentNo || '').toUpperCase()
  if (!SAFE_NO.test(no)) return esc(codename || agentNo || '')
  const name = codename && codename !== no ? `<a class="adm-ref" href="#agent:${no}" data-open-agent="${no}">${esc(codename)}</a>` : ''
  const tag = id || !name ? `<a class="adm-ref adm-ref-id" href="#agent:${no}" data-open-agent="${no}">${no}</a>` : ''
  return [name, tag].filter(Boolean).join(' ')
}

/** Instagram / X profile link, opened in a new tab. */
export function socialRef(platform, handle, { label = true } = {}) {
  const h = cleanSocial(handle)
  const ig = platform === 'ig' || platform === 'instagram'
  if (!h || !(ig ? IG_RE : X_RE).test(h)) return ''
  const url = ig ? `https://www.instagram.com/${h}/` : `https://x.com/${h}`
  return `<a class="adm-social" href="${url}" target="_blank" rel="noopener noreferrer nofollow">${label ? (ig ? 'IG ' : 'X ') : ''}@${esc(h)}</a>`
}

/** "23:30 IST" for a UTC hour (IST = UTC+5:30, no daylight saving). */
export function istTime(hourUtc, minuteUtc = 0) {
  const m = ((hourUtc * 60 + minuteUtc + 330) % 1440 + 1440) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')} IST`
}
/** Any instant as "Dec 14, 23:30 IST". */
export function istDateTime(iso) {
  const t = Date.parse(iso || '')
  if (!Number.isFinite(t)) return '—'
  const d = new Date(t + 330 * 60_000)
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]
  return `${mon} ${d.getUTCDate()}, ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} IST`
}

/** Time since, short: "5 min", "3 h", "2 d". */
export function ago(iso, now = Date.now()) {
  const t = Date.parse(iso || '')
  if (!Number.isFinite(t)) return ''
  const m = Math.max(0, Math.round((now - t) / 60_000))
  if (m < 60) return `${m} min`
  if (m < 48 * 60) return `${Math.round(m / 60)} h`
  return `${Math.round(m / 1440)} d`
}

/* ── Review counts: each item in exactly one category ── */
export const REVIEW_CATS = [
  { key: 'instagram', label: 'Instagram', sub: 'Bio checks', panel: 'ambassador', view: 'accounts' },
  { key: 'ambassador', label: 'Ambassador posts', sub: 'Review queue', panel: 'ambassador', view: 'queue' },
  { key: 'voting', label: 'Voting proofs', sub: 'In review (automatic checks not counted)', panel: 'voting' },
  { key: 'vma', label: 'VMA proofs', sub: 'Pending', panel: 'vma' },
  { key: 'ambReports', label: 'Ambassador reports', sub: 'Reported Hub posts', panel: 'ambassador', view: 'reported' },
  { key: 'cards', label: 'Agent Cards', sub: 'Reported cards', panel: 'cards' },
  { key: 'bulletin', label: 'City Bulletin', sub: 'Reported posts', panel: 'bulletin', view: 'reported' },
]
export function reviewCount(counts, key) {
  if (!counts) return null
  // Proofs still being verified automatically don't need the admin yet.
  if (key === 'voting') return counts.voting ? Number(counts.voting.review) || 0 : null
  const v = counts[key]
  return v == null ? null : Number(v) || 0
}
export function reviewTotal(counts) {
  return REVIEW_CATS.reduce((n, c) => n + (reviewCount(counts, c.key) || 0), 0)
}

/* ── ReConnect ── */
const hasFlag = (item, f) => (item?.flags || []).includes(f)
/** Plain tags for one quest, worst first: [{ text, tone }]. */
export function questTags(item, deadlineIso, now = Date.now()) {
  const tags = []
  const missing = Math.max(0, Number(item?.health?.missingSeats ?? item?.missingSeats ?? 0))
  const left = deadlineIso ? Date.parse(deadlineIso) - now : NaN
  if (hasFlag(item, 'expired')) tags.push({ text: 'Expired', tone: 'red' })
  else if (Number.isFinite(left)) {
    const h = Math.max(0, Math.round(left / 3_600_000))
    tags.push({ text: h < 48 ? `Ends in ${h} h` : `Ends in ${Math.round(h / 24)} d`, tone: h < 24 ? 'red' : '' })
  }
  if (hasFlag(item, 'puzzle_blocked')) tags.push({ text: 'No puzzle attempts left', tone: 'red' })
  if (hasFlag(item, 'needs_people') || missing) tags.push({ text: `${Math.max(1, missing)} teammate${missing > 1 ? 's' : ''} missing`, tone: 'red' })
  if (hasFlag(item, 'invite_overdue')) tags.push({ text: 'Invite unanswered', tone: 'gold' })
  else if (hasFlag(item, 'invite_pending')) tags.push({ text: 'Invite pending', tone: '' })
  if (hasFlag(item, 'idle_teammate')) tags.push({ text: 'Stalled · a teammate went quiet', tone: 'gold' })
  return tags
}
/** Needs help = admin-actionable, or open and ending within 24 h. */
export function questNeedsHelp(item, deadlineIso, needsAdmin, now = Date.now()) {
  if (needsAdmin) return true
  const left = deadlineIso ? Date.parse(deadlineIso) - now : NaN
  return Number.isFinite(left) && left < 86_400_000 && left > 0 && hasFlag(item, 'needs_people')
}

/* ── Agents ── */
const DAY = 86_400_000
/** Last time the agent did anything the panel can see. */
export function lastActive(a) {
  return Math.max(0, ...[a?.lastSeenAt, a?.lastStreamAt, a?.lastFedAt, a?.lastVoteAt].map((v) => (v ? Date.parse(v) || 0 : 0)))
}
/** One colour per agent: delete > leave > at risk/warning > active > inactive. */
export function agentStatus(row, onLeave, now = Date.now()) {
  if (row?.state === 'retired') return { key: 'retired', label: 'Retired', tone: 'grey' }
  if (row?.state === 'delete_next_run') return { key: 'delete', label: 'Delete next', tone: 'red' }
  if (onLeave) return { key: 'leave', label: 'On leave', tone: 'blue' }
  if (['at_risk', 'notice_period', 'needs_warning'].includes(row?.state)) return { key: 'risk', label: row.state === 'at_risk' ? 'At risk' : 'Past 14 days', tone: 'gold' }
  return now - lastActive(row?.agent) < 3 * DAY ? { key: 'active', label: 'Active', tone: 'green' } : { key: 'inactive', label: 'Inactive', tone: 'grey' }
}

/* ── Today ── */
/** Leaves started since the last visit (information only, never counted). */
export function newLeaves(leaves, sinceIso, now = Date.now()) {
  const since = Date.parse(sinceIso || '') || now - DAY
  return (leaves || []).filter((l) => { const s = Date.parse(l.startsAt); return s > since && s <= now })
}

/** The Instagram "not there yet" message, prefilled with the agent's code. */
export function igMessage(code) {
  return `Hi! Please add this to your Instagram bio:\nJoin HopeTrackers 💜\nUse my referral code: ${code}\nOnce done, tap Check again in HT.`
}
