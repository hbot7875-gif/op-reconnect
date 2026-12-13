// Text normalization — verbatim copies from arirang-btsbackend/index.ts
// (normalizeKey/stripVersionSuffix ~L1193, isAdScrobble ~L1232) so the game
// matches scrobbles exactly the way the rest of the platform does.

export function normalizeKey(s: string): string {
  if (!s) return ''
  return String(s)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')   // combining diacritics
    .toLowerCase()
    .replace(/[''`’‘´]/g, '')          // apostrophes / backticks / smart quotes
    .replace(/[:~–—\-]/g, ' ')         // dashes / colons → space
    .replace(/[^\p{L}\p{N}\s]/gu, '')  // keep all letters/numbers (Hangul included)
    .replace(/\s+/g, ' ')
    .trim()
}

// "NORMAL (Clean Ver.)" → "NORMAL"; applies repeatedly for stacked suffixes.
export function stripVersionSuffix(s: string): string {
  if (!s) return s
  let result = s.trim()
  let prev = ''
  while (prev !== result) {
    prev = result
    result = result.replace(/\s*[\(\[（【][^\)\]）】]*[\)\]）】]\s*$/, '').trim()
  }
  return result
}

// The Japanese re-recordings are separate songs. Spotify names some of them
// "Blood Sweat & Tears (Japanese Version)", others "DNA - Japanese ver.", and
// stripping the bracket used to turn the first spelling into the KOREAN
// song's key ("blood sweat tears"): the Japanese album slot never filled and
// the Korean goal got the play instead (FACE YOURSELF, MOTS7 Journey,
// 2026-12-04). A bracket that says only "Japanese Version" / "Japanese Ver."
// now keys like the dash spelling ("blood sweat tears japanese ver").
// Anything else in that bracket ("Japanese Version / Remix") is left alone.
const JAPANESE_VERSION_BRACKET = /[([（【]\s*japanese\s+ver(?:sion|s?\.)?\s*[)\]）】]/i
function japaneseVersionBracket(s: string, base: string): boolean {
  const tail = String(s || '').trim().slice(String(base || '').length)
  return JAPANESE_VERSION_BRACKET.test(tail)
}

// White Christmas's instrumental counts for the song's goal (owner,
// 2026-12-13, reversing the 2026-12-06 rule that kept it apart). Every
// spelling of it meets the song's own key: "White Christmas (Instrumental)"
// and "White Christmas (with V of BTS) (Instrumental)" already strip into it,
// and the dash spelling "White Christmas - Instrumental" (which keys "white
// christmas instrumental") is folded in here. The goal stays V's version
// only (artist-only key + bucketArtist), so another artist's instrumental
// still never counts. Other titles keep exactly the key they had.
// Angel Pt. 1's "- Trailer Version" (the Fast X trailer cut, Musicat names it
// "Angel Pt. 1 (feat. Jimin of BTS, JVKE & Muni Long) - Trailer Version")
// also counts as the song (owner, 2026-12-13, AGENT118's This Is Jimin quest).
const VERSION_JOINS_SONG: Record<string, string> = {
  'white christmas instrumental': 'white christmas',
  'angel pt 1 feat jimin of bts jvke muni long trailer version': 'angel pt 1',
  'angel pt 1 trailer version': 'angel pt 1',
}

/** Canonical bucket key for a raw track name.
 *
 *  A few real songs are named with symbols alone, so the usual cleanup left
 *  nothing and every play was silently skipped: j-hope's "= (Equal Sign)"
 *  and RM's "? (Interlude)" / "?" (about 4,500 plays by 2026-11-09). When the
 *  cleaned title is empty, the symbols themselves become the key ("=", "?"),
 *  so both RM spellings meet and no word can collide with them; a title that
 *  is only a bracket ("(Online Love)") falls back to its words. Every title
 *  that already had a key keeps exactly the same one. */
export function normKeyFull(s: string): string {
  const base = stripVersionSuffix(s)
  const key = normalizeKey(base)
  if (key && japaneseVersionBracket(s, base) && !/\bjapanese ver(sion)?\b/.test(key)) return `${key} japanese ver`
  if (key && VERSION_JOINS_SONG[key]) return VERSION_JOINS_SONG[key]
  if (key || !s) return key
  const symbols = String(base || '').normalize('NFKC').replace(/[\s​-‍⁠︀-️]/gu, '')
  return symbols || normalizeKey(s)
}

// Some sources credit a collab only to the other artist even though the
// title names the BTS member: Stats.fm reports "White Christmas (with V of
// BTS)" as Bing Crosby alone (174 plays from 15 agents in the week to
// 2026-12-12), so V's own artist-only goal never saw them. For the titles
// listed here only, a title bracket that names the member adds that member
// to the play's credited artist. A bare "White Christmas" credited to Bing
// Crosby is his own 1942 recording and stays exactly as it was.
const BRACKET_MEMBER_CREDIT: Record<string, { bracket: RegExp; member: string }> = {
  'white christmas': { bracket: /[([（【][^)\]）】]*\bv of bts\b[^)\]）】]*[)\]）】]/i, member: 'v' },
}

/** The artist a play is bucketed under: the normalized reported artist, plus
 *  the named member for a BRACKET_MEMBER_CREDIT title whose bracket names
 *  them and whose credit leaves them out. Everything else is unchanged. */
export function bucketArtist(trackName: string | null | undefined, artistName: string | null | undefined): string {
  const artist = normalizeKey(artistName || '')
  const rule = BRACKET_MEMBER_CREDIT[normKeyFull(trackName || '')]
  if (!rule || !rule.bracket.test(String(trackName || ''))) return artist
  if (` ${artist} `.includes(` ${rule.member} `)) return artist
  return artist ? `${artist} ${rule.member}` : rule.member
}

/** Spotify free-tier ad fingerprint — never store or count these. */
export function isAdScrobble(trackName: string | null | undefined, artistName: string | null | undefined): boolean {
  const t = (trackName || '').trim().toLowerCase()
  const a = (artistName || '').trim().toLowerCase()
  if (t === 'advertisement' || t === 'spotify' || t === 'spotify ad') return true
  if (a === 'open.spotify.com' || a === 'spotify.com') return true
  return false
}

// Allowlist entries are typed in composed Hangul ("방탄소년단"), but the artist
// side has been through normalizeKey, whose NFKD step splits every Hangul
// syllable into jamo — so a raw Korean entry could never match, and every
// ListenBrainz play credited only "방탄소년단"/"진"/"정국" earned nothing.
// Entries get the same normalizeKey; Latin entries come out unchanged.
const entryKeys = new Map<string, string>()
function entryKey(entry: string): string {
  let key = entryKeys.get(entry)
  if (key === undefined) { key = normalizeKey(entry); entryKeys.set(entry, key) }
  return key
}

/** Word-boundary-safe allowlist check ("v" must not match "vantae"). */
export function artistAllowed(artistNorm: string, allowlist: string[]): boolean {
  if (!artistNorm) return true // stats.fm rows carry no artist — trust linked sources
  const padded = ` ${artistNorm} `
  return allowlist.some((entry) => {
    const key = entryKey(entry)
    return !!key && padded.includes(` ${key} `)
  })
}

/** Sums only the allowed-artist plays within one track's per-day artist
 *  breakdown — the same reduction countedStreams/countedGoalStreams/
 *  getEraTimeline/computeWeeklyEraCards/communityStreams/etc. each repeat
 *  inline. trackKey + overrides (config.ts's trackArtistOverrides) let a
 *  specific song's own real featured collaborator count toward THAT song
 *  only, without adding them to the global BTS-artist allowlist — a
 *  collaborator's own unrelated solo catalog can otherwise coincidentally
 *  share a title with a completely different BTS/member song (real
 *  example: Tablo features on RM's "All Day," but also has his own,
 *  unrelated songs called "Home" and "Tomorrow" — titles two other BTS
 *  tracks happen to use). Scrobble sources sometimes attribute an official
 *  BTS collab solely to the featured artist (no "BTS" token at all in the
 *  reported artist string) rather than combining both names — without this,
 *  every play of that collab silently counts as zero. */
export function countedArtistPlays(
  artistBreakdown: Record<string, number> | undefined,
  allowlist: string[],
  trackKey?: string,
  overrides?: Record<string, string[]>,
): number {
  const extra = trackKey ? overrides?.[trackKey] : undefined
  const effective = extra?.length ? [...allowlist, ...extra] : allowlist
  return Object.entries(artistBreakdown || {}).reduce(
    (s, [artist, cnt]) => s + (artistAllowed(artist, effective) ? Number(cnt) || 0 : 0), 0)
}

// ---------------------------------------------------------------------------
// Artist-qualified goal keys (rc_goals.config.artistOnly).
//
// Goals match plays by title key alone (see goal-counting notes), so a
// "White Christmas" goal would also count Bing Crosby's or Michael Bublé's
// own recordings. A goal whose config carries artistOnly: ["V", ...] freezes
// its keys as "<title key>@@<artist token>|<artist token>", and the readers
// below count only the plays in that title's per-day artist breakdown whose
// credited artist contains one of those tokens (same word-boundary rule as
// artistAllowed). A plain key — every other goal — is read exactly as before
// (bucket[key]), so nothing else changes. A play with no artist at all
// (stats.fm) cannot be told apart and does not count toward such a goal.
// ---------------------------------------------------------------------------
export const ARTIST_KEY_SEP = '@@'

/** "white christmas" + ["V", "뷔"] -> "white christmas@@v|<뷔 normalized>" */
export function artistOnlyKey(titleKey: string, artists: string[]): string {
  const tokens = [...new Set((artists || []).map((a) => normalizeKey(a)).filter(Boolean))]
  if (!titleKey || !tokens.length) return titleKey
  return `${titleKey}${ARTIST_KEY_SEP}${tokens.join('|')}`
}

/** The bucket (title) key a goal key reads, and its artist tokens if any. */
export function splitGoalKey(key: string): { base: string; artists: string[] | null } {
  const i = key.indexOf(ARTIST_KEY_SEP)
  if (i < 0) return { base: key, artists: null }
  return { base: key.slice(0, i), artists: key.slice(i + ARTIST_KEY_SEP.length).split('|').filter(Boolean) }
}

function creditedTo(artistNorm: string, tokens: string[]): boolean {
  if (!artistNorm) return false
  const padded = ` ${artistNorm} `
  return tokens.some((t) => padded.includes(` ${t} `))
}

/** One goal key's day entry: the stored entry for a plain key, or the
 *  artist-filtered part of its title's entry for an artist-qualified key. */
export function goalKeyEntry(
  bucket: Record<string, { n?: number; a?: Record<string, number> }> | null | undefined,
  key: string,
): { n: number; a: Record<string, number> } | undefined {
  const { base, artists } = splitGoalKey(key)
  const entry = bucket?.[base]
  if (!entry) return undefined
  if (!artists) return { n: Number(entry.n) || 0, a: entry.a || {} }
  const a: Record<string, number> = {}
  let n = 0
  for (const [artist, cnt] of Object.entries(entry.a || {})) {
    if (!creditedTo(artist, artists)) continue
    a[artist] = Number(cnt) || 0
    n += a[artist]
  }
  return { n, a }
}

/** Plays one goal key earns from one day's bucket. */
export function goalKeyPlays(
  bucket: Record<string, { n?: number; a?: Record<string, number> }> | null | undefined,
  key: string,
): number {
  return goalKeyEntry(bucket, key)?.n || 0
}

/** Pull the 11-char video ID out of any common YouTube URL shape, or accept
 *  a bare ID pasted directly. Used both when an admin sets a Song of the Day
 *  answer and when a player submits a guess — same extraction either side,
 *  so matching is just an ID compare, never a URL string compare (which
 *  would break on tracking params, http vs https, trailing slashes, etc). */
export function extractYoutubeId(input: string): string | null {
  const s = String(input || '').trim()
  if (/^[\w-]{11}$/.test(s)) return s
  const m = s.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})/)
  return m ? m[1] : null
}
