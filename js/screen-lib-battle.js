// IS LOVE BLIND? — the Streaming Battle as its own screen (venue → Streaming
// Battle; ?screen=libbattle). Three tabs: Scoreboard (two sides, two big
// team scores, one bar, your streams / points / invites / rank, and a
// folded score breakdown + rules, then
// "How scoring works"), Rankings and Team.
//
// Everything is read from what the event already counts: team totals in the
// event view (getLibEvent.streaming) and the per-agent tally (getLibRanks /
// getLibTeam). Nothing here counts or awards points. "Streams" are
// HopeTrackers-tracked streams, not official Spotify chart numbers.
import { el, esc, toast } from './state.js'
import { goLibVenue } from './router.js'
import { loadLib, libView, libCall, onLibChange, serverNow, at, team as teamOf } from './love-is-blind-data.js'
import { fmtLeftShort } from './countdown.js'
import { LIB_TEAMS } from '../supabase/functions/op-reconnect/lib/love-is-blind-rules.js'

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
  const total = src?.total || { love: streaming.love + debate.love + invites.love + gda.love, people: streaming.people + debate.people + invites.people + gda.people }
  const leader = total.love === total.people ? (total.love ? 'tie' : null) : total.love > total.people ? 'love' : 'people'
  return { total, streaming, debate, penalties, invites, gda, leader }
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
  const live = v.phase !== 'pre'
  const row = (label, k, sign = '') => `<tr><td>${label}</td><td data-bt-cell="${k}-love">${sign}${fmt(sc[k].love)}</td><td data-bt-cell="${k}-people">${sign}${fmt(sc[k].people)}</td></tr>`
  const streams = (t) => fmt((tm[t.id]?.lib || 0) + (tm[t.id]?.rapline || 0))
  return `<details class="bt-how"><summary>Score breakdown</summary>
    ${live ? `<table><thead><tr><th></th><th>${esc(L.mark)}</th><th>${esc(P.mark)}</th></tr></thead><tbody>
      ${row('Streaming points', 'streaming')}
      ${row('Debate points', 'debate')}
      ${row('Invite points', 'invites', '+')}
      ${row('CHOEAEDOL points', 'gda', '+')}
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
    return `<div class="bt-lock"><p>🔒 Opens when the song is out</p><h2>Dec 3 · ${esc(at(v.config.releaseAt).ist.replace(/\s*IST$/, ''))}</h2>
      <big data-bt-cd="${esc(v.config.releaseAt)}">${fmtLeftShort(Date.parse(v.config.releaseAt) - serverNow()).toLowerCase()}</big>${sidesHtml(v, sc, true)}</div>${howHtml(v)}`
  }
  const share = sc.total.love + sc.total.people > 0 ? Math.round(sc.total.love / (sc.total.love + sc.total.people) * 100) : 50
  const lead = sc.leader === 'love' || sc.leader === 'people' ? teamOf(sc.leader) : null
  const t = v.me?.team ? teamOf(v.me.team) : null
  return `<section class="bt-score" aria-label="Streaming scoreboard">${sidesHtml(v, sc, false)}
      <div class="bt-bar" role="img" aria-label="${esc(LIB_TEAMS[0].short)} ${fmt(sc.total.love)}, ${esc(LIB_TEAMS[1].short)} ${fmt(sc.total.people)} team points"><span style="width:${share}%"></span></div>
      <p class="bt-call">${lead ? `${esc(lead.mark)} ${esc(lead.short)} ${lead.id === 'people' ? 'are' : 'is'} <em>pulling ahead</em>` : sc.leader === 'tie' ? 'Neck and <em>neck</em>' : 'No streams counted <em>yet</em>'}</p>
    </section>
    ${t ? `<p class="bt-you-k">You · ${esc(t.mark)} ${esc(t.short)}</p><div class="bt-you" data-bt="you">${youCells(v, null)}</div>` : ''}
    ${howHtml(v)}`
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

// ── Team ─────────────────────────────────────────────────────────────

