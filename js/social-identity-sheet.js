// Social identity — the notice existing agents see before usernames switch
// on, and the "Shown under your codename" choice (Settings and the notice).
// The server decides everything (getGameState.socialNotice / getAccount
// .social, both from lib/social-identity.ts); this only draws it and saves
// with setSocialIdentity.

import { el, esc, toast, showOverlay, hideOverlay, getState } from './state.js'
import { call } from './api.js'
import { getAgentNo } from './session.js'
import { asBottomSheet } from './reconnect-lobby.js'
import { socialIcon, socialLineHtml } from './social-line.js'

const ORIGIN = { profile: 'Your X username', signup: 'The X account you signed up with', voting: 'Added for voting' }
const LABEL = { instagram: 'Instagram', x: 'X', both: 'Instagram and X' }

/** "9 December" in the agent's own time zone. */
export function liveDateLabel(iso) {
  const t = Date.parse(iso || '')
  if (!Number.isFinite(t)) return ''
  return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })
}

/** What shows, in words: "Instagram @a.b", "X @c", "Instagram @a.b and X @c". */
export function shownLabel(shown) {
  const parts = []
  if (shown?.ig) parts.push(`Instagram @${shown.ig}`)
  if (shown?.x) parts.push(`X @${shown.x}`)
  return parts.join(' and ')
}

/** Short value for the Settings row. */
export function shownShort(social) {
  const s = social?.shown
  if (s?.ig && s?.x) return 'Both'
  if (s?.ig) return 'Instagram'
  if (s?.x) return 'X'
  return 'None'
}

