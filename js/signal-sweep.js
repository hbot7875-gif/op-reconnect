// Signal Sweep, City's four-track daily loop (server: supabase/functions/
// op-reconnect/lib/side-missions.ts). Each track wears its album cover: a
// muted ring until it has a play today, a gold ring once it has one. Weekly
// bars and XP rows are unchanged. One reward-style row states the missed-day
// Charge Cell deduction for today's mode; once all four are in it reads
// "Charge Cells protected". No deduction history is shown here.

import { el, esc, showOverlay, hideOverlay } from './state.js'
import { albumEra } from '../supabase/functions/op-reconnect/lib/album-rules.js'
import { RAPLINE_TRACKS, RAPLINE_MILESTONES } from '../supabase/functions/op-reconnect/lib/rapline-rules.js'
import { coverThumb } from './spotify-covers.js'

export const SWEEP_MODE_LABEL = { exam: 'School/Exam', easy: 'Easy', steady: 'Easy+', medium: 'Medium', hard: 'Hard' }
// SWIM sits in the milestones list (past 1B); the other three are tracked.
const SPOTIFY_BY_TRACK = Object.fromEntries([...RAPLINE_MILESTONES, ...RAPLINE_TRACKS].map((t) => [t.id, t.spotifyId]))

/** The circular cover for one Sweep track (falls back to its initial). */
export function sweepCoverHtml(trackId, name) {
  const src = coverThumb(SPOTIFY_BY_TRACK[trackId])
  const letter = esc(String(name || '?').trim().charAt(0).toUpperCase())
  if (!src) return `<span class="side-track-art is-fallback" aria-hidden="true">${letter}</span>`
  return `<span class="side-track-art" aria-hidden="true" data-letter="${letter}"><img alt="" decoding="async" src="${src}"
    onerror="this.parentNode.classList.add('is-fallback');this.parentNode.textContent=this.parentNode.dataset.letter"></span>`
}

function kstDateLabel(iso) {
  const [, m, d] = String(iso || '').split('-').map(Number)
  return m && d ? `${MONTH_SHORT[m - 1]} ${d}` : ''
}

/** "Missed day" row: the deduction for today's (locked) mode. */
export function deductionRowHtml(mission) {
  const d = mission?.deduction
  if (!d) return ''
  if (d.live && mission.todayDone) {
    return '<div class="side-reward-row is-cost is-protected"><span>Missed day</span><i>Charge Cells protected</i><b></b></div>'
  }
  const label = SWEEP_MODE_LABEL[d.mode] || 'Easy'
  const note = d.live ? `${label} mode` : `${label} · from ${kstDateLabel(d.startDate)} KST`
  return `<div class="side-reward-row is-cost"><span>Missed day</span><i>${esc(note)}</i><b>−${Number(d.cells) || 0} ${d.cells === 1 ? 'cell' : 'cells'}</b></div>`
}

// Two clocks run this loop, and neither one is visible anywhere else in the
// UI — the daily 1× requirement resets at KST midnight (a track streamed at
// 11:59pm KST and again at 12:01am KST is two separate clears), and the
// weekly 20× total resets Monday KST regardless of how the daily streak
// went. Without saying so anywhere, "why did my streak/count just drop to
// zero" reads as a bug instead of the schedule working as designed — this
// panel and its detail sheet now both say it in plain words, plus the
// actual week's date range, instead of leaving it implied by a UI that
// resets silently overnight.
function weekRangeLabel(weekDates) {
  if (!weekDates?.length) return ''
  const fmt = (iso) => {
    const [y, m, d] = String(iso).split('-').map(Number)
    return `${MONTH_SHORT[(m || 1) - 1]} ${d}`
  }
  return `${fmt(weekDates[0])}–${fmt(weekDates[weekDates.length - 1])}`
}
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Signal Sweep's album reward (album-rules.js): each day's sweep also
 *  brings one new BTS album cover until all 15 are collected. Says so where
 *  the player earns it, and names the cover once today's has landed. */
function albumRewardRow(album, total) {
  if (!album || album.complete) return ''
  const era = album.todayGoalEra ? albumEra(album.todayGoalEra) : null
  return `<div class="side-reward-row${era ? ' is-done' : ''}"><span>Album</span><i>${era ? esc(era.name) : `Complete all ${total} today`}</i><b>+1 cover</b></div>`
}

