// HT Ambassador (Community Tags, Phase 3): the Ambassador Hub inside City
// Bulletin, the submit sheet, the Ambassador sheet (rules, all five stars,
// progress, own posts), fan accounts and their verification, the promotion
// kit. (The one-time intro is the combined Community Tags announcement.)
//
// No polling and no third-party scripts: the Hub is one paged read when it
// opens (20 at a time, "Load more"), and every post is a link card whose
// Open post button goes straight to Instagram or X.
import { el, esc, toast, showOverlay, hideOverlay } from './state.js'
import { call } from './api.js'
import { getAgentNo } from './session.js'
import { rcIcon } from './reconnect-icons.js'
import { avatar, settleAvatars } from './friends.js'
import { tagPinSvg } from './community-pins.js'
import { starLadderHtml } from './tag-ladder.js'
import { guideListHtml, wireGuideList, promoHtml, wirePromo } from './visual-guides.js'
import { rememberRefCode } from './ref-code.js'
import { refCodeFromLink } from './visual-guides-rules.js'
import { igBioText } from './ambassador-signal-rules.js'
import {
  PLATFORM_LABEL, REPORT_REASONS, CAPTION_MAX, AMB_DAY, AMB_WEEK, TRUST_AFTER, ambErrorText, parsePostUrl,
} from '../supabase/functions/op-reconnect/lib/ambassador-rules.js'

const api = (action, params = {}) => call(action, { agentNo: getAgentNo(), ...params }).catch(() => null)
const starsText = (n) => '★'.repeat(Math.max(0, Math.min(5, n)))
const day = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '')

export { starLadderHtml } from './tag-ladder.js'

/* ── The Hub (inside City Bulletin) ───────────────────────────────────── */

const HUB_FILTERS = [['all', 'All'], ['ig', 'Instagram'], ['x', 'X']]
// Whalien 52, quietly: a faint whale outline and two small stars in the
// Hub's top corner, behind the text.
const HUB_WHALE = `<svg class="amb-hub-whale" viewBox="0 0 120 64" aria-hidden="true" focusable="false">
  <path d="M8 44c2-11 13-17 26-16 13 1 22 7 32 3 7-3 11-10 13-18l-8-16c7 1 12 5 14 10 3-6 9-10 15-10l-11 19c-1 19-11 35-31 41-15 4-33 3-43-2-5-3-8-7-7-11z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>
  <path d="M15 49c12 5 30 6 44 1 11-4 19-12 23-22" fill="none" stroke="currentColor" stroke-width="1" opacity=".6"/>
  <path d="M22 8l1.6 4.4L28 14l-4.4 1.6L22 20l-1.6-4.4L16 14l4.4-1.6z" fill="currentColor"/>
  <circle cx="40" cy="12" r="1.2" fill="currentColor"/></svg>`

/** A photo that fails to load falls back to the codename's first letter. */
function fallbackAvatars(root) {
  for (const img of root.querySelectorAll('.amb-who .frd-av img')) {
    const swap = () => {
      const span = img.closest('.frd-av')
      const name = img.closest('.amb-who')?.querySelector('b')?.textContent || '?'
      if (span) { span.textContent = ([...name.trim()][0] || '?').toUpperCase(); span.classList.add('is-fallback') }
    }
    if (img.complete && img.naturalWidth === 0) swap()
    else img.addEventListener('error', swap, { once: true })
  }
}

/** Pure: one Hub card. */
export function hubCardHtml(p) {
  const pin = p.stars ? tagPinSvg('a', p.stars, 'amb-pin') : ''
  return `<article class="amb-card" data-amb="${esc(p.id)}">
    <div class="amb-top"><span class="amb-who" ${p.who?.cardKey ? `data-card="${esc(p.who.cardKey)}" role="button" tabindex="0" aria-label="Open ${esc(p.who.codename)}'s Agent Card"` : ''}>${avatar(p.who || {})}
      <span><b>${esc(p.who?.codename || 'Agent')}${pin}</b><small>${p.stars ? `HT Ambassador ${starsText(p.stars)} · ` : ''}${esc(day(p.publishedAt))}</small></span></span>
      <span class="amb-plat is-${p.platform}">${esc(PLATFORM_LABEL[p.platform] || '')}</span>
      ${p.mine ? '' : `<button class="blt-more amb-more" type="button" aria-label="Report this post" data-amb-report="${esc(p.id)}">${rcIcon('more')}</button>`}</div>
    ${p.caption ? `<p class="amb-cap">${esc(p.caption)}</p>` : ''}
    <a class="amb-open" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer nofollow">${rcIcon('arrowRight')}Open post on ${esc(PLATFORM_LABEL[p.platform] || 'the app')}</a>
  </article>`
}

