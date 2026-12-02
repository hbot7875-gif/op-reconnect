// Social identity — the notice existing agents see before usernames switch
// on, and the "Shown under your codename" choice (Settings and the notice).
// The server decides everything (getGameState.socialNotice / getAccount
// .social, both from lib/social-identity.ts); this only draws it and saves
// with setSocialIdentity.

import { el, esc, toast, showOverlay, hideOverlay } from './state.js'
import { call } from './api.js'
import { getAgentNo } from './session.js'
import { asBottomSheet } from './reconnect-lobby.js'
import { socialIcon } from './social-line.js'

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

let noticeShownThisSession = false

// ── City (home) card during the notice period ───────────────────────
// Same card stack as broadcasts (screen-world.js), its own dismissal key.
const CARD_KEY = 'rc_social_card_seen'
export const OPEN_FLAG = 'rc_open_social_choice'

/** The announcement card on the City while the notice period runs (and
 *  until dismissed on this device). "Choose My Username" opens the choice
 *  in Settings. Empty wrapper when there's nothing to show. */
export function socialIdentityCard(state, goSettings) {
  const wrap = el('div', 'bcast-stack')
  const ph = state?.socialPhase
  if (!ph || ph.phase !== 'notice' || !getAgentNo()) return wrap
  try { if (localStorage.getItem(CARD_KEY) === ph.liveAt) return wrap } catch { return wrap }
  const card = el('div', 'bcast-card si-card')
  card.innerHTML = `
    <div class="bcast-head"><span class="bcast-eyebrow">♡ Announcement</span><button class="bcast-x" type="button" aria-label="Dismiss">✕</button></div>
    <div class="bcast-title">LET'S GET TO KNOW EACH OTHER! ♡</div>
    <p class="bcast-msg">Starting from ${esc(liveDateLabel(ph.liveAt))}, your Instagram or X username will appear below your codename across HT. Signed-in HT agents only, never on public pages or shared links.</p>
    <button class="btn btn-primary si-card-btn" type="button">Choose My Username</button>`
  card.querySelector('.bcast-x').onclick = () => { try { localStorage.setItem(CARD_KEY, ph.liveAt) } catch { /* ok */ } card.remove() }
  card.querySelector('.si-card-btn').onclick = () => { try { sessionStorage.setItem(OPEN_FLAG, '1') } catch { /* ok */ } goSettings() }
  wrap.appendChild(card)
  return wrap
}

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
  sheet.innerHTML = `
    <h3>LET'S GET TO KNOW EACH OTHER! ♡</h3>
    <p>HopeTrackers is made by ARMY, for ARMY. We want HT to be a place where you can find new moots, connect with fellow streamers and make friends along the way.</p>
    <p>${live ? 'Your Instagram or X username now appears below your codename across HT.' : `Starting from ${esc(date)}, your Instagram or X username will appear below your codename across HT.`}</p>
    <p>If you have multiple accounts registered, you can choose which one to display in Settings. At least one social username will be displayed.</p>
    <p>Your username will only be visible to signed-in HT agents, never on public pages or shared links.</p>
    <p>Let's make HT a little more connected! 💜</p>
    <div class="si-actions"><button class="btn btn-ghost" type="button" data-si="later">Later</button><button class="btn btn-primary" type="button" data-si="choose">Choose My Username</button></div>`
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
    : `<h3>Shown under your codename</h3>
       <p>Signed-in HopeTrackers agents see this, so teammates can find you. One username always shows.</p>`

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
  sheet.innerHTML = `${head}${body}<p class="si-note">${note}</p><p class="si-err" role="alert" hidden></p>${actions}`

  // The X list only matters when X is part of the choice.
  const sub = sheet.querySelector('[data-xlist]')
  const sync = () => {
    const v = sheet.querySelector('input[name="si-show"]:checked')?.value
    if (sub) sub.hidden = !(v === 'x' || v === 'both')
  }
  sheet.querySelectorAll('input[name="si-show"]').forEach((i) => { i.onchange = sync })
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