export function sideMissionsPanel(mission, album = null) {
  const done = Number(mission.todayDoneCount) || 0
  const total = mission.tracks?.length || 4
  const weekGaps = (mission.tracks || []).filter((t) => !t.weeklyDone).length
  const section = el('section', 'side-missions' + (mission.todayDone ? ' is-cleared' : ''))
  // One headline (title + today's count), one rule line, the four tracks, then
  // a reward footer. The full reset schedule is still here, on the compact
  // reset line's tooltip, rather than as a sentence read on every visit.
  // The weekly target (N×) is already in the rule line, so the footer only
  // says where this week stands.
  const weekNote = mission.weekDone ? 'Secured'
    : weekGaps ? `${weekGaps} of ${total} behind` : 'On track'
  section.innerHTML = `
    <div class="side-mission-head">
      <h3>Signal Sweep</h3>
      <span class="side-mission-today${mission.todayDone ? ' is-done' : ''}">${mission.todayDone ? 'Secured today' : `${done}/${total} today`}</span>
    </div>
    <p class="side-mission-rule">Stream each track <b>1×</b> today &middot; <b>${mission.weeklyRequired}×</b> this week</p>
    <div class="side-mission-tracks"></div>
    <div class="side-mission-rewards">
      <div class="side-reward-row${mission.todayDone ? ' is-done' : ''}"><span>Today</span><i>${mission.todayDone ? 'Secured' : `Complete all ${total}`}</i><b>+${mission.xpOnComplete} XP</b></div>
      <div class="side-reward-row${mission.weekDone ? ' is-done' : ''}"><span>This week</span><i>${weekNote}</i><b>+${mission.weeklyXpOnComplete} XP</b></div>
      ${albumRewardRow(album, total)}
      ${deductionRowHtml(mission)}
    </div>
    <p class="side-mission-reset" title="Daily resets at midnight KST · week resets Monday KST · this week: ${esc(weekRangeLabel(mission.weekDates))}">Resets at midnight KST &middot; week ends Monday</p>`

  const list = section.querySelector('.side-mission-tracks')
  for (const track of mission.tracks || []) {
    const pct = Math.min(100, Math.round((track.weeklyTotal / Math.max(1, track.weeklyRequired)) * 100))
    const row = el('button', 'side-mission-track' + (track.todayDone ? ' is-done' : ''))
    row.type = 'button'
    const todayLabel = track.todayDone ? 'Done today' : 'Not streamed today'
    row.setAttribute('aria-label', `${track.name} by ${track.artist}. ${todayLabel}. ${track.weeklyTotal} of ${track.weeklyRequired} this week.`)
    row.innerHTML = `
      ${sweepCoverHtml(track.id, track.name)}
      <span class="side-track-copy"><b>${esc(track.name)}</b><i>${esc(track.artist)} &middot; ${esc(todayLabel)}</i></span>
      <span class="side-track-week">${track.weeklyTotal}/${track.weeklyRequired}</span>
      <span class="side-track-bar"><i style="width:${pct}%"></i></span>`
    row.onclick = () => showOverlay(sideMissionSheet(mission, track.id))
    list.appendChild(row)
  }
  return section
}

function sideMissionSheet(mission, selectedId = null) {
  const weekGaps = (mission.tracks || []).filter((t) => !t.weeklyDone).length
  const sheet = el('div', 'sheet side-mission-sheet')
  sheet.append(
    el('div', 'eyebrow', 'SIGNAL SWEEP'),
    el('h3', '', mission.todayDone ? 'BOTZ signal stabilized' : `${mission.todayDoneCount}/${mission.tracks.length} signals recovered`),
  )
  // Same "what's actually required, and when does it clear" question this
  // whole redesign is answering, just spelled out in full sentences for the
  // detail view: two separate requirements (1× today, 20× this week), two
  // separate clocks (midnight KST, Monday KST), and — since "today" alone
  // doesn't say which today — the actual calendar week this progress
  // belongs to.
  sheet.appendChild(el('div', 'side-sheet-status'))
  const statusRow = sheet.querySelector('.side-sheet-status')
  statusRow.innerHTML = `
    <div class="side-sheet-stat"><span>Today</span><b class="${mission.todayDone ? 'ok' : 'warn'}">${mission.todayDone ? 'SECURED' : 'PENDING'}</b></div>
    <div class="side-sheet-stat"><span>This week</span><b class="${mission.weekDone ? 'ok' : 'warn'}">${mission.weekDone ? 'CLEAR' : `${weekGaps} GAP${weekGaps === 1 ? '' : 'S'}`}</b></div>`
  sheet.appendChild(el('p', 'muted', `Each track needs 1+ stream today <b>and</b> ${mission.weeklyRequired}+ this week — separate requirements, separate clocks. Daily resets at midnight KST; the week (${weekRangeLabel(mission.weekDates)}) resets Monday KST regardless of today's progress.`))
  const days = ['M', 'T', 'W', 'T', 'F', 'S', 'S']
  for (const track of mission.tracks || []) {
    const row = el('div', 'side-sheet-track' + (track.id === selectedId ? ' is-selected' : ''))
    const todayLabel = track.todayDone ? `✓ Done today (${track.todayCount}×)` : 'Not streamed today yet'
    row.innerHTML = `
      <div class="side-sheet-title"><b>${esc(track.name)}</b><span>${track.weeklyTotal}/${track.weeklyRequired} this week</span></div>
      <div class="side-sheet-today ${track.todayDone ? 'ok' : 'warn'}">${esc(todayLabel)}</div>
      <div class="side-sheet-days">${(track.days || []).map((day, index) => `
        <span class="${day.future ? 'future' : day.done ? 'done' : 'miss'}"><i>${days[index]}</i><b>${day.future ? '·' : day.count}</b></span>`).join('')}</div>`
    sheet.appendChild(row)
  }
  sheet.appendChild(el('div', 'dim', mission.todayDone
    ? `Daily clear complete · +${mission.xpOnComplete} XP awarded once`
    : `Finish all four before midnight KST · +${mission.xpOnComplete} XP`))
  if (mission.deduction) {
    const d = mission.deduction
    const unit = d.cells === 1 ? 'Charge Cell is' : 'Charge Cells are'
    sheet.appendChild(el('div', 'dim', `Miss any track by midnight KST and ${d.cells} ${unit} deducted (${esc(SWEEP_MODE_LABEL[d.mode] || 'Easy')} mode), once late plays have had 48 hours to arrive. Your balance never goes below 0.`))
  }
  sheet.appendChild(el('div', 'dim', mission.weekDone
    ? `Weekly clear complete · +${mission.weeklyXpOnComplete} XP awarded once`
    : `Hit ${mission.weeklyRequired}× on all four before Monday · +${mission.weeklyXpOnComplete} XP`))
  const close = el('button', 'btn btn-ghost', 'Close')
  close.onclick = hideOverlay
  sheet.appendChild(close)
  return sheet
}
