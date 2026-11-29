// Era Timeline — a network-wide (not per-team, not per-district) rollup of
// how much of BTS's discography the whole community has streamed, era by
// era. There's no team structure here to compare across, and rc_goals'
// track/album labels are freeform text an admin types per district (no era
// metadata at all — see goals.ts), so this can't be built from goal
// completions. Instead it reads raw counted streams straight off
// rc_daily_activity, the same ground truth bomb.ts's communityStreams()
// already trusts.
//
// Deliberately cumulative and all-time, unlike the ARMY Bomb's rolling
// charge window — a discography completion tracker that reset every day
// would defeat the point of it. The relationship actually runs the other
// way now too: bomb.ts's chargeWindowDays() reads completedEraCount() below
// to extend the Bomb's own window by a day per era the network finishes.
//
// A track "unlocks" once the community's combined counted plays for it
// cross eraTrackThreshold. "Counted" means the same thing it means
// everywhere else (BTS-artist-allowlisted) — the per-agent variety cap
// doesn't apply here, since this measures reach, not something farmable.

import { cachedJson } from './cache.ts'
import type { SupabaseDB, GameContent } from './config.ts'
import { trackArtistOverrides } from './config.ts'
import { normKeyFull, countedArtistPlays } from './text.ts'
import { allocateTrackHits } from './era-match.js'

/** A plain string is the common case (one real title, normalizes cleanly).
 *  {title, aliases} is for the rare case where different scrobble sources
 *  report the exact same song under genuinely different title strings —
 *  confirmed for "BTS Cypher, Pt. 3: KILLER (feat. Supreme Boi)" vs the
 *  plain "BTS Cypher Pt.3: Killer" this catalog otherwise uses — same
 *  "keys, not just one string" idea rc_goals' own tracks already use for
 *  exactly this reason. */
export interface EraTrackAliased { title: string; aliases: string[] }
export type EraTrackEntry = string | EraTrackAliased
export interface EraDef { id: string; name: string; icon: string; description: string; albums: string[]; tracks: EraTrackEntry[] }

export function eraTrackTitle(t: EraTrackEntry): string {
  return typeof t === 'string' ? t : t.title
}

/** The dash spellings of a bracketed version title. Spotify, Musicat and
 *  Pano write versions with a dash ("DNA - Pedal 2 LA Mix", "House Of Cards
 *  - Full Length Edition"); other sources use brackets ("DNA (Pedal 2 LA
 *  Mix)"). Title matching drops a trailing bracket, so the bracket form
 *  meets the base title but the dash form met nothing — AGENT118's Love
 *  Yourself and AGENT012's HYYH cards (2026-11-29). For "Base (A) [B]" this
 *  gives "Base - A", "Base - B" and "Base - A B" (each still passes through
 *  normKeyFull, which strips any bracket left at the end). */
export function dashSpellings(title: string): string[] {
  const suffixes: string[] = []
  let base = String(title || '').trim()
  for (;;) {
    const m = base.match(/\s*[\(\[（【]([^\)\]）】]*)[\)\]）】]\s*$/)
    if (!m) break
    suffixes.unshift(m[1].trim())
    base = base.slice(0, m.index).trim()
  }
  if (!base || !suffixes.length) return []
  const out = suffixes.filter(Boolean).map((sfx) => `${base} - ${sfx}`)
  if (suffixes.length > 1) out.push(`${base} - ${suffixes.join(' ')}`)
  return out
}

/** Every normalized key that should count as a play of this track. */
export function eraTrackKeys(t: EraTrackEntry): string[] {
  const spellings = typeof t === 'string' ? [t] : [t.title, ...(t.aliases || [])]
  const keys = new Set<string>()
  for (const sp of spellings) {
    for (const v of [sp, ...dashSpellings(sp)]) {
      const k = normKeyFull(v)
      if (k) keys.add(k)
    }
  }
  return [...keys]
}

/** Stable catalog-wide matching ids are intentionally global rather than
 * per-era: one ambiguous bare title must not satisfy an original recording
 * in one era and its Japanese re-recording in another. */
function eraMatchId(eraId: string, trackIndex: number): string {
  return `${eraId}:${trackIndex}`
}

