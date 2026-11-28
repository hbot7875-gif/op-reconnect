// IS LOVE BLIND? — the venue hall, drawn as one isometric event space.
//
// Pure string builder (no DOM), so Node tests can render it. The screen
// (screen-lib-venue.js) decides the inputs from the event view:
//   mood      'pre' | 'live' | 'after'
//   stage     0–4, the venue stage the real pass count has reached
//   teams     { love, people } member counts, or null (before a pick)
//   scores    { love, people } overall points so far, or null
//   playlists number of playlists the admin added
//   debate    'locked' | 'live' | 'done'   battle: same
//   board     { top, big } text for the round board at the end of the aisle
//   scoreTitle the screen's header (what the numbers are: streaming or overall)
//   winner    'love' | 'people' | 'tie' once the result is approved
//   gifts     true only once After-Party Gifts exist (off for now)
// How full the hall looks (seats and the crowd) follows `stage` — it never
// invents a head count.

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
const MARK = { debate: [4.0, 1.2, 2.5], playlist: [0, 6.9, 3.85], gda: [3.5, 4.8, 3.05], battle: [7.75, 5.75, 0.7], ticket: [1.7, 9.5, 2.55], invite: [7.82, 10.55, 4.0], gifts: [4.0, 10.0, 1.7] }

// Seeded so the same stage always draws the same crowd (no jumping about).
function rng(seed) { let s = seed; return () => (s = (s * 9301 + 49297) % 233280) / 233280 }

