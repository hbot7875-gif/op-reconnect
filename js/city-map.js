// The city, drawn from above.
//
// Deliberately top-down: a building seen from above is a rectangle, a road is
// a line, a river is a shape. That's vector design work, which code does well
// — unlike elevation views, which are painting, which code does badly. Three
// previous attempts failed on exactly that distinction.
//
// The plan is RADIAL, and that's the whole idea: Home Base sits dead centre
// with the ARMY Bomb inside it, and the seven city wards ring it like slices,
// each joined back to the core by a conduit that lights when that ward starts
// coming back. You are reconnecting the city outward from the relay, so the
// map should look like that.
//
// It replaced a 3x3 grid of quadrilaterals tiling a rectangle. No amount of
// block jitter, glow or landmark detail could stop that reading as a
// dashboard, because the geometry itself was a spreadsheet. Angular width is
// proportional to a ward's real district count, so Echo Quarter's 86 genuinely
// dominates the map the way its description says it should.

import { wardDisplayName } from './ward-tiles.js'
import { fmtLeftShort } from './countdown.js'

const SVG_NS = 'http://www.w3.org/2000/svg'
export function n(tag, attrs, text) {
  const node = document.createElementNS(SVG_NS, tag)
  for (const k in attrs) node.setAttribute(k, attrs[k])
  if (text !== undefined) node.textContent = text
  return node
}

function hashStr(s) {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h >>> 0
}
function rng(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const CITY_W = 100
export const CITY_H = 100         // square: a radial plan wants a square canvas
export const CITY_H_ART = 56.3    // matches city-dark.webp at 1672x941

const CX = 50, CY = 50
const CORE_R = 12                 // Home Base
const RING_IN = 16                // where the ward ring starts
const RING_OUT = 43               // ...and roughly where the coast is

/** Where each ward sits on the illustrated map, as [x, y, radius] in viewBox
 *  units. Hand-placed against the artwork's islands — the centre plaza is left
 *  free because that's the ARMY Bomb. Order matches state.map.wards.
 *  Exported so landing-map.js can drop its own redacted markers onto the same
 *  islands without re-deriving the coordinates. Used only by renderArtOverlay
 *  and the landing page; the drawn plan below is radial and ignores these. */
export const ISLANDS = [
  [18, 10.5, 13], [47, 12, 12.5], [68, 12, 9],
  [88, 15, 9],    [20, 26, 12],   [68, 28, 9],
  [20, 43, 11],   [47, 43, 13],   [70, 44, 10],
]

/** Home Base is the core, never a slice. Everything else rings it, clockwise
 *  from the top in story order. */
const CORE_WARD = 'relay-zero'
const RING_ORDER = ['mono', 'happy', 'dday', 'hopeworld', 'golden', 'friends', 'oldgrid']

const pt = (a, r) => [CX + Math.cos(a) * r, CY + Math.sin(a) * r]
const pointsAttr = (pts) => pts.map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(' ')

/** A wavy coastline instead of a clean circle. Two sine terms at different
 *  frequencies give an irregular edge that's still smooth and — because it's
 *  a pure function of the angle — identical on every render. */
function coastR(a) {
  return RING_OUT + Math.sin(a * 3 + 0.7) * 2.6 + Math.sin(a * 5.3 + 2.1) * 1.5
}

/** One ward's slice, as a polygon: along the inner arc, then back along the
 *  coast. `gap` opens a small street between neighbouring wards. */
function wedgePts(a0, a1, gap = 0.02) {
  const s = a0 + gap, e = a1 - gap
  const steps = Math.max(5, Math.round((e - s) / 0.1))
  const out = []
  for (let i = 0; i <= steps; i++) out.push(pt(s + (e - s) * (i / steps), RING_IN))
  for (let i = steps; i >= 0; i--) {
    const a = s + (e - s) * (i / steps)
    out.push(pt(a, coastR(a)))
  }
  return out
}

/** Map labels are tight, and every one of these is a ward, so the words that
 *  say so can go: "Sector Layover" → "Layover", "The Old Grid" → "Old Grid".
 *  The full name is always one row away in the ward list. */
function mapLabel(name) {
  return String(name || '')
    .replace(/\s+ward$/i, '')
    .replace(/^sector\s+/i, '')
    .replace(/^the\s+/i, '')
}

/** Buildings laid out in POLAR space, so they fill a wedge properly and sit
 *  square-on to the ring roads. A cartesian grid clipped to a wedge threw most
 *  of its blocks away, which broke the one-block-per-district promise the
 *  moment a ward wasn't a rectangle. */
function polarBlocks(a0, a1, count, seed) {
  const span = a1 - a0
  const midR = (RING_IN + RING_OUT) / 2
  const radial = RING_OUT - RING_IN
  const arc = midR * span
  const rings = Math.max(1, Math.round(Math.sqrt(Math.max(1, count) * radial / Math.max(0.001, arc))))
  const per = Math.ceil(Math.max(1, count) / rings)
  const r = rng(seed)
  const out = []
  for (let i = 0; i < count; i++) {
    const ring = Math.floor(i / per), k = i % per
    const cellR = radial / rings, cellA = span / per
    const rr = RING_IN + cellR * (ring + 0.5) + (r() - 0.5) * cellR * 0.28
    const aa = a0 + cellA * (k + 0.5) + (r() - 0.5) * cellA * 0.28
    const long = r() < 0.2
    const w = Math.min(rr * cellA * 0.6, 2.3) * (long ? 1.5 : 1) * (0.62 + r() * 0.55)
    const h = Math.min(cellR * 0.52, 1.6) * (0.6 + r() * 0.6)
    const [x, y] = pt(aa, rr)
    out.push({
      x, y, w, h,
      rot: (aa * 180) / Math.PI + 90,
      // Fake elevation. Top-down can't show height, but a darker body behind
      // each roof reads as a building rather than a floor tile.
      lift: 0.25 + r() * 0.45,
    })
  }
  return { blocks: out, rings, per }
}

/** Ring roads and radial avenues, on the same grid the blocks were laid to. */
function streetsFor(g, a0, a1, rings, per) {
  const radial = RING_OUT - RING_IN
  for (let i = 1; i < rings; i++) {
    const rr = RING_IN + (radial / rings) * i
    const p0 = pt(a0, rr), p1 = pt(a1, rr)
    g.appendChild(n('path', {
      d: `M${p0[0].toFixed(2)} ${p0[1].toFixed(2)} A${rr.toFixed(2)} ${rr.toFixed(2)} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${p1[0].toFixed(2)} ${p1[1].toFixed(2)}`,
      class: 'cm-street', fill: 'none',
    }))
  }
  const avenues = Math.min(6, Math.max(1, Math.round((a1 - a0) / 0.35)))
  for (let i = 1; i < avenues; i++) {
    const a = a0 + ((a1 - a0) / avenues) * i
    const p0 = pt(a, RING_IN), p1 = pt(a, coastR(a))
    g.appendChild(n('line', {
      x1: p0[0].toFixed(2), y1: p0[1].toFixed(2), x2: p1[0].toFixed(2), y2: p1[1].toFixed(2),
      class: 'cm-street',
    }))
  }
}

/** One district's contribution to the map: is its block lit, mid-restore, or
 *  still dark. Mirrors ward-tiles.js's stateOf so a district reads the same
 *  whether you're looking at the skyline or the city plan. */
function blockClass(d) {
  if (!d) return ''
  if (d.status === 'restored' || d.status === 'centerpiece_lit') return ' lit'
  if (d.status === 'active') return ' now'
  return ''
}

/* ── landmarks ──────────────────────────────────────────────────────────
   The best thing about the illustrated maps we tried was that shape told you
   where you were before you read a word: the ferris wheel IS Happy Ward.
   Generated art couldn't give us that reliably — two images never came back
   the same — so the landmarks are drawn here, where they're exact and cheap
   and light up with their ward. */
const LANDMARKS = {
  // Mono — the Silent Observatory: a domed telescope between two towers.
  mono(g, x, y) {
    g.appendChild(n('rect', { x: x - 3.3, y: y - 2.2, width: 0.9, height: 4.4, class: 'cm-lm-s' }))
    g.appendChild(n('rect', { x: x + 2.4, y: y - 1.4, width: 0.9, height: 3.6, class: 'cm-lm-s' }))
    g.appendChild(n('circle', { cx: x, cy: y, r: 2.1, class: 'cm-lm-s' }))
    g.appendChild(n('path', { d: `M${x - 2.1} ${y} A2.1 2.1 0 0 1 ${x + 2.1} ${y}`, class: 'cm-lm-l' }))
  },
  // Happy — Festival Square: the ferris wheel.
  happy(g, x, y) {
    g.appendChild(n('circle', { cx: x, cy: y, r: 2.6, class: 'cm-lm-o' }))
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      g.appendChild(n('line', {
        x1: x, y1: y, x2: (x + Math.cos(a) * 2.6).toFixed(2), y2: (y + Math.sin(a) * 2.6).toFixed(2),
        class: 'cm-lm-spoke',
      }))
    }
    g.appendChild(n('circle', { cx: x, cy: y, r: 0.55, class: 'cm-lm-l' }))
  },
  // D-Day — the Midnight Foundry: three chimneys on a shed.
  dday(g, x, y) {
    g.appendChild(n('rect', { x: x - 3.4, y: y + 0.6, width: 6.8, height: 1.8, class: 'cm-lm-s' }))
    ;[[-2.2, 3.4], [0, 4.6], [2.2, 3.8]].forEach(([dx, h]) => {
      g.appendChild(n('rect', { x: x + dx - 0.45, y: y + 0.6 - h, width: 0.9, height: h, class: 'cm-lm-s' }))
      g.appendChild(n('circle', { cx: x + dx, cy: y + 0.6 - h, r: 0.42, class: 'cm-lm-l' }))
    })
  },
  // Hopeworld — the Sun Relay Tower over its concert bowl.
  hopeworld(g, x, y) {
    g.appendChild(n('ellipse', { cx: x, cy: y + 0.4, rx: 4.2, ry: 2.6, class: 'cm-lm-o' }))
    g.appendChild(n('ellipse', { cx: x, cy: y + 0.4, rx: 2.4, ry: 1.4, class: 'cm-lm-l' }))
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2
      g.appendChild(n('line', {
        x1: (x + Math.cos(a) * 2.4).toFixed(2), y1: (y + 0.4 + Math.sin(a) * 1.4).toFixed(2),
        x2: (x + Math.cos(a) * 4.2).toFixed(2), y2: (y + 0.4 + Math.sin(a) * 2.6).toFixed(2),
        class: 'cm-lm-spoke',
      }))
    }
  },
  // Golden — the Golden Spire, dwarfing everything around it.
  golden(g, x, y) {
    g.appendChild(n('polygon', { points: `${x},${y - 5.2} ${x + 1.5},${y + 2.4} ${x - 1.5},${y + 2.4}`, class: 'cm-lm-s' }))
    g.appendChild(n('polygon', { points: `${x},${y - 5.2} ${x + 0.6},${y - 1.2} ${x - 0.6},${y - 1.2}`, class: 'cm-lm-l' }))
    g.appendChild(n('circle', { cx: x, cy: y - 5.2, r: 0.5, class: 'cm-lm-l' }))
  },
  // Friends — the Evening Hearth: a row of porch lights.
  friends(g, x, y) {
    ;[-3, 0, 3].forEach((dx) => {
      g.appendChild(n('polygon', {
        points: `${x + dx},${y - 1.9} ${x + dx + 1.7},${y - 0.4} ${x + dx + 1.7},${y + 1.6} ${x + dx - 1.7},${y + 1.6} ${x + dx - 1.7},${y - 0.4}`,
        class: 'cm-lm-s',
      }))
      g.appendChild(n('circle', { cx: x + dx, cy: y + 0.5, r: 0.42, class: 'cm-lm-l' }))
    })
  },
  // Echo Quarter — the Echo Chamber: rings going out.
  oldgrid(g, x, y) {
    ;[1.5, 2.9, 4.3].forEach((r) => g.appendChild(n('circle', { cx: x, cy: y, r, class: 'cm-lm-o' })))
    g.appendChild(n('circle', { cx: x, cy: y, r: 0.7, class: 'cm-lm-l' }))
  },
}

