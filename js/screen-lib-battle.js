// IS LOVE BLIND? — the Streaming Battle as its own screen (venue → Streaming
// Battle; ?screen=libbattle). Three tabs: Scoreboard (two sides, two big
// team scores, one bar, your streams / points / invites / rank, and a
// folded score breakdown + rules, then
// "How scoring works"), Rankings and Team (your side's hub: Overview,
// Members and the private team chat; see the Team section below).
//
// Everything is read from what the event already counts: team totals in the
// event view (getLibEvent.streaming) and the per-agent tally (getLibRanks /
// getLibTeam). Nothing here counts or awards points. "Streams" are
// HopeTrackers-tracked streams, not official Spotify chart numbers.
import { el, esc, toast } from './state.js'
import { goLibVenue } from './router.js'
import { loadLib, libView, libCall, onLibChange, serverNow, at, team as teamOf } from './love-is-blind-data.js'
import { setLibTeamReading } from './lib-team-unread.js'
import { fmtLeftShort } from './countdown.js'
import { LIB_TEAMS } from '../supabase/functions/op-reconnect/lib/love-is-blind-rules.js'
import { mountTeamChat } from './love-is-blind-team-chat.js'
import { closerCardHtml, wireCloserCard, tickCloserCard } from './love-is-blind-letter.js'

const fmt = (n) => Number(n || 0).toLocaleString('en-US')
const TABS = [['board', 'Scoreboard'], ['ranks', 'Rankings'], ['team', 'Team']]

let root = null
let unsub = null
let ticker = null
let tab = 'board'
let rankTeam = 'all'
let rosterTeam = null
let rosterQ = ''
let searchT = 0
let ranksCache = new Map()
let sub = 'overview'
let hub = null
let hubFilter = 'all'
let hubQ = ''
let hubOpen = new Set()
let otherSide = false
let chat = null
let focusMsg = null // a message to jump to when the Team GC opens (from the bell)

async function ranks(team) {
  const key = team || 'all'
  const hit = ranksCache.get(key)
  if (hit && Date.now() - hit.at < 60_000) return hit.r
  const r = await libCall('getLibRanks', team && team !== 'all' ? { team } : {})
  if (r?.success) ranksCache.set(key, { at: Date.now(), r })
  return r
}

// ── Scoreboard ───────────────────────────────────────────────────────

/** Team score = streaming points + debate points (after SPLASH). The frozen
 *  result once approved; the live total while it runs; streaming alone
 *  before the first debate round has been played. */
export function teamScores(v) {
  const r = v.result?.scores
  const o = v.overall
  const st = v.streaming?.teams
  const src = r || o || null
  const streaming = src?.streaming || { love: st?.love?.points || 0, people: st?.people?.points || 0 }
  const debate = src?.debate || { love: 0, people: 0 }
  const penalties = src?.penalties || { love: 0, people: 0 }
  const invites = src?.invites || { love: 0, people: 0 }
  const gda = src?.gda || { love: 0, people: 0 }
  // Closer to You (pre-release mission): only in views sent after it started.
  const closer = src?.closer || { love: 0, people: 0 }
  const total = src?.total || { love: streaming.love + debate.love + invites.love + gda.love + closer.love, people: streaming.people + debate.people + invites.people + gda.people + closer.people }
  const leader = total.love === total.people ? (total.love ? 'tie' : null) : total.love > total.people ? 'love' : 'people'
  return { total, streaming, debate, penalties, invites, gda, closer, leader }
}

function sidesHtml(v, sc, locked) {
  const [L, P] = LIB_TEAMS
  const lead = locked ? null : sc.leader
  // Just the team score here; what it's made of is in "Score breakdown".
  const side = (t, cls) => `<div class="bt-side${cls}${lead === t.id ? ' is-lead' : ''}"><small>${cls ? `${esc(t.short)} ${esc(t.mark)}` : `${esc(t.mark)} ${esc(t.short)}`}</small><b data-bt-score="${t.id}">${locked ? '–' : fmt(sc.total[t.id])}</b><span class="bt-of">team points</span></div>`
  return `<div class="bt-sides">${side(L, '')}${side(P, ' bt-side--people')}</div>`
}

