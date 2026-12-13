// A DOM node → PNG, the same way the browser draws it: the node is copied
// into an SVG <foreignObject> with the page's own CSS (only the rules that
// touch it), its fonts and pictures embedded as data, then drawn on a
// canvas. Pseudo-elements, gradients, masks and the era themes' inline SVG
// all come through, so the export looks like the card on screen.
//
// No library, no network beyond the fonts and pictures the page already
// loaded (fetched again from cache to embed them).

const fontCache = new Map()
const dataCache = new Map()

async function toDataUrl(url) {
  if (!url || url.startsWith('data:')) return url
  if (dataCache.has(url)) return dataCache.get(url)
  const p = fetch(url, { mode: 'cors', credentials: 'omit' })
    .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
    .then((b) => new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.onerror = no; fr.readAsDataURL(b) }))
    .catch(() => '')
  dataCache.set(url, p)
  return p
}

// Interaction-only pseudo bits are dropped when asking "does this rule touch
// the node?"; ::before/::after stay with their rule.
const PSEUDO = /::?(before|after|marker|placeholder|selection|backdrop|-webkit-[a-z-]+|-moz-[a-z-]+)|:(hover|active|focus-visible|focus-within|focus|visited|link|disabled|enabled|checked|empty|first-child|last-child|only-child|placeholder-shown)\b/gi

function touches(root, selectorText) {
  const parts = selectorText.split(',')
  for (const raw of parts) {
    const sel = raw.replace(PSEUDO, '').trim() || '*'
    try {
      if (root.matches(sel) || root.querySelector(sel)) return true
    } catch { return true }
  }
  return false
}

async function sheetRules(sheet) {
  try { return Array.from(sheet.cssRules || []) } catch { /* cross-origin */ }
  if (!sheet.href) return []
  // Google Fonts' CSS allows CORS: read it as text and parse it here.
  if (!fontCache.has(sheet.href)) {
    fontCache.set(sheet.href, fetch(sheet.href).then((r) => r.text()).then((css) => {
      const s = new CSSStyleSheet()
      try { s.replaceSync(css) } catch { return [] }
      return Array.from(s.cssRules)
    }).catch(() => []))
  }
  return fontCache.get(sheet.href)
}

