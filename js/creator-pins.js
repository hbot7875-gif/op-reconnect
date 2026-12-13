// Creator pins: small enamel-pin icons for Badge Maker (palette) and
// Playlist Maker (headphones), one finish per star level, shown beside a
// codename on Rankings. Each tier gets its own colour, and higher tiers a
// richer finish: soft matte at 1★, pearl at 4★, champagne gold at 5★. No
// glow, shadows or animation; depth comes from a same-hue rim, a soft
// gradient and a small enamel highlight.
//
// The gradients live once in a hidden <svg> (injected on first use), so a
// full board of pins adds no per-row definitions.

const TIERS = {
  // Badge Maker
  b1: { name: 'Dusty lavender', stops: ['#d6c8e2', '#b6a3cb', '#9a86b2'], rim: '#7c6a93', ink: '#5d4d70', shine: 0.28 },
  b2: { name: 'Soft rose', stops: ['#ecb3c6', '#d98aa4', '#c06c8a'], rim: '#93506a', ink: '#68364a', shine: 0.34 },
  b3: { name: 'Warm peach', stops: ['#f8d2bb', '#eaa98a', '#d48c6c'], rim: '#ad6d52', ink: '#7a4836', shine: 0.42, spark: true },
  b4: { name: 'Rose pearl', stops: ['#fffafa', '#f5dde6', '#fcefe7', '#e8c9d6'], rim: '#bf9cab', ink: '#7c5868', shine: 0.62, spark: true },
  b5: { name: 'Champagne gold', stops: ['#fff0c4', '#e8bd62', '#f6d996', '#c7953a'], rim: '#94702c', ink: '#644a1c', shine: 0.78, spark: true },
  // Playlist Maker
  p1: { name: 'Muted sage', stops: ['#cbd8c3', '#a9bb9e', '#8fa384'], rim: '#6e8265', ink: '#4f5f48', shine: 0.28 },
  p2: { name: 'Soft olive', stops: ['#dcdbab', '#bebd86', '#a3a26b'], rim: '#7f7e4e', ink: '#5b5a35', shine: 0.34 },
  p3: { name: 'Warm amber', stops: ['#f5c487', '#e29a48', '#c97e2f'], rim: '#9a5f22', ink: '#6d4116', shine: 0.42, spark: true },
  p4: { name: 'Cream pearl', stops: ['#ffffff', '#f2eee6', '#fbf9f3', '#dcd5c8'], rim: '#a39b8c', ink: '#6f675a', shine: 0.62, spark: true },
  p5: { name: 'Champagne gold', stops: ['#fff0c4', '#e8bd62', '#f6d996', '#c7953a'], rim: '#94702c', ink: '#644a1c', shine: 0.78, spark: true },
}

export const PIN_TIERS = TIERS

function gradient(id, stops) {
  const at = stops.length === 3 ? [0, 55, 100] : [0, 38, 62, 100]
  return `<linearGradient id="${id}" x1="0" y1="0" x2="0.9" y2="1">${stops.map((c, i) => `<stop offset="${at[i]}%" stop-color="${c}"/>`).join('')}</linearGradient>`
}

let defsReady = false
/** One hidden <svg> with every tier's gradient (not display:none, which
 *  would stop the gradients drawing). */
export function ensurePinDefs(doc = typeof document !== 'undefined' ? document : null) {
  if (defsReady || !doc?.body) return
  if (doc.getElementById('crpin-defs')) { defsReady = true; return }
  const holder = doc.createElement('div')
  holder.innerHTML = `<svg id="crpin-defs" width="0" height="0" style="position:absolute;width:0;height:0;overflow:hidden" aria-hidden="true" focusable="false"><defs>${Object.entries(TIERS).map(([k, t]) => gradient(`crpin-${k}`, t.stops)).join('')}</defs></svg>`
  doc.body.appendChild(holder.firstElementChild)
  defsReady = true
}

