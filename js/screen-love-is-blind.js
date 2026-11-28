// LOVE IS BLIND? — the event screen (game.html?screen=loveisblind).
//
// One screen with five segments: Pass (overview), Battle, Debate, GDA and
// Invite. The pass is the hub; detail lives in the other segments, so
// nothing is repeated across them. Phase 1 = pre-event: the live battle
// and the debate room show their schedule and rules until they open.
import { el, esc, toast } from './state.js'
import { goLibVenue, goLibDebate } from './router.js'
import {
  loadLib, libView, onLibChange, libCall, patchLib, serverNow, liveCountdown, liveRounds,
  timeLine, dayLabel, at, pad, team as teamOf, wordPickOpenNow,
} from './love-is-blind-data.js'
import { openLibChooser } from './love-is-blind-chooser.js'
import { openLibShare } from './love-is-blind-share.js'
import { mountDebateRoom, wordChips } from './love-is-blind-debate.js'
import { checkForLibReveal, openLibReveal, resultHeadline } from './love-is-blind-reveal.js'
import { libInviteUrl } from './lib-invite.js'
import { mountGdaExchange } from './gda-exchange.js'
import { qrSvg } from './lib-qr.js'
import { passPhoto, openPhotoPicker } from './love-is-blind-photo.js'
import { LIB_TEAMS, splitDuration, invitePoints, WORD_MAX, LIB_INVITE } from '../supabase/functions/op-reconnect/lib/love-is-blind-rules.js'

const TABS = [
  { id: 'pass', label: 'Pass' },
  { id: 'battle', label: 'Battle' },
  { id: 'debate', label: 'Debate' },
  { id: 'gda', label: 'GDA' },
  { id: 'invite', label: 'Invite' },
]

const fmt = (n) => Number(n || 0).toLocaleString('en-US')

let tab = (() => { try { return new URLSearchParams(location.search).get('tab') || 'pass' } catch { return 'pass' } })()
if (!TABS.some((t) => t.id === tab)) tab = 'pass'
let root = null
let ticker = null
let lastKey = ''
let unsub = null
// The debate room keeps its own DOM (feed, scroll, half-typed message)
// across repaints of the screen around it.
let roomHost = null
let roomCtl = null
let roomKey = ''
// The GDA tab's Friend Exchange keeps its own DOM (search, typed name) too.
let gdaHost = null
let gdaCtl = null
function closeGda() { gdaCtl?.destroy(); gdaCtl = null; gdaHost = null }
function closeRoom() { roomCtl?.destroy(); roomCtl = null; roomHost = null; document.body.classList.remove('lib-room') }

// ── Small parts ──────────────────────────────────────────────────────

function chip(text, tone = '') { return `<span class="lib-chip${tone ? ` lib-chip--${tone}` : ''}">${text}</span>` }

function statusChip(v) {
  if (v.result) return chip('Results are in', 'gold')
  const c = liveCountdown(v)
  const r = liveRounds(v)
  if (r.live) return v.debate?.room ? chip('<i class="lib-dot"></i>Debate live', 'live') : chip('Debate coming soon', 'soft')
  if (c.kind === 'release') return chip('Pre-event', 'soft')
  if (c.kind === 'tracking') return chip('<i class="lib-dot"></i>Tracking live', 'live')
  return chip(c.final ? 'Results in' : 'Finalizing', 'gold')
}

function clockHtml(leftMs, { big = false } = {}) {
  const d = splitDuration(leftMs)
  const parts = d.d ? [[d.d, 'days'], [d.h, 'hrs'], [d.m, 'min'], [d.s, 'sec']] : [[d.h, 'hrs'], [d.m, 'min'], [d.s, 'sec']]
  return `<span class="lib-clockrow${big ? ' is-big' : ''}">${parts.map(([n, u]) => `<span class="lib-cell"><b>${pad(n)}</b><small>${u}</small></span>`).join('<i aria-hidden="true">:</i>')}</span>`
}

/** The dedicated countdown: release → first-day tracking → complete. */
function countdownCard(v) {
  const c = liveCountdown(v)
  if (c.kind === 'complete') {
    return `<section class="lib-cd is-done" aria-label="Tracking status">
      <p class="lib-cd-k">First-day tracking complete</p>
      <p class="lib-cd-title">${v.result ? esc(resultHeadline(v.result)) : 'Counting the last streams…'}</p>
      <p class="lib-cd-done">${v.result ? 'The final scores are in the Battle tab.' : 'Some apps report late, so the winner is announced once everything is in.'}</p>
    </section>`
  }
  const release = c.kind === 'release'
  return `<section class="lib-cd lib-cd--${c.kind}" aria-label="${esc(c.title)}">
    <p class="lib-cd-k">${release ? 'Release countdown' : 'First-day Spotify tracking'}</p>
    <p class="lib-cd-title">${release ? 'Love Is Blind drops in' : 'Window closes in'}</p>
    <div class="lib-cd-clock" data-lib-cd="${esc(c.target)}" role="timer" aria-live="off">${clockHtml(Date.parse(c.target) - serverNow(), { big: true })}</div>
    <p class="lib-cd-sub">${release ? `CODE KUNST feat. Jung Kook · ${esc(timeLine(v.config.releaseAt))}` : `Ends ${esc(timeLine(v.config.trackingEndsAt))}`}</p>
  </section>`
}

function scheduleItems(v) {
  const now = serverNow()
  const rows = [
    { at: v.config.releaseAt, t: 'Love Is Blind drops', s: 'Streaming battle starts' },
    ...v.config.rounds.map((r) => ({ at: r.opensAt, t: `Debate · Round ${r.n}`, s: `${r.minutes} minutes of chaos`, end: r.closesAt })),
    { at: v.config.trackingEndsAt, t: 'Tracking ends', s: `${dayLabel(v.config.trackingEndsAt)} · then the results` },
  ]
  return rows.map((r) => ({ ...r, state: Date.parse(r.end || r.at) <= now ? 'past' : Date.parse(r.at) <= now ? 'now' : 'next' }))
}

