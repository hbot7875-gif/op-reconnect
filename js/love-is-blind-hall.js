// IS LOVE BLIND? — the venue hall, drawn as one isometric event space.
//
// Pure string builder (no DOM), so Node tests can render it. The screen
// (screen-lib-venue.js) decides the inputs from the event view:
//   mood      'pre' | 'mission' | 'live' | 'after'
//             'mission' = the pre-release mission is on (Dec 3 05:30 IST until
//             the release): the hall is still before the party (debate taped
//             off, banners rolled) but ARMYs are gathering — every string
//             bulb glows, warm burgundy / cream / lavender light at the way
//             in, the counter and the Streaming Battle, a love letter at the
//             battle and "Closer to You · live now" on its screen.
//   debateLive true while a debate round is open (its own spotlight)
//   stage     0–4, the venue stage the real pass count has reached
//   prep      0–2, how close release day is (prepLevel): adds light before
//             the release on top of the pass stage, never less
//   teams     { love, people } member counts, or null (before a pick)
//   scores    { love, people } overall points so far, or null
//   playlists number of playlists the admin added
//   debate    'locked' | 'live' | 'done'   battle: same
//   board     { top, big } text for the round board at the end of the aisle
//   scoreTitle the screen's header (what the numbers are: streaming or overall)
//   winner    'love' | 'people' | 'tie' once the result is approved
//   gifts     true only once After-Party Gifts exist (off for now)
// How full the hall looks (seats and the crowd) follows `stage` — it never
// invents a head count; the few figures are decoration, not who's online.
// Before Dec 3 the hall is 'getting ready': some string bulbs softly lit
// (more as passes grow) and a warm glow at the ticket counter and the way
// in. The party lighting (stage lamp, debate and score-zone glow, all bulbs)
// is kept for the release.

export const HALL_ROOMS = ['debate', 'battle', 'playlist', 'gda', 'ticket', 'invite', 'gifts']
const VIEW_W = 380
const VIEW_H = 330

const CX = 228, CY = 62, HW = 18.5, HH = 12.4, ZH = 13, K = HH / HW
const P = (x, y, z = 0) => [CX + (x - y) * HW, CY + (x + y) * HH - z * ZH]
const f1 = (n) => n.toFixed(1)
const pts = (a) => a.map((p) => `${f1(p[0])},${f1(p[1])}`).join(' ')
const escTxt = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

// Tap areas on the floor plan, [x0, y0, x1, y1]; and where each marker sits.
const ZONES = { debate: [0.2, 0.3, 7.8, 4.3], playlist: [0, 4.6, 2.4, 9.0], gda: [2.4, 4.6, 4.6, 9.0], battle: [4.6, 4.6, 8, 9.0], ticket: [0, 9.1, 3.3, 12], invite: [4.9, 9.1, 8, 12], gifts: [3.3, 9.4, 4.8, 10.8] }
const MARK = { debate: [4.0, 1.2, 2.5], playlist: [1.75, 7.0, 1.2], gda: [3.5, 4.8, 3.05], battle: [8.0, 5.0, 0.4], ticket: [1.7, 9.5, 2.55], invite: [7.82, 10.55, 4.0], gifts: [4.0, 10.0, 1.7] }

// Seeded so the same stage always draws the same crowd (no jumping about).
// Getting ready, by pass stage (Setting up … Packed): string bulbs lit out
// of 40, and how strong the welcome glow is.
const BULBS = 40
const PRE_BULBS = [4, 9, 15, 22, 30]
const PRE_GLOW = [0.45, 0.6, 0.72, 0.86, 1]
// The countdown adds to that (owner, Nov 29): 0 = 3+ days before release,
// 1 = 2–1 days before, 2 = release day before 2:30 PM IST.
const PREP_BULBS = [0, 6, 14]
const PREP_GLOW = [0, 0.12, 0.25]

/** Countdown step from IST calendar days left until release day. */
export function prepLevel(releaseIso, now) {
  const day = (ms) => Math.floor((ms + 5.5 * 3600000) / 86400000)
  const left = day(Date.parse(releaseIso)) - day(now)
  return left <= 0 ? 2 : left <= 2 ? 1 : 0
}

function rng(seed) { let s = seed; return () => (s = (s * 9301 + 49297) % 233280) / 233280 }

