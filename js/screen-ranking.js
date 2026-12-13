// Rankings — codename, level and XP for every agent, split by streaming
// mode. Modes scale both goal targets AND the streams-per-XP rate
// (screen-settings.js: "bigger targets and slower XP per goal stream" — the
// 5/10/15/20/30 mode ladder), so a six-account hard-mode agent and
// a one-device easy-mode agent are playing different games in two ways now,
// not directly comparable. Each mode gets its own board; "All" is for
// bragging rights only and says so.

import { socialLineHtml } from './social-line.js'
import './agent-card.js'
import { badgeThumb } from './badge-art.js'
import { isFramedArt } from './badge-frames.js'
import { photoOnlyCached, swapToPhotoOnly } from './badge-photo-only.js'
import { call } from './api.js'
import { el, esc } from './state.js'
import { getAgentNo } from './session.js'
import { badgeById } from './badges.js'
import { navIcon } from './nav-icons.js'
import { creatorPinsHtml } from './creator-pins.js'
import { tagPinsHtml } from './community-pins.js'

const TABS = [
  { key: 'all', label: 'All' },
  { key: 'exam', label: 'School/Exam' },
  { key: 'easy', label: 'Easy' },
  { key: 'steady', label: 'Easy+' },
  { key: 'medium', label: 'Medium' },
  { key: 'hard', label: 'Hard' },
]

let cache = null
let activeTab = 'all'

export function renderRanking(container, state) {
  container.innerHTML = ''
  const wrap = el('div', 'rank-screen')

  wrap.appendChild(el('div', 'pack-head', `
    <span class="pack-eyebrow"><span class="rank-title-icon" aria-hidden="true">${navIcon('ranks')}</span> Rankings</span>
    <span class="pack-name">Who's leading the network</span>
  `))

  const tabs = el('div', 'rank-tabs')
  for (const t of TABS) {
    const btn = el('button', 'rank-tab' + (activeTab === t.key ? ' sel' : ''), esc(t.label))
    btn.onclick = () => { activeTab = t.key; renderRanking(container, state) }
    tabs.appendChild(btn)
  }
  wrap.appendChild(tabs)

  const body = el('div', 'rank-body')
  wrap.appendChild(body)
  container.appendChild(wrap)

  if (cache) paintList(body, cache, state)
  else body.appendChild(el('p', 'muted', 'Reading the network…'))

  call('getLeaderboard', { agentNo: getAgentNo() }).then((res) => {
    if (!res.success) {
      body.innerHTML = ''
      body.appendChild(el('p', 'muted', esc(res.error || "Couldn't reach the network")))
      return
    }
    cache = res.agents
    paintList(body, cache, state)
  })
}

