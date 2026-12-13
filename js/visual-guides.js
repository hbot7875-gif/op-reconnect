// Visual guides: one shared viewer for the beginner walkthroughs, used by the
// Ambassador Promotion Kit, the HT Guide Kit and Get help (no copies of the
// slides anywhere else). Swipe through a tutorial, switch Post / Story, and
// save or share it, slide by slide or whole.
//
// No server calls. The slides are static files (public/guides/), loaded only
// when a tutorial opens. The agent's invite code is stamped onto each slide
// on this phone, in a canvas, when they save or share; the code comes from a
// screen they already opened (Agent Card share, ARMY Connector, Ambassador),
// remembered on this phone. Without it the slides say hopetrackers.org.
import { el, esc, toast, showOverlay, hideOverlay } from './state.js'
import { rcIcon } from './reconnect-icons.js'
import { loadCardFonts } from './share-card-kit.js'
import {
  GUIDES, GUIDE_FORMATS, PROMO_SLIDES, guideById, guideSrc, stampText, guideCaption, guideFileName, cleanGuideCode,
} from './visual-guides-rules.js'

import { rememberRefCode, knownRefCode } from './ref-code.js'

export { rememberRefCode, knownRefCode }
const FMT_KEY = 'rc_guide_fmt'
const savedFmt = () => { try { return GUIDE_FORMATS[localStorage.getItem(FMT_KEY)] ? localStorage.getItem(FMT_KEY) : 'post' } catch { return 'post' } }

/* ── the list ─────────────────────────────────────────────────────────── */

/** Pure: the walkthrough cards (cover, title, what it covers, slide count). */
export function guideListHtml(list = GUIDES) {
  return `<div class="vg-list">${list.map((g) => `<button type="button" class="vg-item" data-guide="${esc(g.id)}">
      <img src="${esc(guideSrc(g.slides[0], 'post'))}" alt="" loading="lazy" decoding="async">
      <span><b>${esc(g.title)}</b><small>${esc(g.sub || '')}</small><em>${g.slides.length} slide${g.slides.length === 1 ? '' : 's'}</em></span>
      ${rcIcon('arrowRight')}</button>`).join('')}</div>`
}

/** Wire the cards inside `root`; `back` reopens whatever sheet they sit in. */
export function wireGuideList(root, { back = null, code } = {}) {
  for (const b of root.querySelectorAll('[data-guide]')) b.onclick = () => openGuideViewer(b.dataset.guide, { back, code })
}

/** Pure: the single-image flowcharts (Promotion Kit, Guide Kit). */
export function promoHtml() {
  return `<div class="vg-promo">${PROMO_SLIDES.map((p, i) => `<button type="button" data-promo="${i}"><img src="${esc(guideSrc(p.slide, 'post'))}" alt="" decoding="async"><span>${esc(p.title)}</span></button>`).join('')}</div>`
}

export function wirePromo(root, { back = null, code } = {}) {
  for (const b of root.querySelectorAll('[data-promo]')) {
    const p = PROMO_SLIDES[Number(b.dataset.promo)]
    b.onclick = () => openGuideViewer({ title: p.title, slides: [p.slide] }, { back, code })
  }
}

/** A sheet with just the walkthroughs (Get help, new agents). */
export function openGuides({ back = null, eyebrow = 'Game guides' } = {}) {
  const sheet = el('div', 'sheet ac-sheet vg-sheet')
  sheet.setAttribute('aria-label', 'Game guides')
  sheet.innerHTML = `<div class="ac-sheet-body"><div class="eyebrow">${esc(eyebrow)}</div>
    <h3 class="ac-ts-title" tabindex="-1" data-autofocus="true">Visual guides</h3>
    <p class="ac-ts-sub">Step-by-step pictures of how ReConnect works. Swipe through, save or share them with a friend. 💜</p>
    ${guideListHtml()}
    <div class="ac-actions is-one"><button class="btn btn-ghost ac-act" type="button" data-back>${back ? 'Back' : 'Close'}</button></div></div>`
  showOverlay(sheet)
  const again = () => openGuides({ back, eyebrow })
  wireGuideList(sheet, { back: again })
  sheet.querySelector('[data-back]').onclick = () => (back ? back() : hideOverlay())
}

/* ── the viewer ───────────────────────────────────────────────────────── */

