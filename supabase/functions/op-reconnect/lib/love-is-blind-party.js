// IS LOVE BLIND? — the venue as a place: it builds up with real passes,
// and a short feed says what has happened there. Plain JS over the shared
// `store` (store.addFeed / store.feed / store.countTeams / store.profiles /
// store.publicDirectory).
//
// Wording stays plain, like the City Feed: no hype words, no emoji, no
// exclamation marks. The feed never names a team (that would hint at side
// sizes before someone picks), never shows an agent number, and shows a
// CHOEAEDOL username only while its owner has it set to public — looked up
// at read time, so switching to private hides it from old lines too.
import { venueStage, VENUE_STAGES, eventPhase } from './love-is-blind-rules.js'

export const FEED_SHOWN = 12
const GROUP_MS = 60 * 60_000
const GROUP_MIN = 4

export function createLibParty(store, clock = () => Date.now()) {
  const add = (row) => store.addFeed({ at: new Date(clock()).toISOString(), payload: {}, ...row })

  /** A side was saved: the pass moment, and any venue stage it unlocks. */
  async function logPass(agentNo, cfg) {
    await add({ kind: 'pass', agent_no: agentNo, dedup_key: `pass:${agentNo}` })
    const c = await store.countTeams()
    const passes = (c.love || 0) + (c.people || 0)
    const { level } = venueStage(passes, cfg)
    for (let l = 1; l <= level; l++) await add({ kind: 'stage', agent_no: null, payload: { level: l }, dedup_key: `stage:${l}` })
  }
  const logGda = (agentNo) => add({ kind: 'gda', agent_no: agentNo, dedup_key: `gda:${agentNo}` })
  const logInvite = (inviter, invitee) => add({ kind: 'invite', agent_no: inviter, payload: {}, dedup_key: `invite:${invitee}` })
  const logPlaylists = () => add({ kind: 'playlists', agent_no: null, dedup_key: 'playlists' })

  /** Rows (newest first) → plain lines, a burst of passes grouped into one. */
  function lines(rows, names, publicNames) {
    const out = []
    const used = new Set()
    for (let i = 0; i < rows.length; i++) {
      if (used.has(i)) continue
      const r = rows[i]
      if (r.kind === 'pass') {
        // A burst: 4+ passes within an hour of the newest one → one line
        // (other moments in between still show on their own).
        const burst = []
        for (let j = i; j < rows.length && Date.parse(r.at) - Date.parse(rows[j].at) <= GROUP_MS; j++) {
          if (rows[j].kind === 'pass' && !used.has(j)) burst.push(j)
        }
        if (burst.length >= GROUP_MIN) {
          burst.forEach((j) => used.add(j))
          out.push({ kind: 'pass', at: r.at, text: `${burst.length} ARMYs got their pass`, count: burst.length })
          continue
        }
        out.push({ kind: 'pass', at: r.at, text: `${names.get(r.agent_no) || 'An agent'} got their pass`, who: names.get(r.agent_no) || null })
      } else if (r.kind === 'gda') {
        const u = publicNames.get(r.agent_no)
        out.push(u
          ? { kind: 'gda', at: r.at, text: `${names.get(r.agent_no) || 'An agent'} joined the GDA Friend Exchange`, find: u, who: names.get(r.agent_no) || null }
          : { kind: 'gda', at: r.at, text: 'Someone new joined the GDA Friend Exchange' })
      } else if (r.kind === 'invite') {
        out.push({ kind: 'invite', at: r.at, text: `${names.get(r.agent_no) || 'An agent'} brought a friend to the party`, who: names.get(r.agent_no) || null })
      } else if (r.kind === 'playlists') {
        out.push({ kind: 'playlists', at: r.at, text: 'Playlists are up' })
      } else if (r.kind === 'stage') {
        const s = VENUE_STAGES[Number(r.payload?.level)]
        if (s?.news) out.push({ kind: 'stage', at: r.at, text: s.news })
      }
    }
    return out
  }

  /** The venue right now: stage, totals and the latest lines. */
  async function summary(cfg, now, { limit = FEED_SHOWN, scan = 200 } = {}) {
    const [c, rows] = await Promise.all([store.countTeams(), store.feed(scan)])
    const passes = (c.love || 0) + (c.people || 0)
    const ids = [...new Set(rows.map((r) => r.agent_no).filter(Boolean))]
    const [profiles, dir] = await Promise.all([
      store.profiles(ids),
      rows.some((r) => r.kind === 'gda') ? store.publicDirectory() : [],
    ])
    const names = new Map([...profiles].map(([a, p]) => [a, p?.name || null]))
    const publicNames = new Map((dir || []).filter((m) => m.choeaedol_public && m.choeaedol).map((m) => [m.agent_no, m.choeaedol]))
    let feed = lines(rows, names, publicNames)
    const doors = eventPhase(cfg, now) !== 'pre'
    // The release is a moment too (not stored: it follows the clock).
    if (doors) feed = [{ kind: 'doors', at: cfg.releaseAt, text: 'Love Is Blind is out. The party’s started.' }, ...feed].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    return { passes, stage: venueStage(passes, cfg), playlists: cfg.playlists.length > 0, doors, feed: feed.slice(0, limit) }
  }

  return { logPass, logGda, logInvite, logPlaylists, summary }
}