function timeline(v) {
  const rows = scheduleItems(v)
  const firstNext = rows.findIndex((r) => r.state !== 'past')
  return `<ol class="lib-tl">${rows.map((r, i) => `
    <li class="lib-tl-i is-${r.state}${i === firstNext ? ' is-focus' : ''}">
      <span class="lib-tl-t">${esc(at(r.at).ist)}</span>
      <span class="lib-tl-b"><b>${esc(r.t)}</b><small>${esc(r.s)}${at(r.at).local ? ` · ${esc(at(r.at).local)} your time` : ''}</small></span>
    </li>`).join('')}</ol>`
}

/** Watch: a clip the HT team picked. Labelled honestly: "Official teaser"
 *  only when the admin marked it so; otherwise "Jungkook clip". YouTube
 *  plays inline after a tap (never autoplays); other links open outside. */
function clipCard(v) {
  const c = v.config.clip
  if (!c) return ''
  const poster = c.poster || (c.youtubeId ? `https://i.ytimg.com/vi/${c.youtubeId}/hqdefault.jpg` : '')
  return `<section class="lib-clip" aria-label="Watch">
    <div class="lib-row-sb"><p class="lib-eyebrow">Watch</p><span class="lib-clip-tag${c.kind === 'official' ? ' is-official' : ''}">${c.kind === 'official' ? 'Official teaser' : 'Jungkook clip'}</span></div>
    <div class="lib-clip-frame" data-clip>
      ${poster ? `<img src="${esc(poster)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
      <button type="button" class="lib-clip-play" data-lib="clip" aria-label="Play: ${esc(c.title)}"><i aria-hidden="true">▶</i></button>
    </div>
    <div class="lib-clip-cap"><b>${esc(c.title)}</b>${c.youtubeId ? '' : '<span class="lib-clip-tag">opens outside HT ↗</span>'}</div>
  </section>`
}

// ── Pass ─────────────────────────────────────────────────────────────

function sidePreview() {
  return `<div class="lib-sides lib-sides--preview" aria-hidden="true">${LIB_TEAMS.map((t) => `<span class="lib-side lib-side--${t.id}"><span class="lib-side-ico">${t.mark}</span><span class="lib-side-name">${esc(t.short)}</span></span>`).join('')}</div>`
}

function chooseCard(v) {
  if (!v.pickOpen) {
    return `<section class="lib-card lib-empty"><b>Sides are locked</b><p>Team choice closed with Round 3. The GDA Friend Exchange is still open.</p></section>`
  }
  return `<section class="lib-card lib-choose">
    <p class="lib-eyebrow">Your side</p>
    <h2 class="lib-h2">Which side are <em>you</em> on?</h2>
    <p class="lib-p">Seven seconds. One tap. No take-backs.</p>
    ${sidePreview()}
    <button type="button" class="lib-btn lib-btn--primary lib-btn--wide" data-lib="choose">Start the 7 seconds</button>
    <p class="lib-fine">Open until Round 3 ends · ${esc(timeLine(v.config.rounds[2].closesAt))}</p>
  </section>`
}

function passCard(v) {
  const t = teamOf(v.me.team)
  const photo = passPhoto(v)
  const inv = v.invites || { points: 0 }
  const plays = v.streaming?.me
  const link = libInviteUrl(v.me.inviteCode)
  return `<article class="lib-pass lib-pass--${t.id}" aria-label="Your event pass">
    <div class="lib-pass-main">
      <p class="lib-pass-kicker"><span>HopeTrackers · Agent pass</span><span>Admit one</span></p>
      <h2 class="lib-pass-title">Is Love <em>Blind?</em></h2>
      <p class="lib-pass-sub">Inspired by the RUN BTS debate episode · ${esc(dayLabel(v.config.releaseAt))}</p>
      <div class="lib-pass-who">
        <button type="button" class="lib-pass-photo" data-lib="photo" aria-label="${photo ? 'Change your Jungkook photo' : 'Add your favourite Jungkook photo'}">
          ${photo ? `<img src="${esc(photo.src)}" alt="" crossorigin="anonymous"><span class="lib-pass-photo-edit" aria-hidden="true">✎</span>` : '<span class="lib-pass-photo-add">+ your<br>JK photo</span>'}
        </button>
        <div><b>${esc(v.me.codename)}</b><small>${esc(v.me.agentNo)}</small></div>
      </div>
      <div class="lib-pass-side"><span class="lib-pass-mark" aria-hidden="true">${t.mark}</span><span><small>Team</small><b>${esc(t.short)}</b></span></div>
      <dl class="lib-pass-stats">
        <div><dt>Streams</dt><dd>${plays ? fmt(plays.lib + plays.rapline) : '—'}</dd></div>
        <div><dt>Debate</dt><dd>${v.debate?.argued ?? 0}/3</dd></div>
        <div><dt>Invite pts</dt><dd>${inv.points}</dd></div>
      </dl>
      <div class="lib-pass-invite">
        <p class="lib-pass-invite-k">${esc(LIB_INVITE.title)}</p>
        <p class="lib-pass-invite-lead">${esc(LIB_INVITE.short.lead)}</p>
        <p class="lib-pass-invite-body">${esc(LIB_INVITE.short.body)}</p>
      </div>
    </div>
    <div class="lib-pass-stub">
      <dl>
        <div><dt>Invite code</dt><dd class="lib-num">${esc(v.me.inviteCode || '—')}</dd></div>
        <div><dd class="lib-pass-cta">${esc(LIB_INVITE.short.cta)}</dd></div>
      </dl>
      <span class="lib-pass-qr">${qrSvg(link)}</span>
    </div>
  </article>`
}

function summary(v) {
  const inv = v.invites || { qualified: 0, points: 0 }
  const c = liveCountdown(v)
  const plays = v.streaming?.me
  const gda = !!v.me.choeaedol
  return `<section class="lib-sum" aria-label="Your event at a glance">
    <button type="button" class="lib-sum-i" data-go="battle"><small>Streaming points</small><b>${plays ? fmt(plays.points) : '—'}</b><span>${plays ? `from ${fmt(plays.libCounted + plays.rapCounted)} streams` : c.kind === 'release' ? 'from 2:30 PM IST' : 'first count soon'}</span></button>
    <button type="button" class="lib-sum-i" data-go="debate"><small>Debate</small><b>${v.debate?.argued ?? 0}<em>/3</em></b><span>rounds argued</span></button>
    <button type="button" class="lib-sum-i" data-go="invite"><small>Qualified invites</small><b>${fmt(inv.qualified)}</b><span>+${fmt(inv.points)} team point${inv.points === 1 ? '' : 's'}</span></button>
    <button type="button" class="lib-sum-i${gda ? ' is-ok' : ''}" data-go="gda"><small>GDA</small><b>${gda ? 'Ready ♡' : '—'}</b><span>${gda ? 'username added' : 'add CHOEAEDOL'}</span></button>
  </section>`
}

function resultBanner(v) {
  const r = v.result
  const w = r.winner === 'tie' ? null : teamOf(r.winner)
  return `<section class="lib-final${w ? ` lib-final--${w.id}` : ''}" aria-label="Final result">
    <p class="lib-eyebrow">Final result · ${esc(dayLabel(r.approvedAt))}</p>
    <h2 class="lib-final-title">${esc(resultHeadline(r))}</h2>
    <p class="lib-final-score"><span>${LIB_TEAMS[0].mark} ${r.scores.total.love}</span><i>vs</i><span>${LIB_TEAMS[1].mark} ${r.scores.total.people}</span><small>team points</small></p>
    <div class="lib-final-acts"><button type="button" class="lib-chipbtn" data-lib="reveal">Watch the reveal</button><button type="button" class="lib-chipbtn" data-lib="share" data-kind="result">Share the result</button></div>
  </section>`
}

function recapCard(v) {
  const me = v.result?.me
  if (!me) return ''
  return `<section class="lib-card lib-recap">
    <p class="lib-eyebrow">Your IS LOVE BLIND? recap</p>
    <div class="lib-stat3">
      <span><b>${fmt(me.lib + me.rapline)}</b><small>Streams</small></span>
      <span><b>${me.argued.length}<em>/3</em></b><small>Rounds argued</small></span>
      <span><b>${fmt(me.invites)}</b><small>Qualified invites</small></span>
    </div>
    <p class="lib-fine">${me.points || me.invitePoints ? `${fmt(me.points)} streaming point${me.points === 1 ? '' : 's'}${me.invitePoints ? ` + ${fmt(me.invitePoints)} invite point${me.invitePoints === 1 ? '' : 's'}` : ''} for ${esc(teamOf(me.team)?.short || 'your side')}. ` : ''}${me.argued.length ? `You argued in round${me.argued.length > 1 ? 's' : ''} ${me.argued.join(', ')}.` : 'You sat the debate out this time.'} Thank you for playing ♡</p>
  </section>`
}

function passPanel(v) {
  if (!v.me.team) return `${chooseCard(v)}${countdownCard(v)}${clipCard(v)}<section class="lib-card"><p class="lib-eyebrow">The day</p>${timeline(v)}</section>`
  return `${v.result ? resultBanner(v) : ''}${passCard(v)}
    <div class="lib-acts2">
      <button type="button" class="lib-btn lib-btn--primary" data-lib="share" data-kind="pass">Share my pass</button>
      <button type="button" class="lib-btn lib-btn--lilac" data-go="invite">Invite ARMYs</button>
    </div>
    ${v.result ? recapCard(v) : countdownCard(v)}
    ${clipCard(v)}
    ${v.result ? '' : summary(v)}
    <section class="lib-card"><p class="lib-eyebrow">The day · IST${at(v.config.releaseAt).local ? ' & your time' : ''}</p>${timeline(v)}</section>`
}

// ── Battle ───────────────────────────────────────────────────────────

const TRACKS = [
  { name: 'Love Is Blind', by: 'CODE KUNST feat. Jung Kook', key: 'lib', id: 'lib', main: true },
  { name: 'Haegeum', by: 'Agust D', key: 'rapline', id: 'haegeum' },
  { name: 'Wild Flower (with youjeen)', by: 'RM', key: 'rapline', id: 'wildflower' },
  { name: 'Killin’ It Girl (feat. GloRilla)', by: 'j-hope · original or clean', key: 'rapline', id: 'killin' },
]
function ago(iso) {
  if (!iso) return 'not yet'
  const m = Math.max(0, Math.round((serverNow() - Date.parse(iso)) / 60000))
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ${m % 60} min ago`
}

