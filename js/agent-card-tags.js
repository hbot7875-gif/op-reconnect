// Community Tags on the Agent Card: the tag row (up to 4 chosen tags, "+N"
// for the rest), the tag sheet (every tag, counts, owner-only progress and
// "Show on my card"), and the ARMY Connector sheet (code, link, totals,
// progress, the agent's own referrals with an optional Add Friend).
//
// Creator Tags keep their own sheet of creations (openCreatorWorks). No
// polling: each sheet is one call when opened.
import { esc, showOverlay, hideOverlay, toast, el } from './state.js'
import { call } from './api.js'
import { getAgentNo } from './session.js'
import { rcIcon } from './reconnect-icons.js'
import { tagPinSvg } from './community-pins.js'
import { starLadderHtml } from './tag-ladder.js'
import { friendAct, friendErrText } from './friends.js'
import { rememberRefCode } from './ref-code.js'
import {
  TAG_LABEL, TAG_SHORT, PIN_CODE, CARD_TAGS_MAX, tagUnitText, chosenTags, refLink, GUIDE_KINDS,
} from '../supabase/functions/op-reconnect/lib/community-tags-rules.js'
import { nextStar } from '../supabase/functions/op-reconnect/lib/creator-tags-rules.js'

export const TAG_ICON = Object.freeze({ badge: 'palette', playlist: 'headphones', connector: 'heartHandshake', guide: 'wand', ambassador: 'whale' })
const starsText = (n) => '★'.repeat(Math.max(0, Math.min(5, n)))
const CREATOR = ['badge', 'playlist']

/** Earned tags + the ones to show. New servers send tags/shown; an older
 *  response (or a cached own card) only has creator. */
export function cardTagView(card) {
  const tags = card?.tags || card?.creator || {}
  const shown = card?.tags && Array.isArray(card.shown) ? card.shown : chosenTags(tags, card?.own?.cardTags ?? null)
  const earned = Object.keys(tags).filter((k) => tags[k]?.stars > 0)
  return { tags, shown: shown.filter((k) => earned.includes(k)).slice(0, CARD_TAGS_MAX), earned }
}

/** The compact row under the name. One tag: full label; more: short ones. */
export function tagsRowHtml(card) {
  const { tags, shown, earned } = cardTagView(card)
  if (!shown.length) return ''
  const extra = earned.length - shown.length
  const short = shown.length > 1
  return `<div class="ac-tags">${shown.map((k) => {
    const t = tags[k]
    return `<button type="button" class="ac-tag is-${k}${t.gold ? ' is-gold' : ''}" data-tag="${k}"
      aria-label="${esc(TAG_LABEL[k])}, ${t.stars} star${t.stars === 1 ? '' : 's'}, ${esc(tagUnitText(k, t.count))}">${rcIcon(TAG_ICON[k])}<span>${esc(short ? TAG_SHORT[k] : TAG_LABEL[k])}</span><b aria-hidden="true">${starsText(t.stars)}</b></button>`
  }).join('')}${extra > 0 ? `<button type="button" class="ac-tag ac-tag-more" data-tags-all aria-label="${extra} more tag${extra === 1 ? '' : 's'}">+${extra}</button>` : ''}</div>`
}

/** Tag taps: creator tags open creations, Connector opens its sheet (owner)
 *  or what it means, "+N" opens every tag. */
export function wireTags(root, card, { back = null, openWorks, onTagsSaved } = {}) {
  for (const b of root.querySelectorAll('.ac-tag[data-tag]')) {
    b.onclick = (e) => {
      e.stopPropagation()
      const k = b.dataset.tag
      if (CREATOR.includes(k)) return openWorks?.(card, k, back)
      if (k === 'connector' && card.self) return openConnector({ back })
      if (k === 'guide' && card.self) return openGuide({ back })
      if (k === 'ambassador' && card.self) return import('./ambassador.js').then((m) => m.openAmbassador({ back }))
      return openTagSheet(card, { back, openWorks, onTagsSaved })
    }
  }
  const more = root.querySelector('[data-tags-all]')
  if (more) more.onclick = (e) => { e.stopPropagation(); openTagSheet(card, { back, openWorks, onTagsSaved }) }
}

