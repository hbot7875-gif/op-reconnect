// The four collapsible sections inside the ARMY Bomb's Red Zone sheet:
// Streaming pace, Your defence, Community goal, Streaming tools. Only one is
// open at a time. Every number comes from the live payload (state.bomb.defuse)
// or the agent's own counted plays (getRedZoneDefence) — nothing is
// estimated beyond the clearly labelled pace projection, and missing data
// says so instead of showing a guess.

import { el, esc, showOverlay } from './state.js'
import { call } from './api.js'
import { getAgentNo } from './session.js'
import { personalSignalCopy, redZoneTargetEntries } from './red-zone-ui.js'
import { boraMeterSheet, agentChargeSheet } from './agent-charge.js'
import { bombHealthStatus } from './agent-charge-health.js'
import { openSignalLog } from './settings-streams.js'
import { openRedZoneShare } from './share.js'
import { openPlaylistVault } from './playlist-vault-sheet.js'
import { syncNow } from './ui-hud.js'
import { paceView, sharePerArmy, PACE_LABEL } from '../supabase/functions/op-reconnect/lib/red-zone-pace.js'

const n = (v) => Number(v || 0).toLocaleString()
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

function ago(iso, nowMs = Date.now()) {
  const ms = Date.parse(iso || '')
  if (!Number.isFinite(ms)) return null
  const min = Math.max(0, Math.round((nowMs - ms) / 60000))
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  const h = Math.floor(min / 60)
  return h < 24 ? `${h}h ${min % 60 ? `${min % 60}m ` : ''}ago` : `${Math.floor(h / 24)}d ago`
}

const SOURCE_NAMES = { listenbrainz: 'ListenBrainz', direct: 'Pano / Web Scrobbler', statsfm: 'stats.fm', musicat: 'Musicat' }

/** City-screen one-liner: "Behind pace · 120/hr now · 260/hr needed". */
export function paceLine(defuse, nowMs = Date.now()) {
  const v = paceView(defuse, Math.floor(nowMs / 1000))
  return {
    ...v,
    text: v.current == null
      ? `Measuring pace · ${n(v.required)}/hr needed`
      : `${n(v.current)}/hr now · ${n(v.required)}/hr needed`,
    label: v.status ? PACE_LABEL[v.status] : null,
  }
}

function row(label, value) {
  return `<div class="rz-stat-line"><span>${esc(label)}</span><b>${value}</b></div>`
}

function section(id, title, peek, build) {
  const d = el('details', 'rz-sec')
  d.dataset.sec = id
  d.setAttribute('name', 'rz-sec')
  d.innerHTML = `<summary><span class="rz-sec-title">${esc(title)}</span><span class="rz-sec-peek">${peek}</span></summary>`
  const body = el('div', 'rz-sec-body')
  d.appendChild(body)
  let built = false
  d.addEventListener('toggle', () => {
    if (!d.open) return
    // One open at a time, also where <details name> isn't supported yet.
    for (const other of d.parentElement?.querySelectorAll('details.rz-sec[open]') || []) {
      if (other !== d) other.open = false
    }
    if (!built) { built = true; build(body) }
  })
  return d
}

function paceSection(d) {
  const v = paceLine(d)
  const peek = v.label ? `<i class="rz-pace-chip is-${v.status}">${v.label}</i>` : '<i class="rz-pace-chip">Measuring</i>'
  return section('pace', 'Streaming pace', peek, (body) => {
    const p = v.projection
    const projected = !p ? 'Not enough data yet'
      : p.finishSec ? `100% by ${clock(p.finishSec * 1000)}`
      : `${n(p.endPercent)}%`
    body.innerHTML = row('Current', v.current == null ? 'Not enough data yet' : `${n(v.current)} streams/hr`)
      + row('Needed', v.required ? `${n(v.required)} streams/hr` : 'Goal reached')
      + row('Estimated finish', projected)
    const note = !d.pace ? 'Pace appears after the next City update. Some plays may arrive late.'
      : 'Based on recent streams. Some plays may arrive late.'
    body.appendChild(el('p', 'dim rz-sec-note', esc(note)))
  })
}