function teamSplit(v) {
  // Before you pick, the sides stay a mystery: no sizes.
  if (!v.teams) {
    return `<section class="lib-card lib-split is-blind">
      <div class="lib-split-head">
        <span class="lib-split-t lib-split-t--love"><i aria-hidden="true">${LIB_TEAMS[0].mark}</i><b>?</b><small>${LIB_TEAMS[0].short}</small></span>
        <span class="lib-vs" aria-hidden="true">VS</span>
        <span class="lib-split-t lib-split-t--people"><i aria-hidden="true">${LIB_TEAMS[1].mark}</i><b>?</b><small>${LIB_TEAMS[1].short}</small></span>
      </div>
      <p class="lib-fine lib-center">Pick a side to see who’s where</p>
    </section>`
  }
  const a = v.teams.love || 0
  const b = v.teams.people || 0
  const pct = a + b ? Math.round((a / (a + b)) * 100) : 50
  return `<section class="lib-card lib-split">
    <div class="lib-split-head">
      <span class="lib-split-t lib-split-t--love"><i aria-hidden="true">${LIB_TEAMS[0].mark}</i><b>${a}</b><small>${LIB_TEAMS[0].short}</small></span>
      <span class="lib-vs" aria-hidden="true">VS</span>
      <span class="lib-split-t lib-split-t--people"><i aria-hidden="true">${LIB_TEAMS[1].mark}</i><b>${b}</b><small>${LIB_TEAMS[1].short}</small></span>
    </div>
    <div class="lib-bar" role="img" aria-label="${a} agents on ${LIB_TEAMS[0].short}, ${b} on ${LIB_TEAMS[1].short}"><span style="width:${pct}%"></span></div>
    <p class="lib-fine lib-center">agents on each side</p>
  </section>`
}

