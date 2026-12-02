// The ReConnect Quest share card — "Postcard": the district's real scene
// (scene.js, the same renderer as the district screen), its name large, the
// Quest's song, one progress bar and the open spots. Landscape 1200×630 is
// the link preview (uploaded through attachShareImage); portrait 1080×1350
// is the story image.
import { buildModel, renderScene } from './scene.js'
import { questProgressLabel } from '../supabase/functions/op-reconnect/lib/quest-share-rules.js'
import {
  BG, INK, INK_2, MUTED, QUIET, VIOLET, font, drawText, fitSize, ellipsize, wrapLines,
  drawBar, drawSeats, drawChip, drawCta, roundRect, textWidth,
} from './share-card-kit.js'

// Lit enough to read as a living place, the same for every share: the card
// invites people into the district, it isn't a progress report on it.
const SCENE_LIGHT = 0.72
const GOLD = '#e4c27a'

function scene(ctx, d, w, h) {
  if (!d.districtId) { ctx.fillStyle = BG; ctx.fillRect(0, 0, w, h); return }
  renderScene(ctx, buildModel(d.districtId, w, h, d.districtName || '', { wardId: d.wardId || '' }), SCENE_LIGHT, 4800, true, 0, [])
}

function scrim(ctx, w, h, from, to) {
  const g = ctx.createLinearGradient(0, h, 0, 0)
  g.addColorStop(0, BG)
  g.addColorStop(from, 'rgba(13,11,22,.86)')
  g.addColorStop(to, 'rgba(13,11,22,0)')
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h)
}

function seatLine(d) {
  if (d.complete) return 'Quest complete'
  // Streaming goal met, codes still to crack: not "complete" yet.
  if (d.streamsDone && d.codes?.total) {
    const left = d.codes.total - (d.codes.solved || 0)
    return `Streams done · ${left} code${left === 1 ? '' : 's'} left`
  }
  const n = d.availableSeats
  if (n) return `${n} spot${n === 1 ? '' : 's'} open`
  return d.capacity && d.joined < d.capacity ? 'Every spot has an invite' : 'Team full'
}

function progressLine(d) {
  return `${d.progress.toLocaleString()} / ${d.target.toLocaleString()} ${questProgressLabel(d).toLowerCase()}`
}

/** Chat moments as small bubbles inside a box; returns the bottom used. */
function bubbles(ctx, messages, x, y, w, maxBottom, { size = 21, lines = 2 } = {}) {
  const bodyF = font.body(size, 500), labelF = font.mono(15)
  for (const m of messages) {
    const text = wrapLines(ctx, m.body, bodyF, w - 36, lines)
    const h = 22 + 18 + text.length * (size * 1.25) + 14
    if (y + h > maxBottom) break
    roundRect(ctx, x, y, w, h, 16)
    ctx.fillStyle = 'rgba(13,11,22,.74)'; ctx.fill()
    ctx.lineWidth = 1.5; ctx.strokeStyle = m.label === 'YOU' ? 'rgba(228,194,122,.45)' : 'rgba(187,162,255,.35)'; ctx.stroke()
    drawText(ctx, m.label, x + 18, y + 26, labelF, m.label === 'YOU' ? GOLD : VIOLET, { spacing: 2 })
    let ty = y + 26 + 12 + size
    for (const line of text) { drawText(ctx, line, x + 18, ty, bodyF, INK_2); ty += size * 1.25 }
    y += h + 12
  }
  return y
}

/** District name: one line as large as fits, else two lines. */
function nameLines(ctx, name, maxW, start, oneLineMin, twoLineSize) {
  const size = fitSize(ctx, name, (s) => font.disp(s), maxW, start, oneLineMin)
  if (textWidth(ctx, name, font.disp(size)) <= maxW) return { size, lines: [name] }
  return { size: twoLineSize, lines: wrapLines(ctx, name, font.disp(twoLineSize), maxW, 2) }
}

