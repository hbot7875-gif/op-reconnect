// District mission board + restoration cascade — shared by screen-district.js
// for the currently-active district. The scene/stage shell itself now lives
// in screen-district.js, since every district status (not just "active") gets
// its own full screen there.

import { el, esc, showOverlay, hideOverlay, getState, setState, toast } from './state.js'
import { rcIcon } from './reconnect-icons.js'
import { openPlaylist, remaining, dailyPace, formatLocalDateTime } from './playlist.js'
import { call } from './api.js'
import { getAgentNo } from './session.js'
import { openProgressSheet } from './ui-hud.js'
import { trackEngagement } from './engagement.js'
import { cardNameHtml } from './agent-card.js'
export { districtFraction } from './district-progress.js'

/** One "stream this, n of m times" row — the whole game's core loop in a
 *  single component. Flat and identical for tracks and album passes, because
 *  that's the one thing a player checks every day and it should never take
 *  more than a glance. A finished row drops its bar and sub-line entirely —
 *  a full 100% bar says nothing a checkmark doesn't already say, and it was
 *  most of what made completed rows as visually loud as unfinished ones. */
/** `backup` is districts.ts's own {ownProgress, bonus, originalTarget} — present
 *  only while a Backup Pass helper is active (or their credit is banked). The
 *  server has always sent it; without showing it, a helper joining looked like
 *  the target mysteriously jumping (26 -> 32) with nothing to explain it. */
/** Both ways a backed-up goal can finish, said out loud.
 *
 *  districts.ts completes it on `total >= originalTarget || pooled >=
 *  boostedTarget` — the raised number is an EXTRA route, never a
 *  replacement. The row only ever showed the raised target, which reads as a
 *  punishment when a helper joins and then contributes almost nothing: an
 *  owner sitting on 205 saw "205 / 300" and reasonably concluded a near-idle
 *  helper had set them back 50 streams. They hadn't — 250 of their own still
 *  finishes it. Printing both numbers is the whole fix.
 *
 *  Track goals send ownProgress, album goals send ownPasses (districts.ts) —
 *  read either, or the album row prints "you undefined". */
function backupLine(backup, target) {
  const own = backup.ownProgress ?? backup.ownPasses ?? 0
  const split = `you ${own} + helper ${backup.bonus}`
  // target > originalTarget means a helper is active. Equal means their
  // credit is already banked and the bar is back to the original number.
  const how = target > backup.originalTarget
    ? `${target} together, or ${backup.originalTarget} on your own`
    : `${backup.originalTarget} to finish`
  return `<div class="gr-backup"><span class="grb-tag">🤝 Backup</span><span class="grb-split">${split} · ${how}</span></div>`
}

function goalRow(label, sub, progress, target, done, unit, backup = null) {
  const pct = Math.min(100, Math.round((progress / Math.max(1, target)) * 100))
  const row = el('div', 'goal-row' + (done ? ' done' : '') + (backup ? ' has-backup' : ''))
  row.innerHTML = `
    <div class="gr-top">
      <span class="gr-name">${esc(label)}</span>
      <span class="gr-count">${done ? '✓ done' : `${progress}<i>/${target}</i>`}</span>
    </div>
    ${done ? '' : `<div class="gr-bar" role="progressbar" aria-label="${esc(label)} progress" aria-valuemin="0" aria-valuemax="${target}" aria-valuenow="${Math.min(target, progress)}"><div class="gr-fill" style="width:${pct}%"></div></div>`}
    ${sub ? `<div class="gr-sub">${sub}</div>` : ''}
    ${backup ? backupLine(backup, target) : ''}
  `
  if (unit && !done) row.querySelector('.gr-count').insertAdjacentHTML('beforeend', ` <i>${unit}</i>`)
  return row
}

/** A mission-group header inline in the checklist itself — "Track Mission",
 *  "Album Mission", "ReConnect Quest" — so the grouping that used to live
 *  behind a separate Weekly Mission Board tap (now removed: it only ever
 *  repeated the same three counts a scroll down already shows) is visible
 *  in the one place a player is actually looking. */