/** Ward markers over the illustration. The artwork's buildings are pixels, so
 *  restoration can't light them individually the way the drawn city does —
 *  instead each island gains a warm glow that grows with its progress, which
 *  is what "the district got its power back" looks like from above anyway. */
export function renderArtOverlay(wards, onSelect) {
  const svg = n('svg', {
    class: 'city-art', viewBox: `0 0 ${CITY_W} ${CITY_H_ART}`, 'aria-hidden': 'true',
  })
  const defs = n('defs', {})
  for (const [id, rgb] of [['cm-g-lit', '217,173,95'], ['cm-g-active', '167,139,250'], ['cm-g-alert', '229,56,79']]) {
    const grad = n('radialGradient', { id })
    grad.appendChild(n('stop', { offset: '0%', 'stop-color': `rgb(${rgb})`, 'stop-opacity': '0.62' }))
    grad.appendChild(n('stop', { offset: '55%', 'stop-color': `rgb(${rgb})`, 'stop-opacity': '0.26' }))
    grad.appendChild(n('stop', { offset: '100%', 'stop-color': `rgb(${rgb})`, 'stop-opacity': '0' }))
    defs.appendChild(grad)
  }
  svg.appendChild(defs)

  wards.slice(0, ISLANDS.length).forEach((w, i) => {
    const [cx, cy, r] = ISLANDS[i]
    const p = w.totalCount > 0 ? w.restoredCount / w.totalCount : 0
    const locked = w.status === 'locked'
    const g = n('g', { class: `cm-mark ${w.status}` })

    if (!locked && p > 0) {
      g.appendChild(n('circle', {
        cx, cy, r: (r * (0.55 + p * 0.45)).toFixed(2),
        class: 'cm-glow', opacity: (0.35 + p * 0.65).toFixed(2),
      }))
    }
    g.appendChild(n('circle', { cx, cy, r, class: 'cm-hit' }))
    g.appendChild(n('text', { x: cx, y: cy, class: 'cm-mark-name' }, mapLabel(wardDisplayName(w))))
    g.appendChild(n('text', { x: cx, y: cy + 3.6, class: 'cm-mark-count' },
      locked ? 'sealed' : `${w.restoredCount}/${w.totalCount}`))

    if (!locked) {
      g.style.cursor = 'pointer'
      g.onclick = (e) => onSelect(w, { x: e.clientX, y: e.clientY })
    }
    svg.appendChild(g)
  })
  return svg
}

/** Illustrated icons for the City's permanent places, drawn in place of
 *  their emoji (emoji render differently on every phone and most read as
 *  dark blobs on this map). Each is a list of [tag, attrs] in a 24×24 box
 *  centred on 12,12, kept inside a radius of ~10 so it sits within the
 *  marker's ring once scaled. One shared look: a soft dark shadow under the
 *  shape, flat pastel fills, a small white highlight; the disc and ring
 *  stay the map's own dark ones so the colour lives in the drawing. Keyed
 *  by the marker's label; a label with no entry here (Helping Zone, VMA,
 *  Golden Corner, MAMA) keeps its emoji/glyph. `key` names the accent
 *  class in reconnect.css. */
const SHADOW = { fill: '#05040a', opacity: '.2' }
const SHINE = { fill: '#fff', opacity: '.7' }
const TOOL_ART = {
  'Candy Star': { key: 'candy', parts: [
    ['path', { d: 'M7.4 12.7 3 8.9q-.9 3.8 0 7.6Zm9.2 0L21 8.9q.9 3.8 0 7.6Z', ...SHADOW }],
    ['circle', { cx: 12, cy: 12.8, r: 5.4, ...SHADOW }],
    ['path', { d: 'M7.4 12 3 8.2q-.9 3.8 0 7.6Zm9.2 0L21 8.2q.9 3.8 0 7.6Z', fill: '#ffc8d6' }],
    ['path', { d: 'M7.4 12 3 8.2l.9 3.8Zm9.2 0L21 8.2l-.9 3.8Z', fill: '#fff', opacity: '.45' }],
    ['circle', { cx: 12, cy: 12, r: 5.4, fill: '#ff8fab' }],
    ['path', { d: 'M9.6 7.2q2.6 4.8 0 9.6m4.6-9.4q-2.4 4.6.2 9.2', fill: 'none', stroke: '#fff', 'stroke-width': 1.3, opacity: '.6', 'stroke-linecap': 'round' }],
    ['path', { d: 'M12 17.4a5.4 5.4 0 0 0 5.4-5.4', fill: 'none', stroke: '#d9577a', 'stroke-width': 1.1, opacity: '.55' }],
    ['ellipse', { cx: 9.7, cy: 9.4, rx: 1.6, ry: 1, transform: 'rotate(-30 9.7 9.4)', ...SHINE }],
  ] },
  'Magic Shop': { key: 'shop', parts: [
    ['rect', { x: 5, y: 10.8, width: 14, height: 10, rx: 1, ...SHADOW }],
    ['rect', { x: 5, y: 10, width: 14, height: 10, rx: 1, fill: '#f6e3b4' }],
    ['rect', { x: 10.2, y: 13.6, width: 3.6, height: 6.4, rx: .6, fill: '#7d5fd9' }],
    ['rect', { x: 6.3, y: 13, width: 2.8, height: 2.8, rx: .4, fill: '#bfeee4' }],
    ['rect', { x: 14.9, y: 13, width: 2.8, height: 2.8, rx: .4, fill: '#bfeee4' }],
    ['rect', { x: 5, y: 10, width: 14, height: 1.3, fill: '#05040a', opacity: '.16' }],
    ['path', { d: 'M5 4.4h14l1.5 5.6h-17Z', fill: '#bba2ff' }],
    ['path', { d: 'M8.5 4.4H12V10H7.75Zm7 0H19l1.5 5.6h-4.25Z', fill: '#ddd2fb' }],
    ['path', { d: 'M3.5 10a2.13 2.13 0 0 0 4.25 0Zm8.5 0a2.13 2.13 0 0 0 4.25 0Z', fill: '#bba2ff' }],
    ['path', { d: 'M7.75 10A2.13 2.13 0 0 0 12 10Zm8.5 0a2.13 2.13 0 0 0 4.25 0Z', fill: '#ddd2fb' }],
    ['path', { d: 'M5.6 5.2h5', stroke: '#fff', 'stroke-width': .8, opacity: '.7', 'stroke-linecap': 'round' }],
  ] },
  'ARMY Connect': { key: 'connect', parts: [
    ['rect', { x: 3.2, y: 7, width: 17.6, height: 12.4, rx: 1.8, ...SHADOW }],
    ['rect', { x: 3.2, y: 6.2, width: 17.6, height: 12.4, rx: 1.8, fill: '#fdf1f6' }],
    ['path', { d: 'M3.8 17.9 9.7 12.6m10.5 5.3-5.9-5.3', fill: 'none', stroke: '#eac6d6', 'stroke-width': .9 }],
    ['path', { d: 'M3.6 7 12 13.2 20.4 7', fill: 'none', stroke: '#e3a9c2', 'stroke-width': 1.1, 'stroke-linejoin': 'round' }],
    ['path', { d: 'M12 18.2c-3.9-2.5-4.2-5.1-2.7-6.2 1.1-.8 2.2-.3 2.7.7.5-1 1.6-1.5 2.7-.7 1.5 1.1 1.2 3.7-2.7 6.2Z', fill: '#ff6f9a' }],
    ['ellipse', { cx: 10.4, cy: 13, rx: .8, ry: .55, ...SHINE }],
  ] },
  'City Bulletin': { key: 'bulletin', parts: [
    ['rect', { x: 9, y: 5.6, width: 10, height: 12.4, rx: .8, transform: 'rotate(7 14 11.8)', ...SHADOW }],
    ['rect', { x: 9, y: 4.8, width: 10, height: 12.4, rx: .8, transform: 'rotate(7 14 11)', fill: '#f6e3b4' }],
    ['rect', { x: 4.6, y: 7.6, width: 10, height: 12.4, rx: .8, transform: 'rotate(-6 9.6 13.8)', ...SHADOW }],
    ['rect', { x: 4.6, y: 6.8, width: 10, height: 12.4, rx: .8, transform: 'rotate(-6 9.6 13)', fill: '#ddd2fb' }],
    ['path', { d: 'M6.6 12.4l6-.6m-5.7 3.3 6-.6m-5.7 3.3 4-.4', stroke: '#9d86e6', 'stroke-width': .9, 'stroke-linecap': 'round' }],
    ['circle', { cx: 9.4, cy: 8.4, r: 2.1, ...SHADOW }],
    ['circle', { cx: 9.4, cy: 7.8, r: 2.1, fill: '#ff8fab' }],
    ['circle', { cx: 8.7, cy: 7.1, r: .65, ...SHINE }],
  ] },
  'Run ARMY': { key: 'game', parts: [
    ['path', { d: 'M7 8.8h10c2.8 0 4 2.5 4.3 5.5l.4 3c.3 2.1-2.1 3.1-3.5 1.5l-2-2.2H7.8l-2 2.2c-1.4 1.6-3.8.6-3.5-1.5l.4-3C3 11.3 4.2 8.8 7 8.8Z', ...SHADOW }],
    ['path', { d: 'M7 8h10c2.8 0 4 2.5 4.3 5.5l.4 3c.3 2.1-2.1 3.1-3.5 1.5l-2-2.2H7.8l-2 2.2c-1.4 1.6-3.8.6-3.5-1.5l.4-3C3 10.5 4.2 8 7 8Z', fill: '#c9b6ff' }],
    ['path', { d: 'M6.6 10.6h1.4V12h1.4v1.4H8v1.4H6.6v-1.4H5.2V12h1.4Z', fill: '#3d2d72' }],
    ['circle', { cx: 16.5, cy: 11.6, r: 1.1, fill: '#ff8fab' }],
    ['circle', { cx: 18.4, cy: 13.5, r: 1.1, fill: '#7fdcc8' }],
    ['path', { d: 'M5.4 9.6Q6.2 9 7.4 9', fill: 'none', stroke: '#fff', 'stroke-width': .9, opacity: '.75', 'stroke-linecap': 'round' }],
  ] },
  'DJ Booth': { key: 'dj', parts: [
    ['path', { d: 'M5.2 14.4V12a6.8 6.8 0 0 1 13.6 0v2.4', fill: 'none', stroke: '#05040a', opacity: '.2', 'stroke-width': 2.4, transform: 'translate(0 .8)' }],
    ['path', { d: 'M5.2 14.4V12a6.8 6.8 0 0 1 13.6 0v2.4', fill: 'none', stroke: '#bba2ff', 'stroke-width': 2.4, 'stroke-linecap': 'round' }],
    ['path', { d: 'M7.4 7.6a6 6 0 0 1 3-1.7', fill: 'none', stroke: '#fff', 'stroke-width': .8, opacity: '.7', 'stroke-linecap': 'round' }],
    ['rect', { x: 2.9, y: 13.3, width: 4.6, height: 7.2, rx: 2.1, ...SHADOW }],
    ['rect', { x: 16.5, y: 13.3, width: 4.6, height: 7.2, rx: 2.1, ...SHADOW }],
    ['rect', { x: 2.9, y: 12.5, width: 4.6, height: 7.2, rx: 2.1, fill: '#ff8fab' }],
    ['rect', { x: 16.5, y: 12.5, width: 4.6, height: 7.2, rx: 2.1, fill: '#ff8fab' }],
    ['rect', { x: 5.6, y: 13.6, width: 1.9, height: 5, rx: .9, fill: '#7d5fd9' }],
    ['rect', { x: 16.5, y: 13.6, width: 1.9, height: 5, rx: .9, fill: '#7d5fd9' }],
    ['ellipse', { cx: 4.2, cy: 14.2, rx: .5, ry: .9, ...SHINE }],
    ['ellipse', { cx: 19.8, cy: 14.2, rx: .5, ry: .9, ...SHINE }],
  ] },
}

