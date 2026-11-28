// ARMY Connect (was "GDA Friend Exchange") — CHOEAEDOL username as a name
// tag, the opt-in friend list and the heart collection guide. Lives on its
// own (City map → ARMY Connect,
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
  const f = { q: initialQ, typed: initialQ, items: null, total: 0, more: false, page: 0, added: 0, loading: false, error: null }
  let searchTimer = 0

  const COPY_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>'
  const SEARCH_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M16 16l4.5 4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
  // The name tag: saved → username + Edit + switch; editing / none → the form.
  let editing = false

  function meHtml() {
    const m = mine || { choeaedol: null, choeaedolPublic: false }
    if (mine === null) return '<section class="ac-me"><div class="lib-skel"></div></section>'
    const form = !m.choeaedol || editing
    const toggle = `<label class="lib-switch"><input type="checkbox" name="public"${m.choeaedolPublic ? ' checked' : ''}${form ? '' : ' data-gda="public"'}><span class="lib-switch-ui" aria-hidden="true"></span><span>Let ARMYs find me<small class="lib-switch-note">Show my username in ARMY Connect.</small></span></label>`
    return `<section class="ac-me">
      <div class="ac-me-row"><span class="ac-me-k">Hello, my CHOEAEDOL is</span>${m.choeaedol && !editing ? '<button type="button" class="ac-link" data-gda="edit">Edit</button>' : ''}</div>
      ${form ? `<form class="ac-form" data-gda-form="me" novalidate>
        <input class="lib-input" name="username" maxlength="${CHOEAEDOL_MAX}" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Your CHOEAEDOL nickname" aria-label="CHOEAEDOL username" value="${esc(m.choeaedol || '')}">
        <p class="lib-form-err" role="alert" hidden></p>
        <div class="ac-form-acts"><button type="submit" class="lib-btn lib-btn--primary">Save</button>${m.choeaedol ? '<button type="button" class="ac-link is-quiet" data-gda="remove">Remove</button><button type="button" class="ac-link is-quiet" data-gda="cancel">Cancel</button>' : ''}</div>
        ${m.choeaedol ? toggle : ''}
      </form>
      ${m.choeaedol ? '' : '<p class="ac-fine">Only your username. Never share your CHOEAEDOL password.</p>'}`
      : `<p class="ac-me-name">${esc(m.choeaedol)}</p>${toggle}`}
    </section>`
  }

  function listHtml() {
    const rows = f.items
    const short = f.typed.length > 0 && f.typed.length < SEARCH_MIN
    const meta = `<div class="ac-meta"><span>${rows ? `${f.total} ARMY${f.total === 1 ? '' : 's'} sharing` : ''}</span>${f.added ? `<span><b>${f.added}</b> added</span>` : ''}</div>`
    if (rows === null) return `<ul class="ac-list">${'<li class="ac-row is-skel"></li>'.repeat(4)}</ul>`
    if (f.error) return `${meta}<p class="ac-empty">${esc(f.error)}</p>`
    if (!rows.length) return `${meta}<p class="ac-empty">${f.q ? 'No one by that name yet.' : mine?.choeaedolPublic ? 'No one else has shared a username yet. Invite ARMYs to join!' : 'No one has shared a username yet. Switch on “Let ARMYs find me” to be the first.'}</p>`
    return `${meta}${short ? `<p class="ac-hint">Type ${SEARCH_MIN}+ letters to search.</p>` : '<p class="ac-hint">Tap a username to copy it.</p>'}
      <ul class="ac-list">${rows.map((x) => `<li class="ac-row${x.added ? ' is-added' : ''}">
        <span class="ac-t"><button type="button" class="ac-tag" data-copy="${esc(x.choeaedol)}" aria-label="Copy ${esc(x.choeaedol)}"><span>${esc(x.choeaedol)}</span>${COPY_SVG}</button><small>${esc(x.codename)}${x.team ? ` · ${teamById(x.team)?.mark || ''}` : ''}</small></span>
        <button type="button" class="ac-add${x.added ? ' is-on' : ''}" data-mark="${esc(x.memberKey)}" aria-pressed="${x.added}" aria-label="${x.added ? `Added ${esc(x.choeaedol)} (your checklist)` : `Mark ${esc(x.choeaedol)} as added`}">${x.added ? 'Added ✓' : 'Add'}</button>
      </li>`).join('')}</ul>
      ${f.more ? '<button type="button" class="ac-more" data-gda="more">Show more</button>' : ''}`
  }

  function html() {
    return `${meHtml()}
    <section class="ac-find">
      <h2 class="ac-h2">Find ARMY friends ♡</h2>
      <p class="ac-how">Copy a username, add them on CHOEAEDOL, then mark them as added here.</p>
      <div class="ac-search" role="search">${SEARCH_SVG}<input name="q" type="search" placeholder="Search names" aria-label="Search usernames and codenames" value="${esc(f.typed)}" enterkeyhint="search" autocomplete="off"></div>
      <div data-gda-list>${listHtml()}</div>
    </section>
    <details class="ac-guide">
      <summary>Heart collection guide</summary>
      <details><summary>1 · Get CHOEAEDOL</summary><p>Install CHOEAEDOL from the <a href="${CHOEAEDOL_IOS}" target="_blank" rel="noopener noreferrer">App Store</a> or <a href="${CHOEAEDOL_ANDROID}" target="_blank" rel="noopener noreferrer">Google Play</a> and sign up. Pick BTS as your favourite. Your in-app nickname is the username you share here.</p></details>
      <details><summary>2 · Find and add friends</summary><p>Search ARMY Connect here, tap a username to copy it, then search that nickname in the app’s friends menu and send a request. They appear in your friends list once they accept.</p></details>
      <details><summary>3 · Daily Hearts vs Ever Hearts</summary><p>Daily Hearts are handed out each day and are meant to be used that day. Ever Hearts stay until you spend them, so they’re the ones worth saving. The app’s own heart page shows today’s amounts.</p></details>
      <details><summary>4 · Send and receive friend hearts</summary><p>Friends can send each other hearts a few times a day. More active friends means more hearts for you, so add people who play every day.</p></details>
      <details><summary>5 · Get ready for GDA</summary><p>Keep collecting and save your Ever Hearts. HT will post the voting dates here once they’re officially confirmed.</p></details>
      <p class="lib-fine">CHOEAEDOL’s rules and amounts can change. For help, see the <a href="${CHOEAEDOL_BLOG}" target="_blank" rel="noopener noreferrer">official CHOEAEDOL blog</a>.</p>
    </details>`
  }

  function paint() {
    if (destroyed) return
    // Keep a half-typed username or search across repaints.
    const typedName = host.querySelector('[name="username"]')
    const keep = typedName && document.activeElement === typedName ? typedName.value : null
    const qBox = host.querySelector('[name="q"]')
    const qFocus = qBox && document.activeElement === qBox
    host.innerHTML = html()
    if (keep !== null) { const i = host.querySelector('[name="username"]'); if (i) { i.value = keep; i.focus() } }
    if (qFocus) { const i = host.querySelector('[name="q"]'); i.focus(); i.setSelectionRange(i.value.length, i.value.length) }
    wire()
  }
  // Only the list changes while typing, so the search box keeps its focus.
  function paintList() {
    const box = host.querySelector('[data-gda-list]')
    if (!box) { paint(); return }
    box.innerHTML = listHtml()
    wireList()
  }

  async function search(page = 0) {
    f.loading = true
    if (page === 0 && f.items === null) paint()
    const r = await libCall('libFriendSearch', { q: f.q, page })
    f.loading = false
    if (!r?.success) {
      f.items = f.items || []
      f.error = r?.error === 'slow_down' ? 'Too many searches. Wait a moment.' : r?.error === 'query_short' ? `Type at least ${SEARCH_MIN} characters.` : 'Couldn’t load the exchange. Try again.'
    } else {
      f.items = page ? [...(f.items || []), ...r.items] : r.items
      f.total = r.total; f.more = r.more; f.page = page; f.added = r.added; f.error = null
    }
    paintList()
  }

  const setMine = (m) => { mine = m; onMe?.(m) }

  function wire() {
    const form = host.querySelector('[data-gda-form="me"]')
    if (form) form.onsubmit = async (e) => {
      e.preventDefault()
      const err = form.querySelector('.lib-form-err')
      const btn = form.querySelector('[type="submit"]')
      btn.disabled = true
      const r = await libCall('libSetChoeaedol', { username: form.username.value, public: form.public ? form.public.checked : !!mine?.choeaedolPublic })
      btn.disabled = false
      if (!r?.success) {
        err.textContent = r?.reason === 'empty' ? 'Type your CHOEAEDOL username.' : r?.reason === 'too_long' ? `${CHOEAEDOL_MAX} characters max.` : r?.reason === 'chars' ? 'Letters, numbers, spaces and _ . - only.' : r?.error === 'slow_down' ? 'Too many changes. Try again in a few minutes.' : 'Couldn’t save. Try again.'
        err.hidden = false
        form.username.focus()
        return
      }
      editing = false
      setMine({ choeaedol: r.choeaedol, choeaedolPublic: r.choeaedolPublic })
      paint()
      // +1 XP only the first time ever (the server decides).
      toast(r.xpAwarded ? 'Saved · +1 XP' : 'Saved')
      search(0)
    }
    const edit = host.querySelector('[data-gda="edit"]')
    if (edit) edit.onclick = () => { editing = true; paint(); host.querySelector('[name="username"]')?.focus() }
    const cancel = host.querySelector('[data-gda="cancel"]')
    if (cancel) cancel.onclick = () => { editing = false; paint() }
    // The saved name tag's switch saves straight away (same call as Save).
    const pub = host.querySelector('[data-gda="public"]')
    if (pub) pub.onchange = async () => {
      pub.disabled = true
      const r = await libCall('libSetChoeaedol', { username: mine.choeaedol, public: pub.checked })
      pub.disabled = false
      if (!r?.success) { pub.checked = !pub.checked; toast('Couldn’t update. Try again.'); return }
      setMine({ choeaedol: r.choeaedol, choeaedolPublic: r.choeaedolPublic })
      toast(r.choeaedolPublic ? 'ARMYs can find you now' : 'Hidden from ARMY Connect')
      search(0)
    }
    const remove = host.querySelector('[data-gda="remove"]')
    if (remove) remove.onclick = async () => {
      const r = await libCall('libSetChoeaedol', { remove: true })
      if (!r?.success) { toast('Couldn’t remove. Try again.'); return }
      editing = false
      setMine({ choeaedol: null, choeaedolPublic: false })
      paint()
      toast('Username removed')
      search(0)
    }
    // Live search: waits a moment after typing (the server allows 40 a
    // minute); 1 letter keeps the current list.
    const qi = host.querySelector('[name="q"]')
    if (qi) qi.oninput = () => {
      f.typed = qi.value
      clearTimeout(searchTimer)
      const t = qi.value.trim()
      if (t.length > 0 && t.length < SEARCH_MIN) { paintList(); return }
      searchTimer = setTimeout(() => { f.q = t; search(0) }, 350)
    }
    wireList()
  }

  function wireList() {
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
      paintList()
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
    destroy() { destroyed = true; clearTimeout(searchTimer) },
  }
}
