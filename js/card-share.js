// Share my Agent Card: the agent's real card (same theme, artwork, fonts and
// details as on screen) on a Post (1080×1350) or Story (1080×1920) image,
// with an optional invite strip (message, code, link, QR). The agent picks
// what appears; Rank starts off. Save, Share (native sheet with the PNG),
// Copy link.
//
// Never on the image: the Agent ID, any credential or session data. The
// card is rebuilt from the public card view with `self` off, so the owner's
// serial line never renders. Nothing here prompts on its own: it opens only
// from the agent's own Share card button.
import { esc, showOverlay, toast, el } from './state.js'
import { call } from './api.js'
import { getAgentNo } from './session.js'
import { rcIcon } from './reconnect-icons.js'
import { agentCardHtml, ownServerCard } from './agent-card.js'
import { qrSvg } from './lib-qr.js'
import { shareAssetNativeFirst } from './native-share.js'
import { refLink, REF_SITE } from '../supabase/functions/op-reconnect/lib/community-tags-rules.js'
import { rememberRefCode } from './ref-code.js'

export const FORMATS = { post: { w: 360, h: 450, label: 'Post' }, story: { w: 360, h: 640, label: 'Story' } }
export const MESSAGES = [
  'Come stream with me on HopeTrackers',
  'Let’s restore the city together',
  'Join my team on HopeTrackers',
  '',
]
const OPTIONS = [
  ['tags', 'Tags'], ['bio', 'Bio'], ['social', 'Usernames'], ['stats', 'Stats'], ['rank', 'Rank'],
  ['district', 'Current district'], ['invite', 'Invite + code'], ['qr', 'QR code'],
]
// Rank, usernames and current district start off (privacy); each can be
// turned on for an image.
export const DEFAULT_OPTS = Object.freeze({ tags: true, bio: true, social: false, stats: true, rank: false, district: false, invite: true, qr: true })
const PREF_KEY = 'rc_card_share'

function loadPrefs() {
  try {
    const v = JSON.parse(localStorage.getItem(PREF_KEY) || 'null')
    // Rank, usernames and district are off again each time it opens.
    return v ? { fmt: FORMATS[v.fmt] ? v.fmt : 'post', msg: Number(v.msg) || 0, opts: { ...DEFAULT_OPTS, ...(v.opts || {}), rank: false, social: false, district: false } } : null
  } catch { return null }
}
function savePrefs(p) { try { localStorage.setItem(PREF_KEY, JSON.stringify({ fmt: p.fmt, msg: p.msg, opts: { ...p.opts, rank: false, social: false, district: false } })) } catch { /* fine */ } }

/** The public card view with only what the agent chose. */
export function exportCardView(card, opts) {
  return {
    ...card,
    self: false,
    serial: '',
    rank: opts.rank ? card.rank : null,
    bio: opts.bio ? card.bio : '',
    social: opts.social ? card.social : null,
    district: opts.district ? card.district : null,
    between: false,
    tags: opts.tags ? card.tags : null,
    shown: opts.tags ? card.shown : [],
    creator: opts.tags ? card.creator : null,
  }
}