function howHtml(v) {
  const sc = teamScores(v)
  const tm = v.streaming?.teams || {}
  const [L, P] = LIB_TEAMS
  const c = v.closer || null
  const live = v.phase !== 'pre' || !!c
  const row = (label, k, sign = '') => `<tr><td>${label}</td><td data-bt-cell="${k}-love">${sign}${fmt(sc[k].love)}</td><td data-bt-cell="${k}-people">${sign}${fmt(sc[k].people)}</td></tr>`
  const streams = (t) => fmt((tm[t.id]?.lib || 0) + (tm[t.id]?.rapline || 0))
  return `<details class="bt-how"><summary>Score breakdown</summary>
    ${live ? `<table><thead><tr><th></th><th>${esc(L.mark)}</th><th>${esc(P.mark)}</th></tr></thead><tbody>
      ${row('Streaming points', 'streaming')}
      ${row('Debate points', 'debate')}
      ${row('Invite points', 'invites', '+')}
      ${row('CHOEAEDOL points', 'gda', '+')}
      ${c ? row(`${esc(c.title)} points`, 'closer', '+') : ''}
      <tr class="bt-sum"><td>Team score</td><td data-bt-cell="total-love">${fmt(sc.total.love)}</td><td data-bt-cell="total-people">${fmt(sc.total.people)}</td></tr></tbody></table>
    <p class="bt-note">Debate points already have SPLASH taken off${sc.penalties.love || sc.penalties.people ? ` (♡ −${sc.penalties.love}, 🙈 −${sc.penalties.people})` : ''}. Streams counted, not points: ${esc(L.mark)} ${streams(L)} · ${esc(P.mark)} ${streams(P)}.</p>` : ''}
    <div class="bt-points">
      <h4>How points work ♡</h4>
      <ul>
        <li>Love Is Blind: +3 per valid stream.</li>
        <li>Rap Line: +1 for completing all 3 songs once.</li>
        <li>Debate: +10 for a win, +5 for a tie, −1 for SPLASH.</li>
        <li>Invites: +1 per qualified invite.</li>
        <li>CHOEAEDOL: +1 for adding your username (once only).</li>
        ${c ? `<li>${esc(c.title)}: +${fmt(c.pointsEach)} per eligible Jung Kook stream, Dec 3 · 5:30 AM to 2:30 PM IST.</li>` : ''}
      </ul>
      <p>Every valid stream counts. No streaming limits!</p>
      <p>HT updates scores about every 5 minutes. These are HT-tracked streams, not official Spotify numbers.</p>
      ${v.streaming?.lastSyncAt ? `<p class="bt-note">Last count ${esc(at(v.streaming.lastSyncAt).ist)}.</p>` : ''}
    </div>
  </details>`
}

function boardHtml(v) {
  const sc = teamScores(v)
  if (v.phase === 'pre') {
    // During Closer to You the team scores already move (mission points).
    return `${closerCardHtml(v)}<div class="bt-lock"><p>🔒 Main battle begins</p><h2>Dec 3 · ${esc(at(v.config.releaseAt).ist.replace(/\s*IST$/, ''))}</h2>
      <big data-bt-cd="${esc(v.config.releaseAt)}">${fmtLeftShort(Date.parse(v.config.releaseAt) - serverNow()).toLowerCase()}</big>${sidesHtml(v, sc, !v.closer)}</div>${howHtml(v)}`
  }
  const share = sc.total.love + sc.total.people > 0 ? Math.round(sc.total.love / (sc.total.love + sc.total.people) * 100) : 50
  const lead = sc.leader === 'love' || sc.leader === 'people' ? teamOf(sc.leader) : null
  const t = v.me?.team ? teamOf(v.me.team) : null
  return `<section class="bt-score" aria-label="Streaming scoreboard">${sidesHtml(v, sc, false)}
      <div class="bt-bar" role="img" aria-label="${esc(LIB_TEAMS[0].short)} ${fmt(sc.total.love)}, ${esc(LIB_TEAMS[1].short)} ${fmt(sc.total.people)} team points"><span style="width:${share}%"></span></div>
      <p class="bt-call">${lead ? `${esc(lead.mark)} ${esc(lead.short)} ${lead.id === 'people' ? 'are' : 'is'} <em>pulling ahead</em>` : sc.leader === 'tie' ? 'Neck and <em>neck</em>' : 'No streams counted <em>yet</em>'}</p>
    </section>
    ${t ? `<p class="bt-you-k">You · ${esc(t.mark)} ${esc(t.short)}</p><div class="bt-you" data-bt="you">${youCells(v, null)}</div>` : ''}
    ${closerCardHtml(v)}${howHtml(v)}`
}

function youCells(v, all) {
  const m = v.streaming?.me || { points: 0, libCounted: 0, rapCounted: 0 }
  const streams = (m.libCounted || 0) + (m.rapCounted || 0)
  const inv = v.invites?.qualified || 0
  return `<div><b>${fmt(streams)}</b><small>streams</small></div><div><b>${fmt(m.points)}</b><small>streaming pts</small></div><div><b>${fmt(inv)}</b><small>qualified</small></div><div><b>${all?.me?.rank ? `#${all.me.rank}` : '–'}</b><small>rank</small></div>`
}

// ── Rankings ─────────────────────────────────────────────────────────

