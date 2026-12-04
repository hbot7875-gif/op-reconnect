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
import { feedHtml, wireFeed, agoShort } from './love-is-blind-venue.js'
import { closerLiveNow, venueMoment } from './love-is-blind-city.js'
import { fmtLeftShort } from './countdown.js'
import { hallSvg, prepLevel } from './love-is-blind-hall.js'
import { teamScores } from './screen-lib-battle.js'
import { PLAYLIST_PLATFORMS, LIB_TEAMS } from '../supabase/functions/op-reconnect/lib/love-is-blind-rules.js'
import { isPlaylistMaker, playlistMakerKnown } from './maker-shortcut.js'
import { openLibThanks } from './love-is-blind-archive.js'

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
  // Lucide "swords" (ISC licence).
  battle: '<polyline points="14.5 17.5 3 6 3 3 6 3 17.5 14.5"/><line x1="13" x2="19" y1="19" y2="13"/><line x1="16" x2="20" y1="16" y2="20"/><line x1="19" x2="21" y1="21" y2="19"/><polyline points="14.5 6.5 18 3 21 3 21 6 17.5 9.5"/><line x1="5" x2="9" y1="14" y2="18"/><line x1="7" x2="4" y1="17" y2="20"/><line x1="3" x2="5" y1="19" y2="21"/>',
  gda: '<rect x="4" y="5" width="8" height="10" rx="1"/><rect x="12" y="9" width="8" height="10" rx="1"/>',
  invite: '<circle cx="9" cy="9" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><path d="M18 8v6M15 11h6"/>',
  gifts: '<rect x="4" y="9" width="16" height="11" rx="1"/><path d="M4 13h16M12 9v11"/><path d="M12 9c-2-4-6-3-5 0M12 9c2-4 6-3 5 0"/>',
}
// After-Party Gifts appear only once they exist (badges aren't built yet).
const GIFTS_READY = false