/** Collapsed detail, so the important part stays up front. */
function howItWorks(items) {
  return `<details class="lib-card lib-how"><summary>How it works</summary><ul class="lib-rules">${items.map((x) => `<li>${x}</li>`).join('')}</ul></details>`
}

function trackList(v) {
  const w = v.config.weights
  const by = v.streaming?.byTrack
  return `<ul class="lib-tracks">${TRACKS.map((t) => {
    const pts = t.key === 'lib' ? w.lib : w.rapline
    return `<li class="lib-track${t.main ? ' is-main' : ''}">
      <span class="lib-track-art" aria-hidden="true">${t.main ? '❤️' : '♪'}</span>
      <span class="lib-track-t"><b>${esc(t.name)}</b><small>${esc(t.by)} · +${pts} a stream</small></span>
      <span class="lib-track-pts">${by ? fmt(by[t.id]) : '—'}<small>HT streams</small></span>
    </li>`
  }).join('')}</ul>`
}

function scoreboard(v) {
  const s = v.streaming
  const tl = s.teams?.love || { points: 0 }
  const tp = s.teams?.people || { points: 0 }
  const sc = s.scores || { love: 0, people: 0, leader: null }
  const lead = sc.leader === 'love' || sc.leader === 'people' ? teamOf(sc.leader) : null
  const tot = tl.points + tp.points
  return `<section class="lib-card lib-board" aria-label="Streaming battle score">
    <div class="lib-row-sb"><p class="lib-eyebrow">Streaming points</p>${lead ? chip(`${lead.mark} ${esc(lead.short)} leads`, 'live') : chip(sc.leader === 'tie' ? 'Tied' : 'No streams yet', 'soft')}</div>
    <div class="lib-board-row">
      <span class="lib-board-t lib-board-t--love"><small>${LIB_TEAMS[0].mark} ${LIB_TEAMS[0].short}</small><b>${fmt(tl.points)}</b><em>${fmt((tl.lib || 0) + (tl.rapline || 0))} streams</em></span>
      <span class="lib-board-t lib-board-t--people"><small>${LIB_TEAMS[1].mark} ${LIB_TEAMS[1].short}</small><b>${fmt(tp.points)}</b><em>${fmt((tp.lib || 0) + (tp.rapline || 0))} streams</em></span>
    </div>
    <div class="lib-bar" role="img" aria-label="Event points: ${tl.points} to ${tp.points}"><span style="width:${tot ? Math.round((tl.points / tot) * 100) : 50}%"></span></div>
    <p class="lib-fine">Love Is Blind +2 · Rap Line +1 per HT-tracked stream · updated ${esc(ago(s.lastSyncAt))}</p>
  </section>`
}

function myPlays(v) {
  const me = v.streaming?.me
  if (!me || !v.me.team) return ''
  const t = teamOf(v.me.team)
  return `<section class="lib-card lib-mine">
    <p class="lib-eyebrow">Your streams for ${esc(t.short)}</p>
    <div class="lib-stat3">
      <span><b>${fmt(me.lib)}</b><small>Love Is Blind</small></span>
      <span><b>${fmt(me.rapline)}</b><small>Rap Line</small></span>
      <span><b>${fmt(me.points)}</b><small>Points</small></span>
    </div>
  </section>`
}

const splashNote = (pen, t) => (pen?.[t] ? ` <span class="lib-pen">(after 💦 −${pen[t]})</span>` : '')
// Team score, big; then what it's made of: streaming + debate (after SPLASH) + invites.
const boardCol = (t, s, win) => `<span class="lib-board-t lib-board-t--${t.id}${win === t.id ? ' is-win' : ''}"><small>${t.mark} ${esc(t.short)}</small><b>${fmt(s.total[t.id])}</b><em>${fmt(s.streaming[t.id])} streaming + ${fmt(s.debate[t.id])} debate${splashNote(s.penalties, t.id)} + ${fmt(s.invites?.[t.id])} invites</em></span>`

/** How the debate points add up: each round, then SPLASH penalties. */
function debateMath(rounds, s) {
  const done = (rounds || []).filter((x) => x.points)
  if (!done.length) return ''
  const pen = s.penalties || { love: 0, people: 0 }
  const parts = done.map((x) => `R${x.n} ${x.points.love}–${x.points.people}`)
  if (pen.love || pen.people) parts.push(`splash −${pen.love} / −${pen.people}`)
  return `<p class="lib-fine lib-math">Debate ♡–🙈: ${parts.map((x) => `<span>${esc(x)}</span>`).join(' · ')} = <b>${s.debate.love}–${s.debate.people}</b></p>`
}

function finalBoard(v) {
  const r = v.result
  return `<section class="lib-card lib-overall">
    <div class="lib-row-sb"><p class="lib-eyebrow">Final score · team points</p>${chip('Final', 'gold')}</div>
    <div class="lib-board-row">${boardCol(LIB_TEAMS[0], r.scores, r.winner)}${boardCol(LIB_TEAMS[1], r.scores, r.winner)}</div>
    ${debateMath(r.rounds, r.scores)}
    <p class="lib-fine">${esc(resultHeadline(r))}. Approved ${esc(dayLabel(r.approvedAt))}. This is the archived result; it doesn’t change.</p>
  </section>`
}