function stampHtml(code) {
  const t = stampText(code)
  return `<div class="vg-stamp" aria-hidden="true"><i>${esc(t.kicker)}</i>${t.main ? `<b>${esc(t.main)}</b>` : ''}<s>${esc(t.link)}</s></div>`
}

/** Open one tutorial. `guide` is an id, or { title, slides } for a single image. */
export function openGuideViewer(guide, { back = null, code } = {}) {
  const g = typeof guide === 'string' ? guideById(guide) : guide
  if (!g) return
  const myCode = cleanGuideCode(code) || knownRefCode()
  let fmt = savedFmt()
  let at = 0
  const many = g.slides.length > 1
  const sheet = el('div', 'sheet ac-sheet vg-sheet vg-viewer')
  sheet.setAttribute('aria-label', g.title)
  sheet.innerHTML = `<div class="ac-sheet-body"><div class="eyebrow">${many ? 'Game walkthrough' : 'Promotional material'}</div>
    <h3 class="ac-ts-title" tabindex="-1" data-autofocus="true">${esc(g.title)}</h3>
    <div class="cs-seg" role="tablist">${Object.entries(GUIDE_FORMATS).map(([k, f]) => `<button type="button" role="tab" data-fmt="${k}" aria-selected="${k === fmt}">${f.label}</button>`).join('')}</div>
    <div class="vg-track" tabindex="0" aria-label="Slides"></div>
    ${many ? `<div class="vg-nav"><button type="button" class="vg-step" data-prev aria-label="Previous slide">‹</button><span class="vg-count" aria-live="polite"></span><button type="button" class="vg-step" data-next aria-label="Next slide">›</button></div>` : ''}
    <div class="cs-acts vg-acts">
      <button type="button" class="cs-act" data-save>${rcIcon('download')}${many ? 'Save all' : 'Save'}</button>
      <button type="button" class="cs-act is-main" data-share>${rcIcon('share')}${many ? 'Share all' : 'Share'}</button>
      <button type="button" class="cs-act" data-cap>${rcIcon('copy')}Caption</button>
    </div>
    ${many ? '<button type="button" class="vg-one" data-save-one>Save just this slide</button>' : ''}
    <p class="vg-note">${myCode ? `Your HT sign-up code <b>${esc(myCode)}</b> is added to the bottom of every slide, for ARMYs new to HT.` : 'The slides show hopetrackers.org. Open Share my Agent Card once to add your own sign-up code.'}</p>
    <div class="ac-actions is-one"><button class="btn btn-ghost ac-act" type="button" data-back>${back ? 'Back' : 'Close'}</button></div></div>`
  showOverlay(sheet)
  const track = sheet.querySelector('.vg-track')
  const count = sheet.querySelector('.vg-count')

  const paint = () => {
    const f = GUIDE_FORMATS[fmt]
    track.classList.toggle('is-story', fmt === 'story')
    track.innerHTML = g.slides.map((s, i) => `<figure class="vg-slide" style="aspect-ratio:${f.w}/${f.h}">
      <img src="${esc(guideSrc(s, fmt))}" alt="${esc(`${g.title}, slide ${i + 1} of ${g.slides.length}`)}" ${i > 1 ? 'loading="lazy"' : ''} decoding="async" draggable="false">
      <div class="vg-band" style="top:${(f.band[0] / f.h) * 100}%;height:${((f.band[1] - f.band[0]) / f.h) * 100}%">${stampHtml(myCode)}</div></figure>`).join('')
    track.scrollLeft = 0
    at = 0
    tell()
  }
  const tell = () => { if (count) count.textContent = `${at + 1} / ${g.slides.length}` }
  const go = (i) => {
    at = Math.max(0, Math.min(g.slides.length - 1, i))
    track.children[at]?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' })
    tell()
  }
  track.addEventListener('scroll', () => {
    const w = track.children[0]?.getBoundingClientRect().width || 1
    const i = Math.round(track.scrollLeft / (w + 10))
    if (i !== at) { at = Math.max(0, Math.min(g.slides.length - 1, i)); tell() }
  }, { passive: true })
  track.onkeydown = (e) => { if (e.key === 'ArrowRight') go(at + 1); if (e.key === 'ArrowLeft') go(at - 1) }
  sheet.querySelector('[data-prev]')?.addEventListener('click', () => go(at - 1))
  sheet.querySelector('[data-next]')?.addEventListener('click', () => go(at + 1))
  for (const b of sheet.querySelectorAll('[data-fmt]')) b.onclick = () => {
    fmt = b.dataset.fmt
    try { localStorage.setItem(FMT_KEY, fmt) } catch { /* fine */ }
    for (const x of sheet.querySelectorAll('[data-fmt]')) x.setAttribute('aria-selected', String(x === b))
    paint()
  }

  const caption = guideCaption(g.title, myCode)
  const busy = async (btn, work) => {
    if (btn.disabled) return
    btn.disabled = true
    try { await work() } catch { toast('Couldn’t make the image. Try again.') } finally { btn.disabled = false }
  }
  const files = (idx) => Promise.all(idx.map(async (i) => new File([await stampSlide(g.slides[i], fmt, myCode)], guideFileName(g.title, i, fmt), { type: 'image/jpeg' })))
  const all = g.slides.map((_, i) => i)
  sheet.querySelector('[data-save]').onclick = (e) => busy(e.currentTarget, async () => { await saveFiles(await files(all)); toast(many ? 'Slides saved' : 'Image saved') })
  sheet.querySelector('[data-save-one]')?.addEventListener('click', (e) => busy(e.currentTarget, async () => { await saveFiles(await files([at])); toast('Slide saved') }))
  sheet.querySelector('[data-share]').onclick = (e) => busy(e.currentTarget, async () => {
    const list = await files(all)
    let canFiles = false
    try { canFiles = !!navigator.canShare?.({ files: list }) } catch { /* fall back */ }
    if (canFiles) {
      try { await navigator.share({ files: list, title: g.title, text: caption }); return }
      catch (err) { if (err?.name === 'AbortError') return }
    }
    await saveFiles(list)
    try { await navigator.clipboard.writeText(caption) } catch { /* fine */ }
    toast('Saved, and the caption is copied')
  })
  sheet.querySelector('[data-cap]').onclick = async () => { try { await navigator.clipboard.writeText(caption); toast('Caption copied') } catch { toast(caption) } }
  sheet.querySelector('[data-back]').onclick = () => (back ? back() : hideOverlay())
  paint()
}