const fmt = (n) => Number(n || 0).toLocaleString('en-US')
const clock = (iso) => (at(iso).ist || '').replace(/\s*IST$/, '')
const mmss = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${pad(Math.floor(s / 60))}:${pad(s % 60)}` }

/** pre (before the release) · mission (the pre-release Closer to You
 *  mission is on, by the clock) · live (tracking) · after (finalizing / final). */
export function venueMood(v, now = serverNow()) {
  if (v.phase === 'pre') return closerLiveNow(v, now) ? 'mission' : 'pre'
  return v.phase === 'tracking' ? 'live' : 'after'
}
/** Before the release (with or without the mission on). */
const beforeRelease = (mood) => mood === 'pre' || mood === 'mission'
/** A debate round is open right now (the same rule as the Debate Area). */
export function debateLive(v, now = serverNow()) {
  return venueMood(v, now) === 'live' && !!liveRounds(v, now).live && !!v.debate?.room
}

/** What each space shows now: status (open | live | locked | done),
 *  a short line, the preview copy and the action. Reads the view only. */
export function venueSpaces(v, now = serverNow()) {
  const mood = venueMood(v, now)
  const me = v.me || {}
  const has = !!me.team
  const rounds = liveRounds(v, now)
  const r1 = v.config.rounds[0]
  // One list: the playlists makers added (newest first) and the HT team's.
  const lists = [...(v.config.makerPlaylists || []), ...(v.config.playlists || [])]
  const o = v.overall?.total || null
  const sc = v.streaming?.scores || null
  const [L, Pp] = LIB_TEAMS
  const inv = v.invites || { invited: 0, qualified: 0 }
  const s = {}
  s.ticket = has
    ? { st: mood === 'after' ? 'done' : 'open', sub: mood === 'after' ? 'Keepsake' : 'Your pass', copy: mood === 'after' ? 'Your Event Pass stays in your Pack.' : 'Your Event Pass. Share it so your people can find you; it’s kept in your Pack.', act: 'Open my pass', go: 'pass' }
    : { st: 'open', sub: 'Pick a side', copy: 'Pick your side to get your Event Pass. It only takes a few seconds, and it’s yours for the night.', act: 'Get my pass', go: 'choose' }
  s.playlist = { st: lists.length ? 'open' : 'locked', sub: lists.length ? `${lists.length} playlist${lists.length === 1 ? '' : 's'}` : 'Coming soon', copy: '', platforms: PLAYLIST_PLATFORMS.map((pf) => ({ ...pf, links: lists.filter((p) => p.platform === pf.id) })) }
  if (beforeRelease(mood)) s.debate = { st: 'locked', sub: `Round 1 · ${clock(r1.opensAt)}`, copy: `Two sides, facing each other across the aisle. Round 1 opens at ${at(r1.opensAt).ist}; each side bans words for the other an hour before.`, act: 'Enter Debate Room', go: 'room' }
  else if (rounds.live && v.debate?.room) s.debate = { st: 'live', sub: `Round ${rounds.live.n}`, copy: 'Both sides are in. Make your case, and mind the forbidden words: SPLASH costs your side a point.', act: 'Enter Debate Room', go: 'room' }
  else if (rounds.live) s.debate = { st: 'locked', sub: `Round ${rounds.live.n} soon`, copy: `Round ${rounds.live.n} is about to open.`, act: 'Enter Debate Room', go: 'room' }
  else if (rounds.next && mood === 'live') s.debate = { st: 'locked', sub: `Round ${rounds.next.n} · ${clock(rounds.next.opensAt)}`, copy: `Round ${rounds.next.n} opens at ${at(rounds.next.opensAt).ist}. Earlier rounds stay readable.`, act: 'Enter Debate Room', go: 'room' }
  else s.debate = { st: 'done', sub: 'Archive', copy: 'All three rounds are kept. Read back what each side said.', act: 'Enter Debate Room', go: 'room' }
  // Locked until the song is out. During the event: the team score
  // (streaming points + debate points), with the parts named; final only
  // once the hosts approve it.
  if (mood === 'mission') s.battle = { st: 'live', sub: '♡ Closer to You', copy: `The Closer to You mission is on now: every eligible Jungkook stream counts for your side’s mission points, and you can follow your team inside. The Love Is Blind scoreboard opens at ${at(v.config.releaseAt).ist}.`, act: 'Enter Streaming Battle', go: 'battle' }
  else if (mood === 'pre') s.battle = { st: 'locked', sub: `Unlocks ${clock(v.config.releaseAt)}`, copy: `The scoreboard stays locked until Love Is Blind is out, at ${at(v.config.releaseAt).ist} on Dec 3. Streams count from then.`, act: 'Enter Streaming Battle', go: 'battle' }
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
  const mood = venueMood(v, now)
  const rounds = liveRounds(v, now)
  const r1 = v.config.rounds[0]
  let board
  if (beforeRelease(mood)) board = { top: 'ROUND 1', big: clock(r1.opensAt) }
  else if (mood === 'after' || (!rounds.live && !rounds.next)) board = { top: 'THREE ROUNDS', big: 'ARCHIVE' }
  else if (rounds.live) board = { top: `ROUND ${rounds.live.n}`, big: mmss(Date.parse(rounds.live.closesAt) - now) }
  else board = { top: `ROUND ${rounds.next.n}`, big: clock(rounds.next.opensAt) }
  board.battle = clock(v.config.releaseAt)
  // The screen: streaming score while it runs (and while results are being
  // checked); the approved overall result once it's final.
  const fin = !!v.result
  const sc = beforeRelease(mood) ? null : teamScores(v).total
  const scoreTitle = fin ? 'FINAL TEAM SCORE' : mood === 'after' ? 'TEAM SCORE · BEING CHECKED' : 'TEAM SCORE · LIVE'
  return {
    mood,
    stage: v.party?.stage?.level || 0,
    // Before release: how close release day is (adds light; never removes).
    prep: beforeRelease(mood) ? prepLevel(v.config.releaseAt, now) : 0,
    debateLive: debateLive(v, now),
    teams: v.teams || null,
    // Live with nothing synced yet still shows the screen on, at 0 – 0.
    scores: beforeRelease(mood) ? null : { love: Number(sc?.love) || 0, people: Number(sc?.people) || 0 },
    scoreTitle,
    winner: v.result?.winner || null,
    playlists: (v.config.playlists || []).length + (v.config.makerPlaylists || []).length,
    board,
    gifts: GIFTS_READY,
  }
}

export function headLine(v, now = serverNow()) {
  const mood = venueMood(v, now)
  if (mood === 'mission') return { kick: '♡ Closer to You · live', big: fmtLeftShort(Date.parse(v.config.releaseAt) - now), small: 'Release in' }
  if (mood === 'pre') return { kick: 'Dec 3 · getting ready', big: fmtLeftShort(Date.parse(v.config.releaseAt) - now), small: 'Doors open' }
  if (mood === 'after' && v.archived && !v.result) return { kick: 'Dec 3 · archive', big: 'Thank you', small: 'Archive' }
  if (mood === 'after') return { kick: 'Dec 3 · after-party', big: v.result ? 'Final' : 'Soon', small: v.result ? 'Results are in' : 'Being checked' }
  const r = liveRounds(v, now)
  const c = liveCountdown(v, now)
  if (r.live) return { kick: `● Debate live · Round ${r.live.n}`, big: mmss(Date.parse(r.live.closesAt) - now), small: `Round ${r.live.n} left` }
  if (r.next) return { kick: 'Love Is Blind · out now', big: fmtLeftShort(Date.parse(r.next.opensAt) - now), small: `Round ${r.next.n} in` }
  return { kick: 'Love Is Blind · out now', big: fmtLeftShort(c.leftMs), small: 'Streaming ends' }
}

/** The one compact activity line under the header. During the mission:
 *  Closer to You streams and ARMYs from both sides (the event view's own
 *  numbers, no extra call); otherwise passes handed out. */
export function activityLine(v, now = serverNow()) {
  const mood = venueMood(v, now)
  const m = v.closerAll
  if (mood === 'mission' && m) {
    return `<span class="lv-act-i is-mis"><i class="lv-act-dot" aria-hidden="true"></i><b>${fmt(m.streams)}</b> Closer to You stream${m.streams === 1 ? '' : 's'}</span><span class="lv-act-i"><b>${fmt(m.agents)}</b> ARMY${m.agents === 1 ? '' : 's'} from both sides</span>`
  }
  const p = v.party || { passes: 0 }
  const who = p.passes === 1 ? (mood === 'after' ? 'ARMY got a pass' : 'ARMY has a pass') : (mood === 'after' ? 'ARMYs got a pass' : 'ARMYs have a pass')
  return `<span class="lv-act-i"><b>${fmt(p.passes)}</b> ${who}</span>`
}

const PEOPLE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8.5" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><path d="M15.5 5.8a3 3 0 0 1 0 5.4M17.5 14.2a5.5 5.5 0 0 1 3 4.8"/></svg>'
const CROWN_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 10H5z"/></svg>'

/** The live scoreboard above the hall: who is in the venue right now
 *  (presence check-ins, never estimated) and both sides' overall points —
 *  the event view's own overall total (streaming, Closer to You, debate,
 *  CHOEAEDOL and invites, each counted once), so no extra call. */
export function scoreBoardHtml(v, here, now = serverNow()) {
  const mood = venueMood(v, now)
  const tot = v.overall?.total
  if (mood === 'after' || !tot) return ''
  const lead = v.overall.leader === 'love' || v.overall.leader === 'people' ? v.overall.leader : null
  const gap = Math.abs((Number(tot.love) || 0) - (Number(tot.people) || 0))
  const side = (t) => `<div class="lv-sb-t is-${t.id}${lead === t.id ? ' is-lead' : ''}"><span class="lv-sb-n">${esc(t.short)}</span><b>${fmt(tot[t.id])}<small>pts</small></b>${lead === t.id ? `<em>${CROWN_SVG}Leading by ${fmt(gap)}</em>` : ''}</div>`
  const [L, P] = LIB_TEAMS
  const hereHtml = here > 0
    ? `<p class="lv-here"><i class="lv-here-dot" aria-hidden="true"></i>${PEOPLE_SVG}<span><b>${fmt(here)}</b> ARMY${here === 1 ? '' : 's'} here</span></p>`
    : '<p class="lv-here is-wait" aria-hidden="true"></p>'
  return `${hereHtml}<div class="lv-sb" aria-label="${esc(`${L.short} ${fmt(tot.love)} points, ${P.short} ${fmt(tot.people)} points${lead ? `, ${teamOf(lead)?.short || ''} leading by ${fmt(gap)}` : ''}`)}">${side(L)}<span class="lv-sb-vs" aria-hidden="true">vs</span>${side(P)}</div>`
}

let root = null
let zoomed = false
let here = 0
let herePingAt = 0
let onVis = null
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

// Small strings only change when their text does (the head repaints every second).
function setHtml(node, html) { if (node && node.dataset.html !== html) { node.dataset.html = html; node.innerHTML = html } }

function paintHead(v) {
  const now = serverNow()
  const h = headLine(v, now)
  const kick = root.querySelector('[data-lv="kick"]')
  if (kick.textContent !== h.kick) kick.textContent = h.kick
  setHtml(root.querySelector('[data-lv="when"]'), `<b>${esc(h.big)}</b><small>${esc(h.small)}</small>`)
  setHtml(root.querySelector('[data-lv="crowd"]'), activityLine(v, now))
  setHtml(root.querySelector('[data-lv="board"]'), scoreBoardHtml(v, here, now))
  // The newest venue moment, from the event view (no extra call).
  const l = venueMoment(v, now)
  setHtml(root.querySelector('[data-lv="moment"]'), l
    ? `<span class="lv-mo-t">${esc(l.text)}</span><time>${esc(agoShort(l.at))}</time>`
    : '<span class="lv-mo-t is-quiet">Quiet so far. Be the first one here.</span>')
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
  // Archived: the thank-you letter takes the place of "being checked".
  const letter = v.archived ? '<button type="button" class="lib-btn lv-res-letter">Read the thank-you letter ♡</button>' : ''
  if (!r && v.archived) {
    html = `<p class="lib-eyebrow">Is Love Blind? · Dec 3</p><h2 class="lv-res-h">Thank you, <em>ARMY</em></h2>
      <p class="lv-res-p">Look what we achieved together.</p>
      ${letter.replace('lib-btn ', 'lib-btn lib-btn--primary ')}`
  } else if (!r) {
    html = `<p class="lib-eyebrow">After-party</p><h2 class="lv-res-h">Results are being checked</h2>
      <p class="lv-res-p">Some apps report streams late, so the winner is announced once everything is in.</p>`
  } else {
    const t = r.winner === 'tie' ? null : teamOf(r.winner)
    const col = (team) => `<span class="lv-res-t${r.winner === team.id ? ' is-win' : ''}"><small>${esc(team.mark)} ${esc(team.short)}</small><b>${fmt(r.scores.total[team.id])}</b><em>team points</em></span>`
    html = `<p class="lib-eyebrow">The final result · confirmed by the hosts</p>
      <h2 class="lv-res-h">${t ? `${esc(t.mark)} ${esc(t.short)} <em>win</em>` : 'It’s a <em>tie</em>'}</h2>
      <div class="lv-res-row">${col(LIB_TEAMS[0])}${col(LIB_TEAMS[1])}</div>
      <button type="button" class="lib-btn lib-btn--primary lv-res-go">See the results →</button>${letter}`
  }
  if (box.dataset.html === html) return
  box.dataset.html = html
  box.innerHTML = html
  const go = box.querySelector('.lv-res-go')
  if (go) go.onclick = () => goTab('battle')
  const read = box.querySelector('.lv-res-letter')
  // Already in the archive: the letter's "See the archive" just closes it.
  if (read) read.onclick = () => openLibThanks({ onArchive: () => {} })
}

// A few sparkles and hearts over the hall (CSS shows them for the mission
// and the party only; transform / opacity animations, off for reduced motion).
const FX = `<div class="lv-fx" aria-hidden="true">${
  Array.from({ length: 7 }, (_, i) => `<i class="lv-spk" style="--x:${[22, 70, 42, 80, 30, 58, 50][i]}%;--y:${[34, 30, 50, 52, 66, 72, 42][i]}%;--d:${(i * 0.9).toFixed(1)}s"></i>`).join('')}${
  [[34, 0, 78], [64, 4.5, 74], [48, 9, 82], [22, 6.5, 64]].map(([x, d, y]) => `<i class="lv-heart" style="--x:${x}%;--y:${y}%;--d:${d}s"></i>`).join('')}${
  // Music notes drift up from the battle screen and the Playlist Corner.
  [[70, 1.5, 60], [76, 5.5, 56], [28, 3.5, 52], [62, 8.5, 64]].map(([x, d, y], i) => `<i class="lv-note${i % 2 ? ' is-b' : ''}" style="--x:${x}%;--y:${y}%;--d:${d}s"></i>`).join('')}</div>`

function paintHall(v) {
  const box = root.querySelector('[data-lv="hall"]')
  const { svg, marks } = hallSvg(hallInput(v))
  const spaces = venueSpaces(v)
  box.innerHTML = `${svg}${FX}<div class="lv-marks">${marks.filter((m) => spaces[m.id]).map((m) => `
    <button type="button" class="lv-mk is-${spaces[m.id].st}" data-room="${m.id}" style="left:${m.left}%;top:${m.top}%" aria-label="${esc(NAMES[m.id])} · ${esc(spaces[m.id].sub)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[m.id]}</svg></button>`).join('')}</div>`
  for (const n of box.querySelectorAll('[data-room]')) n.addEventListener('click', () => openSpace(n.dataset.room))
  // The whole hall fits the screen first. Zoomed in (the button), it starts
  // centred, or on the Debate Area while a round is open; swipe to look around.
  const wrap = root.querySelector('[data-lv="hall-wrap"]')
  const mood = venueMood(v)
  wrap.className = `lv-hall-wrap is-${mood}${debateLive(v) ? ' is-debate' : ''}${zoomed ? ' is-zoom' : ''}`
  root.classList.toggle('is-zoomed', zoomed)
  const focus = `${zoomed ? 'z' : 'f'}:${debateLive(v) ? 'debate' : 'centre'}`
  if (wrap.dataset.focus !== focus && wrap.scrollWidth > wrap.clientWidth) {
    const room = focus.endsWith('debate') && marks.find((m) => m.id === 'debate')
    const x = room ? box.offsetWidth * room.left / 100 - wrap.clientWidth / 2 : (wrap.scrollWidth - wrap.clientWidth) / 2
    wrap.scrollLeft = Math.max(0, Math.min(wrap.scrollWidth - wrap.clientWidth, x))
    wrap.dataset.focus = focus
  }
  root.classList.remove('is-pre', 'is-mission', 'is-live', 'is-after'); root.classList.add(`is-${mood}`)
  root.dataset.mood = mood
  maybeCelebrate(mood)
  if (picked && picked !== '__moments') openSpace(picked, { keep: true })
}

function closeSpace() {
  picked = null
  pv?.classList.remove('is-open')
  for (const n of root?.querySelectorAll('.hl-sel.on, .lv-mk.is-sel') || []) n.classList.remove('on', 'is-sel')
}

// ── Playlist Corner: ARMY playlist makers add their own ─────────────
// The same makers as the Playlist Maker page (asked once per tab). Up to
// No limit; live straight away, credited by codename.
let amMaker = null
const PL_ERRORS = {
  bad_link: 'Paste a Spotify or Apple Music playlist link.',
  bad_title: 'Give it a short name (no links, @ or #).',
  no_title: 'Couldn’t read the playlist’s name. Type one, then add it.',
  duplicate: 'That playlist is already in the Playlist Corner.',
  not_playlist_maker: 'Only ARMY playlist makers can add playlists here.',
  slow_down: 'One moment, then try again.',
  event_off: 'The Playlist Corner is closed.',
}
function plLinkHtml(p) {
  const by = p.by ? `<small class="lv-pl-by">by ${esc(p.by)}</small>` : ''
  const a = `<a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer"><span class="lv-pl-t">${esc(p.title)}${by}</span><span aria-hidden="true">↗</span></a>`
  return p.mine ? `<div class="lv-pl-row">${a}<button type="button" class="lv-pl-rm" data-plrm="${Number(p.id)}" aria-label="Remove ${esc(p.title)}">Remove</button></div>` : a
}
function makerAddHtml(v) {
  if (amMaker === null) amMaker = playlistMakerKnown()
  if (!amMaker || v.config?.makerPlaylists === undefined) return ''
  return `<div class="lv-pl-add">
    <p class="lv-pl-h">Add your playlist</p>
    <form class="lv-pl-form" autocomplete="off">
      <input name="url" type="url" inputmode="url" placeholder="Paste a Spotify or Apple Music playlist link" aria-label="Playlist link" required>
      <input name="title" maxlength="60" placeholder="Name (filled in from the link)" aria-label="Playlist name">
      <button type="submit" class="lib-btn lib-btn--primary">Add playlist</button>
      <p class="lv-pl-err" role="status"></p>
    </form>
    <p class="lv-pl-note">You’re an ARMY playlist maker, so yours go live straight away with your codename.</p>
  </div>`
}
function wireMakerPlaylists(id) {
  if (amMaker === null) isPlaylistMaker().then((ok) => { amMaker = ok; if (ok && picked === id) openSpace(id, { keep: true }) })
  const put = (r) => { const v = libView(); if (v && r?.playlists) v.config.makerPlaylists = r.playlists; openSpace(id, { keep: true }) }
  const form = pv.querySelector('.lv-pl-form')
  // Paste a link → the playlist's own name fills in (still editable). A name
  // the maker typed themselves is never replaced.
  if (form) {
    const { url, title } = form.elements
    let asked = ''
    const fill = async () => {
      const u = url.value.trim()
      if (!u || u === asked || (title.value.trim() && title.dataset.auto !== '1')) return
      asked = u
      title.placeholder = 'Getting the name…'
      const r = await libCall('lookupLibPlaylist', { url: u }).catch(() => null)
      if (url.value.trim() !== u) return
      title.placeholder = 'Name (filled in from the link)'
      const err = form.querySelector('.lv-pl-err')
      if (r?.success && r.title) { title.value = r.title; title.dataset.auto = '1'; err.textContent = '' }
      else if (r?.error === 'bad_link') err.textContent = PL_ERRORS.bad_link
      else if (r?.success) title.placeholder = 'Type a name for it'
    }
    url.addEventListener('paste', () => setTimeout(fill, 0))
    url.addEventListener('change', fill)
    url.addEventListener('blur', fill)
    title.addEventListener('input', () => { title.dataset.auto = '' })
  }
  if (form) form.onsubmit = async (e) => {
    e.preventDefault()
    const btn = form.querySelector('button')
    const err = form.querySelector('.lv-pl-err')
    btn.disabled = true; err.textContent = ''
    const r = await libCall('addLibPlaylist', { title: form.elements.title.value, url: form.elements.url.value }).catch(() => null)
    btn.disabled = false
    if (!r?.success) { err.textContent = PL_ERRORS[r?.error] || 'Couldn’t add it. Check your connection.'; return }
    form.reset()
    put(r)
  }
  for (const b of pv.querySelectorAll('[data-plrm]')) b.onclick = async () => {
    if (!confirm('Remove this playlist from the Playlist Corner?')) return
    b.disabled = true
    const r = await libCall('removeLibPlaylist', { id: Number(b.dataset.plrm) }).catch(() => null)
    if (!r?.success) { b.disabled = false; alert('Couldn’t remove it. Try again.'); return }
    put(r)
  }
}