function battlePanel(v) {
  if (v.result) {
    const frozen = { ...v, streaming: { ...(v.streaming || {}), byTrack: v.result.streaming?.byTrack, combined: v.result.streaming?.combined } }
    return `${finalBoard(v)}${myPlays(v)}
      <section class="lib-card lib-battle">
        <div class="lib-row-sb"><p class="lib-eyebrow">HT-tracked streams by song</p>${chip('Final', 'soft')}</div>
        ${trackList(frozen)}
        ${frozen.streaming.combined ? `<p class="lib-fine">All HT agents: ${fmt(frozen.streaming.combined.lib)} Love Is Blind · ${fmt(frozen.streaming.combined.rapline)} Rap Line streams, tracked by HopeTrackers. Not official Spotify chart numbers.</p>` : ''}
      </section>`
  }
  const c = liveCountdown(v)
  const pre = c.kind === 'release'
  const s = v.streaming
  const o = v.overall
  // The combined team score first; then its streaming part, then yours.
  return `${o && !pre ? `<section class="lib-card lib-overall">
      <div class="lib-row-sb"><p class="lib-eyebrow">Team score so far</p>${o.final ? chip('Final', 'gold') : chip('So far', 'soft')}</div>
      <div class="lib-board-row">${boardCol(LIB_TEAMS[0], o, null)}${boardCol(LIB_TEAMS[1], o, null)}</div>
      ${debateMath((v.debate?.rounds || []).map((x) => ({ ...x, points: x.status === 'closed' ? x.points : null })), o)}
    </section>` : ''}
    ${pre || !s ? teamSplit(v) : scoreboard(v)}
    ${myPlays(v)}
    <section class="lib-card lib-battle">
      <div class="lib-row-sb"><p class="lib-eyebrow">${pre ? 'Streaming battle' : 'HT-tracked streams by song'}</p>${pre ? chip('Opens 2:30 PM IST', 'soft') : ''}</div>
      ${pre ? `<div class="lib-cd-mini" data-lib-cd="${esc(v.config.releaseAt)}">${clockHtml(Date.parse(v.config.releaseAt) - serverNow())}</div>` : ''}
      ${trackList(v)}
      ${s?.combined ? `<p class="lib-fine">All HT agents: ${fmt(s.combined.lib)} Love Is Blind · ${fmt(s.combined.rapline)} Rap Line streams, tracked by HopeTrackers. Not official Spotify chart numbers.</p>` : '<p class="lib-fine">Streams tracked by HopeTrackers, not official Spotify chart numbers.</p>'}
    </section>
    <section class="lib-card lib-goal">
      <p class="lib-eyebrow">Community goal · first day</p>
      <p class="lib-goal-n">${esc(v.config.ambition.firstDay)} <small>Global Spotify streams · stretch ${esc(v.config.ambition.stretch)}</small></p>
    </section>
    ${howItWorks([
      '<b>Team score = streaming points + debate points + invite points.</b> Streaming: Love Is Blind +2, Haegeum / Wild Flower / Killin’ It Girl +1 for every valid HT-tracked stream. Debate: +10 for each round your side wins, +5 each for a tie, −1 for each SPLASH (debate points never below 0). Invites: +1 for each qualified invite. No limits anywhere.',
      `<b>Every valid stream counts.</b> Love Is Blind = ${v.config.weights.lib} points a stream, Rap Line tracks = ${v.config.weights.rapline} point a stream. There’s no per-agent limit.`,
      `<b>Window:</b> ${esc(timeLine(v.config.releaseAt))} until ${esc(at(v.config.trackingEndsAt).ist)} (${esc(dayLabel(v.config.trackingEndsAt))}).`,
      '<b>HT-tracked streams</b> come from the apps you linked (ListenBrainz, Musicat, stats.fm, Pano, Web Scrobbler). A stream reported by two apps counts once, and one account streams one song at a time. These are HopeTrackers numbers, not official Spotify chart numbers.',
      'Counts refresh about every 5 minutes. Some apps report late, so numbers can still grow after the window ends.',
      'The community goal is a fan target, not a forecast or an HT number. The winner is announced after late streams have arrived.',
    ])}`
}

// ── Debate ───────────────────────────────────────────────────────────

function roundResult(d, myTeam) {
  if (!d?.participants) return ''
  const pct = (x) => Math.round((x || 0) * 100)
  const pen = d.penalties || {}
  return `${wordChips(d.words, myTeam)}<p class="lib-race">♡ ${d.participants.love}/${d.members.love} · ${pct(d.rates.love)}% &nbsp; 🙈 ${d.participants.people}/${d.members.people} · ${pct(d.rates.people)}%${d.winner ? ` &nbsp;<b>${d.winner === 'tie' ? 'Tie · 5 / 5' : `${teamOf(d.winner).mark} +10`}</b>` : ''}${pen.love || pen.people ? ` &nbsp;<span class="lib-pen">💦 ${LIB_TEAMS[0].mark} −${pen.love || 0} · ${LIB_TEAMS[1].mark} −${pen.people || 0}</span>` : ''}</p>`
}

const WORD_ERRORS = {
  empty: 'Type one word.', one_word: 'One word, letters only.', too_short: 'At least 3 letters.', too_long: `${WORD_MAX} letters max.`,
  too_common: 'Too common. Pick a sneakier word.', not_allowed: 'Keep it clean.',
  picks_closed: 'Word picks are closed for this round.', no_changes_left: 'You’ve used your 3 changes.', word_vetoed: 'The HT team ruled that word out. Pick another.',
  team_required: 'Pick a side first.', slow_down: 'Too many tries. Wait a bit.', words_off: 'No forbidden words this time.',
}