/** Mounts the Hub into a container (the Bulletin body). */
export function mountHub(host, { onSubmitted, focusId = null } = {}) {
  let filter = 'all'
  let posts = []
  let next = null
  let token = 0
  host.innerHTML = `<div class="amb-hub">
    <div class="amb-hub-head">${HUB_WHALE}<p>Discover and support HT posts shared by fellow ARMYs 💜</p>
      <div class="amb-hub-acts"><button type="button" class="btn btn-primary amb-submit" data-amb-submit>${rcIcon('whale')}Share your post</button>
      <button type="button" class="btn btn-ghost amb-about" data-amb-about>HT Ambassador</button></div></div>
    <div class="amb-filters" role="tablist">${HUB_FILTERS.map(([v, l]) => `<button type="button" role="tab" data-amb-f="${v}" aria-selected="${v === filter}" class="${v === filter ? 'is-on' : ''}">${l}</button>`).join('')}</div>
    <div class="amb-list" data-amb-list><div class="blt-loading" role="status">Loading posts…</div></div></div>`
  const list = host.querySelector('[data-amb-list]')
  const paint = () => {
    list.innerHTML = posts.length
      ? posts.map(hubCardHtml).join('') + (next ? '<button type="button" class="blt-more-btn amb-load" data-amb-more>Load more</button>' : '')
      : `<div class="blt-empty"><b>No posts here yet</b>Made a post or reel about HT? Share it and it shows up here.</div>`
    settleAvatars(list)
    fallbackAvatars(list)
  }
  const load = async (append = false) => {
    const t = ++token
    const res = await api('getAmbassadorHub', { platform: filter === 'all' ? null : filter, cursor: append ? next : null })
    if (t !== token || !host.isConnected) return
    if (!res?.success) { list.innerHTML = '<div class="blt-empty"><b>The Hub didn’t load</b>Check your connection and try again.</div>'; return }
    posts = append ? posts.concat(res.posts) : res.posts
    next = res.next
    paint()
    // Opened from the bell: bring that post into view, once.
    if (focusId) {
      const card = [...list.querySelectorAll('[data-amb]')].find((c) => c.dataset.amb === focusId)
      focusId = null
      if (card) { card.classList.add('is-focus'); card.scrollIntoView({ block: 'center', behavior: 'smooth' }) }
    }
  }
  host.querySelector('.amb-hub').addEventListener('click', (e) => {
    const f = e.target.closest('[data-amb-f]')
    if (f) {
      if (f.dataset.ambF === filter) return
      filter = f.dataset.ambF
      for (const b of host.querySelectorAll('[data-amb-f]')) { b.classList.toggle('is-on', b === f); b.setAttribute('aria-selected', String(b === f)) }
      list.innerHTML = '<div class="blt-loading" role="status">Loading posts…</div>'
      load()
      return
    }
    if (e.target.closest('[data-amb-more]')) { e.target.closest('[data-amb-more]').disabled = true; load(true); return }
    if (e.target.closest('[data-amb-submit]')) { openAmbassadorSubmit({ onDone: () => { onSubmitted?.(); load() } }); return }
    if (e.target.closest('[data-amb-about]')) { openAmbassador({}); return }
    const r = e.target.closest('[data-amb-report]')
    if (r) openReport(r.dataset.ambReport, () => { posts = posts.filter((p) => p.id !== r.dataset.ambReport); paint() })
  })
  load()
  return { reload: () => load() }
}