export function allocateEraMatches(eras: EraDef[], totals: Map<string, number>, threshold = 1): Map<string, number> {
  const entries = eras.flatMap((era) => era.tracks.map((track, index) => {
    const keys = eraTrackKeys(track)
    return {
      id: eraMatchId(era.id, index),
      canonicalKey: normKeyFull(eraTrackTitle(track)),
      keys,
    }
  }))
  return allocateTrackHits(entries, totals, threshold)
}

export function allocateEraCatalogMatches(totals: Map<string, number>, threshold = 1): Map<string, number> {
  return allocateEraMatches(ERA_CATALOG, totals, threshold)
}

export function eraCatalogTrackDone(matches: Map<string, number>, eraId: string, trackIndex: number, threshold = 1): boolean {
  return (matches.get(eraMatchId(eraId, trackIndex)) || 0) >= threshold
}

// Real BTS discography, grouped the way the arirang-btsbackend project's own
// ERAS dict names/describes them — era names, icons and descriptions taken
// from there verbatim. Its per-era neon colors were left out: this game's
// CSS has a deliberate two-hue-only palette (see reconnect.css's top-of-file
// discipline note), and giving every era its own color would break that on
// purpose, not by oversight. Its dated SCHEDULE (a day-by-day reveal
// countdown) was left out too — that's a different app's mechanic; this
// Era Timeline is cumulative and undated by design (see below).
//
// Tracklists are full mainline discography (sourced from that same
// project's ALBUM_TRACKS), deduplicated across an era's own repackages
// (e.g. HYYH pt.1/pt.2/Young Forever share plenty of tracks) and with
// Skit/Intro/Interlude/Outro fragments dropped, since those are ~30s
// spoken pieces nobody meaningfully "streams" the way a song gets streamed.
// Japanese-language repackages (Wake Up, Youth, Face Yourself, MOTS 7
// ~The Journey~) contribute only their genuinely original exclusive tracks —
// their SCHEDULE gives these their own phase, so they're real content here,
// just not the re-sung Korean songs already counted under the mainline
// album. Proof (2022's anthology compilation) only contributes the handful
// of tracks actually exclusive to it, filed under The Anthology since
// that's literally what the compilation is.
// Exported so agent-charge.ts's Lit-up Eras can reuse the same track
// catalog for its per-agent, per-week check.
export const ERA_CATALOG: EraDef[] = [
  {
    id: 'school', name: 'School Trilogy', icon: '📚',
    description: 'The foundation: Dreams, rebellion, and social commentary.',
    albums: ['2 Cool 4 Skool', 'O!RUL8,2?', 'Skool Luv Affair'],
    tracks: [
      // Same comma-vs-period "Pt." punctuation split as Dark & Wild's Cypher
      // Pt.3 below — AGENT039's own scrobbles were 100% the comma form
      // ("We Are Bulletproof, Pt. 2"), so this track never crossed the
      // threshold for them at all despite real, repeated plays. Confirmed
      // via a network-wide audit (docs/bug-resolution-log.md) that Cypher
      // Pt.1 and Pt.2: Triptych below have the exact same split.
      { title: 'We Are Bulletproof Pt.2', aliases: ['We Are Bulletproof, Pt. 2'] },
      'No More Dream', 'Like',
      'N.O', 'We On', 'If I Ruled the World', 'Coffee',
      { title: 'BTS Cypher Pt.1', aliases: ['BTS Cypher, Pt. 1'] },
      'Attack on Bangtan',
      // "Paldogangsan" (one word) vs "Paldo Gangsan" (two) — not a
      // punctuation split, but the same "real metadata disagrees on the
      // title" root cause, so it gets the same alias treatment.
      { title: 'Paldogangsan', aliases: ['Paldo Gangsan'] },
      'Boy In Luv', 'Where You From', 'Just One Day', 'Tomorrow',
      { title: 'BTS Cypher Pt.2: Triptych', aliases: ['BTS Cypher, Pt. 2: Triptych'] },
      'Spine Breaker', 'Jump',
    ],
  },
  {
    id: 'darkwild', name: 'Dark & Wild / Bridge', icon: '🌙',
    description: 'The transition into a deeper, more mature identity.',
    // Most of Wake Up's tracklist is Japanese re-recordings of Dark &
    // Wild/earlier singles (Jump/Danger/Boy In Luv/Just One Day/No More
    // Dream/N.O, all "- Japanese Ver." of songs already counted below) —
    // those don't get their own entries. It isn't ONLY a re-recording disc
    // though: "The Stars", the "Wake Up" title track, and "Iine!"/"Iine!Pt.2
    // - Ano Bashode -" (Japanese いいね, "nice!" — misread as "line!" when
    // this era was first configured, a real config bug confirmed against
    // AGENT074's actual scrobbles, which reported the normalized keys
    // "iine"/"iinept2 ano bashode", not "line"/"line pt2...") have no
    // Korean-language equivalent anywhere in this era's other albums, so
    // all four are real exclusive content and are counted below same as
    // any other track.
    albums: ['Dark & Wild', 'Wake Up'],
    tracks: [
      // Two genuinely different metadata variants exist for this one in the
      // wild — some sources report the plain title, others the "feat.
      // Supreme Boi" comma-punctuated one — confirmed via a real agent's
      // scrobbles that never matched the plain-string form alone.
      { title: 'BTS Cypher PT.3: KILLER', aliases: ['BTS Cypher, Pt. 3: KILLER (feat. Supreme Boi)'] },
      'Danger', 'Let Me Know', 'War Of Hormone', 'Look Here', 'Hip Hop Phile',
      // "So 4 More" was previously written off as "AGENT027 genuinely never
      // streamed it" (see docs/bug-resolution-log.md) — wrong. Musicat
      // reports this track under BTS's own original Korean-era title,
      // "2nd Grade" (2학년), a completely different-looking string with no
      // word overlap at all, so it was never going to surface from a
      // title-similarity audit either — only came to light from a real
      // scrobble-history screenshot. She had 6 real plays under that title
      // the whole time.
      { title: 'So 4 More', aliases: ['2nd Grade'] },
      'Could You Turn Off Your Cell Phone', '24/7=heaven', 'Rain', 'Embarrassed',
      'The Stars', 'Wake Up', 'Iine!', 'Iine!Pt.2 - Ano Bashode -',
    ],
  },
  {
    id: 'hyyh', name: 'HYYH (The Youth Era)', icon: '🌸',
    description: 'The Most Beautiful Moment in Life: Fragility and growth.',
    // pt.1 + pt.2 + Young Forever — every track on all three releases,
    // Intro/Skit/Outro/Epilogue fragments included this time (verified
    // against the real Spotify tracklists), not deduped down to "real
    // songs only" the way every other era here still is. The alternate
    // mixes below (Prologue/Alternative/Ballad/Remix/Full Length Edition)
    // still normalize down to the same key as their base track — a
    // trailing "(...)" is stripped before matching, same as everywhere
    // else in this catalog — so they can't require a separately-provable
    // stream from that base version; they're listed anyway so the total
    // reflects every track that's actually on the release, not a curated
    // subset of it.
    albums: ['The Most Beautiful Moment in Life Pt.1', 'The Most Beautiful Moment in Life Pt.2', 'The Most Beautiful Moment in Life: Young Forever'],
    tracks: [
      'Intro: The Most Beautiful Moment in Life',
      'I Need U', 'Hold Me Tight', 'Skit: Expectation!', 'Dope', 'Boyz With Fun', 'Converse High', 'Moving On',
      'Outro: Love Is Not Over',
      'Intro: Never Mind',
      'Run', 'Butterfly', 'Whalien 52', 'Ma City', 'Silver Spoon', 'Skit: One Night in a Strange City', 'Autumn Leaves',
      'Outro: House of Cards',
      // No plain "House Of Cards" / "Love Is Not Over" exists on these
      // releases besides the Outros (own slots) and the Full Length
      // Editions, so these two slots take a Full Length play too — still one
      // play per slot, so it's two plays of each, same as before.
      'Save Me', 'Burning Up (Fire)',
      { title: 'House Of Cards', aliases: ['House Of Cards (Full Length Edition)'] },
      { title: 'Love Is Not Over', aliases: ['Love Is Not Over (Full Length Edition)'] },
      'Epilogue: Young Forever',
      'Butterfly (Prologue Mix)', 'House of Cards (Full Length Edition)', 'Love Is Not Over (Full Length Edition)',
      'I Need U (Urban Mix)', 'I Need U (Remix)', 'Run (Ballad Mix)', 'Run (Alternative Mix)', 'Butterfly (Alternative Mix)',
    ],
  },
  {
    id: 'wings', name: 'Wings / YNWA', icon: '🦋',
    description: 'Temptation, artistic high-concepts, and learning to fly.',
    // Only Wings' own two real releases — the "Youth" Japanese compilation
    // used to be bundled in here too, but every one of its 13 tracks is
    // either a Japanese re-recording of a song whose original already
    // belongs to a different era (HYYH, mostly — Run/Fire/Dope/Save
    // Me/Boyz with Fun/Baepsae/Butterfly/I Need U/Epilogue: Young Forever
    // all live in the 'hyyh' era above) or a standalone Japan-only bonus
    // track with no real tie to the Wings/YNWA era itself. Site owner's
    // call 2026-09-01: this card should only count tracks that actually
    // belong to the era it's named for. You Never Walk Alone is Wings'
    // own repackage, so its first 14 tracks are exact duplicates of
    // Wings' own — not re-listed twice.
    albums: ['Wings', 'You Never Walk Alone'],
    tracks: [
      'Intro: Boy Meets Evil',
      'Blood Sweat & Tears', 'Begin', 'Lie', 'Stigma', 'First Love', 'Reflection', 'MAMA',
      'Awake', 'Lost', 'BTS Cypher 4', 'Am I Wrong', '21st Century Girl', '2! 3!',
      'Interlude: Wings',
      'Spring Day', 'Not Today', 'Outro: Wings', 'A Supplementary Story: You Never Walk Alone',
    ],
  },
  {
    id: 'ly', name: 'Love Yourself Series', icon: '💜',
    description: 'The global message of self-love and acceptance.',
    // Every track on all four releases, fragments and Japanese
    // re-recordings included — but ONLY the re-recordings whose original
    // song actually belongs to this era (Best Of Me/DNA/MIC Drop/Go Go, all
    // Love Yourself: Her). Face Yourself (verified against the real Spotify
    // tracklist) also carries Japanese re-recordings of "Blood Sweat &
    // Tears" (血、汗、涙), "Not Today" and "Spring Day" — those three
    // originals belong to Wings/YNWA, not here, and were dropped 2026-09-01
    // for the same reason Wings/YNWA dropped Youth: a play of them is
    // already counted once, under its real era, not a second time here.
    albums: ['Love Yourself: Her', 'Face Yourself', 'Love Yourself: Tear', 'Love Yourself: Answer'],
    tracks: [
      'Intro: Serendipity',
      'DNA', 'Pied Piper', 'Best Of Me', 'Dimple', 'Skit: Billboard Music Awards Speech', 'Go Go', 'MIC Drop',
      'Outro: Her',
      'INTRO : Ringwanderung',
      // Musicat drops the "- Japanese ver." suffix from these four —
      // reported live by AGENT077 2026-09-06 (screenshots of her own
      // Musicat history: "MIC Drop"/"DNA"/"Not Today" all showing bare,
      // no Japanese-ver. marker at all). Without the bare-title alias, a
      // stream reported that way normalizes to the exact same key as the
      // KOREAN original ("mic drop", not "mic drop japanese ver" — the
      // " - Japanese ver." suffix isn't parenthetical, so stripVersionSuffix
      // never touches it either way) and gets locked to that entry
      // instead, the same bug mots's Japanese re-recordings already had
      // this same fix for. Bare aliases are safe here for the identical
      // reason: catalog matching consumes plays one-to-one globally, so
      // one ambiguous play still can't unlock both the original and the
      // Japanese recording — it just stops being permanently misfiled as
      // only ever the Korean one.
      { title: 'Best Of Me - Japanese ver.', aliases: ['Best Of Me'] },
      { title: 'DNA - Japanese ver.', aliases: ['DNA'] },
      { title: 'MIC Drop - Japanese ver.', aliases: ['MIC Drop'] },
      "Don't Leave Me",
      { title: 'Go Go - Japanese ver.', aliases: ['Go Go'] },
      'Crystal Snow', 'Let Go', 'OUTRO : Crack',
      'Intro: Singularity',
      'Fake Love', 'The Truth Untold', '134340', 'Paradise', 'Love Maze', 'Magic Shop',
      { title: 'Airplane Pt.2', aliases: ['Airplane, Pt. 2'] },
      'Anpanman', 'So What',
      'Outro: Tear',
      'Idol', 'Euphoria',
      'Serendipity (Full Length Edition)', 'DNA (Pedal 2 LA Mix)', 'FAKE LOVE (Rocking Vibe Mix)',
      'MIC Drop (Steve Aoki Remix) (Full Length Edition)', 'IDOL (Featuring Nicki Minaj)',
      // Hanja ordinal markers (起/承/轉) in these three titles are a known
      // source of scrobble-source disagreement — same bug shape as BTS
      // Cypher Pt.3 / We Are Bulletproof Pt.2 above. AGENT046 reported Just
      // Dance and Seesaw not counting toward the Love Yourself card;
      // checked her actual rc_daily_activity keys rather than guessing —
      // her source doesn't drop the hanja, it ROMANIZES it: "trivia ki
      // just dance" and "trivia ten seesaw" (承/Love came through with the
      // hanja intact and needed no fix, which is why only these two were
      // reported broken). Aliased to the exact strings that normalize to
      // those keys, not the bare English titles a first guess landed on.
      { title: 'Trivia 起 : Just Dance', aliases: ['Trivia 起: Just Dance', 'Trivia ki : Just Dance'] },
      'Epiphany',
      { title: 'Trivia 承 : Love', aliases: ['Trivia 承: Love'] },
      'Tear', "I'm Fine", 'Answer : Love Myself', 'Her',
      { title: 'Trivia 轉 : Seesaw', aliases: ['Trivia 轉: Seesaw', 'Trivia ten : Seesaw'] },
      'Singularity',
    ],
  },
  {
    id: 'mots', name: 'Map of the Soul', icon: '🗺️',
    description: 'The psychological journey into the Shadow and the Ego.',
    // Every track on all three releases — fragments and the "ON (Feat.
    // Sia)" alternate cut included. 7 ~The Journey~'s Japanese
    // re-recordings are only included where the original actually belongs
    // to Map of the Soul (Boy With Luv/Make It Right/Dionysus/Black
    // Swan/ON, all Persona or 7). Its IDOL/Airplane pt.2/FAKE LOVE
    // re-recordings were dropped 2026-09-01 — those three originals belong
    // to the Love Yourself series, and worse than just being in the wrong
    // place, their bare-title aliases (Apple Music/Musicat drops the
    // "Japanese ver." suffix) shared the exact same normalized key as Love
    // Yourself's own "Idol"/"Airplane Pt.2"/"Fake Love" entries — a single
    // real Korean-original play could get consumed by whichever era's
    // entry claimed it first, sometimes leaving the RIGHT card one play
    // short of a bare-titled scrobble that should have completed it.
    albums: ['Map of the Soul: Persona', 'Map of the Soul: 7', 'Map of the Soul: 7 ~The Journey~'],
    tracks: [
      'Intro : Persona',
      'Boy With Luv', 'Mikrokosmos', 'Make It Right', 'HOME', 'Jamais Vu', 'Dionysus',
      'Interlude : Shadow',
      'Black Swan', 'Filter', 'My Time', 'Louder Than Bombs', 'ON', 'UGH!',
      "00:00 (Zero O'Clock)", 'Inner Child', 'Friends', 'Moon', 'Respect', 'We Are Bulletproof : The Eternal',
      'Outro : Ego', 'ON (Feat. Sia)',
      'Intro : Calling',
      'Stay Gold',
      // Apple Music/Musicat drops the Japanese-version suffix from these
      // titles. Bare aliases are safe because catalog matching now
      // consumes plays one-to-one globally: a single ambiguous play cannot
      // unlock both the original and Japanese recording.
      { title: 'Boy With Luv - Japanese ver.', aliases: ['Boy With Luv'] },
      { title: 'Make It Right - Japanese ver.', aliases: ['Make It Right'] },
      { title: 'Dionysus - Japanese ver.', aliases: ['Dionysus'] },
      { title: 'Black Swan - Japanese ver.', aliases: ['Black Swan'] },
      { title: 'ON - Japanese ver.', aliases: ['ON'] },
      'Lights', 'Your Eyes Tell', 'Outro : The Journey',
    ],
  },
  {
    id: 'anthology', name: 'The Anthology (Chapter 1 Finale)', icon: '💎',
    description: 'Retrospective of 9 years and comfort during the pandemic.',
    // BE + the era's standalone singles + Proof's own exclusive additions.
    // Both albums fully verified against Spotify (BE's one fragment, 'Skit',
    // is added below); every one of Proof's 30 tracks is either a re-listing
    // of a song already required by another era or one of the handful below
    // that are actually exclusive to it (Born Singer, Yet To Come, Run BTS),
    // so Proof adds no further entries here.
    albums: ['BE', 'Proof'],
    tracks: [
      'Life Goes On', 'Fly To My Room', 'Blue & Grey', 'Skit', 'Telepathy', 'Dis-ease', 'Stay',
      'Dynamite', 'Butter', 'Yet To Come',
      'Born Singer', 'For Youth', 'Run BTS',
    ],
  },
  {
    id: 'arirang', name: 'ARIRANG', icon: '🎆',
    description: 'The beginning of the New Era.',
    // Full tracklist — this season's own comeback, now actually released.
    albums: ['Arirang'],
    tracks: [
      'Normal', 'Merry Go Round', '2.0', 'Body To Body', 'FYA', 'Hooligan',
      'Into The Sun', 'Like Animals', 'No. 29', 'One More Night', 'Please', 'Swim',
      "They Don't Know 'Bout Us", 'Aliens',
    ],
  },
]

