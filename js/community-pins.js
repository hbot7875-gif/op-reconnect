// Community Tag pins: small enamel pins in the Creator pins' style
// (creator-pins.js): soft gradient fill, thin rim, one highlight, a sparkle
// from 4★, champagne gold at 5★. No glow, no neon, no plain discs.
//   c  ARMY Connector: two linked hearts (blush coral → coral → rose copper
//      → opal pearl → champagne gold)
//   g  HT Guide: a little fairy with delicate wings (seafoam → teal → deep
//      lagoon → aqua pearl → champagne gold). Drawn now so the tag system
//      knows it; earned from Phase 2.
//   a  HT Ambassador: a Whalien 52 whale with a tiny star (lilac → orchid
//      → royal amethyst → iridescent pearl → champagne gold)
// Rankings shows at most two pins per row (community-tags-rules.js).
import { creatorPinSvg, ensurePinDefs } from './creator-pins.js'

const GOLD = { name: 'Champagne gold', stops: ['#fff0c4', '#e8bd62', '#f6d996', '#c7953a'], rim: '#94702c', ink: '#644a1c', shine: 0.78 }
const TIERS = {
  c1: { name: 'Blush coral', stops: ['#ffd9cf', '#f5b4a3', '#e3998a'], rim: '#b9786a', shine: 0.4 },
  c2: { name: 'Coral', stops: ['#ffb59b', '#f08a6c', '#d86c50'], rim: '#a8503a', shine: 0.38 },
  c3: { name: 'Rose copper', stops: ['#f4b79a', '#c97a5e', '#a65a44'], rim: '#7d3e2c', shine: 0.42 },
  c4: { name: 'Opal pearl', stops: ['#ffffff', '#f6dbe4', '#dde4f7', '#e7cfe0'], rim: '#a593ad', shine: 0.62 },
  c5: GOLD,
  g1: { name: 'Seafoam', stops: ['#dcf5f0', '#b2e2da', '#8fcac1'], rim: '#5f9b93', dress: '#7fbcb3', shine: 0.5 },
  g2: { name: 'Teal', stops: ['#aee6e1', '#5dbcb8', '#3a9a98'], rim: '#26706f', dress: '#2f8f8d', shine: 0.45 },
  g3: { name: 'Deep lagoon', stops: ['#8ccbd5', '#3f8ea2', '#266a80'], rim: '#174a5c', dress: '#1f5d72', shine: 0.45 },
  g4: { name: 'Aqua pearl', stops: ['#ffffff', '#dff4f2', '#eefbf9', '#c5e6e3'], rim: '#82aeb0', dress: '#9ccbc8', shine: 0.62 },
  g5: { ...GOLD, dress: '#d4a24a' },
  a1: { name: 'Lilac', stops: ['#f3ecff', '#d7c4f7', '#b79ee8'], rim: '#7d65ae', shine: 0.55 },
  a2: { name: 'Orchid', stops: ['#fbd6f3', '#e09ad8', '#b965b6'], rim: '#7e3f80', shine: 0.5 },
  a3: { name: 'Royal amethyst', stops: ['#d6c2ff', '#9a6cf2', '#5b36c0'], rim: '#3e2394', ink: '#241169', shine: 0.55 },
  a4: { name: 'Iridescent pearl', stops: ['#ffffff', '#e6d8ff', '#cfeef4', '#ffd6ea'], rim: '#8a7fb4', shine: 0.7 },
  a5: { ...GOLD, star: '#fffaf0' },
}
export const COMMUNITY_PIN_TIERS = TIERS

function gradient(id, stops) {
  const at = stops.length === 3 ? [0, 55, 100] : [0, 38, 62, 100]
  return `<linearGradient id="${id}" x1="0" y1="0" x2="0.9" y2="1">${stops.map((c, i) => `<stop offset="${at[i]}%" stop-color="${c}"/>`).join('')}</linearGradient>`
}

let ready = false
function ensureDefs(doc = typeof document !== 'undefined' ? document : null) {
  if (ready || !doc?.body) return
  ensurePinDefs(doc)
  if (!doc.getElementById('cmpin-defs')) {
    const holder = doc.createElement('div')
    holder.innerHTML = `<svg id="cmpin-defs" width="0" height="0" style="position:absolute;width:0;height:0;overflow:hidden" aria-hidden="true" focusable="false"><defs>${Object.entries(TIERS).map(([k, t]) => gradient(`cmpin-${k}`, t.stops)).join('')}</defs></svg>`
    doc.body.appendChild(holder.firstElementChild)
  }
  ready = true
}