function openSpace(id, { keep = false } = {}) {
  if (id === '__moments') return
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
      ${pf.links.length ? `<div class="lv-pv-links">${pf.links.map(plLinkHtml).join('')}</div>` : '<p class="lv-pl-soon">Coming soon</p>'}
    </div>`).join('') + makerAddHtml(v) : ''}
    ${sp.links ? `<div class="lv-pv-links">${sp.links.map((p) => `<a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(p.title)} <span aria-hidden="true">↗</span></a>`).join('')}</div>` : ''}
    ${sp.act ? `<button type="button" class="lib-btn lib-btn--primary lv-pv-go">${esc(sp.act)} →</button>` : ''}`
  if (keep && pv.dataset.html === html && pv.classList.contains('is-open')) return
  // Keep what a maker was typing when the card redraws.
  const typed = [...pv.querySelectorAll('.lv-pl-form input')].map((i) => i.value)
  pv.dataset.html = html
  pv.innerHTML = html
  pv.querySelectorAll('.lv-pl-form input').forEach((i, n) => { if (typed[n]) i.value = typed[n] })
  if (sp.platforms) wireMakerPlaylists(id)
  pv.querySelector('.lv-pv-x').onclick = closeSpace
  const go = pv.querySelector('.lv-pv-go')
  if (go) go.onclick = () => act(sp)
  pv.classList.add('is-open')
  if (!keep) pv.querySelector('.lv-pv-x').focus({ preventScroll: true })
}

