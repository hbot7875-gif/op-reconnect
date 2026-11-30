// Shared drawing pieces for ReConnect's share cards (the Quest postcard and
// the City Under Attack card). One type scale, one bar, one seat row, one
// chip and one call-to-action, so every card reads as the same product.
//
// Fonts are the game's own: Orbitron for names, Roboto for sentences, Share
// Tech Mono for numbers and labels. They're loaded by quest-share.js's
// loadQuestFonts() (QUEST_FONTS) before any card is drawn.

import { QUEST_FONTS } from '../supabase/functions/op-reconnect/lib/quest-share-layout.js'

let fontsReady = null
/** The card fonts (Roboto, Orbitron, Share Tech Mono), loaded once. */
export function loadCardFonts() {
  if (!fontsReady) fontsReady = Promise.all(QUEST_FONTS.map(async (f) => {
    const face = new FontFace(f.name, `url(${f.url})`, { weight: String(f.weight) })
    await face.load(); document.fonts.add(face)
  })).catch((e) => { fontsReady = null; throw e })
  return fontsReady
}

export const INK = '#f6f3fb'
export const INK_2 = '#e6dcfb'
export const MUTED = '#c8bde0'
export const QUIET = '#a39bb8'
export const VIOLET = '#bba2ff'
export const RED = '#ff4d67'
export const RED_SOFT = '#ff8f9f'
export const BG = '#0d0b16'

export const font = {
  // Orbitron is loaded at 700 only (QUEST_FONTS); asking for more falls back.
  disp: (size) => `700 ${size}px Orbitron, sans-serif`,
  body: (size, weight = 500) => `${weight} ${size}px Roboto, sans-serif`,
  mono: (size) => `400 ${size}px "Share Tech Mono", monospace`,
}

/** Draw text; letterSpacing in px (canvas supports it where available). */
export function drawText(ctx, value, x, y, f, color = INK, { spacing = 0, align = 'left', baseline = 'alphabetic' } = {}) {
  ctx.font = f
  ctx.fillStyle = color
  ctx.textAlign = align
  ctx.textBaseline = baseline
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`
  ctx.fillText(String(value), x, y)
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px'
  return ctx.measureText(String(value)).width
}

export function textWidth(ctx, value, f, spacing = 0) {
  ctx.font = f
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`
  const w = ctx.measureText(String(value)).width
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px'
  return w
}

/** The largest size from `start` down to `min` that fits `maxWidth` on one
 *  line; below that the caller wraps or ellipsizes. */
export function fitSize(ctx, value, fontFn, maxWidth, start, min) {
  for (let s = start; s >= min; s -= 2) if (textWidth(ctx, value, fontFn(s)) <= maxWidth) return s
  return min
}

/** Cut to fit one line, with an ellipsis. */
export function ellipsize(ctx, value, f, maxWidth) {
  let s = String(value)
  if (textWidth(ctx, s, f) <= maxWidth) return s
  while (s.length > 1 && textWidth(ctx, s + '…', f) > maxWidth) s = s.slice(0, -1)
  return s.trimEnd() + '…'
}