export interface EraTrackStatus { title: string; done: boolean }
export interface EraProgress {
  id: string; name: string; icon: string; description: string
  albums: string[]; done: number; total: number; tracks: EraTrackStatus[]
}
export interface EraTimeline { eras: EraProgress[] }

/** Config-driven so an admin can raise/lower the unlock bar without a
 *  deploy — mirrors bombCfg's spread-over-defaults pattern in bomb.ts. */
function eraCfg(content: GameContent) {
  return {
    trackThreshold: 20,
    ...(content.config.era_timeline || {}),
  }
}

// A full-table scan of rc_daily_activity is heavier than the bomb's
// 2-day-windowed one, and every connected player's 90s poll would otherwise
// re-run it. A short in-memory cache (this module's instance is warm across
// requests on the edge runtime) keeps DB load flat regardless of player
// count — 60s of staleness on a cumulative, all-time stat is invisible.
// The cache used to be a module-level variable; measured on getGameState it
// missed on every poll (fresh isolate each time), so it now lives in
// rc_cache (lib/cache.ts) where every isolate shares it.
const CACHE_MS = 60_000

export async function getEraTimeline(supabase: SupabaseDB, content: GameContent): Promise<EraTimeline> {
  return cachedJson(supabase, 'era_timeline', CACHE_MS, () => computeEraTimeline(supabase, content))
}