const spark = (n, t, x, y) => (n >= 4 ? `<circle cx="${x}" cy="${y}" r=".8" fill="#fff" fill-opacity="${Math.min(0.92, t.shine + 0.12)}"/>` : '')
const rimW = (n) => (n >= 3 ? 1.25 : 1.05)

function heartsSvg(k, n, t) {
  const g = `url(#cmpin-${k})`
  const back = 'M8.6 19.6C4.2 16.4 2 13.6 2 10.6 2 8 4 6 6.4 6c1.2 0 2.3.5 3 1.4'
  return `<path d="${back}" fill="none" stroke="${t.rim}" stroke-width="4.2" stroke-linecap="round"/>
    <path d="${back}" fill="none" stroke="${g}" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M15.4 21c-4.6-3.3-7-6.2-7-9.4 0-2.6 2-4.6 4.4-4.6 1.1 0 2 .4 2.6 1.1.6-.7 1.5-1.1 2.6-1.1 2.4 0 4.4 2 4.4 4.6 0 3.2-2.4 6.1-7 9.4z" fill="${g}" stroke="${t.rim}" stroke-width="${rimW(n)}" stroke-linejoin="round"/>
    <path d="M11 9.6c.4-.8 1.1-1.2 1.9-1.3" fill="none" stroke="#fff" stroke-opacity="${t.shine}" stroke-width="1.3" stroke-linecap="round"/>
    ${spark(n, t, 18.6, 11)}`
}

// A small fairy, front view: two pointed upper wings and two rounded lower
// wings behind the shoulders, a bell dress, a big round head with a hair
// cap and bun, and a tiny wand with a star in her right hand. Head, dress
// and wand star are the shapes that still read at 16px.
function fairySvg(k, n, t) {
  const g = `url(#cmpin-${k})`
  const w = `fill="${g}" stroke="${t.rim}" stroke-width="${rimW(n) - 0.2}" stroke-linejoin="round"`
  return `<path d="M9.4 11.4C6.4 10.8 2.6 8.6 2.1 5.6c-.15-.9.5-1.4 1.3-1.1 2.9 1 5.5 3.6 6.8 6.5z" ${w}/>
    <path d="M11.6 11.4c3-.6 6.8-2.8 7.3-5.8.15-.9-.5-1.4-1.3-1.1-2.9 1-5.5 3.6-6.8 6.5z" ${w}/>
    <path d="M9.5 12.6c-2.6.5-5.3 2.3-5 4.4.1.7.8 1 1.4.7 1.8-.9 3.2-2.7 3.9-4.6z" ${w}/>
    <path d="M11.5 12.6c2.6.5 5.3 2.3 5 4.4-.1.7-.8 1-1.4.7-1.8-.9-3.2-2.7-3.9-4.6z" ${w}/>
    <path d="M4.2 6.2c.9.3 1.9 1 2.7 1.8M16.8 6.2c-.9.3-1.9 1-2.7 1.8" fill="none" stroke="#fff" stroke-opacity="${t.shine}" stroke-width=".9" stroke-linecap="round"/>
    <path d="M10.5 10c1.1 0 1.6.7 1.8 1.7l1.8 7.3c.2.9-.4 1.6-1.3 1.6H8.2c-.9 0-1.5-.7-1.3-1.6l1.8-7.3c.2-1 .7-1.7 1.8-1.7z" fill="${t.dress}" stroke="${t.rim}" stroke-width="1"/>
    <path d="M12.3 11.6l3.1 1.5" stroke="${t.rim}" stroke-width="2.1" stroke-linecap="round"/>
    <path d="M12.3 11.6l3.1 1.5" stroke="#fbe4d4" stroke-width="1" stroke-linecap="round"/>
    <path d="M15.4 13.1l3.6-3.4" stroke="${t.rim}" stroke-width="1.1" stroke-linecap="round"/>
    <path d="M20.2 6.3l.62 1.27 1.4.2-1.01.99.24 1.39-1.25-.66-1.25.66.24-1.39-1.01-.99 1.4-.2z" fill="#fff6d2" stroke="${t.rim}" stroke-width=".75" stroke-linejoin="round"/>
    <circle cx="10.5" cy="6.4" r="3.45" fill="#fbe4d4" stroke="${t.rim}" stroke-width="1"/>
    <path d="M7.1 6.3c0-2.2 1.5-3.4 3.4-3.4s3.4 1.2 3.4 3.4c-.9-1.1-2-1.6-3.4-1.6s-2.5.5-3.4 1.6z" fill="${t.rim}"/>
    <circle cx="10.5" cy="2.3" r="1.15" fill="${t.rim}"/>
`
}