function openReport(postId, onDone) {
  const s = el('div', 'sheet blt-sheet')
  s.innerHTML = `<h2>Report post</h2><p class="blt-sub">Reports are anonymous and reviewed by the HT team. Two reports hide a post until then.</p>
    <div class="blt-menu">${Object.entries(REPORT_REASONS).map(([v, l]) => `<button type="button" data-r="${v}">${esc(l)}</button>`).join('')}</div>`
  showOverlay(s)
  for (const b of s.querySelectorAll('[data-r]')) {
    b.onclick = async () => {
      for (const o of s.querySelectorAll('[data-r]')) o.disabled = true
      const res = await api('reportAmbassadorPost', { postId, reason: b.dataset.r })
      hideOverlay()
      toast(res?.success ? 'Thanks. The HT team will take a look.' : ambErrorText(res?.error))
      if (res?.success) onDone?.()
    }
  }
}

/* ── Submitting ───────────────────────────────────────────────────────── */

export async function openAmbassadorSubmit({ onDone, back = null } = {}) {
  const s = el('div', 'sheet blt-sheet amb-sheet')
  s.innerHTML = '<h2>Share your post</h2><div class="blt-loading" role="status">One moment…</div>'
  showOverlay(s)
  const me = await api('getMyAmbassador')
  if (!s.isConnected) return
  if (!me?.success) { s.innerHTML = `<h2>Share your post</h2><p class="blt-sub">${esc(ambErrorText(me?.error))}</p>`; return }
  const full = me.left.today <= 0 || me.left.week <= 0
  const igAccounts = me.accounts.filter((a) => a.platform === 'ig')
  s.innerHTML = `<h2>Share your post</h2>
    <p class="blt-sub">An original Instagram post or reel, or an X post, about HT. ${me.trust.trusted ? 'Your X posts from a verified account go live right away; others are checked by the HT team first.' : `Your first ${TRUST_AFTER} are checked by the HT team before they show in the Hub.`}</p>
    <div class="blt-field"><label>Link to your post</label><input class="amb-url" type="url" inputmode="url" autocomplete="off" placeholder="https://www.instagram.com/reel/… or https://x.com/…/status/…"></div>
    <p class="amb-hint" data-hint></p>
    ${igAccounts.length ? `<div class="amb-acc-pick" data-acc hidden><div class="blt-h">Which account posted it?</div><div class="blt-chips">${igAccounts.map((a) => `<button type="button" data-v="${esc(a.id)}">@${esc(a.handle)}${a.status === 'verified' ? ' ✓' : ''}</button>`).join('')}</div></div>` : ''}
    <div class="blt-field"><label>Caption (optional)</label><textarea maxlength="${CAPTION_MAX}" placeholder="Reel about my first district"></textarea><span class="blt-count">0/${CAPTION_MAX}</span></div>
    <ul class="blt-rules"><li>${rcIcon('check')}<span>Your own original post, about HT. Reposts don’t count. Posts from before HT Ambassador started count too.</span></li>
      <li>${rcIcon('users')}<span>Other agents can open your post from the Hub, so they can see the account that posted it.</span></li>
      <li>${rcIcon('clock')}<span>No need to verify your account first — unverified posts wait for the HT team.</span></li>
      <li>${rcIcon('clock')}<span>${full ? 'You’ve reached today’s or this week’s limit.' : `${me.left.today} of ${AMB_DAY} left today · ${me.left.week} of ${AMB_WEEK} this week.`}</span></li>
      <li>${rcIcon('heart')}<span>Stars count approved posts only — never likes, views or followers.</span></li></ul>
    <p class="blt-err" role="alert"></p>
    <div class="blt-actions"><button class="btn btn-ghost" type="button" data-cancel>${back ? 'Back' : 'Cancel'}</button><button class="btn btn-primary" type="button" data-send ${full ? 'disabled' : ''}>Submit</button></div>`
  const url = s.querySelector('.amb-url')
  const hint = s.querySelector('[data-hint]')
  const acc = s.querySelector('[data-acc]')
  const ta = s.querySelector('textarea')
  const err = s.querySelector('.blt-err')
  let accountId = igAccounts.length === 1 ? igAccounts[0].id : null
  ta.oninput = () => { s.querySelector('.blt-count').textContent = `${[...ta.value].length}/${CAPTION_MAX}` }
  url.oninput = () => {
    const p = parsePostUrl(url.value)
    err.textContent = ''
    hint.textContent = !url.value.trim() ? '' : p.error ? ambErrorText(p.error) : p.platform === 'ig' ? 'Instagram post — checked by the HT team.' : 'X post — we’ll check which account posted it.'
    if (acc) acc.hidden = p.platform !== 'ig'
  }
  for (const b of s.querySelectorAll('[data-acc] [data-v]')) {
    if (b.dataset.v === accountId) b.classList.add('is-on')
    b.onclick = () => { accountId = b.dataset.v; for (const o of s.querySelectorAll('[data-acc] [data-v]')) o.classList.toggle('is-on', o === b) }
  }
  s.querySelector('[data-cancel]').onclick = () => (back ? back() : hideOverlay())
  s.querySelector('[data-send]').onclick = async (e) => {
    const p = parsePostUrl(url.value)
    if (p.error) { err.textContent = ambErrorText(p.error); return }
    e.target.disabled = true
    const res = await api('submitAmbassadorPost', { url: url.value, caption: ta.value, accountId: p.platform === 'ig' ? accountId : null })
    if (!res?.success) { e.target.disabled = false; err.textContent = ambErrorText(res?.error); return }
    hideOverlay()
    toast(res.status === 'approved' ? 'Posted to the Ambassador Hub!' : 'Thanks! The HT team will check it soon.')
    onDone?.(res)
  }
}

