// IS LOVE BLIND? — the venue as its own screen (City map venue → here,
// ?screen=libvenue). One connected hall with six spaces; tapping a space
// shows a small preview with one way in to the feature that already exists:
// the pass, playlists, the debate room, the streaming battle, the GDA
// ARMY Connect and invites. Nothing here scores, counts or saves — it
// only reads the event view and the venue feed.
import { el, esc } from './state.js'
import { goWorld, goLoveIsBlind, goGda, goLibDebate, goLibBattle } from './router.js'
import { loadLib, libView, libCall, onLibChange, serverNow, at, liveCountdown, liveRounds, pad, team as teamOf } from './love-is-blind-data.js'
import { openLibChooser } from './love-is-blind-chooser.js'
import { feedHtml, wireFeed } from './love-is-blind-venue.js'
import { fmtLeftShort } from './countdown.js'
import { hallSvg, prepLevel } from './love-is-blind-hall.js'
import { teamScores } from './screen-lib-battle.js'
import { PLAYLIST_PLATFORMS, VENUE_STAGES, LIB_TEAMS } from '../supabase/functions/op-reconnect/lib/love-is-blind-rules.js'

// Small monochrome platform marks for the Playlist Corner.
const PLATFORM_ICON = {
  spotify: '<svg class="lv-pl-i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M7 9.6c3.4-1 7.2-.7 10 .9M7.6 12.6c2.8-.8 5.8-.5 8.2.8M8.2 15.4c2.2-.6 4.4-.4 6.3.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  apple: '<svg class="lv-pl-i" viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="2.5" width="19" height="19" rx="5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 16.2V8.4l6-1.4v7.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><circle cx="8.6" cy="16.3" r="1.6" fill="currentColor"/><circle cx="14.6" cy="14.8" r="1.6" fill="currentColor"/></svg>',
}

const NAMES = { ticket: 'Ticket Counter', playlist: 'Playlist Corner', debate: 'Debate Area', battle: 'Streaming Battle', gda: 'ARMY Connect', invite: 'Invite ARMYs', gifts: 'After-Party Gifts' }
const ICONS = {
  ticket: '<path d="M4 8h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4z"/><path d="M14 8v10" stroke-dasharray="2 2"/>',
  playlist: '<path d="M4 7h10M4 12h10M4 17h6"/><circle cx="17" cy="17" r="2.5"/><path d="M19.5 17V7l2 1"/>',
  debate: '<path d="M3 18v-5h5v5M16 18v-5h5v5M8 15.5h8"/><path d="M5.5 10V6M18.5 10V6"/>',
  battle: '<path d="M4 9h11M4 15h15"/><path d="M15 6v6M19 12v6"/>',
  gda: '<rect x="4" y="5" width="8" height="10" rx="1"/><rect x="12" y="9" width="8" height="10" rx="1"/>',
  invite: '<circle cx="9" cy="9" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><path d="M18 8v6M15 11h6"/>',
  gifts: '<rect x="4" y="9" width="16" height="11" rx="1"/><path d="M4 13h16M12 9v11"/><path d="M12 9c-2-4-6-3-5 0M12 9c2-4 6-3 5 0"/>',
}
// After-Party Gifts appear only once they exist (badges aren't built yet).
const GIFTS_READY = false