function missionSection(icon, label, done, total) {
  const head = el('div', 'board-head mission-section')
  // `icon` is a Lucide icon key (reconnect-icons.js), drawn as a line icon.
  head.innerHTML = `
    <span class="board-title">${rcIcon(icon)}${esc(label)}</span>
    <span class="board-count${total > 0 && done === total ? ' all' : ''}">${done}/${total} done</span>
  `
  return head
}

/** Unfinished first, finished last — the order both missions use. */
const unfinishedFirst = (items) => [...items].sort((a, b) => (a.done === b.done ? 0 : a.done ? 1 : -1))

/** One song in the Track Mission grid: its name (wrapping freely), plays so
 *  far over plays needed, and a thin bar. No card, border or background —
 *  spacing and type separate the songs. */
function trackCell(g) {
  const pct = Math.min(100, Math.round((g.progress / Math.max(1, g.target)) * 100))
  const cell = el('div', 'track-cell' + (g.done ? ' done' : '') + (g.backup ? ' has-backup' : ''))
  cell.innerHTML = `
    <span class="tc-name">${esc(g.label)}</span>
    <span class="tc-count">${g.done ? '✓ done' : `${g.progress}<i>/${g.target}</i>`}</span>
    ${g.done ? '' : `<div class="tc-bar" role="progressbar" aria-label="${esc(g.label)} progress" aria-valuemin="0" aria-valuemax="${g.target}" aria-valuenow="${Math.min(g.target, g.progress)}"><i style="width:${pct}%"></i></div>`}
    ${g.backup ? backupLine(g.backup, g.target) : ''}
  `
  return cell
}

/** One album in the Album Mission list: a compact row (name, passes, bar)
 *  that opens underneath to show the songs still needed for the next pass.
 *  The full per-song checklist stays one more tap away. */
function albumRow(a) {
  const pct = Math.min(100, Math.round((a.passesDone / Math.max(1, a.target)) * 100))
  const need = a.done ? [] : (a.nextPassTracks || [])
  const row = el('div', 'album-row' + (a.done ? ' done' : '') + (a.backup ? ' has-backup' : ''))
  const head = el('button', 'ar-head')
  head.type = 'button'
  head.innerHTML = `
    <span class="ar-name">${esc(a.label)}</span>
    <span class="ar-count">${a.done ? '✓ done' : `${a.passesDone}<i>/${a.target} passes</i>`}</span>
    <span class="ar-chev" aria-hidden="true">›</span>
    ${a.done ? '' : `<div class="ar-bar" role="progressbar" aria-label="${esc(a.label)} passes" aria-valuemin="0" aria-valuemax="${a.target}" aria-valuenow="${Math.min(a.target, a.passesDone)}"><i style="width:${pct}%"></i></div>`}
  `
  head.setAttribute('aria-expanded', 'false')
  row.appendChild(head)
  if (a.backup) row.insertAdjacentHTML('beforeend', backupLine(a.backup, a.target))
  const more = el('div', 'ar-more')
  more.hidden = true
  more.innerHTML = need.length
    ? `<span class="ar-more-label">For the next pass</span>
       <ul class="ar-need">${need.map((t) => `<li><span>${esc(t.label)}</span><b>×${t.need}</b></li>`).join('')}</ul>`
    : `<span class="ar-more-label">${a.done ? 'Every pass is complete.' : 'Every song has enough plays for the next pass — it counts on the next sync.'}</span>`
  if (a.tracks?.length) {
    const all = el('button', 'ar-all', 'See every song ›')
    all.type = 'button'
    all.onclick = (e) => { e.stopPropagation(); showOverlay(albumDetailSheet(a)) }
    more.appendChild(all)
  }
  row.appendChild(more)
  head.onclick = () => {
    more.hidden = !more.hidden
    head.setAttribute('aria-expanded', String(!more.hidden))
    row.classList.toggle('is-open', !more.hidden)
  }
  return row
}

