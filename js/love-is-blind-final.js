// IS LOVE BLIND? — the archive's letter table (pure: no DOM, no requests),
// shared by the thank-you letter (love-is-blind-archive.js) and its tests.
// The counts come from the server (getLibThanks: the running tally until
// the result is approved, then frozen); this only formats them.

/** The event is archived: City entry points off, no event loading on start. */
export const LIB_ARCHIVED = true

export const LIB_LETTER_TEAMS = Object.freeze({
  love: Object.freeze({ short: 'Love Is FR Blind', mark: '♡' }),
  people: Object.freeze({ short: 'People Are Blind in Love', mark: '🙈' }),
})

const fmt = (n) => Number(n || 0).toLocaleString('en-US')
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

/** The line under the heading: provisional until the result is approved. */
export const thanksStatus = (d) => (d?.final ? 'Final count' : 'Provisional count · final after 5:30 AM IST, Dec 5')

/** Pure: the letter's table markup from getLibThanks's rows. */
export function thanksTableHtml(d, t = LIB_LETTER_TEAMS) {
  return `<table class="lt-table">
      <thead><tr><th scope="col" aria-label="Song"></th>
        <th scope="col" title="${esc(t.love.short)}"><span aria-hidden="true">${t.love.mark}</span><small>${esc(t.love.short)}</small></th>
        <th scope="col" title="${esc(t.people.short)}"><span aria-hidden="true">${t.people.mark}</span><small>${esc(t.people.short)}</small></th>
        <th scope="col"><span aria-hidden="true">✦</span><small>All ARMY</small></th></tr></thead>
      <tbody>${(d?.rows || []).map((r) => `
        <tr class="lt-row lt-row--${esc(r.id)}"><th scope="row">${esc(r.label)}</th><td>${fmt(r.love)}</td><td>${fmt(r.people)}</td><td>${fmt(r.all)}</td></tr>`).join('')}
      </tbody>
    </table>`
}