const fmt = (n) => Number(n || 0).toLocaleString('en-US')
const clock = (iso) => (at(iso).ist || '').replace(/\s*IST$/, '')
const mmss = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${pad(Math.floor(s / 60))}:${pad(s % 60)}` }

/** pre (before the release) · live (tracking) · after (finalizing / final). */
export function venueMood(v) {
  return v.phase === 'pre' ? 'pre' : v.phase === 'tracking' ? 'live' : 'after'
}

/** What each space shows now: status (open | live | locked | done),
 *  a short line, the preview copy and the action. Reads the view only. */
export function venueSpaces(v, now = serverNow()) {
  const mood = venueMood(v)
  const me = v.me || {}
  const has = !!me.team
  const rounds = liveRounds(v, now)
  const r1 = v.config.rounds[0]
  const lists = v.config.playlists || []
  const o = v.overall?.total || null
  const sc = v.streaming?.scores || null
  const [L, Pp] = LIB_TEAMS
  const inv = v.invites || { invited: 0, qualified: 0 }
  const s = {}
  s.ticket = has
    ? { st: mood === 'after' ? 'done' : 'open', sub: mood === 'after' ? 'Keepsake' : 'Your pass', copy: mood === 'after' ? 'Your Event Pass stays in your Pack.' : 'Your Event Pass. Share it so your people can find you; it’s kept in your Pack.', act: 'Open my pass', go: 'pass' }
    : { st: 'open', sub: 'Pick a side', copy: 'Pick your side to get your Event Pass. It only takes a few seconds, and it’s yours for the night.', act: 'Get my pass', go: 'choose' }
  s.playlist = { st: lists.length ? 'open' : 'locked', sub: lists.length ? `${lists.length} playlist${lists.length === 1 ? '' : 's'}` : 'Coming soon', copy: '', platforms: PLAYLIST_PLATFORMS.map((pf) => ({ ...pf, links: lists.filter((p) => p.platform === pf.id) })) }
  if (mood === 'pre') s.debate = { st: 'locked', sub: `Round 1 · ${clock(r1.opensAt)}`, copy: `Two sides, facing each other across the aisle. Round 1 opens at ${at(r1.opensAt).ist}; each side bans words for the other an hour before.`, act: 'Enter Debate Room', go: 'room' }
  else if (rounds.live && v.debate?.room) s.debate = { st: 'live', sub: `Round ${rounds.live.n}`, copy: 'Both sides are in. Make your case, and mind the forbidden words: SPLASH costs your side a point.', act: 'Enter Debate Room', go: 'room' }
  else if (rounds.live) s.debate = { st: 'locked', sub: `Round ${rounds.live.n} soon`, copy: `Round ${rounds.live.n} is about to open.`, act: 'Enter Debate Room', go: 'room' }
  else if (rounds.next && mood === 'live') s.debate = { st: 'locked', sub: `Round ${rounds.next.n} · ${clock(rounds.next.opensAt)}`, copy: `Round ${rounds.next.n} opens at ${at(rounds.next.opensAt).ist}. Earlier rounds stay readable.`, act: 'Enter Debate Room', go: 'room' }
  else s.debate = { st: 'done', sub: 'Archive', copy: 'All three rounds are kept. Read back what each side said.', act: 'Enter Debate Room', go: 'room' }
  // Locked until the song is out. During the event: the team score
  // (streaming points + debate points), with the parts named; final only
  // once the hosts approve it.
  if (mood === 'pre') s.battle = { st: 'locked', sub: `Unlocks ${clock(v.config.releaseAt)}`, copy: `The scoreboard stays locked until Love Is Blind is out, at ${at(v.config.releaseAt).ist} on Dec 3. Streams count from then.`, act: 'Enter Streaming Battle', go: 'battle' }
  else if (mood === 'live') { const t = teamScores(v); s.battle = { st: 'live', sub: `${fmt(t.total.love)} – ${fmt(t.total.people)}`,
    copy: `Team score so far: ${L.short} ${fmt(t.total.love)}, ${Pp.short} ${fmt(t.total.people)}. Breakdown, rankings and team members inside. Not final until the hosts confirm it.`, act: 'Enter Streaming Battle', go: 'battle' } }
  else if (v.result) s.battle = { st: 'done', sub: 'Final score', copy: `Final team score: ${L.short} ${fmt(v.result.scores.total.love)}, ${Pp.short} ${fmt(v.result.scores.total.people)}. Confirmed by the hosts.`, act: 'Enter Streaming Battle', go: 'battle' }
  else { const t = teamScores(v); s.battle = { st: 'done', sub: 'Being checked', copy: `Streaming has closed. Some apps report streams late, so the final score is announced once everything is in. So far: ${fmt(t.total.love)} – ${fmt(t.total.people)}.`, act: 'Enter Streaming Battle', go: 'battle' } }
  s.gda = { st: 'open', sub: me.choeaedol ? 'Username added' : 'Add your username', copy: mood === 'after' ? 'The party’s over. ARMY Connect stays open.' : 'Swap CHOEAEDOL usernames and exchange hearts.', act: 'Open ARMY Connect', go: 'gda' }
  s.invite = !has
    ? { st: 'open', sub: 'With your pass', copy: 'Your invite link comes with your Event Pass.', act: 'Get my pass', go: 'choose' }
    : mood === 'after'
      ? { st: 'done', sub: `${fmt(inv.qualified)} came`, copy: `${fmt(inv.qualified)} of the ARMYs you invited joined and streamed.`, act: 'See my guests', go: 'invite' }
      : { st: 'open', sub: `${fmt(inv.invited)} invited`, copy: inv.invited ? `You’ve invited ${fmt(inv.invited)}; ${fmt(inv.qualified)} joined and streamed. They pick their own side when they arrive.` : 'Bring ARMYs to the party. They use your code and pick their own side when they arrive.', act: 'Invite ARMYs', go: 'invite' }
  if (GIFTS_READY && mood === 'after') s.gifts = { st: 'new', sub: 'Ready', copy: '', act: 'Open', go: 'gifts' }
  return s
}

/** Inputs for the hall drawing. */
export function hallInput(v, now = serverNow()) {
  const mood = venueMood(v)
  const rounds = liveRounds(v, now)
  const r1 = v.config.rounds[0]
  let board
  if (mood === 'pre') board = { top: 'ROUND 1', big: clock(r1.opensAt) }
  else if (mood === 'after' || (!rounds.live && !rounds.next)) board = { top: 'THREE ROUNDS', big: 'ARCHIVE' }
  else if (rounds.live) board = { top: `ROUND ${rounds.live.n}`, big: mmss(Date.parse(rounds.live.closesAt) - now) }
  else board = { top: `ROUND ${rounds.next.n}`, big: clock(rounds.next.opensAt) }
  board.battle = clock(v.config.releaseAt)
  // The screen: streaming score while it runs (and while results are being
  // checked); the approved overall result once it's final.
  const fin = !!v.result
  const sc = mood === 'pre' ? null : teamScores(v).total
  const scoreTitle = fin ? 'FINAL TEAM SCORE' : mood === 'after' ? 'TEAM SCORE · BEING CHECKED' : 'TEAM SCORE · LIVE'
  return {
    mood,
    stage: v.party?.stage?.level || 0,
    // Before release: how close release day is (adds light; never removes).
    prep: mood === 'pre' ? prepLevel(v.config.releaseAt, now) : 0,
    teams: v.teams || null,
    // Live with nothing synced yet still shows the screen on, at 0 – 0.
    scores: mood === 'pre' ? null : { love: Number(sc?.love) || 0, people: Number(sc?.people) || 0 },
    scoreTitle,
    winner: v.result?.winner || null,
    playlists: (v.config.playlists || []).length,
    board,
    gifts: GIFTS_READY,
  }
}

function headLine(v, now) {
  const mood = venueMood(v)
  if (mood === 'pre') return { kick: 'Dec 3 · getting ready', big: fmtLeftShort(Date.parse(v.config.releaseAt) - now), small: 'Doors open' }
  if (mood === 'after') return { kick: 'Dec 3 · after-party', big: v.result ? 'Final' : 'Soon', small: v.result ? 'Results are in' : 'Being checked' }
  const r = liveRounds(v, now)
  const c = liveCountdown(v, now)
  if (r.live) return { kick: `Party’s on · Round ${r.live.n}`, big: mmss(Date.parse(r.live.closesAt) - now), small: `Round ${r.live.n} left` }
  if (r.next) return { kick: 'Party’s on', big: fmtLeftShort(Date.parse(r.next.opensAt) - now), small: `Round ${r.next.n} in` }
  return { kick: 'Party’s on', big: fmtLeftShort(c.leftMs), small: 'Streaming ends' }
}

let root = null
let unsub = null
let ticker = null
let picked = null
let pv = null

function goTab(tab) {
  try { sessionStorage.setItem('rc_lib_tab', tab) } catch { /* ok */ }
  goLoveIsBlind()
}

function act(space) {
  if (space.go === 'choose') { openLibChooser({ onDone: (_, go) => goTab(go === 'invite' ? 'invite' : 'pass') }); return }
  if (space.go === 'gda') { goGda(); return }
  if (space.go === 'room') { goLibDebate(); return }
  if (space.go === 'battle') { goLibBattle(); return }
  goTab(space.go)
}

function paintHead(v) {
  const now = serverNow()
  const h = headLine(v, now)
  root.querySelector('[data-lv="kick"]').textContent = h.kick
  root.querySelector('[data-lv="when"]').innerHTML = `<b>${esc(h.big)}</b><small>${esc(h.small)}</small>`
  const mood = venueMood(v)
  const p = v.party || { passes: 0, stage: { level: 0, label: VENUE_STAGES[0].label } }
  // Passes handed out, not people online right now.
  const who = p.passes === 1 ? (mood === 'after' ? 'ARMY got a pass' : 'ARMY has a pass') : (mood === 'after' ? 'ARMYs got a pass' : 'ARMYs have a pass')
  root.querySelector('[data-lv="crowd"]').innerHTML = `<span class="lv-crowd-t"><b>${fmt(p.passes)}</b> ${who}${mood === 'after' ? '' : ` · <em>${esc(p.stage?.label || '')}</em>`}</span>
    <span class="lv-steps" aria-hidden="true">${[0, 1, 2, 3, 4].map((i) => `<i class="${i <= (p.stage?.level || 0) ? 'on' : ''}"></i>`).join('')}</span>
    ${p.teams ? teamStatsHtml(p.teams) : ''}`
}

/** Per side: friends invited and CHOEAEDOL points (one compact line). */
function teamStatsHtml(t) {
  const [L, P] = LIB_TEAMS
  const pair = (o) => `${esc(L.mark)} <b>${fmt(o?.love || 0)}</b> <span aria-hidden="true">·</span> ${esc(P.mark)} <b>${fmt(o?.people || 0)}</b>`
  return `<span class="lv-team-stats"><span>Invites ${pair(t.invited)}</span><span>CHOEAEDOL points ${pair(t.gda)}</span></span>`
}

/** After-party: the approved result, front and centre (or "being checked"). */
function paintResult(v) {
  const box = root.querySelector('[data-lv="result"]')
  const r = venueMood(v) === 'after' ? v.result : null
  if (venueMood(v) !== 'after') { box.hidden = true; box.innerHTML = ''; return }
  box.hidden = false
  let html
  if (!r) {
    html = `<p class="lib-eyebrow">After-party</p><h2 class="lv-res-h">Results are being checked</h2>
      <p class="lv-res-p">Some apps report streams late, so the winner is announced once everything is in.</p>`
  } else {
    const t = r.winner === 'tie' ? null : teamOf(r.winner)
    const col = (team) => `<span class="lv-res-t${r.winner === team.id ? ' is-win' : ''}"><small>${esc(team.mark)} ${esc(team.short)}</small><b>${fmt(r.scores.total[team.id])}</b><em>team points</em></span>`
    html = `<p class="lib-eyebrow">The final result · confirmed by the hosts</p>
      <h2 class="lv-res-h">${t ? `${esc(t.mark)} ${esc(t.short)} <em>win</em>` : 'It’s a <em>tie</em>'}</h2>
      <div class="lv-res-row">${col(LIB_TEAMS[0])}${col(LIB_TEAMS[1])}</div>
      <button type="button" class="lib-btn lib-btn--primary lv-res-go">See the results →</button>`
  }
  if (box.dataset.html === html) return
  box.dataset.html = html
  box.innerHTML = html
  const go = box.querySelector('.lv-res-go')
  if (go) go.onclick = () => goTab('battle')
}

function paintHall(v) {
  const box = root.querySelector('[data-lv="hall"]')
  const { svg, marks } = hallSvg(hallInput(v))
  const spaces = venueSpaces(v)
  box.innerHTML = `${svg}<div class="lv-marks">${marks.filter((m) => spaces[m.id]).map((m) => `
    <button type="button" class="lv-mk is-${spaces[m.id].st}" data-room="${m.id}" style="left:${m.left}%;top:${m.top}%" aria-label="${esc(NAMES[m.id])} · ${esc(spaces[m.id].sub)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[m.id]}</svg></button>`).join('')}</div>`
  for (const n of box.querySelectorAll('[data-room]')) n.addEventListener('click', () => openSpace(n.dataset.room))
  root.querySelector('[data-lv="hall-wrap"]').className = `lv-hall-wrap is-${venueMood(v)}`
  root.classList.remove('is-pre', 'is-live', 'is-after'); root.classList.add(`is-${venueMood(v)}`)
  if (picked) openSpace(picked, { keep: true })
}

function closeSpace() {
  picked = null
  pv?.classList.remove('is-open')
  for (const n of root?.querySelectorAll('.hl-sel.on, .lv-mk.is-sel') || []) n.classList.remove('on', 'is-sel')
}

function openSpace(id, { keep = false } = {}) {
  const v = libView()
  const sp = v && venueSpaces(v)[id]
  if (!sp) { closeSpace(); return }
  picked = id
  for (const n of root.querySelectorAll('.hl-sel')) n.classList.toggle('on', n.dataset.sel === id)
  for (const n of root.querySelectorAll('.lv-mk')) n.classList.toggle('is-sel', n.dataset.room === id)
  const label = { open: 'Open', live: 'Live now', locked: 'Later', done: 'After-party', new: 'After-party' }[sp.st]
  const html = `
    <div class="lv-pv-top"><div><h3>${esc(NAMES[id])}</h3><span class="lv-pv-st is-${sp.st}">${esc(label)} · ${esc(sp.sub)}</span></div><button type="button" class="lv-pv-x" aria-label="Close">✕</button></div>
    ${sp.copy ? `<p>${esc(sp.copy)}</p>` : ''}
    ${sp.platforms ? sp.platforms.map((pf) => `<div class="lv-pl">
      <p class="lv-pl-h">${PLATFORM_ICON[pf.id] || ''}${esc(pf.label)}</p>
      ${pf.links.length ? `<div class="lv-pv-links">${pf.links.map((p) => `<a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(p.title)} <span aria-hidden="true">↗</span></a>`).join('')}</div>` : '<p class="lv-pl-soon">Coming soon</p>'}
    </div>`).join('') : ''}
    ${sp.links ? `<div class="lv-pv-links">${sp.links.map((p) => `<a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(p.title)} <span aria-hidden="true">↗</span></a>`).join('')}</div>` : ''}
    ${sp.act ? `<button type="button" class="lib-btn lib-btn--primary lv-pv-go">${esc(sp.act)} →</button>` : ''}`
  if (keep && pv.dataset.html === html && pv.classList.contains('is-open')) return
  pv.dataset.html = html
  pv.innerHTML = html
  pv.querySelector('.lv-pv-x').onclick = closeSpace
  const go = pv.querySelector('.lv-pv-go')
  if (go) go.onclick = () => act(sp)
  pv.classList.add('is-open')
  if (!keep) pv.querySelector('.lv-pv-x').focus({ preventScroll: true })
}

// "At the venue": the latest 3 lines; "See more" opens the rest.
const FEED_SHOWN = 3
let feedOpen = false
// Lines already shown: only new ones get the short entrance.
let feedSeen = new Set()
const feedKey = (l) => `${l.kind}|${l.at}|${l.text}`
function paintFeed() {
  const news = root.querySelector('[data-lv="feed"]')
  libCall('getLibParty').then((r) => {
    if (!r?.success || !news.isConnected) return
    const all = r.feed || []
    const list = feedOpen ? all : all.slice(0, FEED_SHOWN)
    news.innerHTML = feedHtml(list, (l) => !feedSeen.has(feedKey(l))) + (all.length > FEED_SHOWN
      ? `<div class="lv-feed-more-row"><button type="button" class="lv-feed-more" aria-expanded="${feedOpen}">${feedOpen ? 'Show less' : `${all.length - FEED_SHOWN} more moment${all.length - FEED_SHOWN === 1 ? '' : 's'}`}</button></div>` : '')
    for (const l of list) feedSeen.add(feedKey(l))
    wireFeed(news)
    const more = news.querySelector('.lv-feed-more')
    if (more) more.onclick = () => { feedOpen = !feedOpen; paintFeed() }
  })
}

export function renderLibVenue(scene) {
  if (root?.isConnected && scene.contains(root)) return
  teardownLibVenue()
  scene.innerHTML = ''
  document.body.classList.add('lib-on')
  root = el('div', 'lib-screen lv-screen')
  root.innerHTML = `
    <header class="lv-top">
      <button type="button" class="lib-back" data-lv="back" aria-label="Back to City">‹</button>
      <div class="lv-ttl"><small data-lv="kick"></small><b>Is Love Blind?</b></div>
      <div class="lv-when" data-lv="when"></div>
    </header>
    <p class="lv-crowd" data-lv="crowd"></p>
    <section class="lv-result" data-lv="result" hidden></section>
    <div class="lv-hall-wrap" data-lv="hall-wrap"><div class="lv-hall" data-lv="hall"></div></div>
    <div class="lv-hint"><span>Tap a space</span><span class="lv-legend"><em><i></i>Open</em><em class="is-live"><i></i>Live</em><em class="is-later"><i></i>Later</em></span></div>
    <section class="lv-feed-box"><div class="lv-feed-head"><span class="lv-feed-dot" aria-hidden="true"></span><p class="lib-eyebrow">At the venue</p></div><div data-lv="feed"><p class="lib-venue-empty">Loading…</p></div></section>