const PALETTE = 'M12 2.2C6.6 2.2 2.2 6.4 2.2 11.8c0 5.5 4.5 10 9.9 10 1.1 0 1.9-.85 1.9-1.9 0-.5-.2-.95-.5-1.3-.32-.34-.5-.75-.5-1.25 0-1.05.85-1.9 1.9-1.9h2.2c3.2 0 5.7-2.6 5.7-5.8C22.8 6.3 18 2.2 12 2.2z'

function paletteSvg(k, t) {
  return `<path d="${PALETTE}" fill="url(#crpin-${k})" stroke="${t.rim}" stroke-width="1.1" stroke-linejoin="round"/>
    <path d="M5.2 8.6c.9-2.3 3-3.9 5.6-4.3" fill="none" stroke="#fff" stroke-opacity="${t.shine}" stroke-width="1.5" stroke-linecap="round"/>
    <g fill="${t.ink}"><circle cx="7.4" cy="11.6" r="1.55"/><circle cx="9.6" cy="7.6" r="1.55"/><circle cx="14.2" cy="6.9" r="1.55"/><circle cx="17.4" cy="10.2" r="1.45"/></g>
    ${t.spark ? `<circle cx="7.2" cy="15.8" r=".85" fill="#fff" fill-opacity="${Math.min(0.9, t.shine + 0.1)}"/>` : ''}`
}

function headphonesSvg(k, t) {
  return `<path d="M4.4 14.2V12a7.6 7.6 0 0 1 15.2 0v2.2" fill="none" stroke="${t.rim}" stroke-width="4.1" stroke-linecap="round"/>
    <path d="M4.4 14.2V12a7.6 7.6 0 0 1 15.2 0v2.2" fill="none" stroke="url(#crpin-${k})" stroke-width="2.3" stroke-linecap="round"/>
    <rect x="2.4" y="12.6" width="5.6" height="8.6" rx="2.6" fill="url(#crpin-${k})" stroke="${t.rim}" stroke-width="1.1"/>
    <rect x="16" y="12.6" width="5.6" height="8.6" rx="2.6" fill="url(#crpin-${k})" stroke="${t.rim}" stroke-width="1.1"/>
    <path d="M7.6 6.9a6.4 6.4 0 0 1 4.4-1.7" fill="none" stroke="#fff" stroke-opacity="${t.shine}" stroke-width="1.1" stroke-linecap="round"/>
    <path d="M4.1 14.6v3.4M17.7 14.6v3.4" stroke="#fff" stroke-opacity="${t.shine}" stroke-width="1.1" stroke-linecap="round"/>
    ${t.spark ? `<circle cx="18.6" cy="19.4" r=".7" fill="#fff" fill-opacity="${Math.min(0.9, t.shine + 0.1)}"/>` : ''}`
}

const LABEL = { b: 'Badge Maker', p: 'Playlist Maker' }

/** One pin. kind 'b' | 'p', stars 1–5. */
export function creatorPinSvg(kind, stars) {
  const n = Math.max(1, Math.min(5, Math.floor(Number(stars) || 0)))
  const k = `${kind}${n}`
  const t = TIERS[k]
  if (!t) return ''
  ensurePinDefs()
  const label = `${LABEL[kind]}, ${n} star${n === 1 ? '' : 's'}`
  return `<svg class="cr-pin cr-pin-${k}" viewBox="0 0 24 24" role="img" aria-label="${label}"><title>${label}</title>${kind === 'b' ? paletteSvg(k, t) : headphonesSvg(k, t)}</svg>`
}

/** The pins for a Rankings row ({ b?, p? } from the board), or ''. */
export function creatorPinsHtml(creator) {
  if (!creator) return ''
  const pins = ['b', 'p'].filter((k) => Number(creator[k]) > 0).map((k) => creatorPinSvg(k, creator[k]))
  return pins.length ? `<span class="cr-pins">${pins.join('')}</span>` : ''
}
