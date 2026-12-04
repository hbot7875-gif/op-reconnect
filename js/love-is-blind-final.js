// IS LOVE BLIND? — the archive's frozen numbers (pure: no DOM, no requests),
// shared by the thank-you letter (love-is-blind-archive.js) and its tests.

/** The event is archived: City entry points off, no event loading on start. */
export const LIB_ARCHIVED = true

/** Verified final stream counts (rc_lib_tally after the approved recount).
 *  all = every ARMY who streamed, with or without a side. */
export const LIB_FINAL = Object.freeze({
  verified: 'PROVISIONAL', // replaced by the approval time when frozen
  teams: Object.freeze({
    love: Object.freeze({ short: 'Love Is FR Blind', mark: '♡' }),
    people: Object.freeze({ short: 'People Are Blind in Love', mark: '🙈' }),
  }),
  rows: Object.freeze([
    Object.freeze({ id: 'total', label: 'Total streams', love: 4112, people: 4588, all: 10165 }),
    Object.freeze({ id: 'lib', label: 'Love Is Blind', love: 2403, people: 2733, all: 6079 }),
    Object.freeze({ id: 'wildflower', label: 'Wild Flower', love: 497, people: 642, all: 1280 }),
    Object.freeze({ id: 'haegeum', label: 'Haegeum', love: 581, people: 567, all: 1298 }),
    Object.freeze({ id: 'killin', label: "Killin' It Girl", love: 631, people: 646, all: 1508 }),
  ]),
})

const fmt = (n) => Number(n || 0).toLocaleString('en-US')
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

/** Pure: the letter's table markup. */
export function thanksTableHtml(f = LIB_FINAL) {
  const t = f.teams
  return `<table class="lt-table">
      <thead><tr><th scope="col" aria-label="Song"></th>
        <th scope="col" title="${esc(t.love.short)}"><span aria-hidden="true">${t.love.mark}</span><small>${esc(t.love.short)}</small></th>
        <th scope="col" title="${esc(t.people.short)}"><span aria-hidden="true">${t.people.mark}</span><small>${esc(t.people.short)}</small></th>
        <th scope="col"><span aria-hidden="true">✦</span><small>All ARMY</small></th></tr></thead>
      <tbody>${f.rows.map((r) => `
        <tr class="lt-row lt-row--${esc(r.id)}"><th scope="row">${esc(r.label)}</th><td>${fmt(r.love)}</td><td>${fmt(r.people)}</td><td>${fmt(r.all)}</td></tr>`).join('')}
      </tbody>
    </table>`
}

