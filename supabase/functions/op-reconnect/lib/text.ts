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
  if (key || !s) return key
  const symbols = String(base || '').normalize('NFKC').replace(/[\s​-‍⁠︀-️]/gu, '')
  return symbols || normalizeKey(s)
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