const rowHtml = (r, top = false) => {
  const t = teamOf(r.team)
  return `<li class="bt-row${top ? ' is-top' : ''}${r.mine ? ' is-me' : ''}"><span class="rk">${r.rank ?? '–'}</span><span class="nm"><i aria-label="${esc(t.short)}">${esc(t.mark)}</i>${r.mine ? 'You' : esc(r.codename)}</span><span class="n">${fmt(r.streams)}</span><span class="pt">${fmt(r.points)}</span></li>`
}

async function paintRanks(box, v) {
  if (v.phase === 'pre') { box.innerHTML = '<p class="bt-empty">Rankings start when the song is out.</p>'; return }
  if (!v.me?.team) { box.innerHTML = '<p class="bt-empty">Get your Event Pass to see the rankings.</p>'; return }
  const [L, P] = LIB_TEAMS
  const seg = `<div class="bt-seg" role="group" aria-label="Show">${[['all', 'All', 'All'], ['love', `${L.mark} Love`, L.short], ['people', `${P.mark} People`, P.short]].map(([k, l, a]) => `<button type="button" data-rank="${k}" aria-pressed="${rankTeam === k}" aria-label="${esc(a)}">${esc(l)}</button>`).join('')}</div>`
  if (!box.querySelector('.bt-seg')) box.innerHTML = `${seg}<p class="bt-empty">Loading…</p>`
  const r = await ranks(rankTeam)
  if (!box.isConnected) return
  if (!r?.success) { box.innerHTML = `${seg}<p class="bt-empty">${r?.error === 'slow_down' ? 'Easy, try again in a moment.' : 'Couldn’t load the rankings.'}</p>`; wireRanks(box, v); return }
  const items = r.items || []
  const meIn = items.some((x) => x.mine)
  box.innerHTML = `${seg}
    ${items.length ? `<div class="bt-head" aria-hidden="true"><span>#</span><span></span><span>Streams</span><span>Points</span></div>
      <ol class="bt-list">${items.map((x, i) => rowHtml(x, i < 3)).join('')}</ol>` : '<p class="bt-empty">No streams counted yet.</p>'}
    ${r.me && !meIn ? `<div class="bt-gap" aria-hidden="true">···</div><ol class="bt-list bt-mine">${rowHtml(r.me)}</ol>` : ''}`
  wireRanks(box, v)
}

function wireRanks(box, v) {
  for (const b of box.querySelectorAll('[data-rank]')) b.onclick = () => { rankTeam = b.dataset.rank; paintRanks(box, v) }
}

// ── Team (your side's hub: Overview · Members · Chat) ───────────────
// Overview and Members come from one getLibTeamHub call (your side only,
// cached a minute on the server and here); the chat is its own module.
// The other side shows codenames + opted-in usernames only (getLibTeam).

const HUB_TTL = 60_000
const SUBS = [['overview', 'Overview'], ['members', 'Members'], ['chat', 'Chat']]
const FILTERS_LIVE = [['all', 'All'], ['streamed', 'Streamed'], ['not', 'Not streamed'], ['nosource', 'No source'], ['nogda', 'No CHOEAEDOL']]
const FILTERS_PRE = [['all', 'All'], ['ready', 'Ready'], ['notready', 'Not ready'], ['nosource', 'No source'], ['nogda', 'No CHOEAEDOL']]
const FILTER_TEST = {
  all: () => true,
  streamed: (m) => m.state === 'streamed',
  not: (m) => m.state !== 'streamed',
  ready: (m) => m.state === 'ready',
  notready: (m) => m.state !== 'ready',
  nosource: (m) => !m.sourceSaved,
  nogda: (m) => !m.gda,
}
const LAST = { now: 'just now', hour: 'under 1h ago' }
const lastLabel = (b) => !b ? null : LAST[b] || `${b.slice(2)}${b[0]} ago`
const badge = (n) => n > 0 ? `<i class="th-badge" aria-label="${n > 9 ? 'more than 9' : n} unread">${n > 9 ? '9+' : n}</i>` : ''

function unreadOf(v) { return sub === 'chat' && tab === 'team' ? 0 : Number(v.teamChat?.unread) || 0 }

async function hubData(force = false) {
  if (!force && hub && Date.now() - hub.at < HUB_TTL) return hub.r
  const r = await libCall('getLibTeamHub', {})
  if (r?.success) hub = { at: Date.now(), r }
  return r?.success ? r : (hub?.r || r)
}

function statusText(m, pre) {
  const last = lastLabel(m.lastPlay)
  if (m.state === 'nosource') return 'Not ready · No streaming source'
  if (m.state === 'quiet') return 'Not ready · No recent streams'
  return `${m.state === 'streamed' ? 'Streamed' : 'Ready'}${last ? ` · Last stream ${last}` : ''}`
}
const STATE_CLS = { streamed: 'is-on', ready: 'is-ready', quiet: 'is-quiet', nosource: 'is-none' }

