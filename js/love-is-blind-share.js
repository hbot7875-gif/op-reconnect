// LOVE IS BLIND? — share cards and the share sheet.
//
// Four Instagram-story cards (1080 × 1920), each its own composition, in the
// event's editorial look (black / ivory / grey, lilac accent, film grain,
// Cormorant Garamond italic + DM Sans + Space Mono):
//   pass      an ivory fan-made concert ticket: codename, side, optional
//             Jungkook photo, QR on the stub
//   event     an editorial poster: the two statements as pull quotes
//   progress  a scoreboard: the two sides as big numbers, "your side needs you"
//   debate    a chaotic scrapbook: sticky-note arguments, tape, round times
// Every card carries a scannable QR code and the invite link written out
// (with the agent's invite code), so a story screenshot still recruits.
// Public cards show a codename at most, never an agent number; the photo
// is only drawn when the agent left "Use it on my share card" on.
import { el, esc, showOverlay, hideOverlay, toast } from './state.js'
import { shareAssetNativeFirst } from './native-share.js'
import { libInviteUrl } from './lib-invite.js'
import { drawQr } from './lib-qr.js'
import { passPhoto } from './love-is-blind-photo.js'
import { LIB_TEAMS, libTheme, LIB_INVITE, inviteMessage } from '../supabase/functions/op-reconnect/lib/love-is-blind-rules.js'
import { at, dayLabel, team as teamOf } from './love-is-blind-data.js'

const W = 1080
const H = 1920
const SERIF = '"Cormorant Garamond", Georgia, serif'
const SANS = '"DM Sans", -apple-system, "Segoe UI", Roboto, Arial, sans-serif'
const MONO = '"Space Mono", ui-monospace, monospace'

export const SHARE_KINDS = Object.freeze({
  pass: { label: 'My pass' },
  event: { label: 'Poster', caption: 'IS LOVE BLIND? A live debate inspired by the RUN BTS debate episode, on HopeTrackers, Thu Dec 3. Pick your side:' },
  progress: { label: 'Scoreboard', caption: 'The IS LOVE BLIND? battle on HopeTrackers. My side needs you:' },
  result: { label: 'Result', caption: 'IS LOVE BLIND? is over. The results are in on HopeTrackers:' },
  debate: { label: 'Debate', caption: 'IS LOVE BLIND? A live debate inspired by the RUN BTS debate episode, on HopeTrackers, Thu Dec 3, 3 rounds. Come defend your side:' },
})

/** What goes with a shared card. The pass and the invite poster carry the
 *  invitation: the full one, or the short one where space is tight (X). */
function captionFor(kind, v, { short = false } = {}) {
  if (kind === 'pass' || kind === 'event') {
    return short
      ? `${LIB_INVITE.short.lead} ${LIB_INVITE.short.body}`
      : inviteMessage()
  }
  return SHARE_KINDS[kind]?.caption || SHARE_KINDS.event.caption
}