/** Before a round: suggest the word the other side can't say. */
function wordCard(v, x) {
  const p = x?.pick
  if (!p || !v.me.team) return ''
  const them = teamOf(p.against || (v.me.team === 'love' ? 'people' : 'love'))
  if (!p.open) {
    return `<section class="lib-card lib-wordpick is-later"><p class="lib-eyebrow">Forbidden word · Round ${x.n}</p>
      <p class="lib-p">Pick the word ${esc(them.mark)} can’t say. Opens ${esc(at(p.from).ist)}.</p></section>`
  }
  return `<section class="lib-card lib-wordpick">
    <div class="lib-row-sb"><p class="lib-eyebrow">Forbidden word · Round ${x.n}</p><span class="lib-chip lib-chip--soft">closes ${esc(at(p.until).ist)}</span></div>
    <h3 class="lib-h2">Ban one word for ${esc(them.mark)} ${esc(them.short)}</h3>
    <form class="lib-form lib-wordform" data-lib-form="word" data-round="${x.n}" novalidate>
      <div class="lib-compose-row"><input class="lib-input" name="word" maxlength="${WORD_MAX}" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done" placeholder="${p.mine ? esc(p.mine.word) : 'one word'}" aria-label="Forbidden word"><button type="submit" class="lib-btn lib-btn--primary">${p.mine ? 'Change' : 'Ban it'}</button></div>
      <p class="lib-form-err" role="alert" hidden></p>
    </form>
    <p class="lib-fine">${p.mine ? `Your pick: <b>${esc(p.mine.word)}</b> · ${p.mine.changesLeft} change${p.mine.changesLeft === 1 ? '' : 's'} left. ` : ''}${p.teamTop?.length ? `Your side’s top: ${p.teamTop.map((t) => `<b>${esc(t.word)}</b> ${t.votes}`).join(' · ')}. ` : ''}Most-picked word wins. Revealed when the round starts.</p>
  </section>`
}

function debatePanel(v) {
  const r = liveRounds(v)
  const qs = new Map(v.config.rounds.map((x) => [x.n, x.question]))
  const ds = new Map((v.result?.rounds || v.debate?.rounds || []).map((x) => [x.n, x]))
  // Words of a finished round come from the live view (the frozen result
  // keeps points and penalties).
  for (const x of v.debate?.rounds || []) if (ds.get(x.n) && !ds.get(x.n).words && x.words) ds.set(x.n, { ...ds.get(x.n), words: x.words })
  const next = r.live || r.next
  const roomOn = !!v.debate?.room && r.list.some((x) => x.status !== 'upcoming')
  const upcoming = r.next && r.next.status === 'upcoming' ? (v.debate?.rounds || []).find((x) => x.n === r.next.n) : null
  // Waiting on the room switch: say so instead of a "Live now" with no room.
  const roomOff = !!r.live && !v.debate?.room
  // The live conversation happens in the full-screen Debate Room; this tab
  // keeps the schedule, the word pick and the rules.
  const enter = `<section class="lib-card lib-enter-room">
      <div class="lib-row-sb"><p class="lib-eyebrow">The Debate Room</p>${r.live ? chip('<i class="lib-dot"></i>Live now', 'live') : chip('Read only', 'soft')}</div>
      <p class="lib-p">${r.live ? `Round ${r.live.n} is on. Both sides, one chat.` : 'Earlier rounds stay readable.'}</p>
      <button type="button" class="lib-btn lib-btn--primary" data-lib="enter-room">Enter Debate Room →</button>
    </section>`
  return `${!v.result && v.config.forbiddenWords !== false ? wordCard(v, upcoming) : ''}${roomOn ? enter : `<section class="lib-card lib-next">
      <div class="lib-row-sb">${roomOff ? chip('Coming soon', 'soft') : r.live ? chip('<i class="lib-dot"></i>Live now', 'live') : `<p class="lib-eyebrow">${next ? 'Next round' : 'Debate'}</p>`}</div>
      ${next ? `<h2 class="lib-h2">Round ${next.n} · ${esc(at(next.opensAt).ist)}</h2>
        <div class="lib-cd-mini" data-lib-cd="${esc(r.live ? next.closesAt : next.opensAt)}">${clockHtml(Date.parse(r.live ? next.closesAt : next.opensAt) - serverNow())}</div>
        <p class="lib-fine">${roomOff ? 'The chat opens as soon as HT switches the debate room on.' : r.live ? 'left in this round' : 'Opens by itself · join any round'}</p>`
    : '<p class="lib-p">All three rounds are over.</p>'}
    </section>`}
    ${roomOn && next && !r.live ? `<section class="lib-card lib-next lib-next--sm"><p class="lib-eyebrow">Next · Round ${next.n} · ${esc(at(next.opensAt).ist)}</p><div class="lib-cd-mini" data-lib-cd="${esc(next.opensAt)}">${clockHtml(Date.parse(next.opensAt) - serverNow())}</div></section>` : ''}
    <ol class="lib-rounds">${r.list.map((x) => {
      const q = qs.get(x.n)
      return `<li class="lib-round is-${x.status}">
        <div class="lib-row-sb"><b>Round ${x.n}</b>${chip(x.status === 'live' ? (roomOff ? 'Coming soon' : '<i class="lib-dot"></i>Live') : x.status === 'closed' ? 'Closed' : esc(at(x.opensAt).ist), x.status === 'live' && !roomOff ? 'live' : 'soft')}</div>
        ${q ? `<p class="lib-q">“${esc(q)}”</p>` : '<p class="lib-q is-hidden">Question revealed when the round opens</p>'}
        ${roundResult(ds.get(x.n), v.me.team)}
      </li>`
    }).join('')}</ol>
    ${howItWorks([
      '<b>+10 team points for each round your side wins</b>, +5 each for a tie. The side with the bigger share of its own members arguing wins the round.',
      '<b>Argue as much as you like</b> for the whole 12 minutes (slow mode keeps the chat readable). Your side’s score counts how many of its members argued, so each agent counts once: more messages from one person don’t add points, more people arguing does.',
      'An argument is a real sentence (12+ characters, not just emojis), sent while the round is open, not a copy, and not removed.',
      'Team size is fixed at each round’s close. A side needs at least 3 arguers to win a round.',
      '<b>Forbidden words.</b> Before each round, your side picks one word the other side can’t say (most-picked wins). Say yours and it’s SPLASH! 💦 −1 debate point for your <b>team</b>, max 3 per agent per round. It comes off the team’s debate points only, never your personal XP or streaming points. Your message stays and you keep debating. Debate points never go below 0.',
      '<b>Keep it funny, not personal.</b> No harassment, slurs or personal info. Tap ⋯ on a message to report it.',
    ])}`
}

// ── GDA ──────────────────────────────────────────────────────────────