/* ── The Ambassador sheet ─────────────────────────────────────────────── */

const STATUS = { approved: ['Approved', 'is-ok'], pending: ['In review', ''], unproven: ['In review · account not verified', 'is-review'], rejected: ['Not approved', 'is-off'], hidden: ['Under review', 'is-review'], removed: ['Removed', 'is-off'] }
const TRUST_LINE = {
  new: (t) => `${t.toGo} more approved post${t.toGo === 1 ? '' : 's'} until your X posts from a verified account can go live without waiting.`,
  trusted: () => 'Your X posts from a verified account go live right away. Instagram posts are always checked, because their links don’t say who posted them.',
  paused: () => '3 posts weren’t approved in the last 30 days, so every post is checked for now.',
  review_all: () => 'The HT team checks each of your posts.',
}

/** Pure: the sheet body (also used by the harness). */
export function ambassadorHtml(res) {
  const a = res.ambassador || { approved: 0, stars: 0, next: null }
  const next = a.next
  return `<div class="eyebrow">HT Ambassador</div>
    <div class="cn-head">${tagPinSvg('a', Math.max(1, a.stars), a.stars ? 'cn-pin' : 'cn-pin is-muted')}
      <span><b class="cn-title">HT Ambassador ${starsText(a.stars)}</b><small>Make original Instagram or X posts about HT. Each approved post counts.</small></span></div>
    <div class="cn-kpis"><div><b>${res.counts.approved}</b><small>Approved</small></div><div><b>${res.counts.pending}</b><small>In review</small></div><div><b>${res.counts.rejected}</b><small>Not approved</small></div></div>
    <div class="cn-prog">${next
      ? `<div class="cn-prog-row"><span>Next ${starsText(next.stars)}</span><b>${a.approved} / ${next.need}</b></div><div class="ac-bar"><i style="width:${next.pct}%"></i></div>`
      : '<div class="cn-prog-row"><span>Top star reached</span></div>'}</div>
    ${starLadderHtml('ambassador', a.approved, ['approved post', 'approved posts'])}
    <div class="amb-btns"><button type="button" class="btn btn-primary" data-go="submit">${rcIcon('whale')}Share a post</button>
      <button type="button" class="btn btn-ghost" data-go="kit">${rcIcon('share')}Promotion kit</button></div>
    <div class="gd-counts amb-rules"><b>How it works</b>
      <ul><li>Anyone can take part. It’s optional.</li>
        <li>Your own original Instagram post or reel, or X post, about HT — older posts from before launch too. Stories and reposts don’t count.</li>
        <li>You can submit before verifying your account; the HT team checks those posts. Verified accounts make reviews quicker.</li>
        <li>Posts in the Hub link to your post, so other agents can see the account that shared it.</li>
        <li>Up to ${AMB_DAY} a day and ${AMB_WEEK} a week. Each post can be shared once.</li>
        <li>Your first ${TRUST_AFTER} are checked by the HT team. ${esc((TRUST_LINE[res.trust?.reason] || TRUST_LINE.new)(res.trust || { toGo: TRUST_AFTER }))}</li>
        <li>No likes, comments or follows are ever needed or counted.</li></ul></div>
    <div class="amb-sec"><b>Your accounts</b><button type="button" class="cn-btn" data-go="accounts">${rcIcon('userPlus')}Manage</button></div>
    <p class="amb-acc-line">${res.accounts.length ? res.accounts.map((x) => `${x.platform === 'ig' ? 'IG' : 'X'} @${esc(x.handle)} ${x.status === 'verified' ? '✓' : '<i>· not verified</i>'}`).join(' · ') : 'Add your Instagram or X accounts, including fan accounts.'}</p>
    ${res.posts.length ? `<div class="amb-sec"><b>Your posts</b></div><ul class="cn-list">${res.posts.map((p) => {
      const [label, cls] = STATUS[p.status === 'pending' && !p.proven ? 'unproven' : p.status] || STATUS.pending
      return `<li><a class="cn-who" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer nofollow"><b>${esc(p.caption || `${PLATFORM_LABEL[p.platform]} post`)}</b><small>${esc(PLATFORM_LABEL[p.platform])} · ${esc(day(p.createdAt))}${p.reason ? ` · ${esc(p.reason)}` : ''}</small></a>
        <span class="cn-state ${cls}">${label}</span>${p.status === 'pending' || p.status === 'approved' ? `<button type="button" class="cn-btn" data-rm="${esc(p.id)}" aria-label="Remove this post">${rcIcon('x')}</button>` : ''}</li>`
    }).join('')}</ul>` : '<p class="cn-empty">No posts yet. Share your first one and it shows up here.</p>'}
    <p class="cn-only">Only you see your accounts and this list.</p>`
}