// "At the venue": the newest moment sits under the hall; "More" opens the
// rest (and the per-side invite / CHOEAEDOL numbers) in the preview card.
// The full feed is fetched only when asked for, and a failed call says so
// instead of staying on "Loading…".
let feedSeen = new Set()
const feedKey = (l) => `${l.kind}|${l.at}|${l.text}`
function openMoments() {
  closeSpace()
  picked = '__moments'
  const v = libView()
  const t = v?.party?.teams
  pv.dataset.html = ''
  pv.innerHTML = `<div class="lv-pv-top"><div><h3>At the venue</h3><span class="lv-pv-st">Moments · newest first</span></div><button type="button" class="lv-pv-x" aria-label="Close">✕</button></div>
    ${t ? `<p class="lv-pv-stats">${teamStatsHtml(t)}</p>` : ''}
    <div class="lv-mo-list" data-lv="feed"><p class="lib-venue-empty">Loading…</p></div>`
  pv.querySelector('.lv-pv-x').onclick = closeSpace
  pv.classList.add('is-open')
  paintFeed()
}
function paintFeed() {
  const news = pv?.querySelector('[data-lv="feed"]')
  if (!news) return
  const fail = () => {
    if (!news.isConnected) return
    news.innerHTML = '<p class="lib-venue-empty">Couldn’t load the moments just now. <button type="button" class="lv-feed-retry">Try again</button></p>'
    news.querySelector('.lv-feed-retry').onclick = () => { news.innerHTML = '<p class="lib-venue-empty">Loading…</p>'; paintFeed() }
  }
  Promise.resolve().then(() => libCall('getLibParty')).then((r) => {
    if (!news.isConnected) return
    if (!r?.success) { fail(); return }
    const all = r.feed || []
    news.innerHTML = feedHtml(all, (l) => !feedSeen.has(feedKey(l)))
    for (const l of all) feedSeen.add(feedKey(l))
    wireFeed(news)
  }, fail)
}