function paintList(body, agents, state) {
  body.innerHTML = ''
  const mine = state?.player?.codename

  const rows = activeTab === 'all' ? agents : agents.filter((a) => a.mode === activeTab)
  if (!rows.length) {
    body.appendChild(el('p', 'muted', activeTab === 'all'
      ? 'No agents on the board yet.'
      : `Nobody's playing ${MODE_LABEL[activeTab] || activeTab} yet. Switch modes in the header to claim it.`))
    return
  }

  const list = el('div', 'rank-list')
  rows.forEach((a, i) => {
    const place = i + 1
    const badge = badgeById(a.equippedBadgeId)
    const collectionBadge = a.equippedBadgeArtwork || null
    const fullArt = a.equippedBadgeArtwork?.artworkUrl || null
    // A Polaroid badge shows just the photo inside its frame, like any other
    // badge (badge-photo-only.js); the whole Polaroid until that cut is ready.
    const frame = fullArt && isFramedArt(collectionBadge?.artFrame) ? collectionBadge.artFrame : null
    const photoOnlySrc = frame ? photoOnlyCached(fullArt, frame) : null
    const badgeArt = fullArt
    const hasEquippedBadge = !!(badgeArt || collectionBadge || badge)
    const isMe = a.codename === mine
    // Places 1-3 keep their prestige through a solid gold, silver or bronze
    // ring and a coloured number (reconnect.css, .is-p1/2/3) rather than
    // emoji medals, which every phone draws differently.
    const row = el('div', 'rank-row'
      + (isMe ? ' is-me' : '')
      + (place <= 3 ? ` is-top is-p${place}` : '')
      + (a.cardKey ? ' has-card' : ''))
    // Tap a row to open that agent's Agent Card (agent-card.js). The card
    // key is all the board carries; never an agent number.
    if (a.cardKey) {
      row.dataset.card = a.cardKey
      row.setAttribute('role', 'button')
      row.tabIndex = 0
      row.setAttribute('aria-label', `Open ${a.codename}'s Agent Card, rank ${place}`)
    }
    // "You" is its own element so it stays visible when a long codename
    // truncates, instead of being cut off as part of the name's text.
    // Tag pins (community-pins.js) sit right after the codename and never
    // add height: the name truncates first, the 16px pins stay whole. The
    // board sends the agent's first two chosen tags ([code, stars]); an
    // older cached board still carries { b, p } creator stars.
    const pins = a.pins ? tagPinsHtml(a.pins) : creatorPinsHtml(a.creator)
    const name = isMe
      ? `<span class="rank-name-row"><span class="rank-name-line"><span class="rank-name">${esc(a.codename)}</span>${pins}</span><span class="rank-you">You</span></span>`
      : pins ? `<span class="rank-name-line"><span class="rank-name">${esc(a.codename)}</span>${pins}</span>` : `<span class="rank-name">${esc(a.codename)}</span>`
    row.innerHTML = `
      <span class="rank-place" aria-label="Rank ${place}">${place}</span>
      <span class="rank-agent-icon${hasEquippedBadge ? ' has-equipped-badge' : ''}${frame && !photoOnlySrc ? ' is-polaroid' : ''}">${photoOnlySrc ? `<img class="rank-agent-photo" src="${photoOnlySrc}" alt="" decoding="async" width="60" height="60">` : badgeArt ? `<img class="rank-agent-photo" src="${esc(badgeThumb(badgeArt))}" data-badge-full="${esc(badgeArt)}" alt="" loading="lazy" decoding="async" width="60" height="60">` : (collectionBadge ? '🎖️' : badge ? badge.icon : '⟭⟬')}</span>
      <span class="rank-main">
        ${name}
        ${socialLineHtml(a.social, { codename: a.codename })}
        <span class="rank-sub">Level ${a.level}${activeTab === 'all' ? ` · ${esc(MODE_LABEL[a.mode] || a.mode)}` : ''}</span>
        ${Number.isFinite(a.districtsOwned) ? `<span class="rank-owned">${a.districtsOwned} district${a.districtsOwned === 1 ? '' : 's'} restored</span>` : ''}
      </span>
      <span class="rank-xp">${a.xp.toLocaleString()} <span class="rank-xp-unit">total XP</span></span>
    `
    if (frame && !photoOnlySrc) swapToPhotoOnly(row.querySelector('.rank-agent-photo'), row.querySelector('.rank-agent-icon'), fullArt, frame)
    list.appendChild(row)
  })
  body.appendChild(list)

  // A board with one name on it under the heading "Who's leading the network"
  // reads as broken rather than early. Say the true and better version of it:
  // being first here is a real thing, and it's the state the game starts in.
  if (rows.length === 1) {
    const alone = rows[0].codename === mine
    body.appendChild(el('div', 'dim rank-hint', alone
      ? "You're the first agent on this board. Everyone who signs up after you starts below this line."
      : 'One agent on the board so far. Plenty of room at the top.'))
    return
  }

  if (activeTab === 'all') {
    body.appendChild(el('div', 'dim rank-hint',
      'All compares every mode. For a fair board, choose the mode you play.'))
  }
}

const MODE_LABEL = { exam: 'School/Exam', easy: 'Easy', steady: 'Easy+', medium: 'Medium', hard: 'Hard' }
