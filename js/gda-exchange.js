// GDA Friend Exchange — CHOEAEDOL username, the opt-in friend directory and
// the heart collection guide. Lives on its own (City map → GDA Friends,
// screen-gda.js) and inside the LOVE IS BLIND? event's GDA tab, so it keeps
// working before, during and after the event, and even with the event off.
// Server: libSetChoeaedol / libFriendSearch / libFriendMark / getGdaMe,
// none of which depend on the event's config or dates.
import { esc, toast } from './state.js'
import { libCall } from './love-is-blind-data.js'
import { teamById, CHOEAEDOL_MAX, SEARCH_MIN } from '../supabase/functions/op-reconnect/lib/love-is-blind-rules.js'

const CHOEAEDOL_IOS = 'https://apps.apple.com/app/id1131995698'
const CHOEAEDOL_ANDROID = 'https://play.google.com/store/search?q=CHOEAEDOL&c=apps'
const CHOEAEDOL_BLOG = 'https://blog.choeaedol.com'

const chip = (text, tone = '') => `<span class="lib-chip${tone ? ` lib-chip--${tone}` : ''}">${text}</span>`
function avatarHtml(x) {
  const initial = esc([...String(x?.codename || 'A')][0]?.toUpperCase() || 'A')
  return x?.avatar
    ? `<span class="lib-ava"><img src="${esc(x.avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer"></span>`
    : `<span class="lib-ava is-initial" aria-hidden="true">${initial}</span>`
}

/** Mount into `host`. `me` = { choeaedol, choeaedolPublic } (or null to
 *  fetch it). `onMe(me)` hears about username changes. → { destroy }. */