const hexA = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})` }
const shortTime = (iso) => at(iso).ist.replace(' IST', '')

/** Items joined by `sep`, packed into lines no wider than maxWidth. */
export function packItems(ctx, items, sep, maxWidth) {
  const lines = []
  let line = ''
  for (const it of items) {
    const next = line ? `${line}${sep}${it}` : it
    if (line && ctx.measureText(next).width > maxWidth) { lines.push(line); line = it } else line = next
  }
  if (line) lines.push(line)
  return lines
}

function wrapLines(ctx, text, maxWidth) {
  const lines = []
  let line = ''
  for (const w of String(text).split(' ')) {
    const next = line ? `${line} ${w}` : w
    if (ctx.measureText(next).width > maxWidth && line) { lines.push(line); line = w } else line = next
  }
  if (line) lines.push(line)
  return lines
}
function rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r) }
function spaced(ctx, text, x, y, tracking, align = 'left') {
  const chars = [...String(text)]
  const widths = chars.map((c) => ctx.measureText(c).width)
  const total = widths.reduce((a, b) => a + b, 0) + (chars.length - 1) * tracking
  let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x
  const prev = ctx.textAlign
  ctx.textAlign = 'left'
  chars.forEach((c, i) => { ctx.fillText(c, cx, y); cx += widths[i] + tracking })
  ctx.textAlign = prev
}

let noise = null
function grain(ctx, alpha = 0.07, dark = false) {
  if (!noise) {
    noise = document.createElement('canvas')
    noise.width = 256; noise.height = 256
    const n = noise.getContext('2d')
    const img = n.createImageData(256, 256)
    for (let i = 0; i < img.data.length; i += 4) { const v = Math.random() * 255; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255 }
    n.putImageData(img, 0, 0)
  }
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.globalCompositeOperation = dark ? 'multiply' : 'overlay'
  ctx.fillStyle = ctx.createPattern(noise, 'repeat')
  ctx.fillRect(0, 0, W, H)
  ctx.restore()
}

function dots(ctx, x, y, w, h, color, step = 18) {
  ctx.fillStyle = color
  for (let yy = y + step / 2; yy < y + h; yy += step) for (let xx = x + step / 2; xx < x + w; xx += step) ctx.fillRect(xx, yy, 2, 2)
}

function kicker(ctx, th, text, x, y, align = 'left') {
  ctx.fillStyle = th.muted
  ctx.font = `500 26px ${SANS}`
  spaced(ctx, text.toUpperCase(), x, y, 6, align)
}

async function loadImage(src) {
  if (!src) return null
  return new Promise((resolve) => {
    const i = new Image()
    i.crossOrigin = 'anonymous'
    i.onload = () => resolve(i)
    i.onerror = () => resolve(null)
    i.src = src
  })
}

function circleImage(ctx, img, cx, cy, r, ring) {
  ctx.save()
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.closePath(); ctx.clip()
  const s = Math.min(img.naturalWidth, img.naturalHeight)
  ctx.filter = 'grayscale(0.15) contrast(1.05)'
  ctx.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, cx - r, cy - r, r * 2, r * 2)
  ctx.restore()
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.lineWidth = 4; ctx.strokeStyle = ring; ctx.stroke()
}

// Instagram draws its own header over the top ~200 px of a Story and its
// reply bar over the bottom ~250 px, so everything that matters (above all
// the QR code) lives between SAFE_TOP and SAFE_BOTTOM.
const SAFE_TOP = 190
const SAFE_BOTTOM = 1660
const FOOT = 1206 // the invite block: QR 420 px, ending inside the safe area

/** QR on a plain ivory plate + link written out + invite code. */
function inviteFooter(ctx, th, v, label = 'Join me →') {
  const code = v.me?.team ? v.me.inviteCode : null
  const y = FOOT
  ctx.fillStyle = th.ink
  ctx.fillRect(70, y, W - 140, 2)
  // A plain plate around the code: no grain, no texture, generous margin.
  ctx.fillStyle = '#f1efea'
  ctx.fillRect(56, y + 24, 444, 432)
  drawQr(ctx, libInviteUrl(code), 66, y + 30, 420, { dark: '#121212', light: '#f1efea', ecl: 'L' })
  ctx.textAlign = 'left'
  ctx.fillStyle = th.ink; ctx.font = `italic 600 54px ${SERIF}`
  ctx.fillText(label, 530, y + 104)
  ctx.fillStyle = th.muted; ctx.font = `500 24px ${SANS}`
  spaced(ctx, 'SCAN OR VISIT', 532, y + 164, 5)
  ctx.fillStyle = th.ink; ctx.font = `700 36px ${SANS}`
  ctx.fillText('hopetrackers.org/', 530, y + 214)
  ctx.fillText('love-is-blind', 530, y + 260)
  if (code) {
    ctx.fillStyle = th.muted; ctx.font = `500 24px ${SANS}`
    spaced(ctx, 'INVITE CODE', 532, y + 330, 5)
    ctx.fillStyle = th.accent; ctx.font = `700 52px ${MONO}`
    spaced(ctx, code, 530, y + 398, 5)
  } else {
    ctx.fillStyle = th.muted; ctx.font = `400 30px ${SANS}`
    ctx.fillText('Free · pick a side', 530, y + 330)
    ctx.fillText('in 7 seconds', 530, y + 372)
  }
}

// ── Pass: an ivory concert ticket ────────────────────────────────────
// Top: who and which side. Middle: the invitation (short version,
// LIB_INVITE) — why someone seeing it on Instagram should join. Stub: the inviter's own code + QR, full
// size and unrotated, so the referral is credited. No CHOEAEDOL username
// (this card is posted publicly).

async function cardPass(ctx, th, v) {
  const t = teamOf(v.me.team)
  ctx.fillStyle = th.bg; ctx.fillRect(0, 0, W, H)
  dots(ctx, 0, 0, W, H, hexA(th.ink, 0.06), 26)
  grain(ctx, 0.06)
  kicker(ctx, th, 'HopeTrackers · special event', W / 2, 150, 'center')
  const x = 80, y = 190, w = W - 160, h = 1470, stub = 1030
  ctx.save()
  ctx.translate(W / 2, y + h / 2); ctx.rotate(-0.014); ctx.translate(-W / 2, -(y + h / 2))
  ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 60; ctx.shadowOffsetY = 30
  rr(ctx, x, y, w, h, 10); ctx.fillStyle = th.love; ctx.fill()
  ctx.shadowColor = 'transparent'
  const ink = '#121212', soft = '#5f5e5a', lilac = '#7d6492'
  ctx.fillStyle = soft; ctx.font = `500 24px ${SANS}`
  spaced(ctx, 'AGENT PASS', x + 60, y + 70, 6)
  spaced(ctx, 'ADMIT ONE', x + w - 60, y + 70, 6, 'right')
  // Title on one line, so the ticket has room to say why to join.
  ctx.textAlign = 'left'
  // Shrink to fit, so a fallback font (fonts slow to load) never runs off the ticket.
  for (let fs = 124; fs >= 84; fs -= 4) { ctx.font = `italic 600 ${fs}px ${SERIF}`; if (ctx.measureText('Is Love Blind?').width <= w - 112) break }
  ctx.fillStyle = ink; ctx.fillText('Is Love', x + 56, y + 190)
  const lw = ctx.measureText('Is Love ').width
  ctx.fillStyle = lilac; ctx.fillText('Blind?', x + 56 + lw, y + 190)
  // Subtitle on one line: shrink to fit the ticket (never past its edge).
  const sub = `Inspired by the RUN BTS debate episode · ${dayLabel(v.config.releaseAt)} · ${shortTime(v.config.releaseAt)} IST`
  ctx.fillStyle = '#4a4946'
  for (let fs = 30; fs >= 20; fs -= 1) { ctx.font = `400 ${fs}px ${SANS}`; if (ctx.measureText(sub).width <= w - 120) break }
  ctx.fillText(sub, x + 60, y + 246)

  // Who: photo (or initial) + codename.
  const photo = passPhoto(v)
  const img = photo?.onCard ? await loadImage(photo.src) : null
  const cy = y + 368, cr = 92
  if (img) circleImage(ctx, img, x + 156, cy, cr, ink)
  else {
    ctx.beginPath(); ctx.arc(x + 156, cy, cr, 0, Math.PI * 2); ctx.lineWidth = 4; ctx.strokeStyle = ink; ctx.stroke()
    ctx.fillStyle = ink; ctx.font = `italic 600 104px ${SERIF}`; ctx.textAlign = 'center'
    ctx.fillText([...String(v.me.codename || 'A')][0].toUpperCase(), x + 156, cy + 36); ctx.textAlign = 'left'
  }
  // Codename: shrink to fit two lines; an ellipsis only as a last resort.
  ctx.fillStyle = ink
  const name = String(v.me.codename || 'Agent')
  let size = 64, lines
  for (;; size -= 4) {
    ctx.font = `italic 600 ${size}px ${SERIF}`
    lines = wrapLines(ctx, name, w - 330)
    if ((lines.length <= 2 && lines.every((l) => ctx.measureText(l).width <= w - 330)) || size <= 44) break
  }
  if (lines.length > 2) { lines = lines.slice(0, 2); while (lines[1].length > 1 && ctx.measureText(`${lines[1]}…`).width > w - 330) lines[1] = lines[1].slice(0, -1); lines[1] += '…' }
  lines.forEach((l, i, a) => ctx.fillText(l, x + 282, cy + (a.length > 1 ? -8 : 22) + i * size))

  // Team band.
  const by = y + 496, bh = 150
  if (t.id === 'love') { rr(ctx, x + 56, by, w - 112, bh, 6); ctx.fillStyle = ink; ctx.fill() }
  else {
    rr(ctx, x + 56, by, w - 112, bh, 6); ctx.setLineDash([16, 12]); ctx.lineWidth = 4; ctx.strokeStyle = ink; ctx.stroke(); ctx.setLineDash([])
    dots(ctx, x + 70, by + 14, w - 140, bh - 28, 'rgba(18,18,18,.18)', 18)
  }
  ctx.fillStyle = t.id === 'love' ? th.love : ink; ctx.font = `500 24px ${SANS}`
  spaced(ctx, 'TEAM', x + 100, by + 54, 6)
  ctx.font = `italic 700 62px ${SERIF}`
  ctx.fillText(`${t.mark === '♡' ? '♡ ' : ''}${t.short}`, x + 96, by + 122)

  // YOU'RE INVITED ♡ — the reason to scan.
  const jy = y + 726
  ctx.fillStyle = lilac; ctx.font = `700 26px ${SANS}`
  spaced(ctx, LIB_INVITE.title, x + 60, jy, 6)
  ctx.fillRect(x + 60, jy + 18, 64, 3)
  let ly = jy + 72
  ctx.fillStyle = ink; ctx.font = `italic 600 44px ${SERIF}`
  for (const l of wrapLines(ctx, LIB_INVITE.short.lead, w - 120).slice(0, 2)) { ctx.fillText(l, x + 60, ly); ly += 48 }
  ly += 4
  ctx.fillStyle = '#3a3936'; ctx.font = `500 27px ${SANS}`
  for (const l of wrapLines(ctx, LIB_INVITE.short.body, w - 120).slice(0, 4)) { ctx.fillText(l, x + 60, ly); ly += 36 }

  // Perforation + stub: the inviter's code and QR.
  ctx.fillStyle = th.bg
  for (const cx of [x, x + w]) { ctx.beginPath(); ctx.arc(cx, y + stub, 30, 0, Math.PI * 2); ctx.fill() }
  ctx.strokeStyle = 'rgba(18,18,18,.35)'; ctx.setLineDash([18, 14]); ctx.lineWidth = 3
  ctx.beginPath(); ctx.moveTo(x + 50, y + stub); ctx.lineTo(x + w - 50, y + stub); ctx.stroke(); ctx.setLineDash([])
  ctx.fillStyle = soft; ctx.font = `500 22px ${SANS}`
  spaced(ctx, 'JOIN ME · INVITE CODE', x + 60, y + stub + 80, 5)
  ctx.fillStyle = ink; ctx.font = `700 70px ${MONO}`
  spaced(ctx, v.me.inviteCode || '', x + 56, y + stub + 166, 8)
  ctx.font = `700 34px ${SANS}`
  ctx.fillText('hopetrackers.org/', x + 60, y + stub + 236)
  ctx.fillText('love-is-blind', x + 60, y + stub + 280)
  ctx.fillStyle = lilac; ctx.font = `700 30px ${SANS}`
  ctx.fillText(LIB_INVITE.short.cta, x + 60, y + stub + 346)
  ctx.restore()
  // The QR is drawn last and unrotated, so nothing softens it.
  drawQr(ctx, libInviteUrl(v.me.inviteCode), W - 470, y + stub + 30, 380, { dark: '#121212', light: '#ffffff', ecl: 'L' })
}

// ── Event: editorial poster with the two statements ────────────────────
function cardEvent(ctx, th, v) {
  ctx.fillStyle = th.bg; ctx.fillRect(0, 0, W, H)
  const g = ctx.createRadialGradient(780, 420, 0, 780, 420, 900)
  g.addColorStop(0, hexA(th.ink, 0.10)); g.addColorStop(1, hexA(th.ink, 0))
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H)
  kicker(ctx, th, 'HopeTrackers presents', 80, SAFE_TOP - 10)
  ctx.textAlign = 'left'
  ctx.fillStyle = th.ink; ctx.font = `italic 600 210px ${SERIF}`
  ctx.fillText('Is Love', 64, 380)
  ctx.font = `italic 600 250px ${SERIF}`
  ctx.fillText('Blind', 64, 590)
  ctx.fillStyle = th.accent; ctx.fillText('?', 64 + ctx.measureText('Blind').width + 6, 590)
  ctx.fillStyle = th.muted; ctx.font = `400 32px ${SANS}`
  ctx.fillText('A live debate inspired by the RUN BTS debate episode.', 80, 660)
  ctx.save(); ctx.translate(80, 690); ctx.rotate(-0.025)
  ctx.fillStyle = th.love; ctx.fillRect(0, 0, 690, 180)
  ctx.fillStyle = '#121212'; ctx.font = `500 22px ${SANS}`; spaced(ctx, 'TEAM ♡', 34, 50, 6)
  ctx.font = `italic 700 76px ${SERIF}`; ctx.fillText(`“${LIB_TEAMS[0].short}.”`, 30, 140)
  ctx.restore()
  ctx.fillStyle = th.muted; ctx.font = `italic 600 56px ${SERIF}`; ctx.textAlign = 'center'; ctx.fillText('or', W / 2 + 180, 922); ctx.textAlign = 'left'
  ctx.save(); ctx.translate(270, 925); ctx.rotate(0.015)
  ctx.setLineDash([16, 12]); ctx.lineWidth = 4; ctx.strokeStyle = th.ink; ctx.strokeRect(0, 0, 730, 196); ctx.setLineDash([])
  dots(ctx, 8, 8, 714, 180, hexA(th.ink, 0.14), 16)
  ctx.fillStyle = th.ink; ctx.font = `500 22px ${SANS}`; spaced(ctx, `TEAM ${LIB_TEAMS[1].mark}`, 34, 50, 6)
  ctx.font = `italic 700 62px ${SERIF}`; ctx.fillText('“People are blind', 30, 118); ctx.fillText('in love.”', 30, 178)
  ctx.restore()
  ctx.fillStyle = th.ink; ctx.font = `700 30px ${MONO}`
  ctx.fillText(`${dayLabel(v.config.releaseAt).toUpperCase()} · ${shortTime(v.config.releaseAt)} IST`, 80, 1184)
  grain(ctx, 0.08)
  inviteFooter(ctx, th, v, 'Pick your side →')
}

// ── Scoreboard ───────────────────────────────────────────────────────
function cardProgress(ctx, th, v) {
  ctx.fillStyle = th.bg; ctx.fillRect(0, 0, W, H)
  // Team score (streaming + debate + invites + CHOEAEDOL), the number on the battle screen.
  const s = v.overall?.total || (v.streaming?.teams ? { love: v.streaming.teams.love.points, people: v.streaming.teams.people.points } : null)
  const live = !!s
  const na = live ? s.love : v.teams?.love ?? 0
  const nb = live ? s.people : v.teams?.people ?? 0
  kicker(ctx, th, 'Is Love Blind? · live scoreboard', 80, SAFE_TOP - 10)
  ctx.textAlign = 'left'; ctx.fillStyle = th.ink; ctx.font = `italic 600 86px ${SERIF}`
  ctx.fillText(live ? 'The battle so far' : 'Who’s on which side', 74, 280)
  ctx.fillStyle = th.love; ctx.fillRect(70, 320, W - 140, 420)
  ctx.fillStyle = '#121212'; ctx.font = `italic 700 58px ${SERIF}`; ctx.fillText(`${LIB_TEAMS[0].mark} ${LIB_TEAMS[0].short}`, 110, 400)
  const fa = Number(na).toLocaleString('en-US')
  ctx.font = `700 ${fa.length > 6 ? 170 : 230}px ${MONO}`; ctx.fillText(fa, 100, 640)
  ctx.font = `500 24px ${SANS}`; spaced(ctx, live ? 'TEAM POINTS' : 'AGENTS', 110, 708, 6)
  ctx.save(); ctx.translate(W - 210, 752); ctx.rotate(-0.2)
  ctx.beginPath(); ctx.arc(0, 0, 84, 0, Math.PI * 2); ctx.fillStyle = th.accent; ctx.fill()
  ctx.fillStyle = '#121212'; ctx.font = `italic 700 80px ${SERIF}`; ctx.textAlign = 'center'; ctx.fillText('vs', 0, 22)
  ctx.restore(); ctx.textAlign = 'left'
  ctx.setLineDash([18, 14]); ctx.lineWidth = 4; ctx.strokeStyle = th.ink; ctx.strokeRect(70, 770, W - 140, 340); ctx.setLineDash([])
  dots(ctx, 80, 780, W - 160, 320, hexA(th.ink, 0.12), 18)
  ctx.fillStyle = th.ink; ctx.font = `italic 700 58px ${SERIF}`; ctx.fillText(`${LIB_TEAMS[1].mark} ${LIB_TEAMS[1].short}`, 110, 846)
  const fb = Number(nb).toLocaleString('en-US')
  ctx.font = `700 ${fb.length > 6 ? 150 : 200}px ${MONO}`; ctx.fillText(fb, 100, 1030)
  ctx.font = `500 24px ${SANS}`; spaced(ctx, live ? 'TEAM POINTS' : 'AGENTS', 110, 1086, 6)
  ctx.fillStyle = th.accent; ctx.font = `italic 700 54px ${SERIF}`
  ctx.fillText('Your side needs you.', 74, 1172)
  grain(ctx, 0.07)
  inviteFooter(ctx, th, v, 'Join the battle →')
}

// ── Debate: chaotic scrapbook ────────────────────────────────────────
function note(ctx, th, { x, y, w, h, rot, text, sub, dark }) {
  ctx.save(); ctx.translate(x + w / 2, y + h / 2); ctx.rotate(rot); ctx.translate(-w / 2, -h / 2)
  ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 12
  ctx.fillStyle = dark ? th.surface : th.love; ctx.fillRect(0, 0, w, h)
  ctx.shadowColor = 'transparent'
  if (dark) { ctx.setLineDash([14, 10]); ctx.lineWidth = 3; ctx.strokeStyle = th.muted; ctx.strokeRect(4, 4, w - 8, h - 8); ctx.setLineDash([]) }
  ctx.fillStyle = hexA(th.accent, 0.55); ctx.fillRect(w / 2 - 70, -18, 140, 40)
  ctx.fillStyle = dark ? th.ink : '#121212'; ctx.font = `700 42px ${SANS}`
  wrapLines(ctx, text, w - 70).forEach((l, i) => ctx.fillText(l, 34, 80 + i * 52))
  if (sub) { ctx.font = `500 24px ${SANS}`; ctx.fillStyle = dark ? th.muted : '#5f5e5a'; ctx.fillText(sub, 34, h - 26) }
  ctx.restore()
}

function cardDebate(ctx, th, v) {
  ctx.fillStyle = th.bg; ctx.fillRect(0, 0, W, H)
  dots(ctx, 0, 0, W, H, hexA(th.ink, 0.08), 24)
  kicker(ctx, th, 'Inspired by the RUN BTS debate episode', 80, SAFE_TOP - 10)
  ctx.save(); ctx.translate(76, 360); ctx.rotate(-0.06)
  ctx.textAlign = 'left'; ctx.fillStyle = th.ink; ctx.font = `italic 700 170px ${SERIF}`
  ctx.fillText('Debate', 0, 0)
  ctx.fillStyle = th.accent; ctx.font = `italic 700 108px ${SERIF}`; ctx.fillText('chaos', 470, 100)
  ctx.restore()
  note(ctx, th, { x: 80, y: 470, w: 580, h: 180, rot: -0.06, text: 'Love is blind!! end of discussion 😤', sub: '— team ♡' })
  note(ctx, th, { x: 420, y: 680, w: 580, h: 190, rot: 0.05, text: 'no bestie, people are blind IN love 🙄', sub: `— team ${LIB_TEAMS[1].mark}`, dark: true })
  note(ctx, th, { x: 90, y: 905, w: 520, h: 120, rot: -0.03, text: 'jungkook said so 🫡', sub: '' })
  v.config.rounds.forEach((r, i) => {
    ctx.save(); ctx.translate(690, 905 + i * 92); ctx.rotate(i % 2 ? 0.03 : -0.03)
    ctx.fillStyle = th.ink; ctx.fillRect(0, 0, 320, 84)
    ctx.fillStyle = '#121212'; ctx.font = `500 20px ${SANS}`; spaced(ctx, `ROUND ${r.n}`, 22, 30, 5)
    ctx.font = `700 38px ${MONO}`; ctx.fillText(`${shortTime(r.opensAt)}`, 22, 70)
    ctx.restore()
  })
  ctx.fillStyle = th.ink; ctx.font = `italic 700 50px ${SERIF}`
  ctx.fillText('Come defend your side.', 74, 1110)
  ctx.fillStyle = th.muted; ctx.font = `400 26px ${SANS}`
  ctx.fillText(`${dayLabel(v.config.releaseAt)} · IST · 12 min each`, 80, 1160)
  grain(ctx, 0.08)
  inviteFooter(ctx, th, v, 'Get in here →')
}

// ── Result: the winner announcement ──────────────────────────────────
function cardResult(ctx, th, v) {
  const r = v.result
  ctx.fillStyle = th.bg; ctx.fillRect(0, 0, W, H)
  dots(ctx, 0, 0, W, H, hexA(th.ink, 0.06), 26)
  kicker(ctx, th, 'Is Love Blind? · final result', 80, SAFE_TOP - 10)
  ctx.textAlign = 'left'; ctx.fillStyle = th.ink; ctx.font = `italic 600 150px ${SERIF}`
  ctx.fillText('And the', 70, 360)
  ctx.fillText('winner is…', 70, 500)
  const w = r.winner === 'tie' ? null : r.winner
  ctx.save(); ctx.translate(W / 2, 700); ctx.rotate(-0.035)
  if (w === 'love' || !w) { ctx.fillStyle = th.love; ctx.fillRect(-470, -120, 940, 240) }
  if (w === 'people') { ctx.setLineDash([18, 14]); ctx.lineWidth = 5; ctx.strokeStyle = th.ink; ctx.strokeRect(-470, -120, 940, 240); ctx.setLineDash([]); dots(ctx, -460, -110, 920, 220, hexA(th.ink, 0.16), 18) }
  ctx.fillStyle = w === 'people' ? th.ink : '#121212'; ctx.textAlign = 'center'; ctx.font = `italic 700 ${w ? 92 : 110}px ${SERIF}`
  ctx.fillText(w ? `${teamOf(w).mark === '♡' ? '♡ ' : ''}${teamOf(w).short}` : 'It’s a tie!', 0, 34)
  ctx.restore(); ctx.textAlign = 'left'
  const line = (t, y) => {
    ctx.fillStyle = th.ink; ctx.font = `italic 700 50px ${SERIF}`; ctx.fillText(`${t.mark} ${t.short}`, 80, y)
    ctx.textAlign = 'right'; ctx.font = `700 64px ${MONO}`; ctx.fillText(Number(r.scores.total[t.id] || 0).toLocaleString('en-US'), W - 80, y + 6)
    ctx.textAlign = 'left'; ctx.fillStyle = th.muted; ctx.font = `400 26px ${SANS}`
    ctx.fillText(`${Number(r.scores.streaming[t.id] || 0).toLocaleString('en-US')} streaming + ${r.scores.debate[t.id]} debate + ${Number(r.scores.invites?.[t.id] || 0).toLocaleString('en-US')} invites${r.scores.gda?.[t.id] ? ` + ${r.scores.gda[t.id]} CHOEAEDOL` : ''}`, 82, y + 48)
  }
  ctx.fillStyle = th.ink; ctx.fillRect(80, 880, W - 160, 2)
  line(LIB_TEAMS[0], 970)
  line(LIB_TEAMS[1], 1100)
  ctx.fillStyle = th.muted; ctx.font = `500 24px ${SANS}`; spaced(ctx, 'TEAM POINTS · STREAMS + DEBATE + INVITES + CHOEAEDOL', 80, 1190, 4)
  grain(ctx, 0.07)
  inviteFooter(ctx, th, v, 'Rematch? Join →')
}

/** Draw one card. Returns a PNG Blob. */
export async function renderLibCard(kind, v) {
  try {
    await Promise.all([
      document.fonts.load(`italic 600 100px ${SERIF}`), document.fonts.load(`italic 700 100px ${SERIF}`),
      document.fonts.load(`700 40px ${SANS}`), document.fonts.load(`500 40px ${SANS}`), document.fonts.load(`700 40px ${MONO}`),
    ])
  } catch { /* fallback fonts */ }
  const c = document.createElement('canvas')
  c.width = W; c.height = H
  const ctx = c.getContext('2d')
  const th = libTheme(v.config?.theme)
  if (kind === 'pass' && v.me?.team) await cardPass(ctx, th, v)
  else if (kind === 'result' && v.result) cardResult(ctx, th, v)
  else if (kind === 'progress') cardProgress(ctx, th, v)
  else if (kind === 'debate') cardDebate(ctx, th, v)
  else cardEvent(ctx, th, v)
  return new Promise((resolve) => {
    try { c.toBlob((b) => resolve(b), 'image/png') } catch { resolve(null) }
  })
}

/** The share sheet: card preview + Share / Save / Copy / X / WhatsApp. */
export async function openLibShare(v, startKind = 'event') {
  const kinds = [...(v.result ? ['result'] : []), ...(v.me?.team ? ['pass', 'event', 'progress', 'debate'] : ['event', 'progress', 'debate'])]
  let kind = kinds.includes(startKind) ? startKind : kinds[0]
  let blob = null
  let url = null
  const link = v.me?.team ? libInviteUrl(v.me.inviteCode) : libInviteUrl(null)
  const sheet = el('div', 'sheet lib-share')
  sheet.innerHTML = `
    <p class="lib-eyebrow">Share</p><h2 class="lib-h2">Spread the <em>chaos</em></h2>
    <div class="lib-seg lib-seg--sm" role="tablist" aria-label="Card">${kinds.map((k) => `<button type="button" role="tab" data-k="${k}">${esc(SHARE_KINDS[k].label)}</button>`).join('')}</div>
    <div class="lib-share-card"><div class="lib-skel" aria-hidden="true"></div><img alt="" hidden></div>
    <div class="lib-share-main">
      <button type="button" class="lib-btn lib-btn--primary" data-s="native">Share image</button>
      <button type="button" class="lib-btn lib-btn--ghost" data-s="save">Save for Stories</button>
    </div>
    <div class="lib-share-row">
      <button type="button" class="lib-chipbtn" data-s="copy">Copy link</button>
      <a class="lib-chipbtn" data-s="x" target="_blank" rel="noopener noreferrer">X</a>
      <a class="lib-chipbtn" data-s="wa" target="_blank" rel="noopener noreferrer">WhatsApp</a>
    </div>
    <p class="lib-share-link"><span>${esc(link.replace('https://', ''))}</span></p>
    <p class="lib-fine">Cards show your codename and side only, never your agent number.</p>`
  const img = sheet.querySelector('img')
  const skel = sheet.querySelector('.lib-skel')

  async function draw() {
    for (const b of sheet.querySelectorAll('[data-k]')) b.setAttribute('aria-selected', String(b.dataset.k === kind))
    img.hidden = true; skel.hidden = false
    blob = await renderLibCard(kind, v)
    if (url) URL.revokeObjectURL(url)
    url = blob ? URL.createObjectURL(blob) : null
    if (url) { img.src = url; img.alt = `${SHARE_KINDS[kind].label} card for IS LOVE BLIND?`; img.hidden = false; skel.hidden = true }
    const text = `${captionFor(kind, v)} ${link}`
    sheet.querySelector('[data-s="x"]').href = `https://twitter.com/intent/tweet?text=${encodeURIComponent(`${captionFor(kind, v, { short: true })} #LoveIsBlind #JungKook`)}&url=${encodeURIComponent(link)}`
    sheet.querySelector('[data-s="wa"]').href = `https://wa.me/?text=${encodeURIComponent(text)}`
  }

  const asset = () => ({ blob, filename: `love-is-blind-${kind}.png`, title: 'IS LOVE BLIND?', caption: `${captionFor(kind, v)} ${link}`, url: link })
  const save = () => {
    if (!url) return
    const a = document.createElement('a'); a.href = url; a.download = asset().filename; a.click()
    toast('Image saved. Add it to your story and paste the link.')
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); toast('Link copied') } catch { toast(link, 6000) }
  }

  sheet.querySelector('[role="tablist"]').onclick = (e) => {
    const k = e.target.closest('[data-k]')?.dataset.k
    if (k && k !== kind) { kind = k; draw() }
  }
  sheet.querySelector('[data-s="native"]').onclick = async () => {
    if (!blob) return
    const res = await shareAssetNativeFirst(asset(), { share: navigator.share?.bind(navigator), canShare: navigator.canShare?.bind(navigator), FileCtor: File }, async () => { save(); await copy() })
    if (res === 'shared') toast('Shared')
  }
  sheet.querySelector('[data-s="save"]').onclick = save
  sheet.querySelector('[data-s="copy"]').onclick = copy
  showOverlay(sheet)
  draw()
}

export { hideOverlay }
