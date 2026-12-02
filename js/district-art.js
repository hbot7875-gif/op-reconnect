// A district's own scene as a still picture, for invite cards and the public
// invite page. Same renderer and light as the Quest postcard
// (quest-postcard.js), so a district looks the same everywhere it is shared.
import { buildModel, renderScene } from './scene.js'

// Brighter than the postcard (0.72): a small banner has to read at a glance.
const LIGHT = 0.95
const cache = new Map()

/** A canvas showing the district at w×h CSS pixels (drawn at device pixel
 *  ratio, capped at 2). Falls back to the page background on any error. */
export function districtArtCanvas({ id, name = '', wardId = '' }, w, h) {
  const dpr = Math.min(2, globalThis.devicePixelRatio || 1)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(w * dpr)
  canvas.height = Math.round(h * dpr)
  canvas.className = 'qi-art'
  canvas.setAttribute('aria-hidden', 'true')
  const key = `${id}:${canvas.width}x${canvas.height}`
  const ctx = canvas.getContext('2d')
  try {
    const cached = cache.get(key)
    if (cached) { ctx.drawImage(cached, 0, 0); return canvas }
    renderScene(ctx, buildModel(id, canvas.width, canvas.height, name, { wardId }), LIGHT, 4800, true, 0, [])
    if (cache.size > 24) cache.clear()
    const copy = document.createElement('canvas')
    copy.width = canvas.width; copy.height = canvas.height
    copy.getContext('2d').drawImage(canvas, 0, 0)
    cache.set(key, copy)
  } catch {
    ctx.fillStyle = '#13111e'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
  }
  return canvas
}