/** The "extend or reset" choice for an attempt whose deadline has passed
 *  while its owner still holds an Extension Charge — the server keeps the
 *  attempt waiting on this answer (districts.ts's lapseChoiceOpen) instead
 *  of resetting it outright. Shared by the board card and the one-time
 *  prompt main.js opens, so both say and do exactly the same thing. */
export function lapseChoice(d, { onDone } = {}) {
  const lapse = d.lapsed
  const box = el('div', 'lapse-choice')
  const ends = formatLocalDateTime(lapse.choiceEndsAt)
  box.innerHTML = `
    <div class="lapse-title">⏳ Time ran out on this district</div>
    <p class="lapse-copy">Your progress is still here. Use 1 Extension Charge for 3 more days starting now, or reset and start any district fresh.${ends ? ` If you don't choose by ${esc(ends)} (your time), it resets on its own.` : ''}</p>
  `
  const actions = el('div', 'lapse-actions')
  const extendBtn = el('button', 'btn btn-primary',
    `Extend +3 days · ${lapse.charges} left`)
  const resetBtn = el('button', 'btn btn-ghost', 'Reset district')
  const msg = el('div', 'board-extend-msg')
  const busy = (on) => { extendBtn.disabled = on; resetBtn.disabled = on }
  const after = async (text) => {
    toast(text)
    onDone?.()
    const fresh = await call('getGameState', { agentNo: getAgentNo() })
    if (fresh.success) setState(fresh)
  }
  extendBtn.onclick = async () => {
    busy(true)
    const res = await call('extendDistrictDeadline', { agentNo: getAgentNo(), districtId: d.id })
    if (res.success) return after('Deadline extended — 3 more days from now')
    msg.textContent = res.error === 'already_expired' ? 'Too late to extend — this district can only be reset now.'
      : res.error === 'no_extension_charges' ? 'No Extension Charges left — earn one by leveling up.'
      : "Couldn't extend — try again."
    busy(false)
  }
  resetBtn.onclick = async () => {
    if (!window.confirm("Reset this district?\n\nIts progress is cleared and you can start any district fresh. This can't be undone.")) return
    busy(true)
    const res = await call('resetLapsedDistrict', { agentNo: getAgentNo(), districtId: d.id })
    if (res.success) return after("District reset — start any district when you're ready")
    msg.textContent = "Couldn't reset — try again."
    busy(false)
  }
  actions.append(extendBtn, resetBtn)
  box.append(actions, msg)
  return box
}

/** opts.reconnectBox — the interactive panel screen-district.js already
 *  built for this district's reconnect goal (open/invite/accept/decline),
 *  handed in so it can be slotted into the checklist's own Track → Album →
 *  ReConnect order instead of appended after the shelf, dead last on the
 *  whole page. It starts empty and paints itself in once its own
 *  getReconnectMission call resolves, so it's safe to insert synchronously. */
export function renderBoard(board, d, opts = {}) {
  // ReConnect owns a live chat composer. Move the existing node out before
  // rebuilding the mission checklist so a routine data refresh cannot
  // destroy its focused input or draft.
  if (opts.reconnectBox?.isConnected) opts.reconnectBox.remove()
  board.innerHTML = ''

  const goals = [...(d.trackGoals || [])]
  const albums = d.albums || []
  const reconnect = d.reconnect || null
  const doneCount = goals.filter((g) => g.done).length + albums.filter((a) => a.done).length + (reconnect?.done ? 1 : 0)
  const totalCount = goals.length + albums.length + (reconnect ? 1 : 0)

  const head = el('div', 'board-head')
  head.innerHTML = `
    <span class="board-title">District missions</span>
    <span class="board-count${doneCount === totalCount ? ' all' : ''}">${doneCount}/${totalCount} done</span>
  `
  board.appendChild(head)

  // A lapsed attempt has one job left: extend or reset. The queue, deadline
  // and in-window extension below would all be talking about a clock that
  // has already run out, so they give way to the choice.
  if (d.lapsed) {
    board.appendChild(lapseChoice(d))
    if (opts.vaultBox) board.appendChild(opts.vaultBox)
  }

  // The queue belongs here too — this is the screen you're on when you're
  // about to go stream. Renamed from "Run the 148 Protocol": this is an
  // action for finishing goals, not a thing carried around in the Pack, so
  // it reads as one now. It's also the strongest thing on the screen: the
  // one card whose whole job is "what do I do right now", so it carries the
  // deadline/pace line itself instead of splitting that into a banner above
  // it — one status block, not two that have to be read together.
  const left = remaining({ activeDistrict: d })
  const pace = dailyPace({ activeDistrict: d })
  if (d.lapsed) {
    // The choice above replaces the queue and deadline block.
  } else if (left.length) {
    const totalNeed = left.reduce((a, x) => a + x.need, 0)
    const bits = [`${totalNeed} play${totalNeed === 1 ? '' : 's'} remaining`]
    if (pace.perTrack.length) {
      bits.push(pace.totalMoreToday > 0 ? `${pace.totalMoreToday} more today` : "Today's pace complete")
    }
    if (typeof d.daysLeft === 'number') {
      const exact = formatLocalDateTime(d.expiresAt)
      bits.push(d.daysLeft <= 1
        ? `Final day${exact ? ` — ends ${exact}` : ''}`
        : `District deadline: ${d.daysLeft} days left`)
    }
    const urgent = typeof pace.daysLeft === 'number' && pace.daysLeft <= 2
    const q = el('button', 'queue-btn' + (urgent ? ' is-urgent' : ''), `
      <span class="qb-title">${rcIcon('listMusic')}Build today's queue</span>
      <span class="qb-meta">${bits.join(' &middot; ')}</span>
    `)
    q.onclick = () => {
      trackEngagement('queue_built', { screen: 'district', districtId: d.id })
      showOverlay(openPlaylist(getState() || { activeDistrict: d }))
    }
    board.appendChild(q)
  } else if (typeof d.daysLeft === 'number') {
    // Nothing left to queue (goals met, waiting on something else, e.g. the
    // reconnect goal) — the deadline still matters, just with no CTA to ride
    // along with.
    const urgent = d.daysLeft <= 2
    const exact = formatLocalDateTime(d.expiresAt)
    const text = d.daysLeft <= 1 ? `<b>Final day</b>${exact ? ` — ends ${esc(exact)} (your time)` : ''}`
      : `<b>${d.daysLeft} days</b> left to restore this district`
    board.appendChild(el('div', 'board-deadline' + (urgent ? ' is-urgent' : ''), `<span class="deadline-kind">District deadline</span><span>⏳ ${text}</span>`))
  }

  // A rescue when the clock is genuinely about to run out, spending one
  // earned Extension Charge (a rare level-up reward — see
  // migrations/057_rc_deadline_extension_charges.sql, which replaced Fuel
  // for this exact purpose since nothing ever read or spent Fuel). Same
  // urgent (≤2 days) window as the deadline text above, in both the "still
  // streaming" and "waiting on something else" cases — this is exactly the
  // moment an agent close to finishing (see AGENT077, 99/100 combined
  // ReConnect streams when her deadline hit) needs it most.
  const urgentDeadline = typeof d.daysLeft === 'number' && d.daysLeft <= 2
  const charges = getState()?.player?.deadlineExtensionCharges || 0
  if (urgentDeadline && !d.deadlineExtended && !d.lapsed) {
    const extendRow = el('div', 'board-extend')
    const extendBtn = el('button', 'btn btn-ghost',
      charges > 0 ? `⏳ Extend deadline +3 days (${charges} charge${charges === 1 ? '' : 's'})` : '⏳ Extend deadline +3 days (0 charges)')
    extendBtn.disabled = charges < 1
    const extendMsg = el('div', 'board-extend-msg')
    if (charges < 1) {
      extendMsg.append('Earn one by leveling up. ')
      const rewardLink = el('button', 'inline-action', 'See next Level reward')
      rewardLink.onclick = () => openProgressSheet(getState())
      extendMsg.appendChild(rewardLink)
    }
    extendBtn.onclick = async () => {
      // A one-time, non-refundable spend of a rare reward — easy to tap by
      // accident right next to the deadline banner it sits under (reported
      // live: an agent burned their charge here without meaning to). One
      // confirm, same pattern screen-district.js's Remove/Leave buttons
      // already use for their own irreversible actions.
      if (!window.confirm(`Spend 1 Extension Charge for +3 days on this district?\n\nYou have ${charges} charge${charges === 1 ? '' : 's'} — this can't be undone once used here.`)) return
      extendBtn.disabled = true
      const res = await call('extendDistrictDeadline', { agentNo: getAgentNo(), districtId: d.id })
      if (res.success) {
        toast('Deadline extended — 3 more days')
        const fresh = await call('getGameState', { agentNo: getAgentNo() })
        if (fresh.success) setState(fresh)
      } else {
        extendMsg.textContent = res.error === 'already_extended' ? "You've already used this district's extension."
          : res.error === 'too_early' ? 'Only available in the final 2 days.'
          : res.error === 'no_extension_charges' ? 'Earn one by leveling up.'
          : "Couldn't extend — try again."
        extendBtn.disabled = false
      }
    }
    extendRow.append(extendBtn, extendMsg)
    if (reconnect && !reconnect.done) {
      extendRow.appendChild(el('div', 'board-extend-note', 'Extends this district only. An open ReConnect team mission keeps its own expiry.'))
    }
    board.appendChild(extendRow)
  }

  if (opts.vaultBox && !d.lapsed) board.appendChild(opts.vaultBox)

  // Track Mission: every song visible at once, in a flat two-column grid.
  if (goals.length) {
    const trackCard = el('div', 'card goal-card is-tracks')
    trackCard.appendChild(missionSection('music', 'Track Mission', goals.filter((g) => g.done).length, goals.length))
    const grid = el('div', 'track-grid')
    for (const g of unfinishedFirst(goals)) grid.appendChild(trackCell(g))
    trackCard.appendChild(grid)
    board.appendChild(trackCard)
  }

  if (albums.length) {
    // Album Mission: every album as a compact row; tap one to see the songs
    // it still needs, right underneath.
    const albumCard = el('div', 'card goal-card is-albums')
    albumCard.appendChild(missionSection('disc', 'Album Mission', albums.filter((a) => a.done).length, albums.length))
    const list = el('div', 'album-list')
    for (const a of unfinishedFirst(albums)) list.appendChild(albumRow(a))
    albumCard.appendChild(list)
    if (d.chargeCellProgress) {
      const c = d.chargeCellProgress
      const pct = Math.min(100, Math.round((c.streams / Math.max(1, c.required)) * 100))
      albumCard.appendChild(el('div', 'cell-progress', `
        <div class="cell-progress-head">
          <span>⚡ Next Charge Cell</span>
          <b>${c.streams}/${c.required}</b>
        </div>
        <div class="cell-progress-bar" role="progressbar" aria-label="Progress toward next Charge Cell" aria-valuemin="0" aria-valuemax="${c.required}" aria-valuenow="${c.streams}"><i style="width:${pct}%"></i></div>
        <div class="cell-progress-left">${c.remaining} more Album Goal stream${c.remaining === 1 ? '' : 's'} · your goal total stays counted</div>
      `))
    }
    board.appendChild(albumCard)
  }

  // Last, after both Track and Album Mission — not sandwiched between them.
  // It's still its own clearly-labeled section, just following the same
  // Track → Album → ReConnect reading order as the rest of the checklist.
  if (reconnect) {
    if (reconnect.skipped) {
      const skippedCard = el('div', 'card goal-card')
      skippedCard.appendChild(missionSection('skip', 'ReConnect Quest', 1, 1))
      skippedCard.appendChild(goalRow(
        'ReConnect Quest · Skipped',
        'Not completed · finish Track and Album to restore this district',
        1, 1, true,
      ))
      board.appendChild(skippedCard)
    } else if (reconnect.done) {
      // Name who it was completed with. The interactive panel already says
      // this ("Done — you teamed up with X"), but that panel only exists
      // while reconnect.done is still false — the instant a poll reports it
      // complete, the checklist swaps straight to this static row and the
      // panel (and its message) never renders again. In the ordinary case
      // that's not a brief flash, it's the ENTIRE lifetime of the message:
      // resolveReconnectStatus reports done:true starting the very same poll
      // the mission's status flips to 'complete' server-side, so there is no
      // separate poll where reconnectBox gets built with a still-open
      // mission that then resolves to complete client-side. A player asking
      // "does it just show a tick mark?" was accurately describing what they
      // saw — the data (reconnect.mission.participants) was always in the
      // response, just never read here.
      const others = (reconnect.mission?.participants || []).filter((p) => !p.isMe && p.status === 'joined')
      const withWho = others.length ? `With ${others.map(cardNameHtml).join(' and ')}` : ''
      const doneCard = el('div', 'card goal-card')
      doneCard.appendChild(missionSection('handshake', 'ReConnect Quest', 1, 1))
      doneCard.appendChild(goalRow('🤝 ReConnect Quest', withWho, 1, 1, true))
      board.appendChild(doneCard)
    } else if (opts.reconnectBox) {
      board.appendChild(opts.reconnectBox)
    }
  }

  if (d.files?.length) {
    const filesRow = el('div', 'files-row')
    for (const f of d.files) {
      const chip = el('button', 'file-chip' + (f.revealed ? ' revealed' : ''),
        f.revealed ? `📂 ${esc(f.title)}` : '🔒 Encrypted')
      if (f.revealed) chip.onclick = () => openFile(f)
      else chip.disabled = true
      filesRow.appendChild(chip)
    }
    board.appendChild(filesRow)
  }
}