/* ── saving ───────────────────────────────────────────────────────────── */

async function saveFiles(list) {
  for (const f of list) {
    const url = URL.createObjectURL(f)
    const a = document.createElement('a')
    a.href = url; a.download = f.name
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 4000)
    if (list.length > 1) await new Promise((r) => setTimeout(r, 350))
  }
}

const loadImg = (src) => new Promise((resolve, reject) => {
  const i = new Image()
  i.decoding = 'async'
  i.onload = () => resolve(i)
  i.onerror = reject
  i.src = src
})

/** One slide as a JPEG, with the invite code drawn into its footer band. */
export async function stampSlide(slide, fmt, code) {
  const f = GUIDE_FORMATS[fmt] || GUIDE_FORMATS.post
  const [img] = await Promise.all([loadImg(guideSrc(slide, fmt)), loadCardFonts().catch(() => null)])
  const c = document.createElement('canvas')
  c.width = f.w; c.height = f.h
  const ctx = c.getContext('2d')
  ctx.drawImage(img, 0, 0, f.w, f.h)
  const t = stampText(code)
  const right = f.w - 72, cy = (f.band[0] + f.band[1]) / 2
  ctx.textAlign = 'right'
  ctx.textBaseline = 'alphabetic'
  const say = (text, font, color, y, spacing = 0) => {
    ctx.font = font; ctx.fillStyle = color
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`
    ctx.fillText(text, right, y)
  }
  if (t.main) {
    say(t.kicker, '400 19px "Share Tech Mono", monospace', '#9d94b6', cy - 22, 2)
    say(t.main, '700 34px Orbitron, sans-serif', '#cdb8ff', cy + 15, 4)
    say(t.link, '400 20px "Share Tech Mono", monospace', '#c8bde0', cy + 43, 1)
  } else {
    say(t.kicker, '400 19px "Share Tech Mono", monospace', '#9d94b6', cy - 8, 2)
    say(t.link, '700 28px Orbitron, sans-serif', '#cdb8ff', cy + 26, 1)
  }
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('blob'))), 'image/jpeg', 0.9))
}