const ABOUT = {
  badge: 'Badge photos they made that are live in HT.',
  playlist: 'Playlists they shared in the Vault or the LOVE IS BLIND? corner.',
  connector: 'ARMYs who joined with their code and restored Home Base.',
  guide: 'Agents they helped who then restored Home Base.',
  ambassador: 'Their own posts about HT, approved for the Ambassador Hub.',
}

/** Every tag with stars and counts. The owner also sees progress and picks
 *  up to 4 to show (the first 2 are their Rankings icons). */
export function openTagSheet(card, { back = null, openWorks, onTagsSaved } = {}) {
  const { tags, shown, earned } = cardTagView(card)
  const own = card.self ? card.own || {} : null
  const sheet = el('div', 'sheet ac-sheet ac-tagsheet')
  sheet.setAttribute('aria-label', 'Tags')
  sheet.innerHTML = '<div class="ac-sheet-body"></div>'
  const body = sheet.querySelector('.ac-sheet-body')
  let pick = own ? [...shown] : null
  const progressOf = (k) => {
    if (!own) return ''
    const n = tags[k]?.count || 0
    const next = k === 'connector' ? own.connector?.next : k === 'guide' ? (own.guide?.next ?? nextStar(k, n)) : k === 'ambassador' ? (own.ambassador?.next ?? nextStar(k, n)) : (own.creator?.[k]?.next ?? nextStar(k, n))
    return next ? `${next.toGo} more for ${starsText(next.stars)}` : 'Top star reached'
  }
  const paint = () => {
    body.innerHTML = `<div class="eyebrow">${esc(card.codename || '')}</div>
      <h3 class="ac-ts-title">${own ? 'Your tags' : 'Tags'}</h3>
      ${own ? `<p class="ac-ts-sub">Pick up to ${CARD_TAGS_MAX} for your card. The first 2 show in Rankings.</p>` : ''}
      <ul class="ac-ts-list">${earned.map((k) => {
        const t = tags[k]
        const on = pick ? pick.indexOf(k) : -1
        return `<li class="ac-ts-row">
          <button type="button" class="ac-ts-open" data-open="${k}">${tagPinSvg(PIN_CODE[k], t.stars, 'ac-ts-pin')}
            <span class="ac-ts-txt"><b>${esc(TAG_LABEL[k])} <i>${starsText(t.stars)}</i></b><small>${esc(tagUnitText(k, t.count))}${own ? ` · ${esc(progressOf(k))}` : ''}</small><small class="ac-ts-about">${esc(ABOUT[k] || '')}</small></span></button>
          ${pick ? `<button type="button" class="ac-ts-pick${on >= 0 ? ' is-on' : ''}" data-pick="${k}" aria-pressed="${on >= 0}" aria-label="Show ${esc(TAG_LABEL[k])} on my card">${on >= 0 ? on + 1 : ''}</button>` : ''}
        </li>`
      }).join('')}</ul>
      ${own ? `<p class="ac-ts-note">${pick.length} of ${CARD_TAGS_MAX} shown</p>
        <div class="ac-actions"><button class="btn btn-ghost ac-act" type="button" data-cancel>${back ? 'Back' : 'Close'}</button><button class="btn btn-primary ac-act" type="button" data-save>Save</button></div>`
        : back ? '<div class="ac-actions is-one"><button class="btn btn-ghost ac-act" type="button" data-back>Back to card</button></div>' : ''}`
    for (const b of body.querySelectorAll('[data-open]')) {
      b.onclick = () => {
        const k = b.dataset.open
        if (CREATOR.includes(k)) openWorks?.(card, k, () => openTagSheet(card, { back, openWorks, onTagsSaved }))
        else if (k === 'connector' && own) openConnector({ back: () => openTagSheet(card, { back, openWorks, onTagsSaved }) })
        else if (k === 'guide' && own) openGuide({ back: () => openTagSheet(card, { back, openWorks, onTagsSaved }) })
        else if (k === 'ambassador' && own) import('./ambassador.js').then((m) => m.openAmbassador({ back: () => openTagSheet(card, { back, openWorks, onTagsSaved }) }))
      }
    }
    for (const b of body.querySelectorAll('[data-pick]')) {
      b.onclick = () => {
        const k = b.dataset.pick
        if (pick.includes(k)) pick = pick.filter((x) => x !== k)
        else if (pick.length < CARD_TAGS_MAX) pick = [...pick, k]
        else { toast(`You can show ${CARD_TAGS_MAX} tags. Untick one first.`); return }
        paint()
      }
    }
    const save = body.querySelector('[data-save]')
    if (save) {
      save.onclick = async () => {
        save.disabled = true
        const res = await call('setCardTags', { agentNo: getAgentNo(), tags: pick }).catch(() => null)
        if (!res?.success) { save.disabled = false; toast('Couldn’t save right now. Try again.'); return }
        onTagsSaved?.(res.tags)
        toast('Tags saved')
        if (back) back(); else hideOverlay()
      }
    }
    const cancel = body.querySelector('[data-cancel], [data-back]')
    if (cancel) cancel.onclick = () => (back ? back() : hideOverlay())
  }
  paint()
  showOverlay(sheet)
}