function overviewHtml(v, r) {
  const me = teamOf(r.team)
  const other = teamOf(r.team === 'love' ? 'people' : 'love')
  const pre = r.pre
  const T = r.totals
  const sc = teamScores(v)
  const mine = sc.total[r.team]
  const gap = mine - sc.total[other.id]
  const share = sc.total.love + sc.total.people > 0 ? Math.round(sc.total.love / (sc.total.love + sc.total.people) * 100) : 50
  const pct = (n) => T.members ? Math.round(n / T.members * 100) : 0
  const cl = r.closer && v.closer ? v.closer : null
  const card = (go, label, n, hint, meter = true) => `<li><button type="button" class="th-stat" data-go="${go}"><small>${label}</small><b>${fmt(n)}<span>/${fmt(T.members)}</span></b>${meter ? `<i class="th-meter"><span style="width:${pct(n)}%"></span></i>` : ''}<em>${hint}<span class="th-see" aria-hidden="true">›</span></em></button></li>`
  return `
  <section class="th-card th-card--${me.id}">
    <p class="th-eyebrow">Your side</p>
    <h2 class="th-name"><span>${esc(me.mark)}</span> ${esc(me.short)}</h2>
    ${pre && cl ? `<div class="th-score"><b>${fmt(mine)}</b><small>team points</small><span class="th-lead${gap < 0 ? ' is-behind' : ''}">${gap === 0 ? 'level' : gap > 0 ? `ahead by ${fmt(gap)}` : `behind by ${fmt(-gap)}`}</span></div>`
      : pre ? `<p class="th-pre">Scores open Dec 3 · ${esc(at(v.config.releaseAt).ist)}. Get everyone ready now ♡</p>`
      : `<div class="th-score"><b>${fmt(mine)}</b><small>team points</small><span class="th-lead${gap < 0 ? ' is-behind' : ''}">${gap === 0 ? 'level' : gap > 0 ? `ahead by ${fmt(gap)}` : `behind by ${fmt(-gap)}`}</span></div>
      <div class="lib-bar th-bar" role="img" aria-label="${esc(LIB_TEAMS[0].short)} ${fmt(sc.total.love)}, ${esc(LIB_TEAMS[1].short)} ${fmt(sc.total.people)} team points"><span style="width:${share}%"></span></div>`}
  </section>
  <ul class="th-stats">
    <li><button type="button" class="th-stat th-stat--big" data-go="all"><small>Members</small><b>${fmt(T.members)}</b><em>See everyone<span class="th-see" aria-hidden="true">›</span></em></button></li>
    ${pre
      ? card('notready', 'Ready to stream', T.ready, `${fmt(T.members - T.ready)} not ready`)
      : `<li><div class="th-stat th-stat--big"><small>Streams counted</small><b>${fmt(T.streams)}</b><em>${fmt(T.streamed)} teammates</em></div></li>`}
    ${pre ? '' : card('not', 'Streamed', T.streamed, `${fmt(T.members - T.streamed)} not yet`)}
    ${card('nosource', 'Source saved', T.sourceSaved, `${fmt(T.members - T.sourceSaved)} without`)}
    ${card('nogda', 'CHOEAEDOL added', T.gda, `${fmt(T.members - T.gda)} not added`)}
    <li><div class="th-stat"><small>Invites</small><b>${fmt(T.invited)}</b><em>${fmt(T.qualified)} qualified${pre ? '' : ` · +${fmt(sc.invites[r.team])} pts`}</em></div></li>
  </ul>
  ${cl ? closerStatsHtml(cl, r, sc) : ''}
  ${pre ? '<p class="th-from">Main battle streams count from release. Until then this shows who’s ready: a streaming source saved and a stream in the last 48 h.</p>'
    : `<p class="th-from"><span>Streaming <b>${fmt(sc.streaming[r.team])}</b></span>${cl ? `<span>${esc(cl.title)} <b>+${fmt(sc.closer[r.team])}</b></span>` : ''}<span>Debate <b>${fmt(sc.debate[r.team])}</b></span><span>Invites <b>+${fmt(sc.invites[r.team])}</b></span><span>CHOEAEDOL <b>+${fmt(sc.gda[r.team])}</b></span></p>`}`
}