export async function openAmbassador({ back = null } = {}) {
  const sheet = el('div', 'sheet ac-sheet cn-sheet amb-own')
  sheet.setAttribute('aria-label', 'HT Ambassador')
  sheet.innerHTML = '<div class="ac-sheet-body"><div class="ac-loading" role="status">Loading…</div></div>'
  const body = sheet.querySelector('.ac-sheet-body')
  showOverlay(sheet)
  const res = await api('getMyAmbassador')
  if (!sheet.isConnected) return
  if (!res?.success) { body.innerHTML = '<p class="ac-note">Couldn’t open this right now. Try again.</p>'; return }
  const again = () => openAmbassador({ back })
  body.innerHTML = ambassadorHtml(res) + `<div class="ac-actions is-one"><button class="btn btn-ghost ac-act" type="button" data-back>${back ? 'Back' : 'Close'}</button></div>`
  body.querySelector('[data-back]').onclick = () => (back ? back() : hideOverlay())
  body.querySelector('[data-go="submit"]').onclick = () => openAmbassadorSubmit({ back: again, onDone: again })
  body.querySelector('[data-go="kit"]').onclick = () => openPromoKit(res, { back: again })
  body.querySelector('[data-go="accounts"]').onclick = () => openAccounts(res, { back: again })
  for (const b of body.querySelectorAll('[data-rm]')) {
    b.onclick = async () => {
      if (!window.confirm('Remove this post from the Hub? It can’t be shared again.')) return
      b.disabled = true
      const r = await api('removeMyAmbassadorPost', { postId: b.dataset.rm })
      if (!r?.success) { b.disabled = false; toast(ambErrorText(r?.error)); return }
      again()
    }
  }
}

/* ── Accounts ─────────────────────────────────────────────────────────── */