/** Draw TOOL_ART[label] centred on (mx, my): 24 art units → 6.6 map units,
 *  so it fills the ring (r 3.8) with a hair of margin. */
function toolArt(art, mx, my) {
  const s = 0.275
  const g = n('g', { class: 'cm-tool-art', transform: `translate(${(mx - 12 * s).toFixed(2)} ${(my - 12 * s).toFixed(2)}) scale(${s})` })
  for (const [tag, attrs] of art.parts) g.appendChild(n(tag, attrs))
  return g
}

/** A tool's entry point on the map — deliberately NOT a wedge. Every wedge on
 *  this map means "real ward, real districts, real restore state"; Candy
 *  Star has none of that; it's a generator you use wherever you're already
 *  playing. Giving it a wedge would either steal angular width from wards
 *  whose size is supposed to track real district counts, or read as a ward
 *  that can never be restored. Drawn instead as a small satellite just
 *  outside the coastline — never overlaps a wedge at any angle, so it can't
 *  be mistaken for one — tethered back to the core with a dashed line, same
 *  idea as Home Base's own break from the wedge pattern (it's the reactor,
 *  not a restoration goal, so it isn't drawn as one either). */
function toolMarker(angle, icon, label, onClick, extraClass, splitAfter = 0) {
  // r=49: clears the coastline (max ~46.7) with room to spare, and stays
  // inside the viewBox edge (55 units from centre in any direction, since
  // the canvas is square and PAD is uniform) once the halo's own radius is
  // added on top.
  const [mx, my] = pt(angle, 49)
  const [tx, ty] = pt(angle, RING_IN)
  const art = TOOL_ART[label]
  const g = n('g', { class: 'cm-tool' + (art ? ` has-art cm-art-${art.key}` : '') + (extraClass ? ` ${extraClass}` : '') })
  g.appendChild(n('line', {
    x1: tx.toFixed(2), y1: ty.toFixed(2), x2: mx.toFixed(2), y2: my.toFixed(2), class: 'cm-tool-line',
  }))
  g.appendChild(n('circle', { cx: mx.toFixed(2), cy: my.toFixed(2), r: 5.6, class: 'cm-tool-halo' }))
  g.appendChild(n('circle', { cx: mx.toFixed(2), cy: my.toFixed(2), r: 3.8, class: 'cm-tool-body' }))
  if (art) {
    g.appendChild(toolArt(art, mx, my))
  } else {
    g.appendChild(n('text', { x: mx.toFixed(2), y: (my + 1.3).toFixed(2), class: 'cm-tool-icon' }, icon))
  }
  // 6.4, not 8.6: at 8.6 the label landed at radius ~40.4 and the ward
  // names sit at ~38.7, so Magic Shop's label printed on top of Mono's on a
  // real phone (measured at 375px: 1px apart vertically, fully overlapping
  // horizontally). Candy Star only looked fine because no ward label sits
  // under it. Pulling the label back toward its own icon clears that ring.
  //
  // A single centred line only works while mx has room on both sides — true
  // at ±π/2, where mx sits dead-centre. At the horizontal extremes (angle 0
  // or π, Candy Star/Magic Shop's spot) mx sits right by the viewBox edge,
  // so a one-line label either clips past that edge, or — if pushed inward
  // instead — runs straight into the ward sitting at that same angle's own
  // name (measured: "Magic Shop" landed flush on top of "D-Day"). Splitting
  // a two-word label onto two centred lines keeps each line's own footprint
  // small enough to clear both problems at once without moving off-centre.
  // splitAfter forces the same two-line layout for a long label sharing the
  // top seam (Jimin Day Party sits beside Magic Shop): first N words, then
  // the rest.
  const nx = Math.cos(angle)
  const words = label.split(' ')
  const cut = splitAfter > 0 && words.length > splitAfter ? splitAfter : Math.abs(nx) > 0.55 && words.length > 1 ? 1 : 0
  if (cut) {
    g.appendChild(n('text', { x: mx.toFixed(2), y: (my + 5.9).toFixed(2), class: 'cm-tool-label' }, words.slice(0, cut).join(' ')))
    g.appendChild(n('text', { x: mx.toFixed(2), y: (my + 8.5).toFixed(2), class: 'cm-tool-label' }, words.slice(cut).join(' ')))
  } else {
    g.appendChild(n('text', { x: mx.toFixed(2), y: (my + 6.6).toFixed(2), class: 'cm-tool-label' }, label))
  }
  if (onClick) {
    g.style.cursor = 'pointer'
    g.onclick = (e) => onClick({ x: e.clientX, y: e.clientY })
  }
  return g
}

/** MAMA 2026's live-event marker: the standard event marker (same halo,
 *  tether and label as VMA / Golden Corner), with a small crossed-swords
 *  glyph drawn in SVG instead of an emoji — a battle, not a location pin.
 *  `live` adds a slow pulse while voting is open; during verification and
 *  the final-result window it sits still. */
function votingMarker(angle, v) {
  const g = toolMarker(angle, '', v.label || 'MAMA 2026', v.onOpen, `vt-map-mama${v.live ? ' is-live' : ''}`)
  const [mx, my] = pt(angle, 49)
  const glyph = n('g', { class: 'vt-map-mama-glyph', transform: `translate(${(mx - 2.3).toFixed(2)} ${(my - 2.3).toFixed(2)}) scale(0.19)` })
  for (const d of ['M14.5 17.5 3 6V3h3l11.5 11.5', 'm13 19 6-6', 'm16 16 4 4', 'm19 21 2-2', 'M14.5 6.5 18 3h3v3l-3.5 3.5', 'm5 14 4 4', 'm7 17-3 3', 'm3 19 2 2']) {
    glyph.appendChild(n('path', { d }))
  }
  g.appendChild(glyph)
  return g
}

/** ARIRANG RE:CELEBRATE's map object — a tiny Gwanghwamun-inspired gate
 *  landmark at its own seam (see the placement comment where this is
 *  called), not a tool marker or a generic festival stage. Deliberately NOT
 *  built from toolMarker: a circle + dashed tether reads as a UI control
 *  sitting on the map (an app button), which is exactly wrong for "a real
 *  place recreated inside the City." Simplified, ReConnect-native shapes
 *  only — a wide hanok gate wall with arched openings, its iconic upturned
 *  roofline above, and a lit plaza with crowd lights out front — inspired
 *  by the comeback-day Gwanghwamun Square atmosphere, not a traced photo.
 *  `live` changes how MUCH of it is lit (dim/mid-rig before the event, fully
 *  alive once it opens) rather than hiding the venue behind a lock icon.
 *  @param angle    polar angle, radians (see pt() above)
 *  @param onClick  ({x,y}) => void
 *  @param live     whether the party has actually opened
 *  @param deadlineIso  ISO string the countdown label ticks down to
 *  @param complete     whether the event is now a permanent archive */