export function drawQuestPostcard(d, portrait = false) {
  const w = portrait ? 1080 : 1200, h = portrait ? 1350 : 630
  const c = document.createElement('canvas'); c.width = w; c.height = h
  const ctx = c.getContext('2d')
  const name = d.districtName || 'ReConnect'
  const messages = (d.messages || []).slice(0, portrait ? 5 : 3)
  const pad = 56

  if (!portrait) {
    scene(ctx, d, w, h)
    scrim(ctx, w, h, 0.42, 0.74)
    drawChip(ctx, pad, 44, 'RECONNECT QUEST', { size: 26 })
    drawChip(ctx, w - pad, 44, 'OP: RECONNECT', { color: QUIET, alignRight: true })

    // Bottom up: bar, its label, song, district name.
    // The bar gives way to a longer status ("Streams done · 1 code left").
    const barY = 566, rightW = Math.max(250, textWidth(ctx, seatLine(d), font.body(30, 700)))
    const barW = w - pad * 2 - rightW - 40
    drawBar(ctx, pad, barY, barW, d.target ? d.progress / d.target : 0, { fill: d.complete ? GOLD : VIOLET })
    drawText(ctx, ellipsize(ctx, progressLine(d), font.mono(30), barW), pad, barY - 18, font.mono(30), INK_2)
    const songF = font.body(40, 700)
    drawText(ctx, ellipsize(ctx, d.title, songF, w - pad * 2), pad, barY - 72, songF, INK_2)
    const nl = nameLines(ctx, name, w - pad * 2, 84, 56, 54)
    let ny = barY - 72 - 52 - (nl.lines.length - 1) * nl.size * 1.04
    for (const line of nl.lines) { drawText(ctx, line, pad, ny, font.disp(nl.size), INK); ny += nl.size * 1.04 }

    // Seats, right of the bar.
    if (!d.complete) drawSeats(ctx, w - pad, barY - 34, d.capacity, d.joined, { alignRight: true })
    drawText(ctx, seatLine(d), w - pad, barY + 12, font.body(30, 700), d.complete ? GOLD : '#d9ccff', { align: 'right' })

    if (messages.length) {
      const top = 112, nameTop = barY - 72 - 52 - (nl.lines.length - 1) * nl.size * 1.04 - nl.size - 18
      bubbles(ctx, messages, w - pad - 460, top, 460, nameTop)
    }
    return c
  }

  // Portrait story: scene in the top two thirds, the card below.
  const sceneH = 860
  ctx.fillStyle = BG; ctx.fillRect(0, 0, w, h)
  const sc = document.createElement('canvas'); sc.width = w; sc.height = sceneH
  scene(sc.getContext('2d'), d, w, sceneH)
  ctx.drawImage(sc, 0, 0)
  const g = ctx.createLinearGradient(0, sceneH, 0, sceneH * 0.45)
  g.addColorStop(0, BG); g.addColorStop(1, 'rgba(13,11,22,0)')
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, sceneH)
  drawChip(ctx, pad, 56, 'RECONNECT QUEST', { size: 24 })
  drawChip(ctx, w - pad, 56, 'OP: RECONNECT', { color: QUIET, size: 24, alignRight: true })

  const nl = nameLines(ctx, name, w - pad * 2, 104, 68, 76)
  let y = 700
  for (const line of nl.lines) { drawText(ctx, line, pad, y, font.disp(nl.size), INK); y += nl.size * 1.04 }
  y += 4
  const songF = font.body(48, 700)
  for (const line of wrapLines(ctx, d.title, songF, w - pad * 2, 2)) { drawText(ctx, line, pad, y, songF, INK_2); y += 58 }
  y += 30
  drawText(ctx, ellipsize(ctx, progressLine(d), font.mono(34), w - pad * 2), pad, y, font.mono(34), INK_2)
  y += 26
  drawBar(ctx, pad, y, w - pad * 2, d.target ? d.progress / d.target : 0, { h: 14, fill: d.complete ? GOLD : VIOLET })
  y += 70
  let sx = pad
  if (!d.complete) sx += drawSeats(ctx, pad, y - 10, d.capacity, d.joined, { r: 16, gap: 12 }) + 22
  drawText(ctx, seatLine(d), sx, y, font.body(32, 600), d.complete ? GOLD : '#d9ccff')
  y += 50
  if (messages.length) y = bubbles(ctx, messages, pad, y, w - pad * 2, h - 150, { size: 26, lines: 3 })
  drawCta(ctx, pad, h - 132, d.complete ? 'See the quest →' : 'Join the quest →', { size: 30 })
  drawText(ctx, 'hopetrackers.org', w - pad, h - 92, font.mono(28), QUIET, { align: 'right', spacing: 1 })
  return c
}