function gdaPanel() {
  // The Friend Exchange itself is gda-exchange.js (also its own screen from
  // the City map), mounted here so the event tab and the City share it.
  return '<div data-gda-slot></div>'
}

// ── Invite ───────────────────────────────────────────────────────────

function invitePanel(v) {
  if (!v.me.team) return `${chooseCard(v)}<section class="lib-card lib-empty"><b>Pick a side to get your invite link</b><p>Your link is made the moment you join a team.</p></section>`
  const inv = v.invites || { invited: 0, qualified: 0, points: 0, history: [] }
  const link = libInviteUrl(v.me.inviteCode)
  const rule = v.config.invite
  return `<section class="lib-card lib-inv">
      <p class="lib-eyebrow">Invite ARMYs</p>
      <h2 class="lib-h2">Bring a new ARMY to HT</h2>
      <p class="lib-inv-hook">♡ Invite more ARMYs, add each other on CHOEAEDOL and exchange hearts for GDA.</p>
      <div class="lib-linkbox"><span>${esc(link.replace('https://', ''))}</span><button type="button" class="lib-chipbtn" data-lib="copy-link">Copy</button></div>
      <div class="lib-acts2">
        <button type="button" class="lib-btn lib-btn--primary" data-lib="share" data-kind="event">Share invite</button>
        <button type="button" class="lib-btn lib-btn--ghost" data-lib="share" data-kind="debate">Debate card</button>
      </div>
      <p class="lib-fine">Your friend picks their own side. They don’t have to join yours.</p>
    </section>
    <section class="lib-card lib-inv-stats" aria-label="Your invites">
      <p class="lib-eyebrow">Your invites</p>
      <div class="lib-stat3">
        <span><b>${inv.invited}</b><small>Invited</small></span>
        <span><b>${inv.qualified}</b><small>Qualified</small></span>
        <span><b>+${fmt(inv.points)}</b><small>Team points</small></span>
      </div>
      <p class="lib-fine">Every qualified invite adds +${rule.pointsEach} to ${esc(teamOf(v.me.team).short)}’s team score. No limit.</p>
      ${inv.history.length ? `<ul class="lib-hist">${inv.history.map((h) => `
        <li><span>${esc(h.codename)}</span>${chip(h.status === 'qualified' ? `+${rule.pointsEach}` : h.status === 'rejected' ? 'Not counted' : 'Waiting for streams', h.status === 'qualified' ? 'ready' : 'soft')}</li>`).join('')}</ul>`
        : '<div class="lib-empty lib-empty--in"><b>No invites yet</b><p>Share your link. New agents who sign up through it show up here.</p></div>'}
    </section>
    ${howItWorks([
      `<b>+${rule.pointsEach} team point</b> for each new ARMY who joins through your link and then streams ${rule.minPlays} event songs, including at least ${rule.minLibPlays} Love Is Blind. No limit on how many.`,
      '<b>It goes to your team</b>, whichever side your friend picks.',
      'Each new account counts once, for one inviter. Clicks alone earn nothing; existing accounts, your own account and duplicate accounts (same streams at the same moments as yours) don’t count.',
    ])}`
}

// ── Screen ───────────────────────────────────────────────────────────

function panelHtml(v) {
  if (tab === 'battle') return battlePanel(v)
  if (tab === 'debate') return debatePanel(v)
  if (tab === 'gda') return gdaPanel(v)
  if (tab === 'invite') return invitePanel(v)
  return passPanel(v)
}

function shell(v) {
  return `
    <header class="lib-hero">
      <button type="button" class="lib-back" data-lib="back" aria-label="Back to the venue">‹</button>
      <div class="lib-hero-txt">
        <p class="lib-eyebrow">Special event · ${esc(dayLabel(v.config.releaseAt))}</p>
        <h1 class="lib-h1">Is Love <em>Blind?</em></h1>
        <p class="lib-tag">Two sides. Three rounds. One winner.</p>
        <span class="lib-hero-row"><span class="lib-hero-chip">${statusChip(v)}</span>${v.me.team ? '<button type="button" class="lib-hero-inv" data-go="invite">Invite ARMYs</button>' : ''}</span>
      </div>
    </header>
    <nav class="lib-seg" role="tablist" aria-label="Event sections">${TABS.map((t) => `
      <button type="button" role="tab" id="lib-tab-${t.id}" aria-controls="lib-panel" aria-selected="${t.id === tab}" tabindex="${t.id === tab ? 0 : -1}" data-tab="${t.id}">${t.label}</button>`).join('')}</nav>
    <div id="lib-panel" class="lib-panel" role="tabpanel" aria-labelledby="lib-tab-${tab}">${panelHtml(v)}</div>`
}

function paint() {
  const v = libView()
  if (!root?.isConnected || !v) return
  if (!v.enabled) {
    root.innerHTML = '<section class="lib-card lib-empty"><b>The event isn’t on right now</b><p>Check back soon.</p></section>'
    return
  }
  const focusTab = document.activeElement?.dataset?.tab
  const y = window.scrollY
  // A round opening or closing remounts the room (new tabs, new state).
  const key = (v.debate?.rounds || []).map((x) => x.status).join(',')
  if (roomHost && key !== roomKey) closeRoom()
  roomKey = key
  const keep = roomHost
  root.innerHTML = shell(v)
  root.querySelector('[data-lib="enter-room"]')?.addEventListener('click', () => goLibDebate())
  const slot = root.querySelector('[data-room-slot]')
  if (slot) {
    if (!keep) {
      roomHost = el('div', 'lib-room-host')
      roomCtl = mountDebateRoom(roomHost, v)
    }
    slot.replaceWith(roomHost)
    document.body.classList.add('lib-room')
  } else if (keep) closeRoom()
  const gdaSlot = root.querySelector('[data-gda-slot]')
  if (gdaSlot) {
    const me = { choeaedol: v.me.choeaedol, choeaedolPublic: v.me.choeaedolPublic }
    if (!gdaHost) {
      gdaHost = el('div', 'lib-gda-host')
      gdaCtl = mountGdaExchange(gdaHost, { me, onMe: (m) => patchLib((cur) => ({ ...cur, me: { ...cur.me, ...m } })) })
    } else gdaCtl.update(me)
    gdaSlot.replaceWith(gdaHost)
  }
  wire()
  if (focusTab) root.querySelector(`[data-tab="${focusTab}"]`)?.focus()
  window.scrollTo(0, y)
  checkForLibReveal(v, { onOpen: () => setTab('battle') })
}