// The grand opening (once per device): a short celebration when the venue
// first shows the party, whether the agent was inside at 2:30 PM or arrives later.
const OPEN_KEY = 'rc_lib_grand_open'
function maybeCelebrate(mood) {
  if (mood !== 'live' || root.querySelector('.lv-open')) return
  try { if (localStorage.getItem(OPEN_KEY)) return; localStorage.setItem(OPEN_KEY, '1') } catch { return }
  const fx = el('div', 'lv-open')
  fx.setAttribute('role', 'status')
  fx.innerHTML = `<div class="lv-open-in"><small>Dec 3 · grand opening</small><b>Love Is Blind</b><span>OUT NOW</span></div>
    ${Array.from({ length: 10 }, (_, i) => `<i class="lv-open-s" style="--a:${i * 36}deg;--d:${(i % 3) * 0.12}s"></i>`).join('')}`
  root.appendChild(fx)
  root.classList.add('is-opening')
  const done = () => { fx.remove(); root?.classList.remove('is-opening') }
  fx.onclick = done
  setTimeout(done, 3600)
}

// "ARMYs here": check in while the venue is open and on screen. Rides the
// venue's own one-minute tick (no timer of its own); a hidden tab stops
// checking in and drops out of the count after ~150 s.
function pingHere() {
  if (!root?.isConnected || document.hidden || libView()?.archived) return
  herePingAt = Date.now()
  libCall('pingLibPresence', {}).then((r) => {
    if (!r?.success || !root?.isConnected) return
    here = Number(r.here) || 0
    const v = libView()
    if (v) setHtml(root.querySelector('[data-lv="board"]'), scoreBoardHtml(v, here))
  }, () => {})
}