/** Word-wrap into at most `maxLines` lines (the last one ellipsized). */
export function wrapLines(ctx, value, f, maxWidth, maxLines) {
  const words = String(value).split(/\s+/).filter(Boolean)
  const lines = []
  let line = ''
  for (let i = 0; i < words.length; i++) {
    const next = line ? `${line} ${words[i]}` : words[i]
    if (line && textWidth(ctx, next, f) > maxWidth) {
      lines.push(line)
      line = words[i]
      if (lines.length === maxLines) { lines[maxLines - 1] = ellipsize(ctx, `${lines[maxLines - 1]} ${words.slice(i).join(' ')}`, f, maxWidth); return lines }
    } else line = next
  }
  if (line) lines.push(line)
  return lines
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

/** The progress bar every card uses. */
export function drawBar(ctx, x, y, w, frac, { h = 10, track = 'rgba(255,255,255,.14)', fill = VIOLET } = {}) {
  roundRect(ctx, x, y, w, h, h / 2); ctx.fillStyle = track; ctx.fill()
  const f = Math.max(0, Math.min(1, Number(frac) || 0))
  if (f > 0) { roundRect(ctx, x, y, Math.max(h, w * f), h, h / 2); ctx.fillStyle = fill; ctx.fill() }
}

/** Seat dots: filled for joined, rings for open. Returns the row width. */
export function drawSeats(ctx, x, cy, total, filled, { r = 13, gap = 10, color = VIOLET, alignRight = false } = {}) {
  const n = Math.max(0, Math.min(12, total))
  const width = n * r * 2 + Math.max(0, n - 1) * gap
  let cx = (alignRight ? x - width : x) + r
  for (let i = 0; i < n; i++) {
    ctx.beginPath(); ctx.arc(cx, cy, i < filled ? r : r - 1, 0, Math.PI * 2)
    if (i < filled) { ctx.fillStyle = color; ctx.fill() } else { ctx.lineWidth = 2.5; ctx.strokeStyle = color; ctx.stroke() }
    cx += r * 2 + gap
  }
  return width
}

/** Outlined pill label (the "RECONNECT QUEST" chip). */
export function drawChip(ctx, x, y, label, { color = VIOLET, size = 22, alignRight = false } = {}) {
  const f = font.mono(size), padX = 18, h = size + 22
  const w = textWidth(ctx, label, f, 3) + padX * 2
  const left = alignRight ? x - w : x
  roundRect(ctx, left, y, w, h, h / 2)
  ctx.fillStyle = 'rgba(13,11,22,.62)'; ctx.fill()
  ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(187,162,255,.38)'; ctx.stroke()
  drawText(ctx, label, left + padX, y + h / 2 + 1, f, color, { spacing: 3, baseline: 'middle' })
  return w
}

/** Solid call-to-action pill. */
export function drawCta(ctx, x, y, label, { bg = INK, fg = '#15111f', size = 24, alignRight = false } = {}) {
  const f = font.body(size, 700), padX = 26, h = size + 30
  const w = textWidth(ctx, label, f) + padX * 2
  const left = alignRight ? x - w : x
  roundRect(ctx, left, y, w, h, h / 2); ctx.fillStyle = bg; ctx.fill()
  drawText(ctx, label, left + padX, y + h / 2 + 1, f, fg, { baseline: 'middle' })
  return w
}

/** Small boxed stat ("TIME LEFT 10:38:47"). */
export function drawStat(ctx, x, y, w, h, label, value, { valueFont = font.body(34, 700), valueColor = INK } = {}) {
  roundRect(ctx, x, y, w, h, 14)
  ctx.fillStyle = 'rgba(255,255,255,.05)'; ctx.fill()
  ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(255,255,255,.09)'; ctx.stroke()
  drawText(ctx, label, x + 18, y + 32, font.mono(18), QUIET, { spacing: 2 })
  const v = ellipsize(ctx, value, valueFont, w - 36)
  drawText(ctx, v, x + 18, y + h - 22, valueFont, valueColor)
}

export { roundRect }

/** Upload-size guard for link previews: rounding each colour channel to a
 *  step of 3 is invisible but lets PNG compress the gradients (a postcard
 *  ~975k -> ~616k base64; the server keeps images under 700k). Returns base64. */
export function previewPngBase64(canvas, step = 3) {
  const ctx = canvas.getContext('2d')
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const a = img.data
  for (let i = 0; i < a.length; i += 4) {
    a[i] = Math.min(255, Math.round(a[i] / step) * step)
    a[i + 1] = Math.min(255, Math.round(a[i + 1] / step) * step)
    a[i + 2] = Math.min(255, Math.round(a[i + 2] / step) * step)
  }
  ctx.putImageData(img, 0, 0)
  return canvas.toDataURL('image/png').split(',')[1]
}