/** Pure: the accounts sheet body. */
export function accountsHtml(res) {
  const signup = refCodeFromLink(res?.link)
  // Instagram: the agent adds a referral line to their bio (it stays there
  // after verifying, for ARMYs who want to join HT). Without a referral code
  // (rare), the account's HT code still works.
  const bio = signup ? igBioText(signup) : null
  const bioBox = bio ? `<span class="amb-bio"><span class="amb-bio-text">${esc(bio).replace('\n', '<br>')}</span><button type="button" class="cn-btn" data-copybio>${rcIcon('share')}Copy</button></span>` : ''
  const KEEP = 'Keep it in your bio after you’re verified, so other ARMYs who want to join HT can use your code.'
  const igPending = (a) => bio ? `Add this to your Instagram bio. The HT team checks it. ${KEEP}` : `Put <code>${esc(a.code)}</code> in your Instagram bio. The HT team checks it.`
  const row = (a) => `<li class="amb-acc" data-acc="${esc(a.id)}"><span><b>${a.platform === 'ig' ? 'Instagram' : 'X'} · @${esc(a.handle)}</b>
      <small>${a.status === 'verified' ? (a.platform === 'ig' && bio ? 'Verified. Keep your referral line in your bio, so other ARMYs can join HT with your code.' : 'Verified') : a.status === 'rejected'
        ? (a.platform === 'ig' ? (a.note
          ? `Not verified yet. From the HT team: “${esc(a.note)}” Fixed it? Tap Check again.`
          : `Not verified yet: this wasn’t in your bio. ${bio ? 'Add it' : `Put <code>${esc(a.code)}</code> in your bio`}, then tap Check again.`) : 'Couldn’t verify — check the code and add it again')
        : a.platform === 'ig' ? igPending(a)
        : `Post <code>${esc(a.code)}</code> from @${esc(a.handle)}, then paste that post’s link here.`}</small>
      ${a.platform === 'ig' && a.status !== 'verified' ? bioBox : ''}
      ${a.status === 'rejected' && a.platform === 'ig' ? `<span class="amb-verify"><button type="button" class="cn-btn is-main" data-recheck>Check again</button></span>` : ''}
      ${a.status === 'pending' && a.platform === 'x' ? `<span class="amb-verify"><input type="url" placeholder="Link to the post with your code" data-vurl><button type="button" class="cn-btn is-main" data-verify>Verify</button></span>` : ''}</span>
      <button type="button" class="cn-btn" data-del aria-label="Remove @${esc(a.handle)}">${rcIcon('x')}</button></li>`
  return `<div class="eyebrow">HT Ambassador</div><h3 class="ac-ts-title">Your accounts</h3>
    <p class="ac-ts-sub">Add the accounts you post from, including fan accounts. Verifying one proves it’s yours, so nobody else can submit its posts.</p>
    <ul class="amb-accs">${res.accounts.map(row).join('') || '<li class="cn-empty">No accounts yet.</li>'}</ul>
    ${res.suggest?.length ? `<div class="amb-sec"><b>From your sign-up</b></div><div class="blt-chips">${res.suggest.map((x) => `<button type="button" data-sug="${x.platform}:${esc(x.handle)}">+ ${x.platform === 'ig' ? 'IG' : 'X'} @${esc(x.handle)}</button>`).join('')}</div>` : ''}
    <div class="amb-sec"><b>Add an account</b></div>
    <div class="amb-add"><select data-plat aria-label="Platform"><option value="ig">Instagram</option><option value="x">X</option></select>
      <input type="text" autocomplete="off" placeholder="@username" data-handle><button type="button" class="cn-btn is-main" data-add>Add</button></div>
    <p class="blt-err" role="alert"></p>`
}