export function mountGdaExchange(host, { me = null, onMe = null } = {}) {
  let mine = me
  let destroyed = false
  // "Find in GDA" from the party feed: open on that username.
  let initialQ = ''
  try { initialQ = sessionStorage.getItem('rc_gda_q') || ''; sessionStorage.removeItem('rc_gda_q') } catch { /* ok */ }
  const f = { q: initialQ, items: null, total: 0, more: false, page: 0, added: 0, loading: false, error: null }

  function html() {
    const m = mine || { choeaedol: null, choeaedolPublic: false }
    const rows = f.items
    return `<section class="lib-card lib-gda-me${m.choeaedol ? ' is-ready' : ''}">
      <div class="lib-row-sb"><p class="lib-eyebrow">Your CHOEAEDOL</p>${m.choeaedol ? chip('GDA READY ❤️', 'ready') : ''}</div>
      ${mine === null ? '<div class="lib-skel"></div>' : `<form class="lib-form" data-gda-form="me" novalidate>
        <label class="lib-label" for="gda-name">CHOEAEDOL username</label>
        <input id="gda-name" class="lib-input" name="username" maxlength="${CHOEAEDOL_MAX}" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Your nickname in the app" value="${esc(m.choeaedol || '')}">
        <label class="lib-switch"><input type="checkbox" name="public"${m.choeaedolPublic ? ' checked' : ''}><span class="lib-switch-ui" aria-hidden="true"></span><span>Show it to HT agents in the Friend Exchange<small class="lib-switch-note">Off = private. Only agents who switch this on are listed.</small></span></label>
        <p class="lib-form-err" role="alert" hidden></p>
        <div class="lib-acts2">
          <button type="submit" class="lib-btn lib-btn--primary">${m.choeaedol ? 'Save' : 'Add username'}</button>
          ${m.choeaedol ? '<button type="button" class="lib-btn lib-btn--ghost" data-gda="remove">Remove</button>' : ''}
        </div>
      </form>`}
      <p class="lib-fine">${m.choeaedol ? 'GDA READY means your username is registered here for coordination. It doesn’t check your hearts or voting eligibility.' : 'Only your username. Never share your CHOEAEDOL password or login with anyone.'}</p>
    </section>
    <section class="lib-card lib-fx">
      <div class="lib-row-sb"><p class="lib-eyebrow">ARMY Friend Exchange</p>${f.added ? chip(`${f.added} added`, 'soft') : ''}</div>
      <form class="lib-search" data-gda-form="search" role="search">
        <input class="lib-input" name="q" type="search" placeholder="Name or username" aria-label="Search the Friend Exchange" value="${esc(f.q)}" enterkeyhint="search">
        <button type="submit" class="lib-btn lib-btn--ghost">Search</button>
      </form>
      ${rows === null ? '<ul class="lib-fx-list">' + '<li class="lib-fx-i is-skel"></li>'.repeat(4) + '</ul>'
        : f.error ? `<div class="lib-empty lib-empty--in"><b>${esc(f.error)}</b></div>`
        : rows.length ? `<ul class="lib-fx-list">${rows.map((x) => `
          <li class="lib-fx-i">
            ${avatarHtml(x)}
            <span class="lib-fx-t"><b>${esc(x.choeaedol)}</b><small>${esc(x.codename)}${x.team ? ` · ${teamById(x.team)?.mark || ''}` : ''}</small></span>
            <button type="button" class="lib-chipbtn" data-copy="${esc(x.choeaedol)}" aria-label="Copy ${esc(x.choeaedol)}">Copy</button>
            <button type="button" class="lib-check${x.added ? ' is-on' : ''}" data-mark="${esc(x.memberKey)}" aria-pressed="${x.added}" aria-label="${x.added ? 'Marked as added' : 'Mark as added'}: ${esc(x.choeaedol)}"><span aria-hidden="true">${x.added ? '✓' : '+'}</span></button>
          </li>`).join('')}</ul>
          ${f.more ? '<button type="button" class="lib-btn lib-btn--ghost lib-btn--wide" data-gda="more">Show more</button>' : ''}`
        : `<div class="lib-empty lib-empty--in"><b>${f.q ? 'No one by that name yet' : 'No one has shared a username yet'}</b><p>${mine?.choeaedolPublic ? 'Share the exchange so more ARMYs join.' : 'Add yours above and switch on “Show it” to be the first.'}</p></div>`}
      <p class="lib-fine">“Added” is your own checklist. It doesn’t mean a friend request was sent or accepted in CHOEAEDOL.</p>
    </section>
    <section class="lib-card lib-guide">
      <p class="lib-eyebrow">Heart collection guide</p>
      <details><summary>1 · Get CHOEAEDOL</summary><p>Install CHOEAEDOL from the <a href="${CHOEAEDOL_IOS}" target="_blank" rel="noopener noreferrer">App Store</a> or <a href="${CHOEAEDOL_ANDROID}" target="_blank" rel="noopener noreferrer">Google Play</a> and sign up. Pick BTS as your favourite. Your in-app nickname is the username to add above.</p></details>
      <details><summary>2 · Find and add friends</summary><p>Search the Friend Exchange here, tap Copy, then search that nickname in the app’s friends menu and send a request. They appear in your friends list once they accept.</p></details>
      <details><summary>3 · Daily Hearts vs Ever Hearts</summary><p>Daily Hearts are handed out each day and are meant to be used that day. Ever Hearts stay until you spend them, so they’re the ones worth saving. The app’s own heart page shows today’s amounts.</p></details>
      <details><summary>4 · Send and receive friend hearts</summary><p>Friends can send each other hearts a few times a day. More active friends means more hearts for you, so add people who play every day.</p></details>
      <details><summary>5 · Get ready for GDA</summary><p>Keep collecting and save your Ever Hearts. HT will post the voting dates here once they’re officially confirmed.</p></details>
      <p class="lib-fine">CHOEAEDOL’s rules and amounts can change. For help, see the <a href="${CHOEAEDOL_BLOG}" target="_blank" rel="noopener noreferrer">official CHOEAEDOL blog</a>.</p>
    </section>`
  }

  function paint() {
    if (destroyed) return
    // Keep a half-typed username or search across repaints.
    const typedName = host.querySelector('[name="username"]')
    const keep = typedName && document.activeElement === typedName ? typedName.value : null
    host.innerHTML = html()
    if (keep !== null) { const i = host.querySelector('[name="username"]'); if (i) { i.value = keep; i.focus() } }
    wire()
  }

  async function search(page = 0) {
    f.loading = true
    if (page === 0) { f.items = null; f.error = null; paint() }
    const r = await libCall('libFriendSearch', { q: f.q, page })
    f.loading = false
    if (!r?.success) {
      f.items = f.items || []
      f.error = r?.error === 'slow_down' ? 'Too many searches. Wait a moment.' : r?.error === 'query_short' ? `Type at least ${SEARCH_MIN} characters.` : 'Couldn’t load the exchange. Try again.'
    } else {
      f.items = page ? [...(f.items || []), ...r.items] : r.items
      f.total = r.total; f.more = r.more; f.page = page; f.added = r.added; f.error = null
    }
    paint()
  }

  const setMine = (m) => { mine = m; onMe?.(m) }

  function wire() {
    const form = host.querySelector('[data-gda-form="me"]')
    if (form) form.onsubmit = async (e) => {
      e.preventDefault()
      const err = form.querySelector('.lib-form-err')
      const btn = form.querySelector('[type="submit"]')
      btn.disabled = true
      const r = await libCall('libSetChoeaedol', { username: form.username.value, public: form.public.checked })
      btn.disabled = false
      if (!r?.success) {
        err.textContent = r?.reason === 'empty' ? 'Type your CHOEAEDOL username.' : r?.reason === 'too_long' ? `${CHOEAEDOL_MAX} characters max.` : r?.reason === 'chars' ? 'Letters, numbers, spaces and _ . - only.' : r?.error === 'slow_down' ? 'Too many changes. Try again in a few minutes.' : 'Couldn’t save. Try again.'
        err.hidden = false
        form.username.focus()
        return
      }
      setMine({ choeaedol: r.choeaedol, choeaedolPublic: r.choeaedolPublic })
      // +1 XP only the first time ever (the server decides).
      toast(r.xpAwarded ? 'GDA Ready · +1 XP' : 'Saved')
      search(0)
    }
    const remove = host.querySelector('[data-gda="remove"]')
    if (remove) remove.onclick = async () => {
      const r = await libCall('libSetChoeaedol', { remove: true })
      if (!r?.success) { toast('Couldn’t remove. Try again.'); return }
      setMine({ choeaedol: null, choeaedolPublic: false })
      toast('Username removed')
      search(0)
    }
    const sf = host.querySelector('[data-gda-form="search"]')
    if (sf) sf.onsubmit = (e) => { e.preventDefault(); f.q = sf.q.value.trim(); search(0) }
    const more = host.querySelector('[data-gda="more"]')
    if (more) more.onclick = () => search(f.page + 1)
    for (const b of host.querySelectorAll('[data-copy]')) b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.copy); toast(`Copied ${b.dataset.copy}`) } catch { toast(b.dataset.copy, 5000) } }
    for (const b of host.querySelectorAll('[data-mark]')) b.onclick = async () => {
      const on = b.getAttribute('aria-pressed') !== 'true'
      b.disabled = true
      const r = await libCall('libFriendMark', { memberKey: b.dataset.mark, on })
      b.disabled = false
      if (!r?.success) { toast('Couldn’t update. Try again.'); return }
      f.items = f.items.map((x) => (x.memberKey === b.dataset.mark ? { ...x, added: on } : x))
      f.added += on ? 1 : -1
      paint()
    }
  }

  paint()
  if (mine === null) {
    libCall('getGdaMe').then((r) => {
      if (destroyed) return
      mine = r?.success ? { choeaedol: r.choeaedol, choeaedolPublic: !!r.choeaedolPublic } : { choeaedol: null, choeaedolPublic: false }
      paint()
    })
  }
  search(0)

  return {
    /** The event view changed (e.g. after a refresh): take its `me`. */
    update(next) { if (next && (next.choeaedol !== mine?.choeaedol || next.choeaedolPublic !== mine?.choeaedolPublic)) { mine = next; paint() } },
    destroy() { destroyed = true },
  }
}
