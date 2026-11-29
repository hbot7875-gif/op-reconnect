// 41st Golden Disc Awards voting on CHOEAEDOL — a small countdown and the
// "How to vote" steps for ARMY Connect. Information only: HT doesn't count,
// show or award GDA votes, and none of this touches IS LOVE BLIND? points.
// Pure (no DOM) so Node can check the dates and time zones.

export const GDA_VOTE = Object.freeze({
  title: '41st Golden Disc Awards — Voting',
  // Voting days run 12:00 AM–11:30 PM KST.
  start: '2026-12-08T00:00:00+09:00',
  end: '2027-01-03T23:30:00+09:00',
  // Official CHOEAEDOL event notices (the GDA voting guide is posted there).
  guideUrl: 'https://www.myloveidol.com/events?locale=en',
  appUrl: 'https://www.myloveidol.com/',
})

/** 'before' (with time left to the start), 'open' (time left to the end)
 *  or 'ended'. */
export function gdaVoteState(now, v = GDA_VOTE) {
  const s = Date.parse(v.start)
  const e = Date.parse(v.end)
  if (now < s) return { phase: 'before', ms: s - now }
  if (now < e) return { phase: 'open', ms: e - now }
  return { phase: 'ended', ms: 0 }
}

/** "8d 12h", "5h 20m", "45m". */
export function leftShort(ms) {
  const m = Math.max(0, Math.floor(ms / 60000))
  const d = Math.floor(m / 1440)
  const h = Math.floor((m % 1440) / 60)
  if (d) return `${d}d ${h}h`
  if (h) return `${h}h ${m % 60}m`
  return `${Math.max(1, m)}m`
}

/** "Dec 8, 12:00 AM" in a given time zone. */
export function atZone(iso, timeZone) {
  return new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
}

const ARROW = '<span aria-hidden="true">↗</span>'

/** The compact countdown card: countdown, end date, Open CHOEAEDOL. */
export function gdaVoteHtml(now, esc, v = GDA_VOTE) {
  const st = gdaVoteState(now, v)
  const head = `<p class="gv-k">${esc(v.title)}</p>`
  if (st.phase === 'ended') {
    return `<section class="gv gv--ended" aria-label="GDA voting">${head}<p class="gv-big">Voting ended.</p></section>`
  }
  const big = st.phase === 'before'
    ? `<p class="gv-big"><span>Voting starts in</span> <b data-gv-left>${esc(leftShort(st.ms))}</b></p>`
    : `<p class="gv-big is-open"><span class="gv-dot" aria-hidden="true"></span><span>Voting is open</span> <small>· ends in <b data-gv-left>${esc(leftShort(st.ms))}</b></small></p>`
  return `<section class="gv gv--${st.phase}" aria-label="GDA voting">${head}
    <div class="gv-row">${big}<a class="gv-btn" href="${esc(v.appUrl)}" target="_blank" rel="noopener noreferrer">Open CHOEAEDOL ${ARROW}</a></div>
    <p class="gv-end">Ends January 3, 2027</p>
  </section>`
}

/** "How to vote ♡" — collapsed below the friend list, with the schedule. */
export const HOW_TO_VOTE_HTML = `<details class="ac-guide gv-how" id="gda-how-to-vote">
  <summary>How to vote ♡</summary>
  <ul class="gv-facts">
    <li><b>Starts</b> December 8, 2026 <span aria-hidden="true">·</span> <b>Ends</b> January 3, 2027</li>
    <li><b>Daily voting</b> 12:00 AM–11:30 PM KST <span aria-hidden="true">·</span> <b>1 Heart = 1 vote</b></li>
    <li class="gv-ist">That's 8:30 PM–8:00 PM IST for each KST voting day.</li>
  </ul>
  <ol class="gv-steps">
    <li>Open CHOEAEDOL.</li>
    <li>Find the Golden Disc Awards voting page.</li>
    <li>Select BTS in the appropriate category.</li>
    <li>Vote using your available Hearts.</li>
    <li>Come back and vote daily!</li>
  </ol>
  <p class="gv-note"><b>Daily rankings matter!</b> Points are awarded based on daily voting rankings and added together throughout the voting period.</p>
  <p class="gv-note"><a class="gv-link" href="${GDA_VOTE.guideUrl}" target="_blank" rel="noopener noreferrer">Official CHOEAEDOL voting guide ↗</a></p>
</details>`