`
  // The preview card lives on <body>: the screen's entry animation makes it
  // a containing block, which would pin a fixed card to the screen instead.
  pv = el('div', 'lib-screen-pv lv-pv')
  pv.dataset.lv = 'pv'
  pv.setAttribute('role', 'dialog')
  pv.setAttribute('aria-live', 'polite')
  document.body.appendChild(pv)
  scene.appendChild(root)
  root.querySelector('[data-lv="back"]').onclick = () => goWorld()
  root.addEventListener('click', (e) => { if (picked && !e.target.closest('.lv-pv, [data-room]')) closeSpace() })
  const paint = (v) => {
    if (!root?.isConnected) return
    if (!v?.enabled) { goWorld(); return }
    paintHead(v); paintResult(v); paintHall(v)
  }
  const v = libView()
  if (v) { paint(v); paintFeed() }
  loadLib().then((nv) => { paint(nv); if (!v) paintFeed() })
  unsub = onLibChange(paint)
  // Every second: the countdown and the round board's clock. Every minute:
  // a fresh event view (redraws the hall when anything changed) + the feed.
  let n = 0
  ticker = setInterval(() => {
    const cur = libView()
    if (!cur || !root?.isConnected) return
    paintHead(cur)
    const big = root.querySelector('.hl-board-big')
    if (big) { const b = hallInput(cur).board.big; if (big.textContent !== b) big.textContent = b }
    if (++n % 60 === 0) { loadLib().then((nv) => { if (nv === cur) paintHall(nv) }); paintFeed() }
  }, 1000)
}

export function teardownLibVenue() {
  clearInterval(ticker); ticker = null
  unsub?.(); unsub = null
  picked = null
  feedOpen = false
  feedSeen = new Set()
  pv?.remove(); pv = null
  if (root) document.body.classList.remove('lib-on')
  root = null
}