export function hallSvg(d) {
  const mood = d.mood || 'pre'
  const mission = mood === 'mission'
  // The hall is still "before the party" during the mission (structure),
  // only its light changes.
  const pre = mood === 'pre' || mission, live = mood === 'live', after = mood === 'after'
  const stage = Math.max(0, Math.min(4, d.stage | 0))
  const prep = pre ? Math.max(0, Math.min(2, d.prep | 0)) : 0
  let o = ''
  const poly = (a, cls, ex = '') => { o += `<polygon class="${cls}" points="${pts(a)}"${ex ? ` ${ex}` : ''}/>` }
  const box = (x, y, w, dd, h, z = 0, k = 'o') => {
    poly([P(x, y + dd, z), P(x + w, y + dd, z), P(x + w, y + dd, z + h), P(x, y + dd, z + h)], `${k}-l`)
    poly([P(x + w, y, z), P(x + w, y + dd, z), P(x + w, y + dd, z + h), P(x + w, y, z + h)], `${k}-r`)
    poly([P(x, y, z + h), P(x + w, y, z + h), P(x + w, y + dd, z + h), P(x, y + dd, z + h)], `${k}-top`)
  }
  const tile = (x0, y0, x1, y1, cls, z = 0, ex = '') => poly([P(x0, y0, z), P(x1, y0, z), P(x1, y1, z), P(x0, y1, z)], cls, ex)
  const onY = (c, x0, x1, z0, z1, cls) => poly([P(x0, c, z0), P(x1, c, z0), P(x1, c, z1), P(x0, c, z1)], cls)
  const onX = (c, y0, y1, z0, z1, cls) => poly([P(c, y0, z0), P(c, y1, z0), P(c, y1, z1), P(c, y0, z1)], cls)
  const txtY = (c, x, z, s, size, cls = 'hl-t', anchor = 'middle') => { const [px, py] = P(x, c, z); o += `<text class="${cls}" font-size="${size}" text-anchor="${anchor}" transform="matrix(1,${K.toFixed(3)},0,1,${f1(px)},${f1(py)})">${escTxt(s)}</text>` }
  const txtX = (c, y, z, s, size, cls = 'hl-t', anchor = 'middle') => { const [px, py] = P(c, y, z); o += `<text class="${cls}" font-size="${size}" text-anchor="${anchor}" transform="matrix(1,${(-K).toFixed(3)},0,1,${f1(px)},${f1(py)})">${escTxt(s)}</text>` }
  const line = (a, b, cls = 'hl-cord') => { o += `<line class="${cls}" x1="${f1(a[0])}" y1="${f1(a[1])}" x2="${f1(b[0])}" y2="${f1(b[1])}"/>` }
  const sag = (a, b, cls, dip = 5) => { o += `<path class="${cls}" d="M${f1(a[0])},${f1(a[1])} Q${f1((a[0] + b[0]) / 2)},${f1((a[1] + b[1]) / 2 + dip)} ${f1(b[0])},${f1(b[1])}"/>` }
  // A pendant lamp: cord, shade, and (when the party is on) the light under it.
  const lamp = (x, y, r) => {
    const top = P(x, y, 4.6), sh = P(x, y, 3.5), [cx, cy] = P(x, y, 0)
    o += `<polygon class="hl-cone" points="${f1(sh[0] - 2)},${f1(sh[1])} ${f1(sh[0] + 2)},${f1(sh[1])} ${f1(cx + r)},${f1(cy)} ${f1(cx - r)},${f1(cy)}"/>`
    o += `<ellipse class="hl-warm" cx="${f1(cx)}" cy="${f1(cy)}" rx="${f1(r * 1.6)}" ry="${f1(r * 1.6 * K)}"/>`
    o += `<line class="hl-cord" x1="${f1(top[0])}" y1="${f1(top[1])}" x2="${f1(sh[0])}" y2="${f1(sh[1] - 2)}"/>`
    o += `<path class="hl-shade" d="M${f1(sh[0] - 1.4)},${f1(sh[1] - 2.2)} h2.8 l1.6,2.6 h-6 z"/><ellipse class="hl-bulb-l${prep >= 2 ? ' is-warm' : ''}" cx="${f1(sh[0])}" cy="${f1(sh[1] + 0.4)}" rx="2.6" ry=".8"/>`
  }

  o += `<defs>
    <radialGradient id="hlWarm"><stop offset="0" stop-color="#efe0c6" stop-opacity=".2"/><stop offset="1" stop-color="#efe0c6" stop-opacity="0"/></radialGradient>
    <linearGradient id="hlCone" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#efe6d4" stop-opacity="0"/><stop offset="1" stop-color="#efe6d4" stop-opacity=".1"/></linearGradient>
    <radialGradient id="hlScr"><stop offset="0" stop-color="#c9b2da" stop-opacity=".3"/><stop offset="1" stop-color="#c9b2da" stop-opacity="0"/></radialGradient>
    <radialGradient id="hlWelcomeIv"><stop offset="0" stop-color="#efe6d4" stop-opacity=".5"/><stop offset="1" stop-color="#efe6d4" stop-opacity="0"/></radialGradient>
    <radialGradient id="hlWelcomeLil"><stop offset="0" stop-color="#c9b2da" stop-opacity=".55"/><stop offset="1" stop-color="#c9b2da" stop-opacity="0"/></radialGradient>
    <radialGradient id="hlAmbBur"><stop offset="0" stop-color="#b4506e" stop-opacity=".42"/><stop offset=".6" stop-color="#8a3550" stop-opacity=".14"/><stop offset="1" stop-color="#8a3550" stop-opacity="0"/></radialGradient>
    <radialGradient id="hlAmbCream"><stop offset="0" stop-color="#f6e7cc" stop-opacity=".5"/><stop offset=".55" stop-color="#efdcbb" stop-opacity=".16"/><stop offset="1" stop-color="#efdcbb" stop-opacity="0"/></radialGradient>
    <radialGradient id="hlAmbLil"><stop offset="0" stop-color="#d9c2f0" stop-opacity=".5"/><stop offset=".55" stop-color="#b9a0dc" stop-opacity=".16"/><stop offset="1" stop-color="#b9a0dc" stop-opacity="0"/></radialGradient>
    <radialGradient id="hlAmbPink"><stop offset="0" stop-color="#eaa3c4" stop-opacity=".42"/><stop offset=".55" stop-color="#d887ad" stop-opacity=".14"/><stop offset="1" stop-color="#d887ad" stop-opacity="0"/></radialGradient>
    <radialGradient id="hlHalo"><stop offset="0" stop-color="#ffe9c7" stop-opacity=".9"/><stop offset="1" stop-color="#ffe9c7" stop-opacity="0"/></radialGradient>
    <linearGradient id="hlBeam" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff3df" stop-opacity=".55"/><stop offset="1" stop-color="#fff3df" stop-opacity="0"/></linearGradient>
    <linearGradient id="hlBeamLil" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e6d4fa" stop-opacity=".5"/><stop offset="1" stop-color="#e6d4fa" stop-opacity="0"/></linearGradient></defs>`

  // ── the hall: slab, wooden floor, walls with a dado rail and sconces ──
  poly([P(0, 12, 0), P(8, 12, 0), P(8, 12, -0.6), P(0, 12, -0.6)], 'hl-slab-l')
  poly([P(8, 0, 0), P(8, 12, 0), P(8, 12, -0.6), P(8, 0, -0.6)], 'hl-slab-r')
  tile(0, 0, 8, 12, 'hl-hall')
  // Getting ready: a soft glow at the ticket counter and the way in.
  if (pre) {
    const glow = (x, y, r, g, op = Math.min(1, PRE_GLOW[stage] + PREP_GLOW[prep])) => { const [cx, cy] = P(x, y, 0); o += `<ellipse class="hl-welcome" style="opacity:${op}" cx="${f1(cx)}" cy="${f1(cy)}" rx="${r}" ry="${f1(r * K)}" fill="url(#${g})"/>` }
    glow(1.7, 10.4, 48, 'hlWelcomeIv'); glow(6.9, 10.5, 52, 'hlWelcomeLil')
    // Closer to the day: the Playlist Corner warms up, then the ARMY Connect wall.
    if (prep >= 1) glow(1.0, 6.8, 46, 'hlWelcomeIv', 0.35 + 0.25 * (prep - 1))
    if (prep >= 2) glow(3.5, 6.2, 40, 'hlWelcomeLil', 0.45)
  }
  // Ambient light, part of the room (not a filter over it): soft pools on
  // the floor and the walls from the light sources that are there — the
  // counter and the way in (cream / lavender), the sconces and string
  // lights along the back walls (burgundy), the Streaming Battle (lavender).
  // Mission: gathering. Live: the whole hall, brighter.
  if (mission || live) {
    const amb = (x, y, z, r, g, cls) => { const [cx, cy] = P(x, y, z); o += `<ellipse class="hl-amb ${cls}" cx="${f1(cx)}" cy="${f1(cy)}" rx="${r}" ry="${f1(r * (z ? 0.8 : K))}" fill="url(#${g})"/>` }
    amb(1.7, 10.6, 0, 62, 'hlAmbCream', 'is-counter')
    amb(6.9, 10.6, 0, 64, 'hlAmbLil', 'is-door')
    amb(6.3, 7.0, 0, 78, 'hlAmbLil', 'is-battle')
    amb(1.0, 6.8, 0, 48, 'hlAmbCream', 'is-play')
    amb(0, 3.0, 2.6, 60, 'hlAmbBur', 'is-wall')
    amb(4.0, 0, 2.8, 70, 'hlAmbBur', 'is-wall')
    amb(0, 10.2, 2.4, 46, 'hlAmbBur', 'is-wall')
    if (live) { amb(4.0, 2.4, 0, 70, 'hlAmbCream', 'is-floor'); amb(3.5, 7.0, 0, 56, 'hlAmbCream', 'is-floor') }
    // Mission: warm pink and lavender over the middle of the room and the
    // Closer to You screen itself (a soft pulsing glow).
    if (mission) { amb(3.6, 6.4, 0, 74, 'hlAmbPink', 'is-mid'); amb(4.2, 3.6, 0, 60, 'hlAmbLil', 'is-mid'); amb(5.1, 6.4, 2.6, 56, 'hlAmbPink', 'is-scr') }
  }
  for (let x = 0.5; x < 8; x += 0.5) line(P(x, 0, 0), P(x, 12, 0), 'hl-plank')
  // softly different floors, no hard outlines: rugs and runners
  tile(0.25, 0.35, 7.75, 4.15, 'hl-z hl-z-debate')
  tile(3.0, 0.35, 5.0, 4.15, 'hl-z hl-z-aisle')
  tile(0.3, 4.8, 2.15, 8.7, 'hl-z hl-z-play')
  tile(2.65, 5.7, 4.35, 8.6, 'hl-z hl-z-gda')
  tile(4.9, 5.2, 7.8, 8.8, 'hl-z hl-z-battle')
  tile(5.6, 9.6, 7.7, 11.6, 'hl-z hl-z-door')
  box(-0.3, -0.3, 0.3, 12.3, 4, 0, 'hl-w'); box(0, -0.3, 8, 0.3, 4, 0, 'hl-w')
  onX(0, 0, 12, 0, 0.55, 'hl-dado'); onY(0, 0, 8, 0, 0.55, 'hl-dado')
  for (const y of [1, 9.6, 11.4]) { const [sx, sy] = P(0, y, 2.6); o += `<ellipse class="hl-sconce" cx="${f1(sx)}" cy="${f1(sy)}" rx="1.6" ry="2.4"/>` }
  for (const x of [1.7, 6.2]) { const [sx, sy] = P(x, 0, 3.6); o += `<ellipse class="hl-sconce" cx="${f1(sx)}" cy="${f1(sy)}" rx="1.6" ry="2.4"/>` }
  // String lights: 40 bulbs. Before the release only some glow, evenly spread.
  let bulb = 0
  const warm = Math.min(36, PRE_BULBS[stage] + PREP_BULBS[prep])
  const lights = (A, B, n) => { const mx = (A[0] + B[0]) / 2, my = (A[1] + B[1]) / 2 + 8; o += `<path class="hl-wire" d="M${f1(A[0])},${f1(A[1])} Q${f1(mx)},${f1(my)} ${f1(B[0])},${f1(B[1])}"/>`
    for (let i = 1; i < n; i++) {
      const t = i / n, x = (1 - t) ** 2 * A[0] + 2 * (1 - t) * t * mx + t * t * B[0], y = (1 - t) ** 2 * A[1] + 2 * (1 - t) * t * my + t * t * B[1]
      // Mission: every bulb glows (some twinkle); before it, only some.
      const on = mission || (pre && Math.floor((bulb + 1) * warm / BULBS) !== Math.floor(bulb * warm / BULBS))
      const tw = (mission || live) && bulb % 3 === 1 ? ` is-tw" style="--d:${((bulb * 0.37) % 3).toFixed(2)}s` : ''
      bulb++
      if (mission || live) o += `<circle class="hl-halo" cx="${f1(x)}" cy="${f1(y)}" r="3.6" fill="url(#hlHalo)"/>`
      o += `<circle class="hl-bulb${on ? ' is-warm' : ''}${tw}" cx="${f1(x)}" cy="${f1(y)}" r="1.3"/>`
    } }
  for (let i = 0; i < 4; i++) lights(P(i * 2, 0, 4), P(i * 2 + 2, 0, 4), 5)
  for (let i = 0; i < 6; i++) lights(P(0, i * 2, 4), P(0, i * 2 + 2, 4), 5)

  // ── Debate Area: two sections facing each other across the aisle ──
  // Each side's banners on the wall behind it (rolled up until the party).
  // After the result, the winning side's banners stay down; the other side's are rolled up.
  const banner = (team) => pre || (after && d.winner && d.winner !== 'tie' && d.winner !== team) ? 0.7 : 2.0
  const win = (team) => after && d.winner === team ? ' is-win' : ''
  for (const y of [1.1, 2.9]) onX(0, y, y + 0.6, 3.6 - banner('love'), 3.6, `hl-ban-love${win('love')}`)
  for (const x of [6.0, 7.0]) onY(0, x, x + 0.6, 3.6 - banner('people'), 3.6, `hl-ban-people${win('people')}`)
  onY(0, 2.8, 5.2, 1.5, 3.4, 'hl-panel is-on')
  const board = d.board || { top: '', big: '' }
  txtY(0, 4.0, 2.75, d.debateLive ? `● LIVE · ${board.top}` : board.top, 5.4, d.debateLive ? 'hl-t is-live' : live ? 'hl-t is-lil' : 'hl-t is-dim')
  txtY(0, 4.0, 1.95, board.big, String(board.big).length > 7 ? 6.6 : 8.6, live ? 'hl-t hl-board-big' : 'hl-t hl-board-big is-dim')
  const FULL = [0, 0.15, 0.35, 0.65, 0.92][stage]
  const tot = d.teams ? (d.teams.love + d.teams.people) || 1 : 0
  const sideFill = (team) => (pre || after || !d.teams) ? 0 : FULL * Math.min(1, 2 * d.teams[team] / tot)
  const sideRows = (xs, hs, team, filled, nearIdx) => {
    const lit = Math.round(xs.length * 6 * filled)
    const rank = [nearIdx, 1, nearIdx === 0 ? 2 : 0]; const per = {}; let left = lit
    for (const i of rank) { per[i] = Math.min(6, left); left -= per[i] }
    xs.forEach((x, ti) => {
      box(x, 0.6, 0.55, 3.55, hs[ti], 0, 'o')
      if (pre && ti !== nearIdx) { box(x + 0.05, 1.0, 0.45, 0.45, 0.5, hs[ti], 'sh'); box(x + 0.05, 2.9, 0.45, 0.45, 0.35, hs[ti], 'sh'); return }
      const n = per[ti], on = new Set(Array.from({ length: n }, (_, j) => Math.round((j + 0.5) * 6 / Math.max(n, 1) - 0.5)))
      for (let s = 0; s < 6; s++) box(x + 0.07, 0.72 + s * 0.57, 0.38, 0.4, 0.24, hs[ti], on.has(s) ? (team === 'love' ? 'lil' : 'iv') : (pre ? 'o' : 'e'))
    })
  }
  sideRows([0.45, 1.0, 1.55], [0.55, 0.36, 0.18], 'love', sideFill('love'), 2)
  if (live) lamp(4.0, 2.2, 16)
  // A debate round is open: its own spotlight on the aisle and the mics.
  if (d.debateLive) {
    const top = P(4.0, 2.2, 6.2), [cx, cy] = P(4.0, 2.2, 0)
    o += `<ellipse class="hl-pool-debate" cx="${f1(cx)}" cy="${f1(cy)}" rx="70" ry="${f1(70 * K)}" fill="url(#hlAmbLil)"/>`
    o += `<ellipse class="hl-pool-debate" cx="${f1(cx)}" cy="${f1(cy)}" rx="40" ry="${f1(40 * K)}" fill="url(#hlAmbCream)"/>`
    o += `<polygon class="hl-spot-debate" points="${f1(top[0] - 3)},${f1(top[1])} ${f1(top[0] + 3)},${f1(top[1])} ${f1(cx + 40)},${f1(cy)} ${f1(cx - 40)},${f1(cy)}" fill="url(#hlBeam)"/>`
  }
  box(2.55, 1.95, 0.32, 0.45, 0.95, 0, 'dk'); box(5.13, 1.95, 0.32, 0.45, 0.95, 0, 'dk')
  for (const x of [2.71, 5.29]) { const a = P(x, 2.0, 0.95), b = P(x + (x < 4 ? 0.25 : -0.25), 2.05, 1.5); line(a, b, 'hl-mic'); o += `<circle class="hl-mic-h" cx="${f1(b[0])}" cy="${f1(b[1])}" r="1.2"/>` }
  sideRows([5.9, 6.45, 7.0], [0.18, 0.36, 0.55], 'people', sideFill('people'), 0)
  if (pre && prep < 2) { tile(3.0, 3.9, 5.0, 4.2, 'hl-tape', 0.03) }
  box(0.2, 4.2, 2.8, 0.12, 0.5, 0, 'wl'); box(5.0, 4.2, 2.8, 0.12, 0.5, 0, 'wl')

  // ── the crowd: groups of people standing together; how many follows the stage ──
  const rnd = rng(7)
  // Mission: ARMYs already gathering (more than "getting ready", fewer than the party).
  const DENS = after ? 0.1 : [0, 0.15, 0.35, 0.65, 1][stage] * (mission ? 0.75 : pre ? 0.45 : 1)
  const GROUPS = [ // [x, y, people when packed]
    [3.6, 3.0, 4], [4.4, 3.4, 4],            // the aisle, at the front rail
    [4.25, 6.6, 3], [3.3, 8.45, 4],          // round the GDA table
    [4.4, 9.1, 4],                           // the middle of the hall
    [6.0, 10.4, 4], [7.0, 11.0, 4],          // coming in
    [1.3, 11.2, 3], [2.3, 11.25, 3],         // at the counter
  ]
  const toks = []
  for (const [gx, gy, full] of GROUPS) {
    const c = Math.round(full * DENS)
    for (let i = 0; i < c; i++) { const a = rnd() * Math.PI * 2, r = 0.12 + rnd() * 0.28; toks.push([gx + Math.cos(a) * r, gy + Math.sin(a) * r, Math.floor(rnd() * 4)]) }
  }
  toks.sort((a, b) => (a[0] + a[1]) - (b[0] + b[1]))
  const drawCrowd = (keep) => { o += '<g class="hl-crowd">'
  for (const [x, y, t] of toks.filter(keep)) { const [px, py] = P(x, y, 0); o += `<ellipse class="hl-shadow" cx="${f1(px)}" cy="${f1(py)}" rx="2.4" ry="1"/><rect class="hl-p${t}" x="${f1(px - 1.7)}" y="${f1(py - 8.4)}" width="3.4" height="8.6" rx="1.7"/>` }
  o += '</g>' }

  // People further back than the score zone are drawn first, so the
  // scoreboard in front of them isn't covered.
  const BACK = (t) => t[0] + t[1] < 9.6
  drawCrowd(BACK)

  // ── Playlist Corner: a small listening lounge. A wall of playlist covers
  // (one per playlist the ARMY playlist makers added, empty frames until
  // then), a crate of playlist cards to browse, a sofa facing the wall.
  onX(0, 4.75, 8.75, 0.55, 3.62, 'hl-panel is-on')
  txtX(0, 6.75, 3.3, 'PLAYLIST CORNER', 4.2, 'hl-t')
  txtX(0, 6.75, 2.98, 'BY ARMY PLAYLIST MAKERS', 2.5, 'hl-t is-dim')
  const n = Math.max(0, Math.min(6, d.playlists | 0))
  const COVER = ['iv', 'lil', 'o', 'lil', 'iv', 'o']
  for (let i = 0; i < 6; i++) {
    const c = i % 3, r = Math.floor(i / 3)
    const y0 = 5.2 + c * 1.12, z0 = r ? 0.78 : 1.88
    if (i < n) {
      onX(0, y0, y0 + 0.72, z0, z0 + 0.95, `${COVER[i] === 'o' ? 'iv' : COVER[i]}-top hl-cover`)
      onX(0, y0 + 0.14, y0 + 0.58, z0 + 0.3, z0 + 0.78, COVER[i] === 'lil' ? 'iv-top' : COVER[i] === 'o' ? 'o-top' : 'lil-top')
      onX(0, y0, y0 + 0.72, z0, z0 + 0.2, 'dk-l')
    } else { onX(0, y0, y0 + 0.72, z0, z0 + 0.95, 'o-top'); onX(0, y0 + 0.08, y0 + 0.64, z0 + 0.08, z0 + 0.87, 'e-top') }
  }
  if (!n) txtX(0, 6.75, 1.62, 'COMING SOON', 4.4, 'hl-t is-dim')
  // a crate of playlist cards to flip through
  box(0.35, 5.0, 0.75, 0.6, 0.42, 0, 'o')
  for (const [x, k] of [[0.46, 'iv'], [0.6, 'lil'], [0.74, 'iv'], [0.88, 'o']]) onX(x, 5.08, 5.52, 0.42, 0.78, `${k}-l`)
  // low coffee table with a playlist card on a stand
  line(P(0.95, 7.0, 0), P(0.95, 7.0, 0.42), 'hl-post')
  { const [tx, ty] = P(0.95, 7.0, 0.42); o += `<ellipse class="hl-table" cx="${f1(tx)}" cy="${f1(ty)}" rx="6" ry="${f1(6 * K)}"/>` }
  onX(0.95, 6.85, 7.15, 0.45, 0.82, 'lil-l')
  // a sofa facing the covers
  box(1.4, 5.9, 0.75, 2.4, 0.3, 0, 'dk')
  box(1.4, 6.05, 0.5, 1.0, 0.12, 0.3, 'iv'); box(1.4, 7.15, 0.5, 1.0, 0.12, 0.3, 'iv')
  box(1.9, 5.9, 0.25, 2.4, 0.78, 0, 'dk')
  box(1.4, 5.9, 0.75, 0.18, 0.5, 0, 'dk'); box(1.4, 8.12, 0.75, 0.18, 0.5, 0, 'dk')
  if (pre && prep < 2) { box(0.4, 8.0, 0.45, 0.45, 0.4, 0, 'sh') }

  // ── ARMY Connect: a wall of polaroids with its own sign, a long table ──
  box(2.6, 4.75, 1.8, 0.12, 2.55, 0, 'o')
  onY(4.87, 2.6, 4.4, 2.15, 2.55, 'iv-l')
  txtY(4.87, 3.5, 2.24, 'ARMY CONNECT', 3.4, 'hl-t is-ink')
  const pol = []; for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) pol.push([2.7 + c * 0.42, 0.25 + r * 0.62])
  pol.slice(0, pre ? 5 : live ? 12 : 11).forEach(([x, z], i) => { onY(4.87, x, x + 0.34, z, z + 0.48, i % 5 === 2 ? 'lil-l' : 'iv-l'); onY(4.87, x + 0.04, x + 0.3, z + 0.14, z + 0.44, 'dk-l') })
  box(3.0, 6.0, 1.0, 1.9, 0.52, 0, 'o')
  if (!pre) { box(3.2, 6.25, 0.2, 0.3, 0.03, 0.52, 'dk'); box(3.6, 7.0, 0.2, 0.3, 0.03, 0.52, 'dk'); box(3.25, 7.5, 0.13, 0.13, 0.2, 0.52, 'iv'); box(3.7, 6.4, 0.13, 0.13, 0.2, 0.52, 'lil') }

  // ── Streaming Battle: the score zone. A low riser with the scoreboard hung
  // on a light truss, two small stand boards (rankings, team), and a floor
  // split in the two team colours where people gather to watch.
  { const [gx, gy] = P(6.35, 5.7); o += `<ellipse class="hl-scr" cx="${f1(gx)}" cy="${f1(gy)}" rx="74" ry="${f1(74 * K)}"/>` }
  tile(4.95, 6.2, 6.35, 8.7, 'hl-z', 0, 'style="fill:#c9b2da;fill-opacity:.07"')
  tile(6.35, 6.2, 7.8, 8.7, 'hl-z', 0, 'style="fill:#efe6d4;fill-opacity:.05"')
  line(P(6.35, 6.25, 0.01), P(6.35, 8.65, 0.01), 'hl-plank')
  box(4.95, 4.85, 2.9, 1.25, 0.2, 0, 'o')
  onY(6.1, 4.95, 7.85, 0.13, 0.2, 'lil-l')
  for (const x of [5.0, 7.7]) box(x, 4.95, 0.14, 0.14, 4.15, 0.2, 'dk')
  box(5.0, 4.95, 2.84, 0.14, 0.2, 4.15, 'dk')
  for (const x of [5.07, 7.77]) for (let z = 0.45; z < 4.1; z += 0.42) line(P(x, 5.09, z), P(x, 5.09, z + 0.32), 'hl-ladder')
  // the screen, hung from the truss
  box(5.17, 4.98, 2.5, 0.12, 2.65, 1.4, pre && !mission ? 'sh' : 'o')
  onY(5.1, 5.24, 7.6, 1.5, 3.98, `hl-panel is-on${mission ? ' is-mis' : ''}`)
  if (mission) {
    // The mission is on the big screen.
    txtY(5.1, 6.42, 3.2, '♡ CLOSER TO YOU', 5.2, 'hl-t is-mis')
    txtY(5.1, 6.42, 2.35, 'LIVE NOW', 7.6, 'hl-t is-mis-big')
    txtY(5.1, 6.42, 1.75, `MAIN BATTLE ${board.battle || ''}`, 3.2, 'hl-t is-lil')
  } else if (pre || !d.scores) {
    txtY(5.1, 6.42, 3.05, 'STREAMING BATTLE', 4.2, 'hl-t is-dim'); txtY(5.1, 6.42, 2.1, board.battle || '', 7.4, 'hl-t is-dim')
  } else {
    onY(5.1, 5.24, 7.6, 3.55, 3.98, 'iv-l')
    txtY(5.1, 6.42, 3.66, d.scoreTitle || (after ? 'FINAL SCORE' : 'TEAM SCORE · LIVE'), 3.9, 'hl-t is-ink')
    const max = Math.max(1, d.scores.love, d.scores.people)
    for (const [z, team, nm] of [[2.72, 'love', 'LOVE IS FR BLIND'], [1.82, 'people', 'PEOPLE ARE BLIND IN LOVE']]) {
      txtY(5.1, 5.42, z + 0.5, nm, 3.1, 'hl-t', 'start')
      onY(5.1, 5.42, 6.8, z, z + 0.3, 'e-l'); onY(5.1, 5.42, 5.42 + 1.38 * Math.max(0.03, d.scores[team] / max), z, z + 0.3, team === 'love' ? 'lil-l' : 'iv-l')
      txtY(5.1, 7.48, z + 0.03, Number(d.scores[team] || 0).toLocaleString('en-US'), 5.2, 'hl-t', 'end')
      if (d.winner === team) txtY(5.1, 7.48, z + 0.5, 'WINNER', 2.8, 'hl-t is-lil', 'end')
    }
  }
  // stand boards either side: rankings (left), team (right)
  // two slim side boards: a short ranking list (left), team dots (right)
  for (const [x, kind] of [[5.0, 'list'], [7.3, 'dots']]) {
    box(x, 6.2, 0.5, 0.08, 0.95, 0.25, 'o')
    onY(6.28, x + 0.04, x + 0.46, 0.3, 1.15, 'hl-panel is-on')
    if (kind === 'list') for (let i = 0; i < 3; i++) onY(6.28, x + 0.1, x + 0.4 - i * 0.06, 0.95 - i * 0.2, 1.03 - i * 0.2, pre ? 'e-l' : i ? 'iv-l' : 'lil-l')
    else for (let i = 0; i < 6; i++) { const [cx, cy] = P(x + 0.13 + (i % 3) * 0.12, 6.28, 0.95 - Math.floor(i / 3) * 0.3); o += `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="1.1" fill="${pre ? '#3a3640' : i < 3 ? '#c9b2da' : '#efe6d4'}"/>` }
  }
  if (pre && prep < 2) { const a = P(7.95, 6.0, 0), b = P(7.95, 5.0, 3.4), c = P(7.95, 6.45, 0), e = P(7.95, 5.45, 3.4)
    line(a, b, 'hl-ladder'); line(c, e, 'hl-ladder')
    for (let t = 0.12; t < 1; t += 0.17) line([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], [c[0] + (e[0] - c[0]) * t, c[1] + (e[1] - c[1]) * t], 'hl-ladder')
    box(5.4, 7.3, 0.5, 0.5, 0.45, 0, 'sh') }
  // Mission: a small love letter floating at the battle's front, between
  // the two high tables (CSS bobs it gently).
  if (mission) {
    const [lx, ly] = P(6.35, 8.6, 1.7)
    o += `<g class="hl-letter" transform="translate(${f1(lx)},${f1(ly)})"><ellipse class="hl-letter-glow" cx="0" cy="1" rx="13" ry="9" fill="url(#hlAmbCream)"/>
      <g class="hl-letter-env"><rect x="-7" y="-4.6" width="14" height="9.6" rx="1" class="hl-letter-paper"/><path d="M-7,-4.4 L0,1.2 L7,-4.4" class="hl-letter-flap"/>
      <path d="M0,2.6 C-1.6,1.2 -2.4,0.2 -1.4,-0.7 C-0.8,-1.2 -0.2,-0.9 0,-0.4 C0.2,-0.9 0.8,-1.2 1.4,-0.7 C2.4,0.2 1.6,1.2 0,2.6 Z" class="hl-letter-seal"/></g></g>`
  }
  // two high tables to stand at
  for (const [x, y] of [[5.3, 8.2], [7.4, 8.1]]) { line(P(x, y, 0), P(x, y, 1.0), 'hl-post'); const [tx, ty] = P(x, y, 1.0); o += `<ellipse class="hl-table" cx="${f1(tx)}" cy="${f1(ty)}" rx="5" ry="${f1(5 * K)}"/>` }

  // ── Ticket Counter ──
  box(0.4, 9.4, 2.6, 0.15, 2.1, 0, 'o')
  onY(9.55, 0.7, 2.7, 1.3, 1.9, 'hl-panel'); txtY(9.55, 1.7, 1.42, 'TICKETS', 5)
  box(0.4, 9.9, 2.6, 0.75, 0.95, 0, 'iv')
  for (let i = 0; i < 4; i++) onY(10.65, 0.6 + i * 0.6, 1.05 + i * 0.6, 0.25, 0.75, 'lil-l')
  box(2.4, 10.05, 0.38, 0.38, 0.22, 0.95, 'lil')
  for (const qx of [0.7, 2.5]) box(qx, 11.55, 0.18, 0.18, 0.9, 0, 'dk')
  sag(P(0.79, 11.64, 0.8), P(2.59, 11.64, 0.8), 'hl-rope')

  // ── After-Party Gifts (only once they exist) ──
  if (after && d.gifts) { box(3.4, 9.7, 1.2, 0.7, 0.7, 0, 'o'); box(3.55, 9.8, 0.4, 0.4, 0.35, 0.7, 'iv'); box(4.05, 9.85, 0.35, 0.35, 0.28, 0.7, 'lil') }

  // ── Invite ARMYs: the way in — a lilac arch, the guest-list easel, the rope ──
  box(7.7, 9.4, 0.25, 0.25, 3.0, 0, 'lil'); box(7.7, 11.45, 0.25, 0.25, 3.0, 0, 'lil'); box(7.7, 9.4, 0.25, 2.3, 0.4, 3.0, 'lil')
  txtX(7.95, 10.55, 3.1, 'WAY IN', 3.8, 'hl-t is-ink')
  box(5.25, 9.35, 1.3, 0.12, 1.9, 0, 'o'); onY(9.47, 5.35, 6.45, 0.75, 1.8, 'iv-l'); txtY(9.47, 5.9, 1.52, 'GUEST LIST', 3.4, 'hl-t is-ink')
  for (let i = 0; i < 3; i++) onY(9.47, 5.5, 6.3 - i * 0.15, 1.18 - i * 0.18, 1.24 - i * 0.18, 'dk-l')
  for (const qx of [5.6, 7.3]) box(qx, 11.7, 0.18, 0.18, 0.9, 0, 'iv')
  sag(P(5.69, 11.79, 0.8), P(7.39, 11.79, 0.8), 'hl-rope')

  // pendant lamps over each space
  lamp(1.3, 6.8, 15); lamp(3.5, 6.9, 14); lamp(6.3, 7.0, 22); lamp(6.4, 10.6, 14); lamp(1.7, 11.0, 13)

  drawCrowd((t) => !BACK(t))

  // The grand opening: soft spotlights from the ceiling over the score zone
  // and the aisle (CSS sways them slowly).
  if (live) {
    const beam = (x, y, tx, ty, w, g, k) => { const a = P(x, y, 6.5), [bx, by] = P(tx, ty, 0); o += `<polygon class="hl-beam ${k}" points="${f1(a[0] - 2)},${f1(a[1])} ${f1(a[0] + 2)},${f1(a[1])} ${f1(bx + w)},${f1(by)} ${f1(bx - w)},${f1(by)}" fill="url(#${g})"/>` }
    beam(5.4, 5.4, 5.9, 7.4, 26, 'hlBeam', 'is-a'); beam(7.6, 5.2, 6.9, 7.6, 26, 'hlBeamLil', 'is-b'); beam(4.0, 4.6, 4.0, 2.4, 30, 'hlBeam', 'is-c')
  }

  // selection outlines + invisible tap areas, one per space shown
  const shown = HALL_ROOMS.filter((k) => k !== 'gifts' || (after && d.gifts))
  for (const k of shown) { const [a, b, c, e] = ZONES[k]; tile(a + 0.08, b + 0.08, c - 0.08, e - 0.08, 'hl-sel', 0.03, `data-sel="${k}"`) }
  for (const k of shown) { const [a, b, c, e] = ZONES[k]; o += `<polygon class="hl-hit" data-room="${k}" points="${pts([P(a, b, 3), P(c, b, 3), P(c, b, 0), P(c, e, 0), P(a, e, 0), P(a, e, 3)])}"/>` }

  const marks = shown.map((k) => { const [px, py] = P(...MARK[k]); return { id: k, left: +(px / VIEW_W * 100).toFixed(2), top: +(py / VIEW_H * 100).toFixed(2) } })
  return { svg: `<svg class="hl-art is-${mood}" viewBox="0 0 ${VIEW_W} ${VIEW_H}" role="img" aria-label="The Is Love Blind? venue">${o}</svg>`, marks }
}