function partyVenue(angle, onClick, live, deadlineIso, complete = false, counting = false) {
  // r=47, not the usual 49: this landmark's own roofline/glow reach further
  // off its anchor point than a toolMarker's halo does, and at the top seam
  // (mx=50, dead centre) that extra reach landed the roofline within 0.2
  // viewBox units of the top edge at r=49 — inside the safety margin on
  // paper, but not in practice. coastR at this exact angle is ~45.1 (well
  // under its ~46.7 max elsewhere), so 47 still clears the coastline with
  // room to spare while pulling the roofline back from the top edge.
  const [mx, my] = pt(angle, 47)
  const gx = (dx) => (mx + dx).toFixed(2)
  const gy = (dy) => (my + dy).toFixed(2)
  const g = n('g', { class: `cm-party ${live ? 'is-party-live' : 'is-party-setup'}${counting ? ' is-party-counting' : ''}${complete ? ' is-party-complete' : ''}` })

  // Historic gate standing INSIDE a modern comeback stage: a nested LED
  // frame and two light columns around it, red stage light washing the
  // stone from below, a few narrow beams reaching up, a sparse row of ARMY
  // Bombs out front. The building keeps its own warm stone/dark-tile colours;
  // only the light is red. No halo, no bloom, no outlines.
  const defs = n('defs', {})
  const grad = (id, stops) => {
    const lg = n('linearGradient', { id, x1: '0', y1: '0', x2: '0', y2: '1' })
    stops.forEach(([o, c]) => lg.appendChild(n('stop', { offset: o, 'stop-color': c })))
    defs.appendChild(lg)
  }
  grad('cm-party-stone', [['0', '#6f665d'], ['0.55', '#7d6a5f'], ['1', '#a2483f']])
  grad('cm-party-backdrop', [['0', '#060506'], ['0.7', '#12080a'], ['1', '#2a0c10']])
  grad('cm-party-beamfill', [['0', 'rgba(255,236,220,0)'], ['1', 'rgba(255,226,206,0.9)']])
  grad('cm-party-redbeam', [['0', 'rgba(214,52,70,0)'], ['1', 'rgba(232,70,96,0.95)']])
  // Red wash rising up the stone from the stage floor — light on the
  // building, fading out well before the roof so the roofline stays dark.
  const wash = n('linearGradient', { id: 'cm-party-wash', x1: '0', y1: '0', x2: '0', y2: '1' })
  wash.appendChild(n('stop', { offset: '0', 'stop-color': '#e8465e', 'stop-opacity': '0' }))
  wash.appendChild(n('stop', { offset: '1', 'stop-color': '#e8465e', 'stop-opacity': '0.75' }))
  defs.appendChild(wash)
  const radial = (id, stops) => {
    const rg = n('radialGradient', { id, cx: '0.5', cy: '0.5', r: '0.5' })
    stops.forEach(([o, c, a]) => rg.appendChild(n('stop', { offset: o, 'stop-color': c, 'stop-opacity': a })))
    defs.appendChild(rg)
  }
  // Localized light pool: red/pink spill onto the map around and below the
  // venue, and a haze behind the rig for the beams to read through. Radial
  // gradients with hard falloff, not a blur filter — so the light stays a
  // local pool and never smears over the architecture drawn on top.
  radial('cm-party-spill', [['0', '#ff4f72', '0.9'], ['0.3', '#e6405a', '0.5'], ['0.65', '#c8343f', '0.16'], ['1', '#c8343f', '0']])
  radial('cm-party-haze', [['0', '#ff6f92', '0.62'], ['0.5', '#d8364c', '0.24'], ['1', '#c8343f', '0']])
  radial('cm-party-core', [['0', '#ff5a78', '0.85'], ['0.45', '#e03a54', '0.38'], ['1', '#c8343f', '0']])
  g.appendChild(defs)

  // Light layers, all BEHIND the structure.
  g.appendChild(n('ellipse', { cx: gx(0), cy: gy(3.4), rx: 16, ry: 9, class: 'cm-party-spill' }))
  g.appendChild(n('ellipse', { cx: gx(0), cy: gy(-3.4), rx: 8.2, ry: 5.6, class: 'cm-party-haze' }))
  // Party open only: a concentrated red light pool right at the stage, so
  // the energy reads as coming from the venue rather than a wash under the
  // label, and the concert beams — red ones fanning high and outward, two
  // warm-white ones between them for contrast.
  g.appendChild(n('ellipse', { cx: gx(0), cy: gy(-2.2), rx: 7.4, ry: 4.6, class: 'cm-party-core cm-party-live-only' }))
  ;[[-5.6, -3.4, 'cm-party-redbeam', 13.5], [-4.6, -0.9, 'cm-party-beamfill', 11.5], [0, 0, 'cm-party-redbeam', 13],
    [4.6, 0.9, 'cm-party-beamfill', 11.5], [5.6, 3.4, 'cm-party-redbeam', 13.5]]
    .forEach(([bx, lean, fill, h], i) => {
      const beam = n('polygon', {
        points: `${gx(bx - 0.14)},${gy(-0.4)} ${gx(bx + 0.14)},${gy(-0.4)} ${gx(bx + lean + 0.6)},${gy(-h)} ${gx(bx + lean - 0.6)},${gy(-h)}`,
        class: `cm-party-skybeam ${fill === 'cm-party-redbeam' ? 'cm-party-skybeam-red' : 'cm-party-skybeam-white'} cm-party-live-only`,
        fill: `url(#${fill})`,
      })
      beam.style.setProperty('--i', String(i))
      g.appendChild(beam)
    })

  g.appendChild(n('ellipse', { cx: gx(0), cy: gy(1.0), rx: 6.0, ry: 0.8, class: 'cm-party-shadow' }))

  ;[-5.3, 5.3].forEach((cx) => {
    g.appendChild(n('rect', { x: gx(cx - 0.16), y: gy(-6.4), width: 0.32, height: 6.2, class: 'cm-party-column' }))
  })

  // Stage opening, darkest at the top so the roofline reads against it.
  g.appendChild(n('rect', { x: gx(-4.5), y: gy(-6.1), width: 9, height: 5.8, class: 'cm-party-void' }))

  // Narrow upward beams from the stage floor, behind the gate: warm white in
  // the middle, red either side.
  ;[[-3.3, 'cm-party-beam-red'], [0, 'cm-party-beam-white'], [3.3, 'cm-party-beam-red']].forEach(([bx, cls], i) => {
    const beam = n('polygon', {
      points: `${gx(bx - 0.12)},${gy(-0.4)} ${gx(bx + 0.12)},${gy(-0.4)} ${gx(bx + 0.45 * (bx >= 0 ? 1 : -1) + 0.3)},${gy(-5.9)} ${gx(bx + 0.45 * (bx >= 0 ? 1 : -1) - 0.3)},${gy(-5.9)}`,
      class: `cm-party-beam ${cls}`,
    })
    beam.style.setProperty('--i', String(i))
    g.appendChild(beam)
  })

  g.appendChild(n('rect', { x: gx(-3.3), y: gy(-2.5), width: 6.6, height: 2.2, class: 'cm-party-wall' }))
  ;[-1.6, 0, 1.6].forEach((ax) => {
    g.appendChild(n('path', {
      d: `M ${gx(ax - 0.4)} ${gy(-0.3)} L ${gx(ax - 0.4)} ${gy(-1.4)}
          A 0.4 0.4 0 0 1 ${gx(ax + 0.4)} ${gy(-1.4)} L ${gx(ax + 0.4)} ${gy(-0.3)} Z`,
      class: 'cm-party-arch',
    }))
  })
  g.appendChild(n('rect', { x: gx(-3.3), y: gy(-2.5), width: 6.6, height: 2.2, class: 'cm-party-wash', fill: 'url(#cm-party-wash)' }))

  // Two roof tiers with the eave tips kicking up, wooden pavilion between.
  g.appendChild(n('path', {
    d: `M ${gx(-3.9)} ${gy(-2.8)} Q ${gx(-3.3)} ${gy(-2.52)} ${gx(-2.8)} ${gy(-2.47)} L ${gx(2.8)} ${gy(-2.47)}
        Q ${gx(3.3)} ${gy(-2.52)} ${gx(3.9)} ${gy(-2.8)} L ${gx(3.1)} ${gy(-3.15)} L ${gx(-3.1)} ${gy(-3.15)} Z`,
    class: 'cm-party-roof',
  }))
  g.appendChild(n('rect', { x: gx(-2.5), y: gy(-3.62), width: 5.0, height: 0.47, class: 'cm-party-band' }))
  g.appendChild(n('path', {
    d: `M ${gx(-3.3)} ${gy(-3.88)} Q ${gx(-2.8)} ${gy(-3.64)} ${gx(-2.4)} ${gy(-3.6)} L ${gx(2.4)} ${gy(-3.6)}
        Q ${gx(2.8)} ${gy(-3.64)} ${gx(3.3)} ${gy(-3.88)} L ${gx(2.5)} ${gy(-4.35)} L ${gx(-2.5)} ${gy(-4.35)} Z`,
    class: 'cm-party-roof',
  }))

  // The modern rig: nested LED frame, top truss.
  g.appendChild(n('rect', { x: gx(-4.5), y: gy(-6.1), width: 9, height: 5.8, class: 'cm-party-frame' }))
  g.appendChild(n('rect', { x: gx(-4.1), y: gy(-5.7), width: 8.2, height: 5.4, class: 'cm-party-frame-in' }))
  g.appendChild(n('rect', { x: gx(-4.7), y: gy(-6.4), width: 9.4, height: 0.3, class: 'cm-party-truss' }))

  // Stage deck with a row of small red uplights along its lip.
  g.appendChild(n('rect', { x: gx(-5.8), y: gy(-0.3), width: 11.6, height: 0.5, class: 'cm-party-stage' }))
  g.appendChild(n('rect', { x: gx(-6.2), y: gy(0.2), width: 12.4, height: 0.3, class: 'cm-party-stage' }))
  ;[-3.6, -1.2, 1.2, 3.6].forEach((ux) => {
    g.appendChild(n('rect', { x: gx(ux - 0.22), y: gy(-0.36), width: 0.44, height: 0.12, class: 'cm-party-uplight' }))
  })

  // A sparse row of ARMY Bombs out front.
  ;[[-4.2, 0.95], [-2.5, 1.2], [-0.8, 0.95], [0.9, 1.2], [2.6, 0.95], [4.3, 1.15]].forEach(([dx, dy], i) => {
    const b = n('circle', { cx: gx(dx), cy: gy(dy), r: 0.17, class: 'cm-party-bomblight' })
    b.style.setProperty('--i', String(i))
    g.appendChild(b)
  })
  // A fuller crowd once doors open — a second row filling the gaps.
  ;[[-5.1, 1.5], [-3.35, 1.55], [-1.65, 1.5], [0.05, 1.55], [1.75, 1.5], [3.45, 1.55], [5.1, 1.45]].forEach(([dx, dy], i) => {
    const b = n('circle', { cx: gx(dx), cy: gy(dy), r: 0.15, class: 'cm-party-bomblight cm-party-live-only' })
    b.style.setProperty('--i', String(i + 6))
    g.appendChild(b)
  })
  // Small light particles hanging in the air around the venue — a few while
  // the lights warm up, a lot more once the party is on.
  const SPARKS = [
    [-6.8, -3.2, 0], [6.9, -2.6, 0], [-7.4, 0.6, 0], [7.2, 0.9, 0], [-5.9, -7.2, 0], [6.1, -7.6, 0],
    [-8.4, -5.0, 1], [8.3, -4.6, 1], [-7.9, -1.4, 1], [8.0, -0.8, 1], [-6.4, 2.2, 1], [6.6, 2.4, 1],
    [-3.2, -8.6, 1], [3.4, -8.8, 1], [0.2, -9.4, 1], [-9.2, -2.9, 1], [9.1, -3.3, 1], [-8.8, 1.8, 1],
    [8.7, 1.6, 1], [-4.8, -9.6, 1], [4.9, -9.9, 1], [-7.0, -8.4, 1], [7.1, -8.1, 1],
  ]
  SPARKS.forEach(([dx, dy, liveOnly], i) => {
    const sp = n('circle', {
      cx: gx(dx), cy: gy(dy), r: (0.09 + (i % 3) * 0.03).toFixed(2),
      class: `cm-party-spark cm-party-spark-${i % 3}${liveOnly ? ' cm-party-live-only' : ''}`,
    })
    sp.style.setProperty('--i', String(i))
    g.appendChild(sp)
  })

  // Once the event is archived, the animated concert rig settles into a
  // small gold completion seal. It keeps the landmark recognizable while
  // making it impossible to mistake the old stage for a live event.
  if (complete) {
    const seal = n('g', { class: 'cm-party-complete-mark', 'aria-hidden': 'true' })
    seal.appendChild(n('circle', { cx: gx(0), cy: gy(-5.15), r: 1.15 }))
    seal.appendChild(n('path', {
      d: `M ${gx(-0.48)} ${gy(-5.12)} L ${gx(-0.12)} ${gy(-4.76)} L ${gx(0.58)} ${gy(-5.53)}`,
    }))
    g.appendChild(seal)
  }


  const title = n('text', { x: gx(0), y: gy(3.9), class: 'cm-party-title' }, 'RE:CELEBRATE ✦')
  g.appendChild(title)

  const cd = n('text', { x: gx(0), y: gy(6.6), class: 'cm-party-countdown' })
  if (complete) {
    cd.appendChild(n('tspan', {}, 'COMPLETE ✦'))
  } else if (counting) {
    cd.appendChild(n('tspan', {}, 'COUNTING ✦'))
  } else if (live) {
    cd.appendChild(n('tspan', {}, 'PARTY LIVE ✦'))
  } else {
    cd.appendChild(n('tspan', {}, 'PARTY IN '))
    const dyn = n('tspan', {}, deadlineIso ? fmtLeftShort(new Date(deadlineIso).getTime() - Date.now()) : '')
    if (deadlineIso) { dyn.dataset.deadline = deadlineIso; dyn.dataset.format = 'short' }
    cd.appendChild(dyn)
  }
  g.appendChild(cd)

  if (onClick) {
    g.style.cursor = 'pointer'
    g.onclick = (e) => onClick({ x: e.clientX, y: e.clientY })
  }
  return g
}