function openAccounts(res, { back }) {
  const sheet = el('div', 'sheet ac-sheet cn-sheet amb-own')
  sheet.innerHTML = `<div class="ac-sheet-body">${accountsHtml(res)}<div class="ac-actions is-one"><button class="btn btn-ghost ac-act" type="button" data-back>Back</button></div></div>`
  showOverlay(sheet)
  const err = sheet.querySelector('.blt-err')
  const refresh = async () => {
    const r = await api('getMyAmbassador')
    if (r?.success) { Object.assign(res, r); openAccounts(res, { back }) }
  }
  const add = async (platform, handle) => {
    const r = await api('addAmbassadorAccount', { platform, handle })
    if (!r?.success) { err.textContent = ambErrorText(r?.error); return }
    refresh()
  }
  sheet.querySelector('[data-back]').onclick = back
  sheet.querySelector('[data-add]').onclick = () => add(sheet.querySelector('[data-plat]').value, sheet.querySelector('[data-handle]').value)
  for (const b of sheet.querySelectorAll('[data-sug]')) b.onclick = () => { const [p, h] = b.dataset.sug.split(':'); add(p, h) }
  for (const li of sheet.querySelectorAll('[data-acc]')) {
    li.querySelector('[data-del]').onclick = async () => {
      const r = await api('removeAmbassadorAccount', { accountId: li.dataset.acc })
      if (!r?.success) { err.textContent = ambErrorText(r?.error); return }
      refresh()
    }
    const cb = li.querySelector('[data-copybio]')
    if (cb) cb.onclick = async () => {
      const text = igBioText(refCodeFromLink(res.link))
      try { await navigator.clipboard.writeText(text); toast('Bio text copied') } catch { toast(text) }
    }
    const rc = li.querySelector('[data-recheck]')
    if (rc) rc.onclick = async () => {
      rc.disabled = true
      const r = await api('requestAmbassadorRecheck', { accountId: li.dataset.acc })
      if (!r?.success) { rc.disabled = false; err.textContent = ambErrorText(r?.error); return }
      toast('Sent. The HT team will check your bio again.')
      refresh()
    }
    const v = li.querySelector('[data-verify]')
    if (v) v.onclick = async () => {
      v.disabled = true
      const r = await api('verifyXAccount', { accountId: li.dataset.acc, url: li.querySelector('[data-vurl]').value })
      v.disabled = false
      if (!r?.success) { err.textContent = ambErrorText(r?.error); return }
      toast('Account verified')
      refresh()
    }
  }
}

/* ── Promotion kit ────────────────────────────────────────────────────── */

export function promoKitHtml(res) {
  const link = res.link || ''
  return `<div class="eyebrow">HT Ambassador</div><h3 class="ac-ts-title">Promotion kit</h3>
    <p class="ac-ts-sub">Everything here is optional — use what fits your post.</p>
    <div class="amb-sec"><b>Share Agent Card</b></div>
    <button type="button" class="btn btn-primary amb-kit-wide" data-kit="card">${rcIcon('share')}Share my Agent Card</button>
    <div class="amb-sec"><b>Copy sign-up link</b><small>For ARMYs new to HT. It's not a ReConnect team invite.</small></div>
    <div class="amb-kit-link"><code>${esc(link.replace(/^https:\/\//, '') || 'No link yet')}</code>
      <button type="button" class="btn btn-ghost" data-kit="link" ${link ? '' : 'disabled'}>${rcIcon('copy')}Copy</button></div>
    <div class="amb-sec"><b>Promotional materials</b><small>One-image explainers</small></div>
    ${promoHtml()}
    <div class="amb-sec"><b>Game walkthroughs</b><small>Swipe, save or share</small></div>
    ${guideListHtml()}
    <div class="amb-sec"><b>Copyable captions</b><small>Tap to copy. They include your link.</small></div>
    <ul class="amb-caps">${(res.captions || []).map((c, i) => `<li><button type="button" data-cap="${i}">${esc(c)}</button></li>`).join('')}</ul>`
}

function openPromoKit(res, { back }) {
  const code = refCodeFromLink(res.link)
  rememberRefCode(code)
  const sheet = el('div', 'sheet ac-sheet cn-sheet amb-own')
  sheet.innerHTML = `<div class="ac-sheet-body">${promoKitHtml(res)}<div class="ac-actions is-one"><button class="btn btn-ghost ac-act" type="button" data-back>Back</button></div></div>`
  showOverlay(sheet)
  const again = () => openPromoKit(res, { back })
  const copy = async (text, ok) => { try { await navigator.clipboard.writeText(text); toast(ok) } catch { toast(text) } }
  sheet.querySelector('[data-back]').onclick = back
  sheet.querySelector('[data-kit="card"]').onclick = async () => {
    const { openCardShare } = await import('./card-share.js')
    openCardShare({ back: again })
  }
  sheet.querySelector('[data-kit="link"]').onclick = () => copy(res.link, 'Link copied')
  wirePromo(sheet, { back: again, code })
  wireGuideList(sheet, { back: again, code })
  for (const b of sheet.querySelectorAll('[data-cap]')) b.onclick = () => copy(res.captions[Number(b.dataset.cap)], 'Caption copied')
}

