// Candy Star: the live event's goals (IS LOVE BLIND?), as one-tap rows.
//
// While the event's streaming window is open (releaseAt → trackingEndsAt),
// Candy Star lists the songs that score: Love Is Blind (every stream is a
// point) and the Rap Line set (Haegeum, Wild Flower, Killin' It Girl; one
// stream of each = one set). Each row is matched against the live catalog
// with the event's OWN classifier, so only versions the tally counts are
// offered (never the Killin' It Girl Solo Version, an instrumental, …).
// A song the admin adds to the catalog shows up on the next Candy Star
// open: the catalog is read live, nothing to republish.
import { libConfig } from './love-is-blind-rules.js'
import { classifyPlay } from './love-is-blind-tally.js'

const GOALS = Object.freeze([
  { id: 'lib', label: 'Love Is Blind', artist: 'CODE KUNST, Jung Kook', note: 'Every stream scores' },
  { id: 'haegeum', label: 'Haegeum', artist: 'Agust D', note: 'Rap Line set' },
  { id: 'wildflower', label: 'Wild Flower (with youjeen)', artist: 'RM', note: 'Rap Line set' },
  { id: 'killin', label: "Killin' It Girl (feat. GloRilla)", artist: 'j-hope', note: 'Rap Line · not Solo Version' },
])
// A catalog row added from a bare Spotify link may carry only "bts" as its
// artist; Love Is Blind is then recognised by its title plus a BTS credit.
const BTS_ONLY = /^(bts|jung ?kook|jungkook|정국|code ?kunst)$/i

/** songs: [{ key, name, artists }] (getAlpacaOptions' list). → null when
 *  the event isn't on or its window isn't open. */
export function libEventGoals(rawCfg, songs, now = Date.now()) {
  if (!rawCfg || typeof rawCfg !== 'object') return null // no event set up
  const cfg = libConfig(rawCfg)
  if (!cfg.enabled) return null
  const start = Date.parse(cfg.releaseAt)
  const end = Date.parse(cfg.trackingEndsAt)
  if (!(now >= start && now < end)) return null
  const pick = new Map()
  for (const s of songs || []) {
    const artists = (s.artists || []).map(String)
    let id = classifyPlay(s.name, artists.join(', '))
    if (!id && artists.length && artists.every((a) => BTS_ONLY.test(a.trim()))) id = classifyPlay(s.name, 'CODE KUNST, Jung Kook') === 'lib' ? 'lib' : null
    if (id && !pick.has(id)) pick.set(id, s)
  }
  return {
    title: cfg.title || 'Is Love Blind?',
    endsAt: cfg.trackingEndsAt,
    goals: GOALS.map((g) => ({ ...g, catalogKey: pick.get(g.id)?.key || null })),
  }
}