export function hallSvg(d) {
  const mood = d.mood || 'pre'
  const pre = mood === 'pre', live = mood === 'live', after = mood === 'after'
  const stage = Math.max(0, Math.min(4, d.stage | 0))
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
    o += `<path class="hl-shade" d="M${f1(sh[0] - 1.4)},${f1(sh[1] - 2.2)} h2.8 l1.6,2.6 h-6 z"/><ellipse class="hl-bulb-l" cx="${f1(sh[0])}" cy="${f1(sh[1] + 0.4)}" rx="2.6" ry=".8"/>`
  }

  o += `<defs>
    <radialGradient id="hlWarm"><stop offset="0" stop-color="#efe0c6" stop-opacity=".2"/><stop offset="1" stop-color="#efe0c6" stop-opacity="0"/></radialGradient>
    <linearGradient id="hlCone" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#efe6d4" stop-opacity="0"/><stop offset="1" stop-color="#efe6d4" stop-opacity=".1"/></linearGradient>
    <radialGradient id="hlScr"><stop offset="0" stop-color="#c9b2da" stop-opacity=".3"/><stop offset="1" stop-color="#c9b2da" stop-opacity="0"/></radialGradient></defs>`

  // ── the hall: slab, wooden floor, walls with a dado rail and sconces ──
  poly([P(0, 12, 0), P(8, 12, 0), P(8, 12, -0.6), P(0, 12, -0.6)], 'hl-slab-l')
  poly([P(8, 0, 0), P(8, 12, 0), P(8, 12, -0.6), P(8, 0, -0.6)], 'hl-slab-r')
  tile(0, 0, 8, 12, 'hl-hall')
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
  const lights = (A, B, n) => { const mx = (A[0] + B[0]) / 2, my = (A[1] + B[1]) / 2 + 8; o += `<path class="hl-wire" d="M${f1(A[0])},${f1(A[1])} Q${f1(mx)},${f1(my)} ${f1(B[0])},${f1(B[1])}"/>`
    for (let i = 1; i < n; i++) { const t = i / n, x = (1 - t) ** 2 * A[0] + 2 * (1 - t) * t * mx + t * t * B[0], y = (1 - t) ** 2 * A[1] + 2 * (1 - t) * t * my + t * t * B[1]; o += `<circle class="hl-bulb" cx="${f1(x)}" cy="${f1(y)}" r="1.3"/>` } }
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
  txtY(0, 4.0, 2.75, board.top, 5.4, live ? 'hl-t is-lil' : 'hl-t is-dim')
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
  box(2.55, 1.95, 0.32, 0.45, 0.95, 0, 'dk'); box(5.13, 1.95, 0.32, 0.45, 0.95, 0, 'dk')
  for (const x of [2.71, 5.29]) { const a = P(x, 2.0, 0.95), b = P(x + (x < 4 ? 0.25 : -0.25), 2.05, 1.5); line(a, b, 'hl-mic'); o += `<circle class="hl-mic-h" cx="${f1(b[0])}" cy="${f1(b[1])}" r="1.2"/>` }
  sideRows([5.9, 6.45, 7.0], [0.18, 0.36, 0.55], 'people', sideFill('people'), 0)
  if (pre) { tile(3.0, 3.9, 5.0, 4.2, 'hl-tape', 0.03) }
  box(0.2, 4.2, 2.8, 0.12, 0.5, 0, 'wl'); box(5.0, 4.2, 2.8, 0.12, 0.5, 0, 'wl')

  // ── Playlist Corner: big covers on the wall, listening posts, a bench ──
  onX(0, 4.8, 8.7, 0.7, 3.45, 'hl-panel is-on')
  txtX(0, 6.75, 3.0, 'PLAYLIST CORNER', 4.2, 'hl-t')
  // One cover per playlist added (up to three on the wall); none yet → a plain "coming soon".
  const n = Math.max(0, Math.min(3, d.playlists | 0))
  const first = 5.05 + (3 - n) * 0.6
  for (let i = 0; i < n; i++) { const y0 = first + i * 1.2; onX(0, y0, y0 + 1.05, 1.2, 2.75, i === 1 ? 'lil-l' : 'iv-l'); onX(0, y0 + 0.12, y0 + 0.93, 1.5, 2.6, 'dk-l') }
  if (!n) { txtX(0, 6.75, 2.15, 'PLAYLISTS', 5.2, 'hl-t is-dim'); txtX(0, 6.75, 1.55, 'COMING SOON', 5.2, 'hl-t is-dim') }
  box(0.35, 5.0, 0.45, 3.5, 0.4, 0, 'o')
  for (const y of [5.6, 7.6]) { box(1.35, y, 0.12, 0.12, 1.25, 0, 'dk'); const [hx, hy] = P(1.41, y + 0.06, 1.35); o += `<path class="hl-phones" d="M${f1(hx - 3.2)},${f1(hy + 2)} a3.2 3.2 0 0 1 6.4 0"/><rect class="hl-phones-c" x="${f1(hx - 4)}" y="${f1(hy + 1.4)}" width="1.8" height="2.6" rx=".6"/><rect class="hl-phones-c" x="${f1(hx + 2.2)}" y="${f1(hy + 1.4)}" width="1.8" height="2.6" rx=".6"/>` }
  if (pre) { box(1.7, 7.9, 0.5, 0.5, 0.45, 0, 'sh'); box(1.75, 7.95, 0.4, 0.4, 0.35, 0.45, 'sh') }

  // ── GDA Friend Exchange: a wall of polaroids with its own sign, a long table ──
  box(2.6, 4.75, 1.8, 0.12, 2.55, 0, 'o')
  onY(4.87, 2.6, 4.4, 2.15, 2.55, 'iv-l')
  txtY(4.87, 3.5, 2.24, 'GDA FRIEND EXCHANGE', 3.1, 'hl-t is-ink')
  const pol = []; for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) pol.push([2.7 + c * 0.42, 0.25 + r * 0.62])
  pol.slice(0, pre ? 5 : live ? 12 : 11).forEach(([x, z], i) => { onY(4.87, x, x + 0.34, z, z + 0.48, i % 5 === 2 ? 'lil-l' : 'iv-l'); onY(4.87, x + 0.04, x + 0.3, z + 0.14, z + 0.44, 'dk-l') })
  box(3.0, 6.0, 1.0, 1.9, 0.52, 0, 'o')
  if (!pre) { box(3.2, 6.25, 0.2, 0.3, 0.03, 0.52, 'dk'); box(3.6, 7.0, 0.2, 0.3, 0.03, 0.52, 'dk'); box(3.25, 7.5, 0.13, 0.13, 0.2, 0.52, 'iv'); box(3.7, 6.4, 0.13, 0.13, 0.2, 0.52, 'lil') }

  // ── Streaming Battle: the big screen the room faces ──
  { const [gx, gy] = P(6.3, 6.6); o += `<ellipse class="hl-scr" cx="${f1(gx)}" cy="${f1(gy)}" rx="80" ry="${f1(80 * K)}"/>` }
  box(4.8, 4.7, 3.1, 0.2, 4.3, 0, pre ? 'sh' : 'o')
  onY(4.9, 4.95, 7.75, 0.7, 4.1, 'hl-panel is-on')
  if (pre || !d.scores) { txtY(4.9, 6.35, 2.35, 'STREAMING BATTLE', 4.2, 'hl-t is-dim'); txtY(4.9, 6.35, 1.35, board.battle || '', 8, 'hl-t is-dim') }
  else {
    onY(4.9, 4.95, 7.75, 3.55, 4.1, 'iv-l')
    txtY(4.9, 6.35, 3.68, d.scoreTitle || (after ? 'FINAL SCORE' : 'STREAMING BATTLE · LIVE'), 4.2, 'hl-t is-ink')
    const max = Math.max(1, d.scores.love, d.scores.people)
    for (const [z, team, nm] of [[2.3, 'people', 'PEOPLE ARE BLIND IN LOVE'], [1.05, 'love', 'LOVE IS FR BLIND']]) {
      const len = 2.0 * Math.max(0.02, d.scores[team] / max)
      txtY(4.9, 5.15, z + 0.62, nm, 3.1, 'hl-t', 'start')
      onY(4.9, 5.15, 6.75, z, z + 0.42, 'e-l'); onY(4.9, 5.15, 5.15 + len * 0.8, z, z + 0.42, team === 'love' ? 'lil-l' : 'iv-l')
      txtY(4.9, 7.6, z + 0.05, Number(d.scores[team] || 0).toLocaleString('en-US'), 4.6, 'hl-t', 'end')
      if (d.winner === team) txtY(4.9, 7.6, z + 0.62, 'WINNER', 3.4, 'hl-t is-lil', 'end')
    }
  }
  if (pre) { const a = P(7.4, 5.9, 0), b = P(7.4, 4.95, 3.5), c = P(7.85, 5.9, 0), e = P(7.85, 4.95, 3.5)
    line(a, b, 'hl-ladder'); line(c, e, 'hl-ladder')
    for (let t = 0.12; t < 1; t += 0.17) line([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], [c[0] + (e[0] - c[0]) * t, c[1] + (e[1] - c[1]) * t], 'hl-ladder')
    box(5.3, 7.2, 0.5, 0.5, 0.45, 0, 'sh'); box(6.0, 7.5, 0.45, 0.45, 0.4, 0, 'sh') }
  // two high tables to stand at
  for (const [x, y] of [[5.4, 6.6], [7.2, 8.0]]) { line(P(x, y, 0), P(x, y, 1.0), 'hl-post'); const [tx, ty] = P(x, y, 1.0); o += `<ellipse class="hl-table" cx="${f1(tx)}" cy="${f1(ty)}" rx="5" ry="${f1(5 * K)}"/>` }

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

  // ── the crowd: groups of people standing together; how many follows the stage ──
  const rnd = rng(7)
  const DENS = after ? 0.1 : [0, 0.15, 0.35, 0.65, 1][stage] * (pre ? 0.45 : 1)
  const GROUPS = [ // [x, y, people when packed]
    [3.6, 3.0, 4], [4.4, 3.4, 4],            // the aisle, at the front rail
    [1.25, 5.7, 3], [1.6, 8.1, 4],           // listening in Playlist Corner
    [4.25, 6.6, 3], [3.3, 8.45, 4],          // round the GDA table
    [5.6, 6.4, 5], [6.5, 6.2, 6], [7.3, 6.7, 5], [5.9, 7.6, 6], [6.8, 7.7, 6], [6.3, 8.5, 5], // facing the big screen
    [6.0, 10.4, 4], [7.0, 11.0, 4],          // coming in
    [1.3, 11.2, 3], [2.3, 11.25, 3],         // at the counter
  ]
  const toks = []
  for (const [gx, gy, full] of GROUPS) {
    const c = Math.round(full * DENS)
    for (let i = 0; i < c; i++) { const a = rnd() * Math.PI * 2, r = 0.12 + rnd() * 0.28; toks.push([gx + Math.cos(a) * r, gy + Math.sin(a) * r, Math.floor(rnd() * 4)]) }
  }
  toks.sort((a, b) => (a[0] + a[1]) - (b[0] + b[1]))
  o += '<g class="hl-crowd">'
  for (const [x, y, t] of toks) { const [px, py] = P(x, y, 0); o += `<ellipse class="hl-shadow" cx="${f1(px)}" cy="${f1(py)}" rx="2.4" ry="1"/><rect class="hl-p${t}" x="${f1(px - 1.7)}" y="${f1(py - 8.4)}" width="3.4" height="8.6" rx="1.7"/>` }
  o += '</g>'

  // selection outlines + invisible tap areas, one per space shown
  const shown = HALL_ROOMS.filter((k) => k !== 'gifts' || (after && d.gifts))
  for (const k of shown) { const [a, b, c, e] = ZONES[k]; tile(a + 0.08, b + 0.08, c - 0.08, e - 0.08, 'hl-sel', 0.03, `data-sel="${k}"`) }
  for (const k of shown) { const [a, b, c, e] = ZONES[k]; o += `<polygon class="hl-hit" data-room="${k}" points="${pts([P(a, b, 3), P(c, b, 3), P(c, b, 0), P(c, e, 0), P(a, e, 0), P(a, e, 3)])}"/>` }

  const marks = shown.map((k) => { const [px, py] = P(...MARK[k]); return { id: k, left: +(px / VIEW_W * 100).toFixed(2), top: +(py / VIEW_H * 100).toFixed(2) } })
  return { svg: `<svg class="hl-art is-${mood}" viewBox="0 0 ${VIEW_W} ${VIEW_H}" role="img" aria-label="The Is Love Blind? venue">${o}</svg>`, marks }
}