/** LOVE IS BLIND? (Dec 3) — the event's venue on the top seam, built like
 *  the RE:CELEBRATE landmark: a small debate stage in the event's own look
 *  (black / ivory / lilac). A backdrop with a blindfolded heart, two
 *  podiums facing each other — the ivory Love Is Blind side and the dark,
 *  dashed People Are Blind in Love side — spotlights from the truss, ARMY
 *  Bombs out front.
 *  v = { state: 'setup' | 'on' | 'live' | 'final', line: [text, deadlineIso?] }
 *  (love-is-blind-city.js libMapVenue decides it from the event view). */
/** The same venue, big, for the place sheet (love-is-blind-venue.js):
 *  a standalone SVG framed on the stage, without the map's labels. */
export function libVenueArt(state = 'setup', opts = {}) {
  const [mx, my] = pt(-Math.PI / 2, LIB_VENUE_R)
  const svg = n('svg', { class: 'lib-venue-art', viewBox: `${mx - 12} ${my - 13.5} 24 16.5`, 'aria-hidden': 'true' })
  const g = libVenue(-Math.PI / 2, null, { state, line: [''], ...opts })
  for (const t of g.querySelectorAll('text.cm-lib-title, text.cm-lib-sub')) t.remove()
  svg.appendChild(g)
  return svg
}

