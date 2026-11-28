// LOVE IS BLIND? — "your favourite Jungkook photo" on the event pass.
//
// Optional, and private by design:
//   * choose one of the approved photos the HT team added (admin → Photos),
//     or upload your own;
//   * an uploaded photo is cropped to a 480 px square ON THE PHONE and kept
//     only in this browser (localStorage). It is never sent to HT, never
//     shown to other agents and never published anywhere;
//   * it appears on your own pass, and on your share card only if you leave
//     "Use it on my share card" on — a card you then choose to post.
// The agent's HT avatar and identity are untouched.
import { el, esc, showOverlay, hideOverlay, toast } from './state.js'
import { getAgentNo } from './session.js'
import { libCall, patchLib, libView } from './love-is-blind-data.js'

const KEY = 'rc_lib_photo:'
const MAX_BYTES = 12 * 1024 * 1024
const SIZE = 480

const key = () => `${KEY}${getAgentNo() || 'me'}`

/** The photo for the pass: this phone's own upload if there is one, else
 *  the approved photo saved on the agent's account (any device).
 *  → { src, onCard, kind } or null. */
export function passPhoto(v = null) {
  try {
    const mine = JSON.parse(localStorage.getItem(key()) || 'null')
    if (mine?.src && mine.kind === 'upload') return { src: mine.src, onCard: mine.onCard !== false, kind: 'upload' }
  } catch { /* no storage */ }
  const id = v?.me?.photoId
  const p = id ? (v.config?.photos || []).find((x) => x.id === id) : null
  return p ? { src: p.url, onCard: v.me.photoOnCard !== false, kind: 'approved', id: p.id } : null
}

function save(v) {
  try {
    if (v) localStorage.setItem(key(), JSON.stringify(v))
    else localStorage.removeItem(key())
    return true
  } catch { return false }
}

/** Centre-crop to a square JPEG data URL. */
async function cropFile(file) {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = url })
    const side = Math.min(img.naturalWidth, img.naturalHeight)
    const c = document.createElement('canvas')
    c.width = SIZE; c.height = SIZE
    c.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, SIZE, SIZE)
    return c.toDataURL('image/jpeg', 0.86)
  } finally { URL.revokeObjectURL(url) }
}

async function saveApproved(photoId, onCard) {
  const r = await libCall('libSetPhoto', { photoId, onCard })
  if (r?.success) patchLib((v) => ({ ...v, me: { ...v.me, photoId: r.photoId, photoOnCard: r.photoOnCard } }))
  return !!r?.success
}

/** The picker sheet. `photos`: approved choices from the event config. */
export function openPhotoPicker(photos = [], onChange = () => {}) {
  let cur = passPhoto(libView())
  const sheet = el('div', 'sheet lib-photo')
  sheet.setAttribute('aria-labelledby', 'lib-photo-title')
  function paint() {
    sheet.innerHTML = `
      <p class="lib-eyebrow">Your pass</p>
      <h2 class="lib-h2" id="lib-photo-title">Your favourite <em>Jungkook</em> photo</h2>
      <div class="lib-photo-prev"><span>${cur ? `<img src="${esc(cur.src)}" alt="Chosen photo">` : ''}</span></div>
      ${photos.length ? `<p class="lib-fine">Picked by HT</p><div class="lib-photo-grid">${photos.map((p) => `
        <button type="button" data-url="${esc(p.url)}" data-id="${esc(p.id)}" aria-pressed="${cur?.src === p.url}" aria-label="Choose this photo${p.credit ? ` (${esc(p.credit)})` : ''}"><img src="${esc(p.url)}" alt="" loading="lazy" crossorigin="anonymous"></button>`).join('')}</div>` : ''}
      <label class="lib-photo-up">Upload your own<input type="file" accept="image/jpeg,image/png,image/webp" data-up></label>
      <label class="lib-switch" style="margin-top:10px"><input type="checkbox" data-card${!cur || cur.onCard ? ' checked' : ''}><span class="lib-switch-ui" aria-hidden="true"></span><span>Use it on my share card<small class="lib-switch-note">HT’s photos follow you to every device. Your own upload stays on this phone only; HT never receives or shows it.</small></span></label>
      <div class="lib-acts2">
        <button type="button" class="lib-btn lib-btn--primary" data-done>Done</button>
        <button type="button" class="lib-btn lib-btn--ghost" data-remove${cur ? '' : ' disabled'}>Remove</button>
      </div>`
    wire()
  }
  function wire() {
    for (const b of sheet.querySelectorAll('[data-url]')) b.onclick = () => { cur = { src: b.dataset.url, id: b.dataset.id, kind: 'approved', onCard: sheet.querySelector('[data-card]').checked }; paint() }
    sheet.querySelector('[data-up]').onchange = async (e) => {
      const f = e.target.files?.[0]
      if (!f) return
      if (!/^image\//.test(f.type) || f.size > MAX_BYTES) { toast('Pick a photo under 12 MB (JPG, PNG or WebP).'); return }
      try { cur = { src: await cropFile(f), kind: 'upload', onCard: sheet.querySelector('[data-card]').checked }; paint() } catch { toast('That photo couldn’t be read. Try another.') }
    }
    sheet.querySelector('[data-card]').onchange = (e) => { if (cur) cur.onCard = e.target.checked }
    sheet.querySelector('[data-remove]').onclick = async () => {
      cur = null
      save(null)
      await saveApproved(null, true)
      onChange(null)
      hideOverlay()
    }
    sheet.querySelector('[data-done]').onclick = async () => {
      const btn = sheet.querySelector('[data-done]')
      btn.disabled = true
      if (cur?.kind === 'upload') {
        if (!save(cur)) { btn.disabled = false; toast('Your browser couldn’t keep the photo. Try a smaller one.'); return }
        await saveApproved(null, cur.onCard) // your own photo wins on this phone; nothing is uploaded
      } else {
        save(null)
        if (!await saveApproved(cur?.id || null, cur ? cur.onCard : true)) { btn.disabled = false; toast('Couldn’t save. Try again.'); return }
      }
      onChange(cur)
      hideOverlay()
    }
  }
  paint()
  showOverlay(sheet)
}