function setTab(next) {
  if (next === tab) return
  tab = next
  try { const u = new URL(location.href); u.searchParams.set('tab', tab); history.replaceState(null, '', u) } catch { /* ok */ }
  paint()
  root.querySelector('.lib-seg')?.scrollIntoView({ block: 'nearest' })
}

function wire() {
  root.querySelector('[data-lib="back"]').onclick = () => goLibVenue()
  const seg = root.querySelector('.lib-seg')
  seg.onclick = (e) => { const t = e.target.closest('[data-tab]')?.dataset.tab; if (t) setTab(t) }
  seg.onkeydown = (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return
    const i = TABS.findIndex((t) => t.id === tab)
    const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length].id
    setTab(next)
    root.querySelector(`[data-tab="${next}"]`)?.focus()
  }
  root.querySelector('.lib-seg [aria-selected="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' })
  for (const b of root.querySelectorAll('[data-go]')) b.onclick = () => setTab(b.dataset.go)
  for (const b of root.querySelectorAll('[data-lib="choose"]')) b.onclick = () => openLibChooser({ onDone: (_, go) => { tab = go === 'invite' ? 'invite' : 'pass'; loadLib({ force: true }).then(paint) } })
  for (const b of root.querySelectorAll('[data-lib="share"]')) b.onclick = () => openLibShare(libView(), b.dataset.kind)
  const again = root.querySelector('[data-lib="reveal"]')
  if (again) again.onclick = () => openLibReveal(libView(), { onOpen: () => setTab('battle') })
  const photoBtn = root.querySelector('[data-lib="photo"]')
  if (photoBtn) photoBtn.onclick = () => openPhotoPicker(libView().config.photos || [], () => paint())
  const clipBtn = root.querySelector('[data-lib="clip"]')
  if (clipBtn) clipBtn.onclick = () => {
    const c = libView().config.clip
    if (!c) return
    if (!c.youtubeId) { window.open(c.url, '_blank', 'noopener,noreferrer'); return }
    // Plays only after this tap; privacy-enhanced embed, no related videos.
    root.querySelector('[data-clip]').innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${c.youtubeId}?autoplay=1&playsinline=1&rel=0&modestbranding=1" title="${esc(c.title)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`
  }
  const copyLink = root.querySelector('[data-lib="copy-link"]')
  if (copyLink) copyLink.onclick = async () => { const l = libInviteUrl(libView().me.inviteCode); try { await navigator.clipboard.writeText(l); toast('Invite link copied') } catch { toast(l, 6000) } }

  const wf = root.querySelector('[data-lib-form="word"]')
  if (wf) wf.onsubmit = async (e) => {
    e.preventDefault()
    const err = wf.querySelector('.lib-form-err')
    const btn = wf.querySelector('[type="submit"]')
    btn.disabled = true
    const r = await libCall('libPickWord', { round: Number(wf.dataset.round), word: wf.word.value })
    btn.disabled = false
    if (!r?.success) {
      err.textContent = WORD_ERRORS[r?.reason] || WORD_ERRORS[r?.error] || 'Couldn’t save. Try again.'
      err.hidden = false
      wf.word.focus()
      return
    }
    toast(`Banned: ${r.word} 🤐`)
    await loadLib({ force: true })
    paint()
  }
}

/** A key that changes when the countdown or a round changes state, so the
 *  view is refetched exactly when something opens or closes. */
const phaseKey = (v) => `${liveCountdown(v).kind}|${liveRounds(v).list.map((r) => `${r.status}${wordPickOpenNow(v, r.n) ? 'w' : ''}`).join(',')}`

function tick() {
  if (!root?.isConnected) { clearInterval(ticker); ticker = null; return }
  const v = libView()
  if (!v?.enabled) return
  for (const node of root.querySelectorAll('[data-lib-cd]')) {
    const big = node.classList.contains('lib-cd-clock')
    node.innerHTML = clockHtml(Date.parse(node.dataset.libCd) - serverNow(), { big })
  }
  const key = phaseKey(v)
  if (key !== lastKey) { lastKey = key; loadLib({ force: true }).then(paint) }
}

export function renderLoveIsBlind(scene) {
  if (root?.isConnected && scene.contains(root)) { loadLib().then(() => paint()); return }
  scene.innerHTML = ''
  try { const want = sessionStorage.getItem('rc_lib_tab'); sessionStorage.removeItem('rc_lib_tab'); if (TABS.some((x) => x.id === want)) tab = want } catch { /* ok */ }
  document.body.classList.add('lib-on')
  root = el('div', 'lib-screen')
  root.innerHTML = '<div class="lib-loading" aria-busy="true"><div class="lib-skel lib-skel--hero"></div><div class="lib-skel lib-skel--pass"></div><div class="lib-skel"></div></div>'
  scene.appendChild(root)
  unsub?.()
  unsub = onLibChange(() => paint())
  loadLib({ force: true }).then((v) => {
    if (!v) { root.innerHTML = '<section class="lib-card lib-empty"><b>Couldn’t load the event</b><p>Check your connection.</p><button type="button" class="lib-btn lib-btn--primary" data-lib="retry">Try again</button></section>'; root.querySelector('[data-lib="retry"]').onclick = () => renderLoveIsBlind(scene); return }
    lastKey = phaseKey(v)
    paint()
  })
  clearInterval(ticker)
  ticker = setInterval(tick, 1000)
}

export function teardownLoveIsBlind() {
  closeRoom()
  closeGda()
  document.body.classList.remove('lib-on')
  clearInterval(ticker); ticker = null
  unsub?.(); unsub = null
  root = null
}

export { invitePoints }