/** Team Overview: the mission's own numbers for this side. */
function closerStatsHtml(cl, r, sc) {
  const active = cl.status === 'active' && serverNow() < Date.parse(cl.endsAt)
  const helped = r.members.filter((m) => (m.closerStreams || 0) > 0).length
  return `<section class="th-cl" aria-label="${esc(cl.title)} for your side">
    <div class="th-cl-top"><h3 class="th-cl-t">${esc(cl.title)}</h3><span class="th-cl-st">${active ? 'Active' : 'Completed'}</span></div>
    <ul class="th-cl-nums">
      <li><b>+${fmt(sc.closer[r.team])}</b><small>team mission points</small></li>
      <li><b>${fmt(r.totals.closerStreams || 0)}</b><small>streams</small></li>
      <li><b>${fmt(helped)}<span>/${fmt(r.totals.members)}</span></b><small>teammates</small></li>
    </ul>
  </section>`
}

function memberHtml(m, pre, open, closer = '') {
  const cls = STATE_CLS[m.state] || 'is-quiet'
  const initial = esc([...String(m.codename || 'A')][0]?.toUpperCase() || 'A')
  const ava = m.avatar ? `<img src="${esc(m.avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : initial
  const soc = [m.instagram ? `<a href="https://www.instagram.com/${encodeURIComponent(m.instagram)}/" target="_blank" rel="noopener noreferrer" aria-label="${esc(m.codename)} on Instagram"><small>IG</small>@${esc(m.instagram)}</a>` : '',
    m.x ? `<a href="https://x.com/${encodeURIComponent(m.x)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(m.codename)} on X"><small>X</small>@${esc(m.x)}</a>` : ''].join('')
  const key = esc(m.codename)
  return `<li class="th-mem ${cls}${m.mine ? ' is-me' : ''}${open ? ' is-open' : ''}" data-mem="${key}">
    <span class="th-ava" aria-hidden="true">${ava}</span>
    <div class="th-who"><b>${esc(m.codename)}${m.mine ? '<em>you</em>' : ''}</b>${soc ? `<span class="bt-soc th-soc">${soc}</span>` : ''}</div>
    <div class="th-num">${pre && !closer ? '' : `<b>${fmt(m.streams + (m.closerStreams || 0))}</b><small>${fmt(m.points)} ${m.points === 1 ? 'pt' : 'pts'}</small>`}</div>
    <button type="button" class="th-tog" aria-expanded="${open}" aria-label="${open ? 'Hide' : 'Show'} details for ${key}"><span aria-hidden="true">›</span></button>
    <p class="th-st"><i class="th-dot" aria-hidden="true"></i><span>${esc(statusText(m, pre))}</span>${m.gda ? '<span class="th-tag" title="CHOEAEDOL username added">CHOEAEDOL ✓</span>' : ''}${m.invited ? `<span class="th-tag" title="Invites sent">✉ ${fmt(m.invited)}</span>` : ''}</p>
    ${open ? `<dl class="th-detail">
      ${closer ? `<div class="th-detail-wide"><dt>${esc(closer)}</dt><dd>${fmt(m.closerStreams)} ${m.closerStreams === 1 ? 'stream' : 'streams'} · +${fmt(m.closerPoints)} ${m.closerPoints === 1 ? 'pt' : 'pts'}</dd></div>` : ''}
      <div><dt>Love Is Blind streams</dt><dd>${pre ? '–' : fmt(m.libStreams)}</dd></div><div><dt>Rap Line streams</dt><dd>${pre ? '–' : fmt(m.rapStreams)}</dd></div>
      <div><dt>Streaming points</dt><dd>${fmt(m.streamPoints)}</dd></div><div><dt>Invite points</dt><dd>+${fmt(m.invitePoints)}</dd></div>
      <div><dt>CHOEAEDOL</dt><dd>${m.gda ? `Added · +${fmt(m.gdaPoints)}` : 'Not added yet'}</dd></div><div><dt>Invites</dt><dd>${fmt(m.invited)} sent · ${fmt(m.qualified)} qualified</dd></div>
      <div><dt>Status</dt><dd>${!m.sourceSaved ? 'Not ready · No streaming source' : m.recording ? 'Ready' : 'Not ready · No recent streams'}</dd></div><div><dt>Last stream</dt><dd>${esc(lastLabel(m.lastPlay) || 'No recent streams')}</dd></div>
    </dl>` : ''}
  </li>`
}

function memberList(r) {
  const q = hubQ.toLowerCase().replace(/^@/, '')
  const test = FILTER_TEST[hubFilter] || FILTER_TEST.all
  return r.members.filter((m) => test(m) && (!q || [m.codename, m.instagram, m.x].some((s) => s && String(s).toLowerCase().includes(q))))
}

/** The mission's name for member rows once it has started (else ''). */
const closerTitle = (r) => (r.closer && libView()?.closer?.title) || ''

function paintMemberList(pane, r) {
  const list = memberList(r)
  pane.querySelector('[data-th="mems"]').innerHTML = list.length
    ? list.map((m) => memberHtml(m, r.pre, hubOpen.has(m.codename), closerTitle(r))).join('')
    : `<li class="bt-empty">${hubQ ? 'Nobody by that name on your side.' : hubFilter === 'all' ? 'No members yet.' : 'Nobody here. Nice ♡'}</li>`
  pane.querySelector('[data-th="count"]').textContent = `Showing ${fmt(list.length)} of ${fmt(r.totals.members)}.${r.pre && !closerTitle(r) ? '' : ' Points are what each teammate added to the team score.'}`
}

function membersHtml(r) {
  const filters = r.pre ? FILTERS_PRE : FILTERS_LIVE
  if (!filters.some(([k]) => k === hubFilter)) hubFilter = 'all'
  const counts = Object.fromEntries(filters.map(([k]) => [k, r.members.filter(FILTER_TEST[k]).length]))
  const has = r.socials?.identity ? {} : r.socials?.has || {}
  const which = has.instagram && has.x ? 'Instagram and X' : has.instagram ? 'Instagram' : has.x ? 'X' : ''
  const other = teamOf(r.team === 'love' ? 'people' : 'love')
  return `<div class="th-chips" role="group" aria-label="Show">${filters.map(([k, l]) => `<button type="button" data-filter="${k}" aria-pressed="${k === hubFilter}">${l} <span>${fmt(counts[k])}</span></button>`).join('')}</div>
    <input class="bt-search th-search" type="search" enterkeyhint="search" placeholder="Search codename or username" aria-label="Search codename or username" value="${esc(hubQ)}">
    <ul class="th-mems" data-th="mems"></ul>
    <p class="th-legend">${r.pre ? '' : '<span class="is-on"><i class="th-dot"></i>Streamed</span>'}<span class="is-ready"><i class="th-dot"></i>Ready</span><span class="is-quiet"><i class="th-dot"></i>No recent streams</span><span class="is-none"><i class="th-dot"></i>No streaming source</span></p>
    <p class="th-more" data-th="count"></p>
    ${which ? `<div class="bt-optin"><span>Show my ${which} on the team lists</span><button type="button" class="bt-sw${r.socials.on ? ' on' : ''}" role="switch" aria-checked="${!!r.socials.on}" aria-label="Show my ${which} on the team lists" data-bt="socials"></button></div>` : ''}
    <button type="button" class="th-other" data-th="other">See who’s on ${esc(other.mark)} ${esc(other.short)} ›</button>`
}

function wireMembers(pane, r) {
  paintMemberList(pane, r)
  for (const b of pane.querySelectorAll('[data-filter]')) b.onclick = () => {
    hubFilter = b.dataset.filter
    for (const x of pane.querySelectorAll('[data-filter]')) x.setAttribute('aria-pressed', String(x === b))
    paintMemberList(pane, r)
  }
  const input = pane.querySelector('.th-search')
  input.oninput = () => { clearTimeout(searchT); searchT = setTimeout(() => { hubQ = input.value.trim(); paintMemberList(pane, r) }, 200) }
  pane.querySelector('[data-th="mems"]').onclick = (e) => {
    if (e.target.closest('a')) return
    const li = e.target.closest('[data-mem]')
    if (!li) return
    const k = li.dataset.mem
    hubOpen.has(k) ? hubOpen.delete(k) : hubOpen.add(k)
    paintMemberList(pane, r)
    pane.querySelector(`[data-mem="${CSS.escape(k)}"] .th-tog`)?.focus()
  }
  const sw = pane.querySelector('[data-bt="socials"]')
  if (sw) sw.onclick = async () => {
    const on = sw.getAttribute('aria-checked') !== 'true'
    sw.disabled = true
    const res = await libCall('libSetSocials', { on })
    sw.disabled = false
    if (!res?.success) { toast('Couldn’t save. Try again.'); return }
    sw.classList.toggle('on', res.on); sw.setAttribute('aria-checked', String(res.on))
    toast(res.on ? 'Your username now shows on the team lists' : 'Your username is hidden again')
    const nr = await hubData(true)
    if (pane.isConnected && nr?.success) paintMemberList(pane, nr)
  }
  pane.querySelector('[data-th="other"]').onclick = () => {
    rosterTeam = r.team === 'love' ? 'people' : 'love'
    rosterQ = ''
    otherSide = true
    const v = libView()
    if (v) paintTeam(root.querySelector('[data-bt="body"]'), v)
  }
}

function paintBadges(v) {
  const n = unreadOf(v)
  const t = root?.querySelector('[data-tab="team"]')
  if (t) t.innerHTML = `Team${badge(n)}`
  const c = root?.querySelector('[data-sub="chat"]')
  if (c) c.innerHTML = `Chat${badge(n)}`
}

function closeChat() { chat?.destroy(); chat = null; setLibTeamReading(false) }

async function paintTeam(box, v, { refresh = false } = {}) {
  if (!v.me?.team) { closeChat(); box.innerHTML = '<p class="bt-empty">Get your Event Pass to see your team.</p>'; return }
  if (otherSide) {
    closeChat()
    if (!refresh) {
      box.innerHTML = '<button type="button" class="th-back" data-th="back">‹ Back to your side</button><div data-th="roster"></div>'
      box.querySelector('[data-th="back"]').onclick = () => { otherSide = false; sub = 'members'; paintTeam(box, v) }
      paintRoster(box.querySelector('[data-th="roster"]'), v)
    }
    return
  }
  if (refresh) {
    paintBadges(v)
    if (sub === 'chat') return
    const stale = !hub || Date.now() - hub.at >= HUB_TTL
    if (sub === 'overview') { const r = await hubData(); const pane = box.querySelector('[data-th="pane"]'); if (pane?.isConnected && r?.success) { pane.innerHTML = overviewHtml(v, r); wireOverview(box, v) } }
    else if (stale) { const r = await hubData(); const pane = box.querySelector('[data-th="pane"]'); if (pane?.isConnected && r?.success && pane.querySelector('[data-th="mems"]')) paintMemberList(pane, r) }
    return
  }
  const me = teamOf(v.me.team)
  closeChat()
  box.innerHTML = `<nav class="th-sub th-sub--${esc(me.id)}" role="tablist" aria-label="Your team">${SUBS.map(([k, l]) => `<button type="button" role="tab" data-sub="${k}" aria-selected="${k === sub}">${l}</button>`).join('')}</nav><div data-th="pane"></div>`
  paintBadges(v)
  for (const b of box.querySelectorAll('[data-sub]')) b.onclick = () => { if (sub === b.dataset.sub) return; sub = b.dataset.sub; paintTeam(box, libView() || v) }
  const pane = box.querySelector('[data-th="pane"]')
  if (sub === 'chat') {
    if (v.teamChat) v.teamChat.unread = 0
    paintBadges(v)
    setLibTeamReading(true)
    const focusId = focusMsg; focusMsg = null
    chat = mountTeamChat(pane, v, { focusId, members: async () => (await hubData())?.members || [], onRead: () => { const nv = libView(); if (nv?.teamChat) nv.teamChat.unread = 0; paintBadges(nv || v) } })
    return
  }
  pane.innerHTML = '<p class="bt-empty">Loading…</p>'
  const r = await hubData()
  if (!pane.isConnected) return
  if (!r?.success) { pane.innerHTML = `<p class="bt-empty">${r?.error === 'slow_down' ? 'Easy, try again in a moment.' : 'Couldn’t load your team.'}</p>`; return }
  if (sub === 'overview') { pane.innerHTML = overviewHtml(v, r); wireOverview(box, v) }
  else { pane.innerHTML = membersHtml(r); wireMembers(pane, r) }
}

function wireOverview(box, v) {
  for (const b of box.querySelectorAll('[data-go]')) b.onclick = () => {
    hubFilter = b.dataset.go
    hubQ = ''
    sub = 'members'
    paintTeam(box, libView() || v)
    box.scrollIntoView?.({ block: 'start' })
  }
}

// The other side: codenames + opted-in usernames only (the existing list).
async function paintRoster(box, v, { keepInput = false } = {}) {
  const r = await libCall('getLibTeam', { team: rosterTeam, q: rosterQ || undefined })
  if (!box.isConnected) return
  if (!r?.success) { box.innerHTML = `<p class="bt-empty">${r?.error === 'slow_down' ? 'Easy, try again in a moment.' : 'Couldn’t load the team.'}</p>`; return }
  const list = (r.items || []).map((m) => {
    const links = [m.instagram ? `<a href="https://www.instagram.com/${encodeURIComponent(m.instagram)}/" target="_blank" rel="noopener noreferrer" aria-label="${esc(m.codename)} on Instagram"><small>IG</small>@${esc(m.instagram)}</a>` : '',
      m.x ? `<a href="https://x.com/${encodeURIComponent(m.x)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(m.codename)} on X"><small>X</small>@${esc(m.x)}</a>` : ''].join('')
    return `<li class="bt-mem"><b>${esc(m.codename)}${m.mine ? '<em>you</em>' : ''}</b>${links ? `<span class="bt-soc">${links}</span>` : ''}</li>`
  }).join('')
  if (!(keepInput && box.querySelector('.bt-search'))) {
    const [L, P] = LIB_TEAMS
    box.innerHTML = `<div class="bt-tt" role="group" aria-label="Team">${[L, P].map((t) => `<button type="button" data-roster="${t.id}" aria-pressed="${rosterTeam === t.id}">${esc(t.mark)} ${esc(t.short)}</button>`).join('')}</div>
      <input class="bt-search" type="search" enterkeyhint="search" placeholder="Search codename or username" aria-label="Search codename or username" value="${esc(rosterQ)}">
      <ul class="bt-mems" data-bt="mems"></ul><p class="bt-more" data-bt="more"></p>`
    for (const b of box.querySelectorAll('[data-roster]')) b.onclick = () => { rosterTeam = b.dataset.roster; paintRoster(box, v) }
    const input = box.querySelector('.bt-search')
    input.oninput = () => { clearTimeout(searchT); searchT = setTimeout(() => { rosterQ = input.value.trim(); paintRoster(box, v, { keepInput: true }) }, 300) }
  }
  box.querySelector('[data-bt="mems"]').innerHTML = list || `<li class="bt-empty">${rosterQ ? 'Nobody by that name on this side.' : 'No members yet.'}</li>`
  box.querySelector('[data-bt="more"]').textContent = r.more ? `Showing ${r.items.length} of ${fmt(r.total)}. Search to find someone.` : ''
}

// ── Screen ───────────────────────────────────────────────────────────

function paint(v, { body = true } = {}) {
  if (!root?.isConnected) return
  if (!v?.enabled) { goLibVenue(); return }
  const live = root.querySelector('[data-bt="live"]')
  live.className = `bt-live${v.phase === 'tracking' ? '' : ' is-off'}`
  live.innerHTML = v.phase === 'pre' ? 'Soon' : v.phase === 'tracking' ? '<i></i>Live' : v.result ? 'Final' : 'Counting'
  for (const b of root.querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === tab))
  const box = root.querySelector('[data-bt="body"]')
  if (tab !== 'team') { closeChat(); paintBadges(v) }
  if (tab === 'board') {
    const open = box.querySelector('details.bt-how')?.open
    box.innerHTML = boardHtml(v)
    if (open) box.querySelector('details.bt-how').open = true
    wireCloserCard(box, v)
    if (v.phase !== 'pre' && v.me?.team) ranks('all').then((a) => { const y = root?.querySelector('[data-bt="you"]'); if (y) y.innerHTML = youCells(v, a) })
  } else if (tab === 'ranks') paintRanks(box, v)
  // A data refresh leaves the chat, search box and open rows alone.
  else paintTeam(box, v, { refresh: !body })
}

/** Open the screen on a given tab (the Team GC announcement's button). */
export function openLibBattleAt(t = 'board', s = 'overview', { focus = null } = {}) {
  focusMsg = focus ? Number(focus) : null
  tab = TABS.some(([k]) => k === t) ? t : 'board'
  sub = SUBS.some(([k]) => k === s) ? s : 'overview'
  otherSide = false
  // Already on this screen (e.g. from the bell): show it now.
  if (root?.isConnected) { const v = libView(); if (v) paint(v) }
}

export function renderLibBattle(scene) {
  if (root?.isConnected && scene.contains(root)) return
  teardownLibBattle()
  scene.innerHTML = ''
  document.body.classList.add('lib-on')
  root = el('div', 'lib-screen bt-screen')
  root.innerHTML = `
    <header class="bt-top"><button type="button" class="lib-back" data-bt="back" aria-label="Back to the party venue">‹</button><h1>Streaming Battle</h1><span class="bt-live" data-bt="live"></span></header>
    <nav class="bt-tabs" role="tablist" aria-label="Streaming Battle">${TABS.map(([k, l]) => `<button type="button" role="tab" data-tab="${k}">${l}</button>`).join('')}</nav>
    <div data-bt="body"><p class="bt-empty">Loading…</p></div>`
  scene.appendChild(root)
  root.querySelector('[data-bt="back"]').onclick = () => goLibVenue()
  for (const b of root.querySelectorAll('[data-tab]')) b.onclick = () => { if (tab === b.dataset.tab && tab !== 'team') return; if (b.dataset.tab === 'team') otherSide = false; tab = b.dataset.tab; const v = libView(); if (v) paint(v) }
  const v = libView()
  if (v) paint(v)
  loadLib().then((nv) => paint(nv, { body: !v }))
  unsub = onLibChange((nv) => { ranksCache = new Map(); paint(nv, { body: false }) })
  let n = 0
  ticker = setInterval(() => {
    const c = root?.querySelector('[data-bt-cd]')
    if (c) c.textContent = fmtLeftShort(Date.parse(c.dataset.btCd) - serverNow()).toLowerCase()
    tickCloserCard(root)
    // The count lands every ~5 minutes: look for a fresh event view each minute.
    if (++n % 60 === 0 && !document.hidden) loadLib()
  }, 1000)
}

export function teardownLibBattle() {
  clearInterval(ticker); ticker = null
  clearTimeout(searchT)
  closeChat()
  hub = null
  unsub?.(); unsub = null
  if (root) document.body.classList.remove('lib-on')
  root = null
}