// Small line icons for the announcement (currentColor).
const svg = (d) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`
const ICONS = {
  people: svg('<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><circle cx="16.5" cy="9" r="2.6"/><path d="M15.5 14.2c2.6-.3 4.6 1.3 5 4.3"/>'),
  swap: svg('<path d="M7 7h11l-3-3"/><path d="M17 17H6l3 3"/>'),
  lock: svg('<rect x="5" y="10.5" width="14" height="9.5" rx="2.2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>'),
}
/** "December 9" in the agent's own time zone. */
export function monthDayLabel(iso) {
  const t = Date.parse(iso || '')
  return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) : ''
}

let noticeShownThisSession = false

/** Called after every state refresh (main.js). The announcement shows once:
 *  the server stamps it seen as soon as it opens (any close counts as
 *  dismissed), and the choice itself stays in Settings. onClosed runs when
 *  it closes, so the next announcement in line can follow straight away. */
export function checkForSocialNotice(state, { onClosed = null } = {}) {
  const n = state?.socialNotice
  if (!n || n.noticeSeen || noticeShownThisSession || !getAgentNo()) return false
  if (n.phase !== 'notice' && n.phase !== 'live') return false
  const overlay = document.getElementById('overlay')
  if (overlay && !overlay.hidden) return false // the next poll retries
  noticeShownThisSession = true
  openSocialNotice(n, { onClosed })
  return true
}

/** True while the social announcement is (or was, this session) on screen. */
export const socialNoticeShownThisSession = () => noticeShownThisSession

/** The announcement (owner's wording). "Choose My Username" opens the
 *  same choice as Settings. */
export function openSocialNotice(social, { onClosed = null } = {}) {
  const live = social.phase === 'live'
  const date = liveDateLabel(social.liveAt)
  call('setSocialIdentity', { agentNo: getAgentNo(), ack: true }).catch(() => {})
  const sheet = el('div', 'sheet si-sheet si-announce')
  const when = live ? 'Live now' : `Starting ${esc(monthDayLabel(social.liveAt) || date)}`
  // Saw the earlier announcement before the date changed: a short correction.
  if (social.correction) sheet.innerHTML = `
    <span class="si-an-ico" aria-hidden="true">${ICONS.people}</span>
    <h3>CHANGE OF PLANS ♡</h3>
    <p class="si-an-intro">Usernames under codenames are ${live ? 'live now' : `starting ${esc(monthDayLabel(social.liveAt) || date)}`} instead of December 9, so you can find your teammates during the Streaming Battle.</p>
    <ul class="si-an-list">
      <li><span aria-hidden="true">${ICONS.swap}</span><span>Check which username shows in Settings.</span></li>
      <li><span aria-hidden="true">${ICONS.lock}</span><span>Still only signed-in HT agents. Never on public pages or shared links.</span></li>
    </ul>
    <div class="si-an-acts"><button class="btn btn-primary" type="button" data-si="choose">Review My Username</button><button class="si-an-later" type="button" data-si="later">OK</button></div>`
  else sheet.innerHTML = `
    <span class="si-an-ico" aria-hidden="true">${ICONS.people}</span>
    <h3>LET'S GET TO KNOW EACH OTHER! ♡</h3>
    <p class="si-an-intro">HopeTrackers is made by ARMY, for ARMY. Find new moots, connect with fellow streamers and make friends along the way.</p>
    <div class="si-an-when">
      <b>${when}</b>
      <span>Your Instagram or X username ${live ? 'appears' : 'will appear'} below your codename across HT.</span>
      <div class="si-an-eg" aria-label="Example: your codename with your username underneath">
        <span class="si-an-ava" aria-hidden="true">M</span>
        <span><b>Moonlit Comet</b><small>@yourusername</small></span>
      </div>
    </div>
    <ul class="si-an-list">
      <li><span aria-hidden="true">${ICONS.swap}</span><span>More than one account? Choose which to show in Settings. At least one always shows.</span></li>
      <li><span aria-hidden="true">${ICONS.lock}</span><span>Only signed-in HT agents see it. Never on public pages or shared links.</span></li>
    </ul>
    <p class="si-an-end">Let's make HT a little more connected! 💜</p>
    <div class="si-an-acts"><button class="btn btn-primary" type="button" data-si="choose">Choose My Username</button><button class="si-an-later" type="button" data-si="later">Later</button></div>`
  let choosing = false
  let done = false
  const finish = () => { if (done) return; done = true; watch.disconnect(); onClosed?.() }
  // Any way the sheet goes away (Later, backdrop, swipe, Escape) counts.
  const overlay = document.getElementById('overlay')
  const watch = new MutationObserver(() => {
    if (choosing) return
    if (overlay.hidden || !overlay.contains(sheet)) finish()
  })
  sheet.querySelector('[data-si="later"]').onclick = () => hideOverlay()
  sheet.querySelector('[data-si="choose"]').onclick = () => {
    choosing = true
    watch.disconnect()
    openSocialSheet(social, { mode: 'settings', onClosed: finish })
  }
  showOverlay(asBottomSheet(sheet, hideOverlay))
  watch.observe(overlay, { attributes: true, attributeFilter: ['hidden'], childList: true })
}

/** The sheet. mode 'notice' (first time, from the game) or 'settings'.
 *  onSaved(social) gets the server's fresh description. */
export function openSocialSheet(social, { mode = 'settings', onSaved = null, onClosed = null } = {}) {
  const notice = mode === 'notice'
  const live = social.phase === 'live'
  const date = liveDateLabel(social.liveAt)
  const sheet = el('div', 'sheet si-sheet')
  const ig = social.instagram
  const xs = social.xAccounts || []
  const choose = !!social.hasChoice

  const head = notice
    ? `<p class="eyebrow">Account update</p>
       <h3>${live ? 'Your username now shows under your codename' : 'Your username will show under your codename'}</h3>
       <p>${live ? 'Signed-in' : `From ${esc(date)}, signed-in`} HopeTrackers agents ${live ? 'see' : 'will see'} the Instagram or X username you registered with under your codename: on Rankings, quest teams, invitations, district lists, the City feed and War of Cards. Chats stay codename only.</p>`
    : `<h3>Choose your public username</h3>
       <p>Only signed-in HT agents see it, so teammates can find you. Never on public pages or shared links. One username always shows.</p>`

  let body
  if (!choose) {
    const only = ig ? { k: 'ig', net: 'Instagram', h: ig } : xs[0] ? { k: 'x', net: 'X', h: xs[0].x } : null
    body = only
      ? `<div class="si-opts"><div class="si-opt is-static"><span class="si-ic">${socialIcon(only.k)}</span><span><b>${only.net}</b><small>@${esc(only.h)}</small></span><em class="si-tag">Shown</em></div></div>`
      : '<p class="si-note">No valid username is on your account yet. Add one in Settings.</p>'
  } else {
    const pick = social.choice?.show || 'instagram'
    const pickX = social.choice?.x || null
    const opts = []
    const radio = (v, label, sub, icon) => `<label class="si-opt"><input type="radio" name="si-show" value="${v}"${v === pick ? ' checked' : ''}><span><b>${label}</b><small>${esc(sub)}</small></span>${icon}</label>`
    if (ig) opts.push(radio('instagram', 'Instagram', `@${ig}`, socialIcon('ig')))
    if (xs.length) opts.push(radio('x', 'X', xs.length > 1 ? `${xs.length} accounts, pick one` : `@${xs[0].x}`, socialIcon('x')))
    if (ig && xs.length) opts.push(radio('both', 'Both', 'Instagram and X', `<span class="si-both">${socialIcon('ig')}${socialIcon('x')}</span>`))
    const xList = xs.length > 1
      ? `<div class="si-sub" data-xlist><span class="si-sub-h">Which X account</span>
          <div class="si-xlist" role="radiogroup" aria-label="X account to show">${xs.map((o) => `<label class="si-x"><input type="radio" name="si-x" value="${esc(o.x)}"${o.x === pickX ? ' checked' : ''}><span>@${esc(o.x)}<small>${esc(ORIGIN[o.origin] || '')}</small></span></label>`).join('')}</div></div>`
      : ''
    body = `<div class="si-opts" role="radiogroup" aria-label="Username to show">${opts.join('')}</div>${xList}`
  }

  const note = notice
    ? `You can change this any time in Settings. Usernames never appear on share images, public quest links or outside the game.${live ? '' : ` If you would rather not take part, you can retire your agent file in Settings before ${esc(date)}.`}`
    : 'Usernames never appear on share images, public quest links or outside the game.'
  const actions = notice
    ? `<div class="si-actions"><button class="btn btn-ghost" type="button" data-si="later">Later</button><button class="btn btn-primary" type="button" data-si="save">${choose ? 'Save' : 'OK'}</button></div>`
    : `<div class="si-actions is-one"><button class="btn btn-primary" type="button" data-si="save"${choose ? '' : ' hidden'}>Save</button></div>`
  // Live preview: the codename with the chosen username(s) underneath, drawn
  // by the same line every list uses.
  const codename = getState()?.player?.codename || 'Your codename'
  const preview = `<div class="si-prev"><span class="si-prev-k">Preview</span>
    <div class="si-prev-row"><span class="si-an-ava" aria-hidden="true">${esc(codename.trim().charAt(0).toUpperCase() || '?')}</span>
      <span class="si-prev-txt"><b>${esc(codename)}</b><span class="si-prev-line" aria-live="polite"></span></span></div></div>`
  sheet.innerHTML = `${head}${preview}${body}<p class="si-note">${note}</p><p class="si-err" role="alert" hidden></p>${actions}`

  // The X list only matters when X is part of the choice.
  const sub = sheet.querySelector('[data-xlist]')
  const line = sheet.querySelector('.si-prev-line')
  const sync = () => {
    const v = choose ? sheet.querySelector('input[name="si-show"]:checked')?.value : (ig ? 'instagram' : 'x')
    if (sub) sub.hidden = !(v === 'x' || v === 'both')
    const xPick = sheet.querySelector('input[name="si-x"]:checked')?.value || (xs.length === 1 ? xs[0].x : social.choice?.x || xs[0]?.x)
    const shown = { ...(v !== 'x' && ig ? { ig } : {}), ...(v !== 'instagram' && xPick ? { x: xPick } : {}) }
    line.innerHTML = socialLineHtml(shown) || '<span class="si-prev-none">No username yet</span>'
  }
  sheet.querySelectorAll('input[name="si-show"], input[name="si-x"]').forEach((i) => { i.onchange = sync })
  sync()

  const err = sheet.querySelector('.si-err')
  sheet.querySelector('[data-si="later"]')?.addEventListener('click', hideOverlay)
  const save = sheet.querySelector('[data-si="save"]')
  save?.addEventListener('click', async () => {
    const show = sheet.querySelector('input[name="si-show"]:checked')?.value
    const x = sheet.querySelector('input[name="si-x"]:checked')?.value || (xs.length === 1 ? xs[0].x : undefined)
    const params = choose ? { show, ...(x && show !== 'instagram' ? { x } : {}) } : { ack: true }
    save.disabled = true
    const res = await call('setSocialIdentity', { agentNo: getAgentNo(), ...params })
    save.disabled = false
    if (!res?.success) {
      err.hidden = false
      err.textContent = res?.error === 'social_x_unavailable' ? 'That X account can no longer be shown. Choose another.'
        : res?.error === 'rate_limited' ? 'Too many changes. Try again in a while.'
          : "Couldn't save. Check your connection and try again."
      return
    }
    hideOverlay()
    if (!notice || choose) toast(`Shown under your codename: ${shownLabel(res.social?.shown) || LABEL[show] || ''}`)
    onSaved?.(res.social)
  })
  showOverlay(asBottomSheet(sheet, hideOverlay))
  if (onClosed) {
    const overlay = document.getElementById('overlay')
    const w = new MutationObserver(() => { if (overlay.hidden || !overlay.contains(sheet)) { w.disconnect(); onClosed() } })
    w.observe(overlay, { attributes: true, attributeFilter: ['hidden'], childList: true })
  }
}