/* ── ARMY Connector sheet ─────────────────────────────────────────────── */

const STATE = {
  home_base: ['On Home Base', ''],
  qualified: ['Restored ✓', 'is-ok'],
  review: ['Under review', 'is-review'],
  rejected: ['Not counted', 'is-off'],
}
const REWARD = { 3: 'Purple Connection card theme', 5: 'Golden Connection card theme' }

function connectorHtml(res) {
  const c = res.connector || { qualified: 0, pending: 0, review: 0, total: 0, stars: 0, next: null }
  const next = c.next
  const reward = next && REWARD[next.stars] ? ` · <b>${REWARD[next.stars]}</b>` : ''
  const list = res.referrals || []
  return `<div class="eyebrow">ARMY Connector</div>
    <div class="cn-head">${c.stars ? tagPinSvg('c', c.stars, 'cn-pin') : `<span class="cn-pin is-empty">${rcIcon('heartHandshake')}</span>`}
      <span><b class="cn-title">ARMY Connector ${starsText(c.stars)}</b><small>A friend counts when they restore <b>Home Base</b>.</small></span></div>
    <div class="cn-kpis"><div><b>${c.total}</b><small>Total</small></div><div><b>${c.pending}</b><small>Pending</small></div><div><b>${c.qualified}</b><small>Qualified</small></div></div>
    ${c.review ? `<p class="cn-review">${c.review} under review by the HT team.</p>` : ''}
    <div class="cn-prog">${next
      ? `<div class="cn-prog-row"><span>Next ${starsText(next.stars)}${reward}</span><b>${c.qualified} / ${next.need}</b></div><div class="ac-bar"><i style="width:${next.pct}%"></i></div>`
      : '<div class="cn-prog-row"><span>Top star reached · <b>Golden Connection</b> unlocked</span></div>'}</div>
    ${starLadderHtml('connector', c.qualified, ['qualified ARMY', 'qualified ARMYs'])}
    <div class="cn-code"><span class="cn-code-k">Your HT sign-up code</span><b class="cn-code-v">${esc(res.code || '—')}</b>
      <button type="button" class="cn-btn" data-copy ${res.code ? '' : 'disabled'}>${rcIcon('link')}Copy sign-up link</button>
      <button type="button" class="cn-btn is-main" data-share-card>${rcIcon('share')}Share card</button></div>
    ${list.length ? `<ul class="cn-list">${list.map((r) => {
      const [label, cls] = STATE[r.state] || STATE.home_base
      const friend = r.friend === 'friends' ? '<span class="cn-chip">Friends</span>'
        : r.friend === 'sent' ? '<span class="cn-chip">Request sent</span>'
          : r.friend === 'received' ? `<button type="button" class="cn-btn" data-accept="${esc(r.cardKey)}">Accept</button>`
            : `<button type="button" class="cn-btn" data-add="${esc(r.cardKey)}">${rcIcon('userPlus')}Add friend</button>`
      const when = r.joinedAt ? new Date(r.joinedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : ''
      return `<li><button type="button" class="cn-who" data-card="${esc(r.cardKey)}"><b>${esc(r.codename)}</b><small>Joined ${esc(when)}${r.event ? ' · LOVE IS BLIND?' : ''}</small></button>
        <span class="cn-state ${cls}">${label}</span>${friend}</li>`
    }).join('')}</ul>` : '<p class="cn-empty">Nobody has joined with your code yet. Share your card and they’ll show up here.</p>'}
    <p class="cn-only">Only you see this list. Adding them as a friend is up to you.</p>`
}

export async function openConnector({ back = null, onShare } = {}) {
  const sheet = el('div', 'sheet ac-sheet cn-sheet')
  sheet.setAttribute('aria-label', 'ARMY Connector')
  sheet.innerHTML = '<div class="ac-sheet-body"><div class="ac-loading" role="status">Loading…</div></div>'
  const body = sheet.querySelector('.ac-sheet-body')
  showOverlay(sheet)
  const res = await call('getMyReferrals', { agentNo: getAgentNo() }).catch(() => null)
  if (!sheet.isConnected) return
  if (!res?.success) { body.innerHTML = '<p class="ac-note">Couldn’t open this right now. Try again.</p>'; return }
  rememberRefCode(res.code)
  body.innerHTML = connectorHtml(res) + (back ? '<div class="ac-actions is-one"><button class="btn btn-ghost ac-act" type="button" data-back>Back</button></div>' : '')
  const copy = body.querySelector('[data-copy]')
  if (copy) copy.onclick = async () => {
    const link = res.link || refLink(res.code)
    try { await navigator.clipboard.writeText(link); toast('Link copied') } catch { toast(link) }
  }
  body.querySelector('[data-share-card]').onclick = async () => {
    const { openCardShare } = await import('./card-share.js')
    openCardShare({ back: () => openConnector({ back, onShare }) })
  }
  for (const b of body.querySelectorAll('[data-add], [data-accept]')) {
    b.onclick = async (e) => {
      e.stopPropagation()
      b.disabled = true
      const key = b.dataset.add || b.dataset.accept
      const r = await friendAct(key, b.dataset.add ? 'request' : 'accept')
      if (!r?.success) { b.disabled = false; toast(friendErrText(r?.error)); return }
      b.outerHTML = `<span class="cn-chip">${r.state === 'friends' ? 'Friends' : 'Request sent'}</span>`
    }
  }
  const bk = body.querySelector('[data-back]')
  if (bk) bk.onclick = () => back()
}

/* ── HT Guide sheet ───────────────────────────────────────────────────── */

/** Pure: the Guide sheet body from getMyGuide (also used by the harness). */
export function guideHtml(res) {
  const g = res.guide || { assists: 0, stars: 0, next: null }
  const e = res.eligibility || { ok: false, restored: 0, needRestored: 5, days: 0, needDays: 30 }
  const next = g.next
  const list = res.helped || []
  return `<div class="eyebrow">HT Guide</div>
    <div class="cn-head">${tagPinSvg('g', Math.max(1, g.stars), g.stars ? 'cn-pin' : 'cn-pin is-muted')}
      <span><b class="cn-title">HT Guide ${starsText(g.stars)}</b><small>Help a new agent with <b>Home Base</b>. It counts when they restore it within 14 days.</small></span></div>
    ${e.ok ? '' : `<p class="cn-review gd-wait">You can earn Guide stars with ${e.needRestored} restored districts and ${e.needDays} days in HT. You have ${Math.min(e.restored, e.needRestored)}/${e.needRestored} and ${Math.min(e.days, e.needDays)}/${e.needDays} days.</p>`}
    <div class="cn-kpis gd-kpis"><div><b>${g.assists}</b><small>Agents helped</small></div><div><b>${next ? next.need : '—'}</b><small>${next ? `For ${starsText(next.stars)}` : 'Top star'}</small></div></div>
    <div class="cn-prog">${next
      ? `<div class="cn-prog-row"><span>Next ${starsText(next.stars)}</span><b>${g.assists} / ${next.need}</b></div><div class="ac-bar"><i style="width:${next.pct}%"></i></div>`
      : '<div class="cn-prog-row"><span>Top star reached</span></div>'}</div>
    ${starLadderHtml('guide', g.assists, ['agent helped', 'agents helped'])}
    <button type="button" class="gk-open" data-kit>${rcIcon('book')}<span><b>Guide kit</b><small>Walkthroughs and answers to share with new agents</small></span>${rcIcon('arrowRight')}</button>
    <button type="button" class="gd-switch${res.optin ? ' is-on' : ''}" role="switch" aria-checked="${res.optin ? 'true' : 'false'}" data-optin>
      <span><b>I’m happy to help</b><small>Show your HT Guide symbol and let new agents know you’re available to help.</small></span><i aria-hidden="true"></i></button>
    <div class="gd-counts"><b>What counts</b>
      <ul><li>Finishing or banking a Backup Pass for their Home Base</li><li>Streaming in their Home Base ReConnect team</li><li>Your reply marked <i>Helpful answer</i> on their question</li></ul>
      <small>Once per agent. Replies alone or just joining a team don’t count.</small></div>
    ${list.length ? `<ul class="cn-list">${list.map((r) => {
      const when = r.creditedAt ? new Date(r.creditedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : ''
      return `<li><button type="button" class="cn-who" data-card="${esc(r.cardKey)}"><b>${esc(r.codename)}</b><small>${esc(GUIDE_KINDS[r.kind] || '')} · ${esc(when)}</small></button>
        <span class="cn-state is-ok">Home Base ✓</span></li>`
    }).join('')}</ul>` : '<p class="cn-empty">No agents yet. Help someone on Home Base and they’ll show up here.</p>'}
    <p class="cn-only">Only you see this list.</p>`
}

export async function openGuide({ back = null } = {}) {
  const sheet = el('div', 'sheet ac-sheet cn-sheet gd-sheet')
  sheet.setAttribute('aria-label', 'HT Guide')
  sheet.innerHTML = '<div class="ac-sheet-body"><div class="ac-loading" role="status">Loading…</div></div>'
  const body = sheet.querySelector('.ac-sheet-body')
  showOverlay(sheet)
  const res = await call('getMyGuide', { agentNo: getAgentNo() }).catch(() => null)
  if (!sheet.isConnected) return
  if (!res?.success) { body.innerHTML = '<p class="ac-note">Couldn’t open this right now. Try again.</p>'; return }
  body.innerHTML = guideHtml(res) + `<div class="ac-actions is-one"><button class="btn btn-ghost ac-act" type="button" data-back>${back ? 'Back' : 'Close'}</button></div>`
  wireGuideSwitch(body, res)
  body.querySelector('[data-kit]').onclick = () => import('./guide-kit.js').then((m) => m.openGuideKit({ back: () => openGuide({ back }), assists: res.guide?.assists }))
  body.querySelector('[data-back]').onclick = () => (back ? back() : hideOverlay())
}

/** The optional switch: one write when tapped. */
export function wireGuideSwitch(root, res) {
  const sw = root.querySelector('[data-optin]')
  if (!sw) return
  sw.onclick = async () => {
    const on = !res.optin
    sw.disabled = true
    const r = await call('setGuideOptin', { agentNo: getAgentNo(), on }).catch(() => null)
    sw.disabled = false
    if (!r?.success) { toast('Couldn’t save right now. Try again.'); return }
    res.optin = on
    sw.classList.toggle('is-on', on)
    sw.setAttribute('aria-checked', String(on))
    toast(on ? 'Thanks! New agents’ questions will show in your Helping Zone.' : 'Turned off')
  }
}