/** Every track in an album goal, tapped open from its "X passes" summary
 *  row — the summary alone can't show more than a couple of struggling
 *  tracks without turning into a wall of text, but a player who's stuck
 *  wants the whole checklist, not just a sample of it. */
function albumDetailSheet(a) {
  const sheet = el('div', 'sheet')
  sheet.appendChild(el('div', 'eyebrow', '💿 ALBUM MISSION'))
  sheet.appendChild(el('div', 'pl-title', esc(a.label)))
  sheet.appendChild(el('p', 'muted', `${a.passesDone}/${a.target} passes — every track needs ${a.target} plays each to count toward a pass.`))

  const list = el('div', 'card')
  for (const t of a.tracks || []) {
    const row = el('div', 'album-track-row' + (t.done ? ' done' : ''))
    row.innerHTML = `
      <span>${t.done ? '✓ ' : ''}${esc(t.label)}</span>
      <span class="atr-count">${t.have}<i>/${t.target}</i></span>
    `
    list.appendChild(row)
  }
  sheet.appendChild(list)

  const close = el('button', 'btn btn-ghost', 'Close')
  close.onclick = hideOverlay
  sheet.appendChild(close)
  return sheet
}

function openFile(f) {
  const sheet = el('div', 'sheet')
  sheet.append(
    el('div', 'eyebrow', 'CLASSIFIED FILE'),
    el('h3', '', esc(f.title)),
    el('div', 'file-body', esc(f.body || '')),
  )
  const close = el('button', 'btn btn-ghost', 'Close')
  close.onclick = hideOverlay
  sheet.appendChild(close)
  showOverlay(sheet)
}

// The restoration moment now lives in celebrate.js — it needs the district's
// own scene to relight, which a plain sheet couldn't do.