const LIB_VENUE_R = 52 // above the coastline; the map gains headroom for it
const LIB_VENUE_SCALE = 1.35
function libVenue(angle, onClick, v) {
  const [mx, my] = pt(angle, LIB_VENUE_R)
  const gx = (dx) => (mx + dx).toFixed(2)
  const gy = (dy) => (my + dy).toFixed(2)
  // Before release the venue is still being set up and shows what real
  // passes have unlocked (v.level 0..4, love-is-blind-rules.js venueStage);
  // from release on, everything is up.
  const eff = v.state === 'setup' ? Math.max(0, Math.min(4, Number(v.level) || 0)) : 4
  const outer = n('g', { class: `cm-lib is-lib-${v.state} lv-${eff}${v.opening ? ' is-opening' : ''}` })
  // The stage is drawn at landmark size, then scaled up around its anchor
  // so the marquee and podiums read on a phone; the labels stay text-sized.
  const g = n('g', { transform: `translate(${mx} ${my}) scale(${LIB_VENUE_SCALE}) translate(${-mx} ${-my})` })
  outer.appendChild(g)
  outer.setAttribute('role', 'button')
  outer.setAttribute('aria-label', 'IS LOVE BLIND? special event')

  const defs = n('defs', {})
  const radial = (id, stops) => {
    const rg = n('radialGradient', { id, cx: '0.5', cy: '0.5', r: '0.5' })
    stops.forEach(([o, c, a]) => rg.appendChild(n('stop', { offset: o, 'stop-color': c, 'stop-opacity': a })))
    defs.appendChild(rg)
  }
  radial('cm-lib-spill', [['0', '#c9b2da', '0.75'], ['0.35', '#b7a1c7', '0.38'], ['0.7', '#8f7aa3', '0.12'], ['1', '#8f7aa3', '0']])
  radial('cm-lib-haze', [['0', '#e6dcef', '0.55'], ['0.55', '#b7a1c7', '0.2'], ['1', '#b7a1c7', '0']])
  const lin = (id, stops) => {
    const lg = n('linearGradient', { id, x1: '0', y1: '0', x2: '0', y2: '1' })
    stops.forEach(([o, c, a]) => lg.appendChild(n('stop', { offset: o, 'stop-color': c, 'stop-opacity': a })))
    defs.appendChild(lg)
  }
  lin('cm-lib-cone', [['0', '#f1efea', '0.75'], ['1', '#f1efea', '0']])
  lin('cm-lib-cone-lilac', [['0', '#b7a1c7', '0.85'], ['1', '#b7a1c7', '0']])
  g.appendChild(defs)

  // Light, behind everything.
  g.appendChild(n('ellipse', { cx: gx(0), cy: gy(1.6), rx: 15, ry: 8, class: 'cm-lib-spill' }))
  g.appendChild(n('ellipse', { cx: gx(0), cy: gy(-4), rx: 8.5, ry: 5.4, class: 'cm-lib-haze' }))
  g.appendChild(n('ellipse', { cx: gx(0), cy: gy(1.0), rx: 6.4, ry: 0.8, class: 'cm-lib-shadow' }))

  // A small party-debate stage: back wall, curtains with a scalloped
  // valance, a bulb marquee (IS LOVE BLIND?) with a lilac blindfold ribbon
  // tied across "BLIND", and a neon question mark between the podiums.
  g.appendChild(n('rect', { x: gx(-5.2), y: gy(-7.4), width: 10.4, height: 7.1, class: 'cm-lib-back' }))
  g.appendChild(n('rect', { x: gx(-5.6), y: gy(-7.8), width: 11.2, height: 0.34, class: 'cm-lib-truss' }))
  for (const side of [-1, 1]) {
    const o = (x) => gx(side * x)
    g.appendChild(n('path', {
      d: `M ${o(5.6)} ${gy(-7.6)} L ${o(4.05)} ${gy(-7.6)} Q ${o(4.55)} ${gy(-5.2)} ${o(4.15)} ${gy(-2.6)} Q ${o(4.65)} ${gy(-1.3)} ${o(4.35)} ${gy(-0.3)} L ${o(5.6)} ${gy(-0.3)} Z`,
      class: 'cm-lib-curtain',
    }))
    for (const fx of [4.65, 5.05]) g.appendChild(n('path', { d: `M ${o(fx)} ${gy(-7.4)} Q ${o(fx + 0.12)} ${gy(-4)} ${o(fx - 0.05)} ${gy(-0.5)}`, class: 'cm-lib-fold' }))
  }
  // Valance: four soft swags under the truss.
  let swag = `M ${gx(-5.6)} ${gy(-7.6)} L ${gx(5.6)} ${gy(-7.6)} L ${gx(5.6)} ${gy(-7.25)}`
  for (let k = 0; k < 4; k++) swag += ` Q ${gx(5.6 - 1.4 - k * 2.8)} ${gy(-6.55)} ${gx(5.6 - 2.8 - k * 2.8)} ${gy(-7.25)}`
  g.appendChild(n('path', { d: `${swag} Z`, class: 'cm-lib-valance' }))

  // The marquee: lit (bulbs on) once the venue reaches stage 2.
  const mq = n('g', { class: `cm-lib-marquee${eff >= 2 ? ' is-lit' : ''}` })
  mq.appendChild(n('rect', { x: gx(-3.5), y: gy(-6.95), width: 7, height: 1.55, rx: 0.18, class: 'cm-lib-marquee-box' }))
  mq.appendChild(n('text', { x: gx(0), y: gy(-5.83), class: 'cm-lib-marquee-t' }, 'IS LOVE BLIND?'))
  let bi = 0
  for (let x = -3.2; x <= 3.21; x += 0.4) {
    for (const y of [-6.95, -5.4]) {
      const b = n('circle', { cx: gx(x), cy: gy(y), r: 0.085, class: `cm-lib-bulb cm-lib-bulb-${bi % 2}` })
      b.style.setProperty('--i', String(bi++ % 7))
      mq.appendChild(b)
    }
  }
  g.appendChild(mq)
  // The blindfold: a lilac ribbon tied across "BLIND", knot + two tails.
  g.appendChild(n('path', { d: `M ${gx(0.05)} ${gy(-6.42)} L ${gx(3.62)} ${gy(-6.62)} L ${gx(3.66)} ${gy(-6.16)} L ${gx(0.09)} ${gy(-5.96)} Z`, class: 'cm-lib-band' }))
  g.appendChild(n('path', { d: `M ${gx(3.6)} ${gy(-6.4)} L ${gx(4.25)} ${gy(-5.3)} L ${gx(4.55)} ${gy(-5.45)} Z`, class: 'cm-lib-band' }))
  g.appendChild(n('path', { d: `M ${gx(3.6)} ${gy(-6.4)} L ${gx(4.6)} ${gy(-6.15)} L ${gx(4.62)} ${gy(-5.8)} Z`, class: 'cm-lib-band' }))
  g.appendChild(n('circle', { cx: gx(3.64), cy: gy(-6.39), r: 0.2, class: 'cm-lib-band' }))

  // Neon question mark on the back wall, between the podiums.
  g.appendChild(n('text', { x: gx(0), y: gy(-1.35), class: 'cm-lib-neon cm-lib-neon-glow' }, '?'))
  g.appendChild(n('text', { x: gx(0), y: gy(-1.35), class: 'cm-lib-neon' }, '?'))

  // Spotlights from the truss onto the two podiums (rigged at stage 1;
  // sweeping once a round is live).
  if (eff >= 1) [[-2.4, -3.6, 'cm-lib-cone'], [2.4, 3.6, 'cm-lib-cone-lilac']].forEach(([tx, px, fill], i) => {
    const c = n('polygon', {
      points: `${gx(tx - 0.2)},${gy(-7.4)} ${gx(tx + 0.2)},${gy(-7.4)} ${gx(px + 1.25)},${gy(-2.3)} ${gx(px - 1.25)},${gy(-2.3)}`,
      class: 'cm-lib-spot', fill: `url(#${fill})`,
    })
    c.style.setProperty('--i', String(i))
    g.appendChild(c)
  })

  // Stage deck + the two podiums facing each other.
  g.appendChild(n('rect', { x: gx(-6.3), y: gy(-0.3), width: 12.6, height: 0.5, class: 'cm-lib-stage' }))
  g.appendChild(n('rect', { x: gx(-6.7), y: gy(0.2), width: 13.4, height: 0.3, class: 'cm-lib-stage' }))
  g.appendChild(n('path', { d: `M ${gx(-4.55)} ${gy(-2.3)} L ${gx(-2.25)} ${gy(-2.3)} L ${gx(-2.5)} ${gy(-0.3)} L ${gx(-4.3)} ${gy(-0.3)} Z`, class: 'cm-lib-pod-love' }))
  g.appendChild(n('path', { d: `M ${gx(2.25)} ${gy(-2.3)} L ${gx(4.55)} ${gy(-2.3)} L ${gx(4.3)} ${gy(-0.3)} L ${gx(2.5)} ${gy(-0.3)} Z`, class: 'cm-lib-pod-people' }))
  g.appendChild(n('text', { x: gx(-3.4), y: gy(-0.95), class: 'cm-lib-pod-mark cm-lib-pod-mark--love' }, '♡'))
  g.appendChild(n('text', { x: gx(3.4), y: gy(-0.95), class: 'cm-lib-pod-mark cm-lib-pod-mark--people' }, '🙈'))
  // A mic on each podium.
  for (const side of [-1, 1]) {
    g.appendChild(n('path', { d: `M ${gx(side * 3.4)} ${gy(-2.3)} L ${gx(side * 3.05)} ${gy(-3.05)}`, class: 'cm-lib-mic' }))
    g.appendChild(n('ellipse', { cx: gx(side * 3.0), cy: gy(-3.15), rx: 0.17, ry: 0.12, class: 'cm-lib-mic-head' }))
  }
  // Floor lights along the stage lip (stage 3 on).
  if (eff >= 3) {
    ;[-5.6, -1.9, 1.9, 5.6].forEach((fx, i) => {
      g.appendChild(n('polygon', { points: `${gx(fx - 0.18)},${gy(-0.3)} ${gx(fx + 0.18)},${gy(-0.3)} ${gx(fx + 0.75)},${gy(-2.7)} ${gx(fx - 0.75)},${gy(-2.7)}`, class: 'cm-lib-floor-beam' }))
      const f = n('rect', { x: gx(fx - 0.22), y: gy(-0.42), width: 0.44, height: 0.16, class: 'cm-lib-floor' })
      f.style.setProperty('--i', String(i))
      g.appendChild(f)
    })
  }

  // Speakers once the playlists are up.
  if (v.speakers || eff >= 4) {
    for (const sx of [-6.15, 5.25]) {
      g.appendChild(n('rect', { x: gx(sx), y: gy(-2.1), width: 0.9, height: 1.8, rx: 0.12, class: 'cm-lib-speaker' }))
      g.appendChild(n('circle', { cx: gx(sx + 0.45), cy: gy(-1.55), r: 0.24, class: 'cm-lib-cone-s' }))
      g.appendChild(n('circle', { cx: gx(sx + 0.45), cy: gy(-0.78), r: 0.32, class: 'cm-lib-cone-s' }))
    }
  }

  // ARMY Bombs out front: the crowd grows with the stages (2 · 4 · 6 ·
  // full); after release, a second row once a round is live.
  const front = [[-0.9, 1.0], [0.9, 1.25], [-2.6, 1.25], [2.6, 1.0], [-4.4, 1.0], [4.4, 1.2]]
  front.slice(0, [0, 2, 4, 6, 6][eff]).forEach(([dx, dy], i) => {
    const b = n('circle', { cx: gx(dx), cy: gy(dy), r: 0.17, class: 'cm-lib-bomb' })
    b.style.setProperty('--i', String(i))
    g.appendChild(b)
  })
  ;[[-5.3, 1.55], [-3.5, 1.6], [-1.75, 1.55], [0, 1.6], [1.75, 1.55], [3.5, 1.6], [5.3, 1.5]].forEach(([dx, dy], i) => {
    const b = n('circle', { cx: gx(dx), cy: gy(dy), r: 0.15, class: `cm-lib-bomb${v.state === 'setup' && eff >= 4 ? '' : ' cm-lib-live-only'}` })
    b.style.setProperty('--i', String(i + 6))
    g.appendChild(b)
  })
  ;[[-7.0, -3.0, 0], [7.1, -2.4, 0], [-7.6, 0.4, 0], [7.4, 0.8, 0], [-6.2, -8.6, 1], [6.3, -8.9, 1],
    [-8.5, -5.2, 1], [8.4, -4.9, 1], [-3.0, -9.6, 1], [3.2, -9.8, 1], [0.1, -10.2, 1], [-8.9, 1.7, 1], [8.8, 1.5, 1]]
    .forEach(([dx, dy, liveOnly], i) => {
      const sp = n('circle', { cx: gx(dx), cy: gy(dy), r: (0.1 + (i % 3) * 0.03).toFixed(2), class: `cm-lib-spark cm-lib-spark-${i % 2}${liveOnly ? ' cm-lib-live-only' : ''}` })
      sp.style.setProperty('--i', String(i))
      g.appendChild(sp)
    })

  // Caution tape across the stage until the doors open (and once, falling
  // away, the first time the City is seen after release).
  if (v.state === 'setup' || v.opening) {
    const tape = n('g', { class: 'cm-lib-tape' })
    tape.appendChild(n('polygon', { points: `${gx(-7.2)},${gy(-1.0)} ${gx(7.2)},${gy(-2.2)} ${gx(7.2)},${gy(-1.45)} ${gx(-7.2)},${gy(-0.25)}`, class: 'cm-lib-tape-band' }))
    for (let k = -6; k <= 6; k += 1.5) {
      tape.appendChild(n('polygon', { points: `${gx(k)},${gy(-0.62 - (k + 7.2) * 0.083)} ${gx(k + 0.55)},${gy(-0.62 - (k + 7.75) * 0.083)} ${gx(k + 0.95)},${gy(-1.37 - (k + 8.15) * 0.083)} ${gx(k + 0.4)},${gy(-1.37 - (k + 7.6) * 0.083)}`, class: 'cm-lib-tape-stripe' }))
    }
    g.appendChild(tape)
  }

  if (v.state === 'final') {
    const seal = n('g', { class: 'cm-lib-seal', 'aria-hidden': 'true' })
    seal.appendChild(n('circle', { cx: gx(4.3), cy: gy(-6.6), r: 1.1 }))
    seal.appendChild(n('path', { d: `M ${gx(3.85)} ${gy(-6.6)} L ${gx(4.2)} ${gy(-6.25)} L ${gx(4.85)} ${gy(-6.95)}` }))
    g.appendChild(seal)
  }

  outer.appendChild(n('text', { x: gx(0), y: gy(4.6), class: 'cm-lib-title' }, 'Is Love Blind?'))
  const cd = n('text', { x: gx(0), y: gy(7.3), class: 'cm-lib-sub' })
  const [text, deadline] = v.line || ['', null]
  cd.appendChild(n('tspan', {}, text))
  if (deadline) {
    const dyn = n('tspan', { class: 'cm-lib-sub-t' }, fmtLeftShort(new Date(deadline).getTime() - Date.now()))
    dyn.dataset.deadline = deadline
    dyn.dataset.format = 'short'
    cd.appendChild(dyn)
  }
  outer.appendChild(cd)

  if (onClick) {
    outer.style.cursor = 'pointer'
    outer.onclick = (e) => onClick({ x: e.clientX, y: e.clientY })
  }
  return outer
}