const LATIN = /U\+0{0,2}0?0-0?0?FF|U\+0000-00FF|U\+0-FF/i
function familyOf(rule) { return (rule.style.getPropertyValue('font-family') || '').replace(/["']/g, '').trim().toLowerCase() }

async function inlineFontFace(rule, base) {
  const src = rule.style.getPropertyValue('src')
  const urls = [...src.matchAll(/url\((['"]?)([^'")]+)\1\)/g)].map((m) => m[2])
  let css = rule.cssText
  for (const u of urls) {
    const abs = new URL(u, base || location.href).href
    const data = await toDataUrl(abs)
    if (data) css = css.split(u).join(data)
  }
  return css
}

/** The CSS for `root`: style rules that touch it, @media blocks that apply,
 *  and @font-face for the families it uses (Latin subsets only). */
async function collectCss(root, families) {
  const out = []
  const fonts = []
  const walk = async (rules, base) => {
    for (const r of rules) {
      if (r.type === CSSRule.STYLE_RULE) { if (touches(root, r.selectorText)) out.push(r.cssText) }
      else if (r.type === CSSRule.MEDIA_RULE) {
        if (matchMedia(r.conditionText || r.media.mediaText).matches) await walk(r.cssRules, base)
      } else if (r.type === CSSRule.SUPPORTS_RULE) {
        if (CSS.supports(r.conditionText)) await walk(r.cssRules, base)
      } else if (r.type === CSSRule.FONT_FACE_RULE) {
        const fam = familyOf(r)
        const range = r.style.getPropertyValue('unicode-range')
        if (families.has(fam) && (!range || LATIN.test(range.replace(/\s/g, '')))) fonts.push(inlineFontFace(r, base))
      } else if (r.cssRules) await walk(r.cssRules, base)
    }
  }
  for (const sheet of Array.from(document.styleSheets)) {
    if (sheet.disabled) continue
    await walk(await sheetRules(sheet), sheet.href)
  }
  return (await Promise.all(fonts)).join('\n') + '\n' + out.join('\n')
}

function usedFamilies(root) {
  const fams = new Set()
  const add = (cs) => { for (const f of (cs.fontFamily || '').split(',')) fams.add(f.replace(/["']/g, '').trim().toLowerCase()) }
  for (const el of [root, ...root.querySelectorAll('*')]) {
    add(getComputedStyle(el))
    add(getComputedStyle(el, '::before'))
    add(getComputedStyle(el, '::after'))
  }
  return fams
}

/** Every custom property the CSS mentions, resolved where the node sits, so
 *  theme variables set on html/body still reach the copy. */
function variablesAt(el, css) {
  // Declared in the kept rules, or only used there (declared on :root/body).
  const names = new Set([...(css.match(/--[\w-]+(?=\s*:)/g) || []), ...[...css.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1])])
  const cs = getComputedStyle(el)
  let out = ''
  for (const n of names) {
    const v = cs.getPropertyValue(n)
    if (v) out += `${n}:${v.trim().replace(/"/g, "'")};`
  }
  // What the node inherits from html/body (font, colour, line height).
  for (const k of ['font-family', 'color', 'line-height', 'font-size', 'letter-spacing', '-webkit-font-smoothing']) {
    const v = cs.getPropertyValue(k)
    if (v) out += `${k}:${v.trim().replace(/"/g, "'")};`
  }
  return out
}

async function embedPictures(clone) {
  const jobs = []
  for (const img of clone.querySelectorAll('img')) {
    const src = img.currentSrc || img.getAttribute('src')
    img.removeAttribute('srcset'); img.removeAttribute('loading')
    jobs.push(toDataUrl(src ? new URL(src, location.href).href : '').then((d) => { if (d) img.setAttribute('src', d); else img.remove() }))
  }
  for (const el of clone.querySelectorAll('[style*="url("]')) {
    const m = el.getAttribute('style').match(/url\((['"]?)([^'")]+)\1\)/)
    if (m && !m[2].startsWith('data:')) jobs.push(toDataUrl(new URL(m[2], location.href).href).then((d) => { el.setAttribute('style', el.getAttribute('style').split(m[2]).join(d || '')) }))
  }
  await Promise.all(jobs)
}

// The copy is parsed as XML: CSS text must not carry a bare & or <.
const xmlText = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function loadImage(src) {
  return new Promise((ok, no) => {
    const img = new Image()
    img.decoding = 'sync'
    img.onload = () => ok(img)
    img.onerror = () => no(new Error('snapshot_failed'))
    img.src = src
  })
}

/** Draw `node` (laid out in the page, width × height CSS px) into a canvas
 *  of `scale` × that size. Resolves the canvas. */
export async function snapshotNode(node, { width, height, scale = 3 } = {}) {
  if (document.fonts?.ready) await document.fonts.ready.catch(() => {})
  const css = await collectCss(node, usedFamilies(node))
  const clone = node.cloneNode(true)
  await embedPictures(clone)
  const vars = variablesAt(node.parentElement || node, css)
  const xhtml = new XMLSerializer().serializeToString(clone)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width * scale}" height="${height * scale}" viewBox="0 0 ${width} ${height}">`
    + `<foreignObject x="0" y="0" width="${width}" height="${height}"><div xmlns="http://www.w3.org/1999/xhtml" style="${xmlText(vars).replace(/"/g, '&quot;')}width:${width}px;height:${height}px;margin:0;">`
    + `<style>${xmlText(css)}</style>${xhtml}</div></foreignObject></svg>`
  const img = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`)
  const canvas = document.createElement('canvas')
  canvas.width = width * scale
  canvas.height = height * scale
  const ctx = canvas.getContext('2d')
  // Safari sometimes paints a foreignObject's pictures only on the second
  // draw: draw, wait a frame, draw again.
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60)))
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas
}