async function computeEraTimeline(supabase: SupabaseDB, content: GameContent): Promise<EraTimeline> {
  const cfg = eraCfg(content)
  const allow: string[] = content.config.bts_artists || []
  const overrides = trackArtistOverrides(content)

  const { data } = await supabase.from('rc_daily_activity').select('track_counts')

  // normKeyFull(track title) -> total counted plays, pooled across every
  // agent and every day on record.
  const totals = new Map<string, number>()
  for (const row of data || []) {
    const bucket = row.track_counts || {}
    for (const key of Object.keys(bucket)) {
      const counted = countedArtistPlays(bucket[key]?.a, allow, key, overrides)
      if (counted) totals.set(key, (totals.get(key) || 0) + counted)
    }
  }

  const matches = allocateEraCatalogMatches(totals, cfg.trackThreshold)

  const eras: EraProgress[] = ERA_CATALOG.map((e) => {
    const tracks = e.tracks.map((t, index) => ({
      title: eraTrackTitle(t),
      done: eraCatalogTrackDone(matches, e.id, index, cfg.trackThreshold),
    }))
    return {
      id: e.id, name: e.name, icon: e.icon, description: e.description, albums: e.albums,
      total: tracks.length, done: tracks.filter((t) => t.done).length, tracks,
    }
  })

  return { eras }
}

/** How many eras the network has fully unlocked — bomb.ts reads this to
 *  extend the charge window as a network-wide reward for collective
 *  discography completion, not just per-track counting. */
export function completedEraCount(timeline: EraTimeline): number {
  return timeline.eras.filter((e) => e.total > 0 && e.done >= e.total).length
}