// HT Ambassador: a whale (after Whalien 52, a voice calling out to be
// heard). One smooth body sweeping up into a raised tail, a pale belly
// curve, a small eye, and a tiny four-point star above the head. Enamel like
// the other pins: tier gradient, thin rim, one highlight on the back.
const WHALE = 'M1.9 14.7C2.3 12.3 4.7 11 7.5 11.1c2.8.1 5 1.3 7.2.5 1.6-.6 2.6-2.1 3.1-4.1l-1.8-3.8c1.6.2 2.7 1.1 3.2 2.4.6-1.4 1.8-2.2 3.2-2.2l-2.5 4.1c-.2 4-2.4 7.6-6.6 8.8-3.2.9-7.2.8-9.6-.2-1.2-.5-1.9-1.3-1.8-1.9z'
function whaleSvg(k, n, t) {
  const g = `url(#cmpin-${k})`
  return `<path d="M8.7 16.7c.3 1.5 1.3 2.6 2.8 3.1-.25-1.15-.1-2.1.35-3z" fill="${g}" stroke="${t.rim}" stroke-width="${rimW(n) - 0.25}" stroke-linejoin="round"/>
    <path d="${WHALE}" fill="${g}" stroke="${t.rim}" stroke-width="${rimW(n)}" stroke-linejoin="round"/>
    <path d="M3.1 15.8c2.6 1.1 6.6 1.2 9.8.2 2.6-.8 4.6-2.6 5.8-5-.9 3.2-3 5.4-6 6.2-3 .8-6.6.7-8.8-.2-.4-.3-.7-.7-.8-1.2z" fill="#fff" fill-opacity="${Math.min(0.5, t.shine * 0.65)}"/>
    <path d="M5.3 12.3c1.8-.6 3.9-.5 5.8.2" fill="none" stroke="#fff" stroke-opacity="${t.shine}" stroke-width="1" stroke-linecap="round"/>
    <circle cx="5.1" cy="13.6" r=".8" fill="${t.ink || t.rim}"/>
    <path d="M6.2 3.6l.5 1.45 1.45.5-1.45.5-.5 1.45-.5-1.45-1.45-.5 1.45-.5z" fill="${t.star || '#fff4cf'}" stroke="${t.rim}" stroke-width=".5" stroke-linejoin="round"/>`
}

const LABEL = { c: 'ARMY Connector', g: 'HT Guide', a: 'HT Ambassador' }

/** One pin: code 'b' | 'p' | 'c' | 'g' | 'a', stars 1–5. */
export function tagPinSvg(code, stars, cls = '') {
  if (code === 'b' || code === 'p') return creatorPinSvg(code, stars)
  const n = Math.max(1, Math.min(5, Math.floor(Number(stars) || 0)))
  const k = `${code}${n}`
  const t = TIERS[k]
  if (!t) return ''
  ensureDefs()
  const label = `${LABEL[code]}, ${n} star${n === 1 ? '' : 's'}`
  return `<svg class="cr-pin cm-pin cm-pin-${k}${cls ? ` ${cls}` : ''}" viewBox="0 0 24 24" role="img" aria-label="${label}"><title>${label}</title>${code === 'c' ? heartsSvg(k, n, t) : code === 'a' ? whaleSvg(k, n, t) : fairySvg(k, n, t)}</svg>`
}

/** The pins for a Rankings row: [[code, stars], …] from the board, or ''. */
export function tagPinsHtml(pins) {
  if (!Array.isArray(pins) || !pins.length) return ''
  const html = pins.slice(0, 2).map(([c, s]) => tagPinSvg(c, s)).join('')
  return html ? `<span class="cr-pins">${html}</span>` : ''
}