export function renderLibVenue(scene) {
  if (root?.isConnected && scene.contains(root)) return
  teardownLibVenue()
  scene.innerHTML = ''
  // Full screen: the City header, XP bar, tab bar and Help button step
  // aside while the venue is open (restored on the way out).
  document.body.classList.add('lib-on', 'lv-immersive')
  root = el('div', 'lib-screen lv-screen is-imm')
  root.innerHTML = `
    <header class="lv-top">
      <button type="button" class="lib-back" data-lv="back" aria-label="Back to City">‹</button>
      <div class="lv-ttl"><small data-lv="kick"></small><b>Is Love Blind?</b></div>
      <button type="button" class="lv-pass" data-lv="pass" aria-label="My Event Pass"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS.ticket}</svg><span>Pass</span></button>
      <div class="lv-when" data-lv="when"></div>
    </header>
    <p class="lv-crowd lv-act" data-lv="crowd"></p>
    <section class="lv-result" data-lv="result" hidden></section>
    <div class="lv-board-anchor"><div class="lv-board" data-lv="board"></div></div>
    <div class="lv-hall-wrap" data-lv="hall-wrap"><div class="lv-hall" data-lv="hall"></div></div>
    <div class="lv-foot">
      <button type="button" class="lv-moment" data-lv="more" aria-label="At the venue: more moments"><span class="lv-feed-dot" aria-hidden="true"></span><span class="lv-mo" data-lv="moment"></span><span class="lv-mo-more">More ›</span></button>
      <div class="lv-hint"><span class="lv-hint-l">Tap a space<button type="button" class="lv-zoom" data-lv="zoom" aria-pressed="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5M11 8.5v5M8.5 11h5"/></svg><span>Zoom in</span></button></span><span class="lv-legend"><em><i></i>Open</em><em class="is-live"><i></i>Live</em><em class="is-later"><i></i>Later</em></span></div>
    </div>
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
  root.querySelector('[data-lv="zoom"]').onclick = (e) => {
    e.stopPropagation()
    zoomed = !zoomed
    const b = e.currentTarget
    b.setAttribute('aria-pressed', String(zoomed))
    b.querySelector('span').textContent = zoomed ? 'Fit' : 'Zoom in'
    const v = libView(); if (v) paintHall(v)
  }
  root.querySelector('[data-lv="more"]').onclick = (e) => { e.stopPropagation(); openMoments() }
  // The pass stays one tap away inside the venue.
  root.querySelector('[data-lv="pass"]').onclick = (e) => { e.stopPropagation(); const v = libView(); if (v) act(venueSpaces(v).ticket) }
  root.addEventListener('click', (e) => { if (picked && !e.target.closest('.lv-pv, [data-room], [data-lv="more"]')) closeSpace() })
  const paint = (v) => {
    if (!root?.isConnected) return
    if (!v?.enabled) { goWorld(); return }
    paintHead(v); paintResult(v); paintHall(v)
  }
  const v = libView()
  if (v) paint(v)
  loadLib().then(paint, () => { /* the view already shown stays */ })
  unsub = onLibChange(paint)
  pingHere()
  onVis = () => { if (!document.hidden && Date.now() - herePingAt > 20_000) pingHere() }
  document.addEventListener('visibilitychange', onVis)
  // 2:30 PM IST: agents already inside get the party without a refresh —
  // one fresh view just after the release (and once more if the first
  // still came back early). The mood itself also follows the clock.
  let released = 0
  // Every second: the countdown and the round board's clock. Every minute:
  // a fresh event view (redraws the hall when anything changed) + the feed.
  let n = 0
  ticker = setInterval(() => {
    const cur = libView()
    if (!cur || !root?.isConnected) return
    paintHead(cur)
    const big = root.querySelector('.hl-board-big')
    if (big) { const b = hallInput(cur).board.big; if (big.textContent !== b) big.textContent = b }
    const now = serverNow()
    if (cur.phase === 'pre' && now >= Date.parse(cur.config.releaseAt) + 2000 && released < 2 && (released === 0 || n % 20 === 0)) {
      released++
      loadLib({ force: true }).then((nv) => paint(nv), () => {})
    }
    // Mission start / end or a debate round opening, by the clock: redraw the hall.
    if (root.dataset.mood !== venueMood(cur, now) || root.querySelector('.lv-hall-wrap').classList.contains('is-debate') !== debateLive(cur, now)) paintHall(cur)
    // Hidden tab: no refetch (coming back shows the latest via the next tick).
    if (++n % 60 === 0 && !document.hidden && !cur.archived) {
      loadLib().then((nv) => { if (nv === cur) paintHall(nv) }, () => {})
      pingHere()
    }
  }, 1000)
}

export function teardownLibVenue() {
  clearInterval(ticker); ticker = null
  unsub?.(); unsub = null
  picked = null
  zoomed = false
  if (onVis) document.removeEventListener('visibilitychange', onVis)
  onVis = null; here = 0; herePingAt = 0
  feedSeen = new Set()
  pv?.remove(); pv = null
  if (root) document.body.classList.remove('lib-on', 'lv-immersive')
  root = null
}