/** The image's DOM. `code` null hides the invite strip. */
export function shareFrameHtml(card, { fmt = 'post', opts = DEFAULT_OPTS, msg = '', code = null } = {}) {
  const f = FORMATS[fmt] || FORMATS.post
  const invite = opts.invite && code
  return `<div class="cs-frame cs-${fmt}" style="width:${f.w}px;height:${f.h}px">
    <div class="cs-bg"></div>
    <div class="cs-top"><span class="cs-mark"></span>HOPETRACKERS</div>
    <div class="cs-card-wrap"><div class="cs-card-scale">${agentCardHtml(exportCardView(card, opts))}</div></div>
    ${invite ? `<div class="cs-invite${opts.qr ? ' has-qr' : ''}">
      <div class="cs-inv-txt">${msg ? `<div class="cs-msg">${esc(msg)}</div>` : ''}
        <div class="cs-code"><span>My code</span><b>${esc(code)}</b></div>
        <div class="cs-url">${esc(refLink(code).replace(/^https:\/\//, ''))}</div></div>
      ${opts.qr ? `<div class="cs-qr">${qrSvg(refLink(code), { dark: '#17121f' })}</div>` : ''}
    </div>` : `<div class="cs-site">${esc(REF_SITE.replace(/^https:\/\//, ''))}</div>`}
  </div>`
}

/** After layout: drop hidden stats, then scale the card to fit what's left. */
export function fitFrame(frame, opts) {
  const dl = frame.querySelector('.ac-stats')
  if (dl) {
    if (!opts.stats) dl.remove()
    else if (!opts.rank) { dl.firstElementChild?.remove(); dl.style.gridTemplateColumns = 'minmax(0,1fr) minmax(0,1fr) minmax(0,1.3fr)' }
  }
  // The backdrop takes the card's own ground (gradients, textures), so
  // every theme gets a matching image without a per-theme rule.
  const cardEl = frame.querySelector('.ac-card')
  const bg = frame.querySelector('.cs-bg')
  if (cardEl && bg) {
    const cs = getComputedStyle(cardEl)
    bg.style.backgroundColor = cs.backgroundColor
    bg.style.backgroundImage = cs.backgroundImage
    bg.style.backgroundSize = 'cover'
  }
  frame.querySelector('.ac-foot')?.remove()
  frame.querySelector('.ac-tag-more')?.remove() // nothing to tap on an image
  frame.querySelector('.ac-serial')?.remove()
  for (const b of frame.querySelectorAll('button')) b.setAttribute('tabindex', '-1')
  const wrap = frame.querySelector('.cs-card-wrap')
  const scaleEl = frame.querySelector('.cs-card-scale')
  scaleEl.style.transform = ''
  const availH = wrap.clientHeight
  const availW = wrap.clientWidth
  const h = scaleEl.offsetHeight
  const w = scaleEl.offsetWidth
  const s = Math.min(1, availH / Math.max(1, h), availW / Math.max(1, w))
  scaleEl.style.transform = `scale(${s.toFixed(4)})`
}

async function makeAsset(frame, fmt, code, codename) {
  const { snapshotNode } = await import('./card-snapshot.js')
  const f = FORMATS[fmt]
  const canvas = await snapshotNode(frame, { width: f.w, height: f.h, scale: 3 })
  const blob = await new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('png'))), 'image/png'))
  const url = code ? refLink(code) : REF_SITE
  return {
    blob,
    filename: `agent-card-${fmt}.png`,
    title: `${codename || 'My'} Agent Card`,
    caption: code ? `My HopeTrackers Agent Card. Join with my code ${code}: ${url}` : `My HopeTrackers Agent Card: ${url}`,
    url,
  }
}

function download(asset) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(asset.blob)
  a.download = asset.filename
  document.body.appendChild(a)
  a.click()
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove() }, 1500)
}

export async function openCardShare({ back = null } = {}) {
  const sheet = el('div', 'sheet ac-sheet cs-sheet')
  sheet.setAttribute('aria-label', 'Share my Agent Card')
  sheet.innerHTML = '<div class="ac-sheet-body"><div class="ac-loading" role="status">Loading…</div></div>'
  const body = sheet.querySelector('.ac-sheet-body')
  showOverlay(sheet)
  const [card, refs] = await Promise.all([
    ownServerCard(),
    call('getMyReferrals', { agentNo: getAgentNo() }).catch(() => null),
  ])
  if (!sheet.isConnected) return
  if (!card) { body.innerHTML = '<p class="ac-note">Couldn’t load your card right now. Try again.</p>'; return }
  const code = refs?.success ? refs.code : null
  rememberRefCode(code)
  const st = loadPrefs() || { fmt: 'post', msg: 0, opts: { ...DEFAULT_OPTS } }
  let busy = false

  body.innerHTML = `<div class="eyebrow">Share my Agent Card</div>
    <div class="cs-seg" role="tablist">${Object.entries(FORMATS).map(([k, f]) => `<button type="button" role="tab" data-fmt="${k}">${f.label}</button>`).join('')}</div>
    <div class="cs-stage"><div class="cs-stage-in"></div></div>
    <div class="cs-acts">
      <button type="button" class="cs-act" data-save>${rcIcon('download')}Save</button>
      <button type="button" class="cs-act is-main" data-share>${rcIcon('share')}Share</button>
      <button type="button" class="cs-act" data-copy ${code ? '' : 'disabled'}>${rcIcon('link')}Copy link</button>
    </div>
    <div class="cs-sec"><b>What appears</b><div class="cs-opts">${OPTIONS.map(([k, label]) => `<button type="button" class="cs-opt" data-opt="${k}" aria-pressed="false">${esc(label)}</button>`).join('')}</div></div>
    <div class="cs-sec cs-msgs"><b>Message</b><div class="cs-opts">${MESSAGES.map((m, i) => `<button type="button" class="cs-opt" data-msg="${i}" aria-pressed="false">${esc(m || 'No message')}</button>`).join('')}</div></div>
    <p class="cs-priv">Your Agent ID and account details are never on the image.</p>
    ${back ? '<div class="ac-actions is-one"><button class="btn btn-ghost ac-act" type="button" data-back>Back</button></div>' : ''}`

  const stage = body.querySelector('.cs-stage')
  const stageIn = body.querySelector('.cs-stage-in')
  const paint = () => {
    const f = FORMATS[st.fmt]
    stageIn.innerHTML = shareFrameHtml(card, { fmt: st.fmt, opts: st.opts, msg: MESSAGES[st.msg] || '', code })
    const frame = stageIn.firstElementChild
    fitFrame(frame, st.opts)
    const s = Math.min(1, stage.clientWidth / f.w)
    stageIn.style.transform = `scale(${s})`
    stageIn.style.width = `${f.w}px`
    stage.style.height = `${Math.round(f.h * s)}px`
    for (const b of body.querySelectorAll('[data-fmt]')) b.setAttribute('aria-selected', String(b.dataset.fmt === st.fmt))
    for (const b of body.querySelectorAll('[data-opt]')) {
      const k = b.dataset.opt
      const off = (k === 'qr' && !st.opts.invite) || ((k === 'invite' || k === 'qr') && !code) || (k === 'rank' && !st.opts.stats)
      b.setAttribute('aria-pressed', String(!!st.opts[k] && !off))
      b.disabled = off
    }
    for (const b of body.querySelectorAll('[data-msg]')) b.setAttribute('aria-pressed', String(Number(b.dataset.msg) === st.msg))
    body.querySelector('.cs-msgs').hidden = !(st.opts.invite && code)
  }
  for (const b of body.querySelectorAll('[data-fmt]')) b.onclick = () => { st.fmt = b.dataset.fmt; savePrefs(st); paint() }
  for (const b of body.querySelectorAll('[data-opt]')) b.onclick = () => { st.opts[b.dataset.opt] = !st.opts[b.dataset.opt]; savePrefs(st); paint() }
  for (const b of body.querySelectorAll('[data-msg]')) b.onclick = () => { st.msg = Number(b.dataset.msg); savePrefs(st); paint() }

  const withAsset = async (btn, fn) => {
    if (busy) return
    busy = true
    btn.disabled = true
    try { await fn(await makeAsset(stageIn.firstElementChild, st.fmt, st.opts.invite ? code : null, card.codename)) }
    catch { toast('Couldn’t make the image right now. Try again.') }
    finally { busy = false; btn.disabled = false }
  }
  body.querySelector('[data-save]').onclick = (e) => withAsset(e.currentTarget, async (asset) => { download(asset); toast('Image saved') })
  body.querySelector('[data-share]').onclick = (e) => withAsset(e.currentTarget, async (asset) => {
    const platform = { share: navigator.share?.bind(navigator), canShare: navigator.canShare?.bind(navigator), FileCtor: File }
    await shareAssetNativeFirst(asset, platform, async () => {
      download(asset)
      try { await navigator.clipboard.writeText(asset.caption) } catch { /* fine */ }
      toast('Image saved and caption copied')
    })
  })
  const copy = body.querySelector('[data-copy]')
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(refLink(code)); toast('Link copied') } catch { toast(refLink(code)) }
  }
  const bk = body.querySelector('[data-back]')
  if (bk) bk.onclick = () => back()
  paint()
  // Fonts can land after the first paint; refit once they do.
  document.fonts?.ready?.then(() => { if (sheet.isConnected) paint() })
}