async function paintRoster(box, v, { keepInput = false } = {}) {
  if (!v.me?.team) { box.innerHTML = '<p class="bt-empty">Get your Event Pass to see who’s on each side.</p>'; return }
  rosterTeam = rosterTeam || v.me.team
  const r = await libCall('getLibTeam', { team: rosterTeam, q: rosterQ || undefined })
  if (!box.isConnected) return
  if (!r?.success) { box.innerHTML = `<p class="bt-empty">${r?.error === 'slow_down' ? 'Easy, try again in a moment.' : 'Couldn’t load the team.'}</p>`; return }
  const has = r.socials?.has || {}
  const which = has.instagram && has.x ? 'Instagram and X' : has.instagram ? 'Instagram' : has.x ? 'X' : ''
  const list = (r.items || []).map((m) => {
    const links = [m.instagram ? `<a href="https://www.instagram.com/${encodeURIComponent(m.instagram)}/" target="_blank" rel="noopener noreferrer" aria-label="${esc(m.codename)} on Instagram"><small>IG</small>@${esc(m.instagram)}</a>` : '',
      m.x ? `<a href="https://x.com/${encodeURIComponent(m.x)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(m.codename)} on X"><small>X</small>@${esc(m.x)}</a>` : ''].join('')
    return `<li class="bt-mem"><b>${esc(m.codename)}${m.mine ? '<em>you</em>' : ''}</b>${links ? `<span class="bt-soc">${links}</span>` : ''}</li>`
  }).join('')
  if (!(keepInput && box.querySelector('.bt-search'))) {
    const [L, P] = LIB_TEAMS
    box.innerHTML = `<div class="bt-tt" role="group" aria-label="Team">${[L, P].map((t) => `<button type="button" data-roster="${t.id}" aria-pressed="${rosterTeam === t.id}">${esc(t.mark)} ${esc(t.short)}</button>`).join('')}</div>
      <input class="bt-search" type="search" enterkeyhint="search" placeholder="Search codename or username" aria-label="Search codename or username" value="${esc(rosterQ)}">
      <ul class="bt-mems" data-bt="mems"></ul><p class="bt-more" data-bt="more"></p>
      ${which ? `<div class="bt-optin"><span>Show my ${which} here</span><button type="button" class="bt-sw${r.socials.on ? ' on' : ''}" role="switch" aria-checked="${!!r.socials.on}" aria-label="Show my ${which} on the team list" data-bt="socials"></button></div>` : ''}`
    for (const b of box.querySelectorAll('[data-roster]')) b.onclick = () => { rosterTeam = b.dataset.roster; paintRoster(box, v) }
    const input = box.querySelector('.bt-search')
    input.oninput = () => { clearTimeout(searchT); searchT = setTimeout(() => { rosterQ = input.value.trim(); paintRoster(box, v, { keepInput: true }) }, 300) }
    const sw = box.querySelector('[data-bt="socials"]')
    if (sw) sw.onclick = async () => {
      const on = sw.getAttribute('aria-checked') !== 'true'
      sw.disabled = true
      const res = await libCall('libSetSocials', { on })
      sw.disabled = false
      if (!res?.success) { toast('Couldn’t save. Try again.'); return }
      sw.classList.toggle('on', res.on); sw.setAttribute('aria-checked', String(res.on))
      toast(res.on ? 'Your username now shows on the team list' : 'Your username is hidden again')
      paintRoster(box, v, { keepInput: true })
    }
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
  if (tab === 'board') {
    const open = box.querySelector('details.bt-how')?.open
    box.innerHTML = boardHtml(v)
    if (open) box.querySelector('details.bt-how').open = true
    if (v.phase !== 'pre' && v.me?.team) ranks('all').then((a) => { const y = root?.querySelector('[data-bt="you"]'); if (y) y.innerHTML = youCells(v, a) })
  } else if (tab === 'ranks') paintRanks(box, v)
  // A data refresh leaves the team list (and its search box) alone.
  else if (body) paintRoster(box, v)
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
  for (const b of root.querySelectorAll('[data-tab]')) b.onclick = () => { tab = b.dataset.tab; const v = libView(); if (v) paint(v) }
  const v = libView()
  if (v) paint(v)
  loadLib().then((nv) => paint(nv))
  unsub = onLibChange((nv) => { ranksCache = new Map(); paint(nv, { body: false }) })
  let n = 0
  ticker = setInterval(() => {
    const c = root?.querySelector('[data-bt-cd]')
    if (c) c.textContent = fmtLeftShort(Date.parse(c.dataset.btCd) - serverNow()).toLowerCase()
    // The count lands every ~5 minutes: look for a fresh event view each minute.
    if (++n % 60 === 0) loadLib()
  }, 1000)
}

export function teardownLibBattle() {
  clearInterval(ticker); ticker = null
  clearTimeout(searchT)
  unsub?.(); unsub = null
  if (root) document.body.classList.remove('lib-on')
  root = null
}