function defenceSection(state, d) {
  const signal = personalSignalCopy(d.yourStreams, d.minimumStreams)
  const rank = d.defenderRanking?.yourRank
  const peek = `${n(d.yourStreams)}${rank ? ` · #${Number(rank.rank)}` : ''}`
  return section('defence', 'Your defence', esc(peek), (body) => {
    const missing = Math.max(0, d.minimumStreams - d.yourStreams)
    body.innerHTML = row('Counted streams', `${n(d.yourStreams)}${signal.qualified ? '' : ` · ${missing} more to earn XP`}`)
      + row('Rank', rank ? `#${Number(rank.rank)}` : 'Not ranked yet')
      + '<div class="rz-defence-live"><p class="dim rz-sec-note">Checking your counted plays…</p></div>'
    const live = body.querySelector('.rz-defence-live')
    // Personal charge and the Bora meter: off the City screen during a Red
    // Zone, one tap away here (each opens its own existing sheet).
    const charge = state.agentCharge || {}
    const hours = Math.max(0, Number(charge.hoursRemaining) || 0)
    const neverFed = !charge.isDark && hours <= 0
    const health = bombHealthStatus(charge.feedHealth, { neverCharged: neverFed })
    const chargeRow = el('button', 'rz-stat-line rz-row-btn',
      `<span>Personal charge</span><b>${charge.isDark ? 'Dark' : neverFed ? 'Empty' : `${Math.round(hours)}h left`}</b>`)
    chargeRow.type = 'button'
    chargeRow.onclick = () => showOverlay(agentChargeSheet())
    const extras = el('div', 'rz-defence-extras')
    extras.appendChild(chargeRow)
    if (health) {
      const bora = el('button', 'rz-stat-line rz-row-btn',
        `<span>Bora meter</span><b>${esc(health.label.charAt(0) + health.label.slice(1).toLowerCase())} · ${esc(health.detail.toLowerCase())}</b>`)
      bora.type = 'button'
      bora.onclick = () => showOverlay(boraMeterSheet(charge.feedHealth, { neverCharged: neverFed }))
      extras.appendChild(bora)
    }
    body.appendChild(extras)
    call('getRedZoneDefence', { agentNo: getAgentNo() }).then((res) => {
      if (!res?.success || !res.active) {
        live.innerHTML = `<p class="dim rz-sec-note">${res?.success ? 'This Red Zone has ended.' : "Couldn't load your counted plays — try again in a moment."}</p>`
        return
      }
      const last = res.plays?.[0]
      live.innerHTML = row('Last counted stream', last ? `${esc(ago(last.at))} · ${esc(last.track)}` : 'None yet')
        + row('Tracking', !res.source ? 'Not linked'
          : `${esc(SOURCE_NAMES[res.source] || res.source)} · ${res.lastSeenAt ? `heard ${esc(ago(res.lastSeenAt))}` : 'nothing heard yet'}`)
      if (res.plays?.length) {
        const more = el('details', 'rz-plays')
        more.innerHTML = '<summary>View stream history</summary>'
        const list = el('ol', 'rz-play-list')
        for (const p of res.plays) {
          list.appendChild(el('li', '', `<span>${esc(p.track)}</span><time>${esc(clock(Date.parse(p.at)))}</time>`))
        }
        more.appendChild(list)
        body.appendChild(more)
      }
      if (res.countedStreams !== res.recordedStreams) {
        body.appendChild(el('p', 'dim rz-sec-note', `${n(res.countedStreams - res.recordedStreams)} newer play${res.countedStreams - res.recordedStreams === 1 ? '' : 's'} will join the City total on the next recount.`))
      }
    }).catch(() => {
      live.innerHTML = '<p class="dim rz-sec-note">Couldn\'t load your counted plays — try again in a moment.</p>'
    })
  })
}

function communitySection(d) {
  const left = Math.max(0, d.target - d.progress)
  return section('community', 'Community goal', `${n(left)} left`, (body) => {
    const defenders = Math.max(1, Number(d.defenderAgents) || 0)
    const max = Math.max(50, defenders * 5)
    body.innerHTML = `
      <div class="rz-calc">
        <div class="rz-calc-out"><span></span></div>
        <input class="rz-calc-range" type="range" min="1" max="${max}" step="1" value="${defenders}" aria-label="Number of ARMYs helping">
      </div>
      <p class="dim rz-sec-note">Just an estimate, not a personal target.</p>`
    const range = body.querySelector('.rz-calc-range')
    const line = body.querySelector('.rz-calc-out span')
    const paint = () => {
      const s = sharePerArmy(d.progress, d.target, range.value)
      line.textContent = left
        ? `If ${n(s.people)} ARMY${s.people === 1 ? '' : 's'} help, that's about ${n(s.each)} more stream${s.each === 1 ? '' : 's'} each.`
        : 'The goal is reached.'
    }
    range.oninput = paint
    paint()
  })
}

function toolsSection(state, d) {
  const songs = redZoneTargetEntries(d)
  return section('tools', 'Streaming tools', '', (body) => {
    // Playlists open searched for this event's song; the tracking check is
    // the existing "What the network is hearing" stream check.
    const playlists = el('button', 'rz-tool', 'Find playlists')
    playlists.onclick = () => openPlaylistVault({ view: 'community', query: songs[0]?.name || '' })
    const check = el('button', 'rz-tool', 'Check tracking')
    check.onclick = () => openSignalLog()
    const sync = el('button', 'rz-tool', 'Sync streams')
    sync.onclick = () => syncNow(state)
    const backup = el('button', 'rz-tool rz-backup', 'Share Red Zone')
    backup.onclick = () => showOverlay(openRedZoneShare(state))
    body.append(playlists, check, sync, backup)
  })
}

/** The four sections; `open` names the one to start expanded. */
export function redZoneSections(state, d, { open = null } = {}) {
  const wrap = el('div', 'rz-secs')
  wrap.append(paceSection(d), defenceSection(state, d), communitySection(d), toolsSection(state, d))
  if (open) {
    const target = wrap.querySelector(`details.rz-sec[data-sec="${open}"]`)
    if (target) target.open = true
  }
  return wrap
}