/**
 * The whole city, drawn, with one block per district and Home Base at the
 * centre of it.
 *
 * @param wards      state.map.wards
 * @param districts  state.map.districts — every district, so each one owns a
 *                   block that lights when THAT district comes back. Pass an
 *                   empty array and it falls back to lighting `restoredCount`
 *                   blocks per ward.
 * @param onSelect   (ward, {x,y}) => void
 * @param homeFraction  0..1 — how far YOUR OWN Home Base restoration has
 *                      gotten, driving the ring at the centre. Deliberately
 *                      not state.bomb.charge: that's the network-wide pooled
 *                      charge every agent shares, and showing it here read as
 *                      personal progress when it wasn't — an agent with zero
 *                      streams saw a lit ring because other agents had been
 *                      streaming. This ring is solo, same number as the
 *                      "NOW RESTORING" card's own percentage.
 * @param onCandyStar  ({x,y}) => void — optional. Draws the Candy Star tool
 *                     marker (see toolMarker above) when passed, flanking the
 *                     ring's west side.
 * @param onMagicShop  ({x,y}) => void — optional. Same tool-marker treatment,
 *                     flanking the ring's east side: a real world destination
 *                     you GO to (buy Wings, claim a Ticket), not inventory —
 *                     that stays in Agent Pack.
 * @param onVma        ({x,y}) => void — optional. A temporary live-event
 *                     marker, not a permanent tool like the two above — see
 *                     its own placement comment below.
 * @param vmaPulse     whether to pulse the VMA marker gold (Power Hour /
 *                     Double Day) rather than its plain resting purple.
 * @param onGoldenCorner ({x,y}) => void — optional. The one temporary
 *                     birthday-event marker (GOLDEN's room, or a later
 *                     member's Day); opts.birthdayIcon/birthdayLabel name it,
 *                     and opts.birthdayAtTop gives it Candy Star's top-seam
 *                     spot for the day (Candy Star steps to the bottom right).
 * @param goldenProgress 0..1 — gently lights its map marker with the event.
 * @param onParty      ({x,y}) => void — optional. The ARIRANG RE:CELEBRATE
 *                     pre-event venue (see partyVenue above and
 *                     arirang-recelebrate.js), holding the ring's top seam —
 *                     see its own placement comment below.
 * @param partyLive    whether the party has actually opened yet — swaps the
 *                     venue from "being set up" to fully lit.
 * @param partyDeadlineIso  ISO string the venue's countdown label ticks
 *                          down to. Ignored once partyLive is true.
 * @param partyComplete     whether the venue should read as an archive.
 */
