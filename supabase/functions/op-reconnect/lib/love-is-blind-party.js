// IS LOVE BLIND? — the venue as a place: it builds up with real passes,
// and a short feed says what has happened there. Plain JS over the shared
// `store` (store.addFeed / store.feed / store.countTeams / store.profiles /
// store.publicDirectory).
//
// Wording stays plain, like the City Feed. The feed never names a team —
// except the invite bonus line (owner, Nov 29), which can only appear after
// release — never shows an agent number, and shows a
// CHOEAEDOL username only while its owner has it set to public — looked up
// at read time, so switching to private hides it from old lines too.
import { venueStage, VENUE_STAGES, eventPhase, teamById } from './love-is-blind-rules.js'

export const FEED_SHOWN = 12
const GROUP_MS = 60 * 60_000
const GROUP_MIN = 4

export function createLibParty(store, clock = () => Date.now()) {
  const add = (row) => store.addFeed({ at: new Date(clock()).toISOString(), payload: {}, ...row })

  /** A side was saved: the pass moment, and any venue stage it unlocks. */
  async function logPass(agentNo, cfg) {
    await add({ kind: 'pass', agent_no: agentNo, dedup_key: `pass:${agentNo}` })
    // Invited? "X brought a friend to the party" once the friend has a pass
    // (owner, Nov 29) — not at sign-up. Pending or qualified invites only.
    const inv = await store.inviteOf?.(agentNo)
    if (inv && (inv.status === 'pending' || inv.status === 'qualified')) await logInviteJoin(inv.inviter, agentNo)
    const c = await store.countTeams()
    const passes = (c.love || 0) + (c.people || 0)
    const { level } = venueStage(passes, cfg)
    for (let l = 1; l <= level; l++) await add({ kind: 'stage', agent_no: null, payload: { level: l }, dedup_key: `stage:${l}` })
  }
  const logGda = (agentNo) => add({ kind: 'gda', agent_no: agentNo, dedup_key: `gda:${agentNo}` })
  // Two invite moments, both stored as kind 'invite' (the table allows only
  // the original kinds): the invited ARMY got their pass (no points), and
  // later the invite qualified (+1 for the inviter's team). Each once per
  // invitee; the invitee is kept server-side only, to check the invite's
  // status when the feed is read.
  const logInviteJoin = (inviter, invitee, at) => add({ kind: 'invite', agent_no: inviter, payload: { step: 'join', invitee }, dedup_key: `invite-join:${invitee}`, ...(at ? { at } : {}) })
  const logInvite = (inviter, invitee) => add({ kind: 'invite', agent_no: inviter, payload: { step: 'bonus', invitee }, dedup_key: `invite:${invitee}` })
  const logPlaylists = () => add({ kind: 'playlists', agent_no: null, dedup_key: 'playlists' })

  /** Rows (newest first) → plain lines, a burst of passes grouped into one. */
  function lines(rows, names, publicNames, teams = new Map(), status = new Map()) {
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
          ? { kind: 'gda', at: r.at, text: `${names.get(r.agent_no) || 'An agent'} joined ARMY Connect`, find: u, who: names.get(r.agent_no) || null }
          : { kind: 'gda', at: r.at, text: 'Someone new joined ARMY Connect' })
      } else if (r.kind === 'invite') {
        const invitee = r.payload?.invitee
        const st = invitee ? status.get(invitee) : 'qualified'
        if (r.payload?.step === 'join') {
          // A new ARMY joined: shown while pending or once qualified; a
          // flagged or rejected referral isn't promoted.
          if (st === 'pending' || st === 'qualified') out.push({ kind: 'invite', at: r.at, text: `${names.get(r.agent_no) || 'An agent'} brought a friend to the party`, who: names.get(r.agent_no) || null })
        } else {
          // The team bonus: only while the invite is still qualified (a
          // reward later rejected disappears from the feed).
          const t = teamById(teams.get(r.agent_no))
          if (st === 'qualified' && t) out.push({ kind: 'invite_bonus', at: r.at, text: `${t.mark} ${t.short} earned +1 invite point!`, team: t.id })
        }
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
    const [c, rows, allInv, teamOf, gda] = await Promise.all([store.countTeams(), store.feed(scan), store.allInvites(), store.teamMap(), store.gdaTeamCounts()])
    // Per side (owner, Nov 29): friends invited (pending or qualified, by the
    // inviter's side; flagged / rejected left out) and CHOEAEDOL points.
    const invited = { love: 0, people: 0 }
    for (const i of allInv || []) { const t = teamOf.get(i.inviter); if (t && (i.status === 'pending' || i.status === 'qualified')) invited[t] += 1 }
    const passes = (c.love || 0) + (c.people || 0)
    const ids = [...new Set(rows.map((r) => r.agent_no).filter(Boolean))]
    const invitees = rows.filter((r) => r.kind === 'invite' && r.payload?.invitee).map((r) => r.payload.invitee)
    const [profiles, dir, teams, status] = await Promise.all([
      store.profiles(ids),
      rows.some((r) => r.kind === 'gda') ? store.publicDirectory() : [],
      rows.some((r) => r.kind === 'invite') ? store.teamMap() : new Map(),
      invitees.length ? store.inviteStatuses(invitees) : new Map(),
    ])
    const names = new Map([...profiles].map(([a, p]) => [a, p?.name || null]))
    const publicNames = new Map((dir || []).filter((m) => m.choeaedol_public && m.choeaedol).map((m) => [m.agent_no, m.choeaedol]))
    let feed = lines(rows, names, publicNames, teams, status)
    const doors = eventPhase(cfg, now) !== 'pre'
    // The release is a moment too (not stored: it follows the clock).
    if (doors) feed = [{ kind: 'doors', at: cfg.releaseAt, text: 'Love Is Blind is out. The party’s started.' }, ...feed].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    return { passes, stage: venueStage(passes, cfg), playlists: cfg.playlists.length > 0, doors, feed: feed.slice(0, limit), teams: { invited, gda: { love: gda?.love || 0, people: gda?.people || 0 } } }
  }

  return { logPass, logGda, logInvite, logInviteJoin, logPlaylists, summary }
}