export function renderCityMap(wards, districts, onSelect, homeFraction, onCandyStar, onMagicShop, onVma, vmaPulse, onGoldenCorner, goldenProgress = 0, onParty, partyLive = false, partyDeadlineIso = null, partyComplete = false, partyCounting = false, opts = {}) {
  const PAD = 5
  // Headroom above the island for the LOVE IS BLIND? venue while it's on.
  const libHead = opts.lib && !onParty ? 11 : 0
  // …and a little room below for Magic Shop's label, which moves to the
  // bottom seam while the venue is up.
  const libFoot = libHead ? 4 : 0
  const svg = n('svg', {
    class: 'city-map', 'aria-hidden': 'true',
    viewBox: `${-PAD} ${-PAD - libHead} ${CITY_W + PAD * 2} ${CITY_H + PAD * 2 + libHead + libFoot}`,
  })
  const defs = n('defs', {})
  svg.appendChild(defs)

  // Bloom over a copy of the lit roofs rather than a glow per element — 248
  // individually-filtered rects would cost far more for the same picture.
  const blur = n('filter', { id: 'cm-bloom', x: '-30%', y: '-30%', width: '160%', height: '160%' })
  blur.appendChild(n('feGaussianBlur', { stdDeviation: '1.1' }))
  defs.appendChild(blur)

  svg.appendChild(n('rect', {
    x: -PAD, y: -PAD, width: CITY_W + PAD * 2, height: CITY_H + PAD * 2, class: 'cm-sea',
  }))

  // the island itself, one closed coastline around the whole ring
  const coast = []
  for (let i = 0; i < 180; i++) {
    const a = (i / 180) * Math.PI * 2
    coast.push(pt(a, coastR(a) + 1.6))
  }
  svg.appendChild(n('polygon', { points: pointsAttr(coast), class: 'cm-shore' }))
  const land = coast.map((_, i) => {
    const a = (i / 180) * Math.PI * 2
    return pt(a, coastR(a))
  })
  svg.appendChild(n('polygon', { points: pointsAttr(land), class: 'cm-land' }))

  const all = districts || []
  const byId = (id) => wards.find((w) => w.id === id)
  const ring = RING_ORDER.map(byId).filter(Boolean)
  const core = byId(CORE_WARD)

  // Angular width tracks real district count, so Echo Quarter's 86 dominates
  // the map exactly as much as it dominates the city.
  const totalD = ring.reduce((a, w) => a + Math.max(1, w.totalCount || 1), 0) || 1
  const bloom = n('g', { filter: 'url(#cm-bloom)', class: 'cm-bloom' })
  const conduits = n('g', { class: 'cm-conduits' })
  const labels = []

  let a = -Math.PI / 2
  for (const w of ring) {
    const span = (Math.max(1, w.totalCount || 1) / totalD) * Math.PI * 2
    const a0 = a, a1 = a + span
    a = a1
    const locked = w.status === 'locked'
    const mid = (a0 + a1) / 2

    const mine = all.filter((d) => d.wardId === w.id)
      .sort((x, y) => String(x.id).localeCompare(String(y.id)))
    const count = Math.max(mine.length, w.totalCount || 0, 1)

    const pts = wedgePts(a0, a1)
    const clipId = `cm-clip-${w.id}`
    const clip = n('clipPath', { id: clipId })
    clip.appendChild(n('polygon', { points: pointsAttr(pts) }))
    defs.appendChild(clip)

    const g = n('g', { class: `cm-ward ${w.status}` })
    g.appendChild(n('polygon', { points: pointsAttr(pts), class: 'cm-zone' }))

    const fallbackLit = mine.length ? -1
      : (locked ? 0 : Math.round(count * (w.totalCount > 0 ? w.restoredCount / w.totalCount : 0)))

    const { blocks, rings, per } = polarBlocks(a0, a1, count, hashStr(w.id))

    const streets = n('g', { 'clip-path': `url(#${clipId})` })
    streetsFor(streets, a0, a1, rings, per)
    g.appendChild(streets)

    const gb = n('g', { 'clip-path': `url(#${clipId})` })
    const gl = n('g', { 'clip-path': `url(#${clipId})` })
    blocks.forEach((b, bi) => {
      const cls = locked ? ''
        : mine.length ? blockClass(mine[bi])
        : (bi < fallbackLit ? ' lit' : '')
      const base = {
        x: (b.x - b.w / 2).toFixed(2), width: b.w.toFixed(2), height: b.h.toFixed(2), rx: 0.22,
        transform: `rotate(${b.rot.toFixed(1)} ${b.x.toFixed(2)} ${b.y.toFixed(2)})`,
      }
      gb.appendChild(n('rect', { ...base, y: (b.y - b.h / 2).toFixed(2), class: 'cm-body' + cls }))
      gb.appendChild(n('rect', { ...base, y: (b.y - b.h / 2 - b.lift).toFixed(2), class: 'cm-block' + cls }))
      if (cls) {
        gl.appendChild(n('rect', { ...base, y: (b.y - b.h / 2 - b.lift).toFixed(2), class: 'cm-block' + cls }))
      }
    })
    g.appendChild(gb)
    if (gl.childNodes.length) bloom.appendChild(gl)

    // Landmark inner, label outer. Both sat at mid-radius before, which put
    // the ferris wheel directly underneath the word "Happy" — the landmarks
    // were being drawn correctly the whole time and simply couldn't be seen.
    const lm = LANDMARKS[w.id]
    if (lm) {
      const lg = n('g', { class: 'cm-lm' })
      const [lx, ly] = pt(mid, RING_IN + (RING_OUT - RING_IN) * 0.36)
      lm(lg, lx, ly)
      g.appendChild(lg)
    }

    g.appendChild(n('polygon', { points: pointsAttr(pts), class: 'cm-edge' }))

    if (!locked) {
      g.style.cursor = 'pointer'
      g.onclick = (e) => onSelect(w, { x: e.clientX, y: e.clientY })
    }
    svg.appendChild(g)

    // The conduit back to the core: this ward's line to the ARMY Bomb, lit
    // only as far as the ward has actually come back.
    const [ix, iy] = pt(mid, CORE_R)
    const [ox, oy] = pt(mid, RING_IN)
    conduits.appendChild(n('line', {
      x1: ix.toFixed(2), y1: iy.toFixed(2), x2: ox.toFixed(2), y2: oy.toFixed(2),
      class: `cm-conduit ${w.status}`,
    }))

    labels.push({ w, at: pt(mid, RING_IN + (RING_OUT - RING_IN) * 0.84) })
  }

  svg.appendChild(conduits)
  svg.appendChild(bloom)

  /* ── the core: Home Base, with the ARMY Bomb inside it ─────────────── */
  const progress = Math.max(0, Math.min(1, homeFraction || 0))
  // Every other ward is sealed at the start, so the core is the only thing
  // on the map actually worth tapping — is-open drives a slow pulse and a
  // "START HERE" tag so that's obvious without reading the hint line above
  // the map. Once Home Base itself is restored, it quiets down like any
  // other lit ward.
  const stillOpen = !!core && core.status !== 'restored'
  const coreG = n('g', { class: `cm-core ${core?.status || 'active'}${stillOpen ? ' is-open' : ''}` })
  coreG.appendChild(n('circle', { cx: CX, cy: CY, r: CORE_R + 2.2, class: 'cm-core-halo' }))
  coreG.appendChild(n('circle', { cx: CX, cy: CY, r: CORE_R, class: 'cm-core-land' }))
  coreG.appendChild(n('circle', { cx: CX, cy: CY, r: CORE_R, class: 'cm-core-edge' }))
  // progress ring — YOUR OWN Home Base restoration, not the shared network
  // charge (see homeFraction's doc comment above).
  const CIRC = 2 * Math.PI * (CORE_R - 2.2)
  coreG.appendChild(n('circle', {
    cx: CX, cy: CY, r: CORE_R - 2.2, class: 'cm-core-ring-bg',
  }))
  coreG.appendChild(n('circle', {
    cx: CX, cy: CY, r: CORE_R - 2.2, class: 'cm-core-ring',
    transform: `rotate(-90 ${CX} ${CY})`,
    'stroke-dasharray': `${(CIRC * progress).toFixed(2)} ${CIRC.toFixed(2)}`,
  }))
  coreG.appendChild(n('circle', { cx: CX, cy: CY, r: 3.4, class: 'cm-core-bomb' }))
  coreG.appendChild(n('text', { x: CX, y: CY + 7.4, class: 'cm-core-name' }, 'HOME BASE'))
  if (stillOpen) {
    coreG.appendChild(n('text', { x: CX, y: CY + 10.4, class: 'cm-core-tag' }, 'START HERE'))
  }
  if (core) {
    coreG.style.cursor = 'pointer'
    coreG.onclick = (e) => onSelect(core, { x: e.clientX, y: e.clientY })
  }
  svg.appendChild(coreG)

  // labels on top of everything
  for (const { w, at } of labels) {
    const g = n('g', { class: `cm-label ${w.status}` })
    g.appendChild(n('text', { x: at[0].toFixed(2), y: at[1].toFixed(2), class: 'cm-name' }, mapLabel(wardDisplayName(w))))
    g.appendChild(n('text', { x: at[0].toFixed(2), y: (at[1] + 3.4).toFixed(2), class: 'cm-count' },
      w.status === 'locked' ? 'sealed' : `${w.restoredCount}/${w.totalCount}`))
    svg.appendChild(g)
  }

  // The seam where the ward ring closes (Old Grid back to Mono) is the one
  // angle guaranteed not to cut across the middle of a wedge's label — same
  // reasoning wardless placement gets elsewhere in this file. ARIRANG
  // RE:CELEBRATE's venue takes that seam now, alone and dead-centre (see
  // partyVenue's own comment for why it isn't a toolMarker): a temporary
  // event reads better holding the map's one clean top slot than tucked off
  // to a side, and Candy Star/Magic Shop don't need that seam to read as a
  // pair — flanking the ring left/right does that just as well.
  // LOVE IS BLIND? holds the top seam while it's on (never together with a
  // RE:CELEBRATE venue, which would win the seam).
  const libTop = !!opts.lib && !onParty
  if (libTop) svg.appendChild(libVenue(-Math.PI / 2, opts.lib.onOpen, opts.lib))
  if (onParty) {
    svg.appendChild(partyVenue(-Math.PI / 2, onParty, partyLive, partyDeadlineIso, partyComplete, partyCounting))
  }

  // Candy Star and Magic Shop — two real "go here" world locations, clearly
  // a pair. Their home is the top seam, side by side (the pre-RE:CELEBRATE
  // layout); while an event venue holds that seam they flank the ring at
  // its two horizontal extremes instead, each with a full side of the
  // island to itself. Suggestions used to sit in the old top cluster too;
  // it moved to the City ••• menu (screen-world.js's commandTools) since it
  // was never a place, just a feedback form — see suggestions.js.
  // toolMarker's label grows away from whichever edge it's nearest (see its
  // own comment) specifically so the flanking spots don't clip the viewBox.
  // While the LOVE IS BLIND? venue holds the top they move to the two
  // seams nothing else uses right now: Candy Star to the north-east
  // diagonal, Magic Shop to the bottom (VMA / Golden Corner's side — if one
  // of those is on, Magic Shop takes the free spot beside it). The flanks
  // RE:CELEBRATE used now hold Helping Zone and MAMA.
  // The venue owns the top seam, so a birthday marker can't take it then.
  if (libTop && opts.birthdayAtTop) opts = { ...opts, birthdayAtTop: false }
  const candyAngle = onParty ? Math.PI : opts.birthdayAtTop ? Math.PI / 2 - 0.20 : -Math.PI / 2 - 0.20
  const shopAngle = onParty ? 0 : -Math.PI / 2 + 0.20
  const bottomBusy = !!onVma || !!onGoldenCorner
  const candyAt = libTop ? -Math.PI / 4 : candyAngle
  const shopAt = libTop ? (bottomBusy ? Math.PI / 2 + 0.40 : Math.PI / 2) : shopAngle
  if (onCandyStar) svg.appendChild(toolMarker(candyAt, '🍬', 'Candy Star', onCandyStar))
  if (onMagicShop) svg.appendChild(toolMarker(shopAt, '🏪', 'Magic Shop', onMagicShop))

  // The bottom seam, symmetric with the top one RE:CELEBRATE now holds — a
  // temporary event marker sharing a side with a permanent utility would
  // read as equally routine, so VMA/Golden Corner get this side entirely.
  if (onVma) svg.appendChild(toolMarker(opts.birthdayAtTop ? Math.PI / 2 + 0.20 : Math.PI / 2 - (onGoldenCorner ? 0.20 : 0), '⚡', 'VMA', onVma, vmaPulse ? 'is-vma-pulse' : ''))
  // MAMA adapts around the established City placements instead of moving
  // them. The east seam is otherwise unused during this event and the
  // standard two-line tool label was designed to stay inside the viewBox at
  // a horizontal extreme. If a party temporarily owns that seam through
  // Magic Shop, MAMA falls back to the bottom seam for that mutually
  // exclusive legacy state.
  if (opts.voting) svg.appendChild(votingMarker(onParty ? Math.PI / 2 : 0, opts.voting))
  if (onGoldenCorner) {
    const marker = toolMarker(opts.birthdayAtTop ? -Math.PI / 2 - 0.20 : Math.PI / 2 + (onVma ? 0.20 : 0), opts.birthdayIcon || '🐰', opts.birthdayLabel || 'Golden Corner', onGoldenCorner,
      goldenProgress >= 1 ? 'is-golden-complete' : goldenProgress > 0 ? 'is-golden-live' : 'is-golden-dark',
      opts.birthdayAtTop ? 2 : 0)
    marker.style.setProperty('--golden-progress', String(Math.max(0, Math.min(1, goldenProgress))))
    svg.appendChild(marker)
  }

  // The Helping Zone — a permanent place on the west seam, the one side the
  // top (Candy Star + Magic Shop) and bottom (VMA + Golden Corner) pairs
  // leave free. It's a place rather than a menu item because that's what it
  // has to be: somewhere an agent who joined someone's Backup Pass can walk
  // back to and see how the job is going. Two words so toolMarker splits the
  // label, which is what keeps it off the ward name at this angle.
  //
  // The marker carries its own state, so the map answers "is anything
  // happening" without being opened: lit while you're out on a job, pulsing
  // while someone is waiting for a helper, dark when the city is quiet.
  // opts.guideFresh adds the Bulletin's pulsing red dot for HT Guides: a
  // new agent on Home Base asked for help since they last opened the Zone.
  if (opts.onBackup) {
    const marker = toolMarker(Math.PI, '🤝', 'Helping Zone', opts.onBackup,
      opts.backupState === 'helping' ? 'is-backup-helping'
        : opts.backupState === 'wanted' ? 'is-backup-wanted' : 'is-backup-quiet')
    if (opts.guideFresh) {
      const [mx, my] = pt(Math.PI, 49)
      marker.appendChild(n('circle', { cx: (mx + 3.2).toFixed(2), cy: (my - 3.2).toFixed(2), r: 1.25, class: 'cm-tool-fresh' }))
    }
    svg.appendChild(marker)
  }

  // Run ARMY — the City's games corner, on the south-west diagonal: the one
  // seam left between the bottom pair (VMA / Golden Corner) and the Helping
  // Zone, 45° from each. Always open; what's inside it decides its own
  // access (run-army.js). Two words, so toolMarker splits the label the way
  // it does for Helping Zone at this kind of angle.
  // opts.runArmyNew adds a small dot until the agent has opened it once.
  if (opts.onRunArmy) {
    const angle = (Math.PI * 3) / 4
    const marker = toolMarker(angle, '🎮', 'Run ARMY', opts.onRunArmy, `is-run-army${opts.runArmyNew ? ' is-new' : ''}`)
    if (opts.runArmyNew) {
      const [mx, my] = pt(angle, 49)
      marker.appendChild(n('circle', { cx: (mx + 3.2).toFixed(2), cy: (my - 3.2).toFixed(2), r: 1.25, class: 'cm-tool-new' }))
    }
    svg.appendChild(marker)
  }

  // DJ Booth — playlist makers only (maker-shortcut.js decides who): the
  // way into the Playlist Maker page, on the south-east diagonal, the mirror
  // of Run ARMY's seam and free of every other marker.
  if (opts.onDjBooth) svg.appendChild(toolMarker(Math.PI / 4, '🎧', 'DJ Booth', opts.onDjBooth, 'is-dj-booth'))

  // ARMY Connect — the CHOEAEDOL friend list (screen-gda.js), on the
  // north-west diagonal: the last free seam, mirror of DJ Booth across the
  // map and clear of Candy Star / Magic Shop above it. Always on (GDA isn't
  // tied to any one event). Two words, so the label splits like Run ARMY's.
  if (opts.onGda) svg.appendChild(toolMarker(-(Math.PI * 3) / 4, '💌', 'ARMY Connect', opts.onGda, 'is-gda'))

  // City Bulletin — the east seam, the one permanent spot still free. An
  // event that borrows that seam (MAMA's voting marker, or Magic Shop during
  // a party) pushes it to the north-east diagonal, then the south-east one.
  // opts.bulletinNew adds the red dot (someone asked to join or replied).
  if (opts.onBulletin) {
    const taken = [onMagicShop ? shopAt : null, onCandyStar ? candyAt : null,
      opts.voting ? (onParty ? Math.PI / 2 : 0) : null, opts.onDjBooth ? Math.PI / 4 : null].filter((a) => a !== null)
    const free = (a) => !taken.some((t) => Math.abs(t - a) < 0.3)
    const angle = [0, -Math.PI / 4, Math.PI / 4].find(free) ?? 0
    const marker = toolMarker(angle, '📌', 'City Bulletin', opts.onBulletin, `is-bulletin${opts.bulletinNew ? ' is-new' : ''}`)
    if (opts.bulletinNew) {
      const [mx, my] = pt(angle, 49)
      marker.appendChild(n('circle', { cx: (mx + 3.2).toFixed(2), cy: (my - 3.2).toFixed(2), r: 1.25, class: 'cm-tool-new' }))
    }
    // opts.bulletinFresh: a pulsing red dot for other agents' new posts (the
    // still red one, for activity on the agent's own post, wins the corner).
    else if (opts.bulletinFresh) {
      const [mx, my] = pt(angle, 49)
      marker.appendChild(n('circle', { cx: (mx + 3.2).toFixed(2), cy: (my - 3.2).toFixed(2), r: 1.25, class: 'cm-tool-fresh' }))
    }
    svg.appendChild(marker)
  }

  return svg
}
