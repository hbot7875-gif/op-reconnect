// District screen — one place's mission page. The active district gets the
// full live scene + mission board (districtFraction drives the lights); every
// other status (locked/available/restored/centerpiece) gets the same scene
// frozen at the fraction that status implies, so the place still feels real
// even before you've started restoring it.

import { socialLineHtml } from './social-line.js'
import { sortAgentsHere, restoredPct } from './agents-here-order.js'
import { el, esc, setState, getState, toast, unlockAfter, showOverlay, hideOverlay } from './state.js'
import { cardNameHtml } from './agent-card.js'
import { takeInviteDrawer } from './invite-intent.js'
import { call } from './api.js'
import { questExitRow } from './quest-skip.js'
import { getAgentNo } from './session.js'
import { goWard, goDistrict, goWorld, goRunAmi } from './router.js'
import { openAgentCharge } from './agent-charge.js'
import { wardDisplayName, districtDisplayName } from './ward-tiles.js'
import { playRestorationInline } from './celebrate.js'
import { peekPendingRestore, clearPendingRestore } from './restore-pending.js'
import { mountScene } from './scene.js'
import { districtFraction, renderBoard } from './ui-district.js'
import { districtPercent } from './district-progress.js'
import { lastAttemptHtml } from './last-attempt.js'
import { itemSheet, itemsAt, itemsInPack, moveItem, CORNER_FULL_MSG } from './items.js'
import { CORNER_LIMIT } from '../supabase/functions/op-reconnect/lib/collectible-values.js'
import { collectibleTile, collectionContext, isCollectible } from './collectible-tile.js'
import { trackEngagementOnce } from './engagement.js'
import { reconnectPlayerNext, sharedTracksPitch, questRuleNotes, eraCardsPitch, playlistLinkName } from './reconnect-player-ui.js'
import { eraCardsRoster } from './reconnect-era-roster.js'
import { rcIcon } from './reconnect-icons.js'
import { homeBaseHowTo, HOME_BASE_ID } from './home-base-guide.js'
import { beginnerGoalsCard } from './beginner-journey.js'
import { homeBaseHelpCard } from './guide-help.js'
import { contributionsSection } from './district-contributions.js'
import { lobbySeats, lobbySeatsHtml, spotsLeftLabel, seatNeeds, seatNeedsPhrase, newlyJoined, milestoneState, MILESTONES,
  noteMissionOpen, celebrateOnce, QUICK_REPLIES, asBottomSheet } from './reconnect-lobby.js'
import { openPlaylistVault } from './playlist-vault-sheet.js'
import { renderHud } from './ui-hud.js'
import { wardPopulation, knownDistrictPopulation } from './ward-population.js'
import { chatThread, updateChatThread } from './chat-thread.js'
import { getReconnectChatSeen, markReconnectChatSeen,
  reconnectChatUnreadCount, reconnectChatBadgeText } from './reconnect-chat-unread.js'
import { openShare } from './share.js'
import { questShareSheet } from './quest-share.js'
import { openInviteDrawer, suggestionCard } from './invite-drawer.js'
import { warmShareArtwork } from './share-scene-image.js'

// A teammate is named to the server by card key; your own row (leaving)
// and any row without one still use the agent number.
const targetRef = (p) => (p?.cardKey && !p.isMe ? { targetCardKey: p.cardKey } : { targetAgentNo: p?.isMe ? getAgentNo() : p?.agentNo })

let teardown = null
let sceneFor = null
// The restore moment playing on this page (restore-pending.js): the hero
// scene's light while it ramps, and the card, kept so a poll's re-render
// moves it instead of replaying it. Both reset when the page changes.
let fractionOverride = null
let inlineRestore = null
let celebratedCellAward = null

export function renderDistrictScreen(container, state, wardId, districtId) {
  const mapD = (state.map?.districts || []).find((d) => d.id === districtId)
  if (!mapD) { goWard(wardId); return }

  const isLiveActive = mapD.status === 'active' && state.activeDistrict?.id === districtId

  if (sceneFor !== districtId) {
    if (teardown) { teardown(); teardown = null }
    container.innerHTML = ''
    fractionOverride = null
    inlineRestore = null

    const wrap = el('div', 'district-screen')
    const head = el('div', 'screen-head')
    const back = el('button', 'back-btn', 'Ward')
    back.onclick = (e) => goWard(wardId, { x: e.clientX, y: e.clientY })
    head.appendChild(back)
    wrap.appendChild(head)

    const stage = el('div', 'stage')
    stage.appendChild(el('div', 'stage-canvas'))
    const ov = el('div', 'stage-overlay')
    ov.innerHTML = `
      <div class="stage-top">
        <div class="stage-eyebrow"></div>
        <div class="stage-name"></div>
        <div class="stage-echo-row">
          <div class="stage-echo"></div>
          <button type="button" class="stage-agents" hidden></button>
        </div>
      </div>
      <div class="stage-bottom">
        <div class="stage-power"><span class="pw-val">0%</span><span class="pw-lbl">RESTORED</span></div>
        <div class="stage-meter" role="progressbar" aria-label="District restoration progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><div class="stage-meter-fill"></div></div>
      </div>`
    stage.appendChild(ov)
    wrap.appendChild(stage)
    wrap.appendChild(el('div', 'board'))
    container.appendChild(wrap)

    const fixedFraction = { locked: 0, available: 0.05, restored: 1, centerpiece_dark: 0, centerpiece_lit: 1 }
    const isCenterpiece = mapD.status === 'centerpiece_dark' || mapD.status === 'centerpiece_lit'
    teardown = mountScene(
      stage.querySelector('.stage-canvas'),
      districtId,
      () => fractionOverride ?? (isLiveActive ? districtFraction(window.__rcState?.activeDistrict) : (fixedFraction[mapD.status] ?? 0)),
      () => window.__rcState?.bomb?.charge || 0,
      mapD.name,
      () => itemsAt(window.__rcState || state, districtId),
      { wardId: mapD.wardId, centerpiece: isCenterpiece },
    )
    sceneFor = districtId
  }

  const eyebrowText = {
    locked: 'SEALED', available: 'OFFLINE', active: 'YOUR DISTRICT · RESTORING',
    restored: 'ONLINE', centerpiece_dark: 'DORMANT', centerpiece_lit: 'AWAKE',
  }[mapD.status] || ''
  const head = container.querySelector('.screen-head')
  const canShareDistrict = isLiveActive || mapD.status === 'restored' || mapD.status === 'centerpiece_lit'
  let shareDistrict = head?.querySelector('.district-share-btn')
  if (canShareDistrict && !shareDistrict) {
    shareDistrict = el('button', 'district-share-btn', '↗ Share')
    head.appendChild(shareDistrict)
  }
  if (shareDistrict) {
    if (!canShareDistrict) shareDistrict.remove()
    else shareDistrict.onclick = () => showOverlay(openShare(window.__rcState || state, { districtId }))
  }
  if (canShareDistrict) warmShareArtwork(state, mapD)
  container.querySelector('.stage-name').textContent = districtDisplayName(mapD)
  // The agent this place is named for, on the hero — not hidden until you finish.
  container.querySelector('.stage-echo').textContent = mapD.echoOf ? `👤 ${mapD.echoOf}` : ''
  // Warm the ward's roster counts, then repaint — the button should show
  // the real "restoring this district" number even on a first visit.
  const agentsButton = container.querySelector('.stage-agents')
  paintAgentsHere(agentsButton, state, districtId, wardId)
  wardPopulation(wardId).then(() => {
    if (agentsButton?.isConnected) paintAgentsHere(agentsButton, state, districtId, wardId)
  })

  container.querySelector('.stage-eyebrow').textContent = eyebrowText

  const board = container.querySelector('.board')

  // Just restored: the moment plays here, on the page itself — the hero
  // relights and the restoration card takes the missions' place. Once per
  // district per device; afterwards this is the ordinary restored page.
  const pendingRestore = inlineRestore?.districtId === districtId ? null : peekPendingRestore(getAgentNo(), districtId)
  if (inlineRestore?.districtId === districtId || (pendingRestore && (isLiveActive || mapD.status === 'restored'))) {
    container.querySelector('.stage-eyebrow').textContent = 'ONLINE'
    if (!inlineRestore) {
      clearPendingRestore(getAgentNo(), districtId)
      document.querySelector('.restored-notice')?.remove() // already here, the notice has done its job
      const startPct = parseInt(container.querySelector('.pw-val')?.textContent || '0', 10) || 0
      fractionOverride = Math.max(0.05, startPct / 100)
      const ward = (state.map?.wards || []).find((w) => w.id === wardId)
      const node = playRestorationInline(pendingRestore, ward, container, window.__rcState || state, (f) => { fractionOverride = f })
      inlineRestore = { districtId, node }
    }
    board.innerHTML = ''
    // Your Contributions is inside the card (celebrate.js), not below it.
    board.append(inlineRestore.node, shelf(state, mapD))
    return
  }

  if (isLiveActive) {
    const d = state.activeDistrict
    const frac = districtFraction(d)
    const pct = districtPercent(d)
    container.querySelector('.pw-val').textContent = pct + '%'
    container.querySelector('.stage-meter-fill').style.width = pct + '%'
    container.querySelector('.stage-meter').setAttribute('aria-valuenow', String(pct))
    container.querySelector('.stage').classList.toggle('is-dark', pct < 34)
    // Built here (screen-district.js owns the interactive open/invite/accept
    // flow) but handed to renderBoard so it can be positioned right after
    // Track Mission instead of tacked on after every other card — see
    // renderBoard's own comment. Only when there's an unfinished reconnect
    // goal to actually show; a finished one gets a quiet compact row from
    // renderBoard itself with nothing left to interact with.
    const mountedReconnectBox = board.querySelector('.reconnect-card')
    const pageScrollBeforeBoardRefresh = document.scrollingElement?.scrollTop ?? 0
    const focusedComposer = mountedReconnectBox?.querySelector('.reconnect-chat-composer input:focus')
    const composerSelection = focusedComposer
      ? { start: focusedComposer.selectionStart, end: focusedComposer.selectionEnd }
      : null
    const reconnectBox = d.reconnect && !d.reconnect.done
      ? (mountedReconnectBox || reconnectPanel(d))
      : null
    const vaultBox = districtVaultCard(districtId, districtDisplayName(mapD))
    renderBoard(board, d, { reconnectBox, vaultBox })
    // New agents on Home Base: what the goals are (until Got it; after that
    // the small How to play row), then asking an HT Guide.
    if (d.id === HOME_BASE_ID) {
      const top = [beginnerGoalsCard(d) || homeBaseHowTo(d), homeBaseHelpCard(getState() || state)].filter(Boolean)
      board.prepend(...top)
    }
    if (d.reconnect?.done) maybeCelebrateQuest(d)
    // A team this agent joined as a recruit somewhere else: the way back to it.
    // Above this district's own missions, not among them: helping a team
    // somewhere else is a different thing from restoring this place.
    const helpingCards = recruitLinks(state, districtId)
    if (helpingCards.length) board.prepend(...helpingCards)
    if (focusedComposer?.isConnected) {
      focusedComposer.focus({ preventScroll: true })
      if (composerSelection?.start != null) {
        focusedComposer.setSelectionRange(composerSelection.start, composerSelection.end)
      }
    }
    // The existing panel was moved—not recreated—so its composer, draft,
    // focus and disclosure state survive. Refresh its changing mission data
    // after it is safely back in the board.
    if (mountedReconnectBox && reconnectBox) reconnectBox.refreshMission?.()
    const cellAward = d.chargeCellProgress?.earnedNow || 0
    const cellAwardKey = `${d.id}:${d.chargeCellProgress?.earnedThisDistrict || 0}`
    if (cellAward > 0 && celebratedCellAward !== cellAwardKey) {
      celebratedCellAward = cellAwardKey
      toast(`Charge Cell earned — tap your ARMY Bomb to add ${cellAward * 2} hours.`)
      const source = board.querySelector('.cell-progress')
      const target = document.querySelector('#tabbar [data-tab="resources"]')
      if (source && target && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const from = source.getBoundingClientRect()
        const to = target.getBoundingClientRect()
        const spark = el('div', 'cell-award-fly', '⚡')
        spark.style.left = `${from.left + from.width / 2}px`
        spark.style.top = `${from.top + from.height / 2}px`
        document.body.appendChild(spark)
        spark.animate([
          { transform: 'translate(-50%, -50%) scale(.65)', opacity: 0 },
          { transform: 'translate(-50%, -70%) scale(1.35)', opacity: 1, offset: .22 },
          { transform: `translate(calc(-50% + ${to.left + to.width / 2 - (from.left + from.width / 2)}px), calc(-50% + ${to.top + to.height / 2 - (from.top + from.height / 2)}px)) scale(.55)`, opacity: .9 },
        ], { duration: 1100, easing: 'cubic-bezier(.22,.8,.25,1)' }).finished.finally(() => spark.remove())
      }
    }
    board.appendChild(shelf(state, mapD))
    // The shelf changes the board's final height. Restore only after every
    // section is back, otherwise the browser clamps to the shorter interim
    // page and the player visibly jumps upward on each poll.
    if (document.scrollingElement) document.scrollingElement.scrollTop = pageScrollBeforeBoardRefresh
    return
  }

  // Non-active statuses — no mission board yet, just the place and what it needs.
  const pct = Math.round((mapD.status === 'restored' || mapD.status === 'centerpiece_lit' ? 100 : 0))
  container.querySelector('.pw-val').textContent = pct + '%'
  container.querySelector('.stage-meter-fill').style.width = pct + '%'
  container.querySelector('.stage-meter').setAttribute('aria-valuenow', String(pct))
  container.querySelector('.stage').classList.toggle('is-dark', pct < 34)

  // A recruit: on this district's ReConnect team without restoring it
  // (getGameState's reconnectHelping). The quest is all that's theirs here.
  const helping = (state.reconnectHelping || []).find((h) => h.districtId === districtId)
  // A team this agent helped ran out of time. The meter above is about the
  // agent's own attempt (none here), so say what happened to the team
  // instead of leaving a bare 0% that reads as lost progress.
  let expiredTeamNote = null
  if (helping?.expired) {
    expiredTeamNote = el('div', 'card board-card', `
      <p class="muted"><b>⏳ Your ReConnect team ran out of time</b>${helping.expiredAt ? ` on ${esc(new Date(helping.expiredAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))}` : ''} before the quest finished.
      You joined to help, so ${esc(districtDisplayName(mapD))} was never your own district and its meter stays at 0% for you.
      Your plays still count toward your own district's goals.</p>`)
  }
  // A team they help(ed) here, and the district is open to them with nothing
  // else running: their own "Light it up" comes first, the team quest below
  // it. Showing only the quest left a helper whose own attempt here had ended
  // with no way to start again — for the 3 days a finished quest stays
  // (AGENT244) and for as long as an unfinished one keeps running (AGENT120,
  // whose own attempt lapsed while their team was still on War of Cards).
  // The server has always allowed this start; staying on the team carries
  // over to the new attempt.
  const helpedAndCanStart = !!helping && !helping.expired && mapD.status === 'available' && !state.activeDistrict
  let helpedQuest = null
  if (helping && !helping.expired) {
    const mounted = board.querySelector(':scope > .reconnect-card.is-recruit')
    // Keep a mounted quest as it is — unless the start card should now be
    // there too and isn't yet (the quest finished while this page was open).
    if (mounted?.dataset.districtId === districtId && (!helpedAndCanStart || board.querySelector('.op-go'))) {
      mounted.refreshMission?.()
      return
    }
    const head = el('div', 'board-head mission-section')
    head.innerHTML = `<span class="board-title">🤝 ReConnect Quest</span><span class="board-count${helping.complete ? ' all' : ''}">${helping.complete ? 'Complete' : 'You joined to help'}</span>`
    const box = reconnectPanel({ ...mapD, reconnect: { variant: 'connect' } })
    box.classList.add('is-recruit')
    box.dataset.districtId = districtId
    if (!helpedAndCanStart) {
      container.querySelector('.stage-eyebrow').textContent = 'YOUR TEAM'
      board.innerHTML = ''
      board.append(head, box)
      return
    }
    helpedQuest = [head, box]
  }

  board.innerHTML = ''
  if (expiredTeamNote) board.appendChild(expiredTeamNote)
  // This agent's own attempt here ended without restoring it: say what it
  // reached, the deadline and what was missing, so the 0% above isn't read
  // as lost progress.
  const lapse = mapD.status !== 'restored' ? state.districtLapses?.[districtId] : null
  if (lapse) board.appendChild(el('div', 'card board-card last-attempt', lastAttemptHtml(lapse)))
  const card = el('div', 'card board-card')

  if (mapD.status === 'locked') {
    const gate = unlockAfter(state.map?.wards || [], mapD.wardId)
    const ward = (state.map?.wards || []).find((w) => w.id === mapD.wardId)
    card.appendChild(el('div', 'sealed-note', `
      <span class="sn-lock">🔒</span>
      <div class="sn-title">Sealed</div>
      <p class="sn-body">${gate
        ? `${esc(districtDisplayName(mapD))} sits behind the grid wall. It opens when <b>${esc(wardDisplayName(gate))}</b> is whole${ward ? `, along with the rest of ${esc(wardDisplayName(ward))}` : ''}.`
        : `${esc(districtDisplayName(mapD))} opens later in the operation.`}</p>
    `))
    if (gate) {
      const go = el('button', 'btn btn-primary op-go', `Go to ${wardDisplayName(gate)}`)
      go.onclick = (e) => goWard(gate.id, { x: e.clientX, y: e.clientY })
      card.appendChild(go)
    }
  } else if (mapD.status === 'centerpiece_dark') {
    card.appendChild(el('p', 'muted', 'Nobody keeps this one. It stays dark until every district around it is back.'))
  } else if (mapD.status === 'centerpiece_lit') {
    card.appendChild(el('p', 'muted', 'The ward is whole. It watches over every agent who came before you.'))
  } else if (mapD.status === 'restored') {
    // Restored: the agent's own record here, then what they keep here.
    // No missions come back.
    board.appendChild(contributionsSection(districtId, districtDisplayName(mapD)))
    board.appendChild(shelf(state, mapD))
    return
  } else {
    // available
    if (helpedQuest) card.appendChild(el('div', 'start-own-title', `Restore ${esc(districtDisplayName(mapD))} yourself`))
    card.appendChild(el('p', 'muted', helpedQuest
      ? "Your team quest above doesn't need this. Only start it if you want this to be your own district."
      : 'This place has been dark for years. Start it up and your streams bring it back.'))
    const go = el('button', `btn ${helpedQuest ? 'btn-ghost' : 'btn-primary'} op-go`, 'Light it up')
    // One tap used to start the attempt: players opened the wrong district
    // (AGENT294, twice in one evening). Ask first, name the place, and point a
    // helper who only meant to reach their team back to it.
    go.onclick = () => showOverlay(startConfirmSheet(state, mapD, start))
    const start = async () => {
      go.disabled = true
      go.textContent = 'STARTING…'
      const res = await call('startDistrict', { agentNo: getAgentNo(), districtId })
      if (res.success) { setState(res); toast(`${districtDisplayName(mapD)} — you're on it`) }
      else {
        toast(friendly(res.error))
        go.disabled = false
        go.textContent = 'Light it up'
        // The message promises a refresh (someone/something else already
        // started this district) — make that true instead of leaving the
        // screen stale until the next 90s poll.
        if (res.error === 'district_already_started') {
          const fresh = await call('getGameState', { agentNo: getAgentNo() })
          if (fresh.success) setState(fresh)
        }
      }
    }
    card.appendChild(go)
  }

  // A helper's team quest comes first: it's usually why they're here.
  if (helpedQuest) board.append(...helpedQuest)
  board.appendChild(card)
}

/** "Start restoring X?" — the one step before an attempt begins. */
export function startConfirmSheet(state, mapD, onStart) {
  const name = districtDisplayName(mapD)
  const sheet = el('div', 'sheet start-confirm')
  sheet.appendChild(el('div', 'eyebrow', 'START YOUR OWN DISTRICT'))
  sheet.appendChild(el('h3', '', `Start restoring ${esc(name)}?`))
  sheet.appendChild(el('p', 'muted', `<b>${esc(name)}</b> becomes your active district, the one you restore yourself. You can only restore one district at a time, and its deadline starts now.`))
  const teams = (state.reconnectHelping || []).filter((h) => !h.complete && !h.expired)
  const here = teams.find((h) => h.districtId === mapD.id)
  const elsewhere = teams.filter((h) => h.districtId !== mapD.id)
  if (here) sheet.appendChild(el('p', 'start-confirm-team', `Your ReConnect team here stays as it is.`))
  for (const h of elsewhere) {
    const box = el('div', 'start-confirm-team')
    box.innerHTML = `You're also helping a team at <b>${esc(h.districtName)}</b>. That stays as it is. <b>Only looking for your team?</b>`
    const goTeam = el('button', 'btn btn-ghost start-confirm-goteam', `Go to my team at ${esc(h.districtName)}`)
    goTeam.type = 'button'
    goTeam.onclick = (e) => { hideOverlay(); goDistrict(h.wardId, h.districtId, { x: e.clientX, y: e.clientY }) }
    box.appendChild(goTeam)
    sheet.appendChild(box)
  }
  const yes = el('button', 'btn btn-primary', `Yes, start ${esc(name)}`)
  yes.type = 'button'
  yes.onclick = () => { hideOverlay(); onStart() }
  const no = el('button', 'btn btn-ghost', 'Cancel')
  no.type = 'button'
  no.onclick = hideOverlay
  sheet.append(yes, no)
  return sheet
}

/* ── Who's here ─────────────────────────────────────────────────────────
   Real presence (feed.ts's getOnlineNow — same last-90s-poll signal City's
   own "active now" already uses), filtered to this one district instead of
   the whole map. Already respects appear_offline server-side: an agent
   hiding never reaches state.onlineNow at all, so there's nothing extra to
   filter here for that. No agent numbers ever shown, only codenames. */

function districtAgentsHere(state, districtId) {
  const myCodename = state.player?.codename || null
  return (state.onlineNow?.agents || [])
    .filter((a) => a.districtId === districtId)
    .map((a) => ({ codename: a.codename, isMe: myCodename != null && a.codename === myCodename }))
}

function paintAgentsHere(button, state, districtId, wardId) {
  if (!button) return
  const agents = districtAgentsHere(state, districtId)
  const online = Number(state.onlineNow?.districtCounts?.[districtId]) || agents.length
  // Everyone restoring this district, not just whoever is online. Gating
  // the button on presence hid the roster exactly when it is most useful —
  // a district whose agents are all offline is the one you most want to
  // signal. Falls back to the presence count until the roster arrives.
  const roster = knownDistrictPopulation(wardId, districtId)
  const count = roster || online
  const unread = Number(state.districtMessages?.unreadByDistrict?.[districtId]) || 0
  if (!count && !unread) { button.hidden = true; return }
  button.hidden = false
  button.innerHTML = `<span aria-hidden="true">👥</span> ${count}${unread ? `<i>${unread}</i>` : ''}`
  button.setAttribute('aria-label', `${count} agent${count === 1 ? '' : 's'} restoring this district${unread ? `, ${unread} unread message${unread === 1 ? '' : 's'}` : ''}`)
  button.onclick = () => showOverlay(agentsHereSheet(state, districtId, button, wardId))
}

function districtMessageError(code) {
  return ({
    message_required: 'Type a message first.',
    agent_not_here: 'That agent just left this district.',
    cannot_message_self: "That's you.",
    message_rate_limited: 'Too many signals at once — wait a few minutes.',
  })[code] || "Couldn't send that signal — try again."
}

function districtMessageComposer(districtId, codename) {
  const form = el('div', 'agent-signal-composer')
  const input = el('input', 'ob-input')
  input.type = 'text'
  input.maxLength = 240
  input.placeholder = `Message ${codename}`
  input.setAttribute('aria-label', `Message ${codename}`)
  const send = el('button', 'agent-signal-send', 'Send')
  const submit = async () => {
    const message = input.value.trim()
    if (!message) return
    input.disabled = send.disabled = true
    send.textContent = 'SENDING…'
    const res = await call('sendDistrictMessage', { agentNo: getAgentNo(), districtId, codename, message })
    if (res.success) {
      toast(`Signal sent to ${codename}`)
      form.remove()
      return
    }
    input.disabled = send.disabled = false
    send.textContent = 'Send'
    toast(districtMessageError(res.error))
  }
  send.onclick = submit
  input.onkeydown = (e) => { if (e.key === 'Enter') submit() }
  form.append(input, send)
  requestAnimationFrame(() => input.focus())
  return form
}

function paintDistrictPresence(body, data, districtId) {
  body.innerHTML = ''
  // Closest to restoring first; online breaks ties (agents-here-order.js).
  const agents = sortAgentsHere(data.agents)
  if (!agents.length) body.appendChild(el('p', 'muted', 'No agents are restoring this district yet.'))
  for (const agent of agents) {
    // The roster is everyone with this district active, online or not, so
    // the dot now says who is live rather than being decoration on a list
    // that was online-only by definition.
    const row = el('div', `agent-here-row${agent.online ? ' is-online' : ''}`)
    row.innerHTML = `
      <span class="agent-here-dot" title="${agent.online ? 'Online now' : 'Offline'}"></span>
      <span class="agent-here-who${agent.social ? ' has-social' : ''}"><span class="agent-here-name"><b>${esc(agent.codename)}</b>${agent.isMe ? '<span class="agent-here-you">You</span>' : ''}</span>${socialLineHtml(agent.social, { codename: agent.codename })}</span>
      <span class="agent-here-progress"><b>${restoredPct(agent)}%</b><small>restored</small></span>
    `
    if (!agent.isMe) {
      const message = el('button', 'agent-here-message', 'Message')
      message.onclick = () => {
        const old = row.nextElementSibling
        if (old?.classList.contains('agent-signal-composer')) { old.remove(); return }
        body.querySelector('.agent-signal-composer')?.remove()
        row.after(districtMessageComposer(districtId, agent.codename))
      }
      row.appendChild(message)
    }
    body.appendChild(row)
  }

  if (data.inbox?.length) {
    body.appendChild(el('div', 'agent-signal-title', 'MESSAGES FOR YOU'))
    for (const message of data.inbox) {
      const row = el('div', `agent-signal${message.unread ? ' is-unread' : ''}`)
      row.innerHTML = `<b>${esc(message.codename)}</b><span>${esc(message.body)}</span>`
      // Reply is offered for every signal, not only for senders still on
      // this district's roster. Someone who messaged you and then finished
      // the district used to be unanswerable — the exact person you want to
      // team up with next. The server allows a reply to anyone who has
      // messaged you here (replyTarget in district-presence.ts).
      const reply = el('button', 'agent-signal-reply', 'Reply')
      reply.onclick = () => {
        const open = row.nextElementSibling
        if (open?.classList.contains('agent-signal-composer')) { open.remove(); return }
        body.querySelector('.agent-signal-composer')?.remove()
        row.after(districtMessageComposer(districtId, message.codename))
      }
      row.appendChild(reply)
      body.appendChild(row)
    }
  }
}

// Exported for the visual harness (renders the real sheet), like
// helping-zone.js's helpingZoneSheet.
export function agentsHereSheet(state, districtId, sourceButton, wardId) {
  const sheet = el('div', 'sheet agents-here-sheet')
  sheet.appendChild(el('div', 'eyebrow', 'AGENTS IN THIS DISTRICT'))
  sheet.appendChild(el('p', 'agents-here-note', 'Everyone restoring this district. A lit dot means online now — you can signal anyone here either way.'))
  const body = el('div', 'agents-here-body')
  body.appendChild(el('p', 'muted', 'Checking who is here…'))
  sheet.appendChild(body)
  const close = el('button', 'btn btn-ghost', 'Close')
  close.onclick = hideOverlay
  sheet.appendChild(close)
  call('getDistrictPresence', { agentNo: getAgentNo(), districtId }).then((res) => {
    if (!res.success) { body.innerHTML = ''; body.appendChild(el('p', 'muted', "Couldn't check right now.")); return }
    paintDistrictPresence(body, res, districtId)
    if (state.districtMessages?.unreadByDistrict) {
      state.districtMessages.unreadByDistrict[districtId] = 0
      // Opening this sheet marks them read on the server, so the HUD bell
      // has to lose them now. The count is mutated in place rather than
      // through setState (no re-render of the screen behind this sheet
      // mid-read), which means nothing notifies the HUD — repaint it here
      // or the global badge keeps the old number until the next poll.
      const hud = document.getElementById('hud')
      if (hud) renderHud(hud, state)
    }
    paintAgentsHere(sourceButton, state, districtId, wardId)
  })
  return sheet
}

/* ── District Playlist Vault ────────────────────────────────────────────
   A compact entry into the shared Vault sheet (playlist-vault-sheet.js),
   pre-scoped to this district's real goal catalog keys. The count is fetched
   once per district visit and cached for the session — it's a real number
   (candy-star.ts's district match, not a guess), not worth re-fetching on
   every 90s poll re-render the way the rest of this screen refreshes. */

const vaultCountCache = new Map()

function districtVaultCard(districtId, districtName) {
  const card = el('button', 'district-vault-card')
  card.type = 'button'
  const cached = vaultCountCache.get(districtId)
  const countLabel = (n) => `${n} playlist${n === 1 ? '' : 's'} available`
  // A secondary shortcut, not a second feature card: title, one real number,
  // and the way in. The count is already scoped to this district (the
  // 'relevant' view below), and the sheet it opens names the district, so
  // saying so again here was noise.
  card.innerHTML = `
    <div class="dv-head"><span class="dv-icon">🎧</span><span class="dv-title">Playlist Vault</span></div>
    <div class="dv-foot"><span class="dv-count">${typeof cached === 'number' ? esc(countLabel(cached)) : 'Loading…'}</span><span class="dv-open">OPEN →</span></div>
  `
  card.onclick = () => openPlaylistVault({ districtId, districtName })
  if (typeof cached !== 'number') {
    call('getCandyPlaylistLibrary', { agentNo: getAgentNo(), view: 'relevant', districtId, limit: 1 }).then((res) => {
      if (!res?.success) return
      const total = Number(res.total) || 0
      vaultCountCache.set(districtId, total)
      const countEl = card.querySelector('.dv-count')
      if (countEl) countEl.textContent = countLabel(total)
    })
  }
  return card
}

/* ── Reconnect goal ─────────────────────────────────────────────────────
   The third restoration goal, when the district has one — one of five
   flavors, frozen at random per agent (see districts.ts's freezeGoals()):
   a solo guess-the-answer puzzle (sotd/cipher/memory), or a co-op mechanic
   (connect/invite) reusing the same matchmaking machinery the old post-
   restoration "Reconnect Mission" bonus used, now gating restoration
   instead of following it. `d.reconnect` (from state.activeDistrict) is
   null unless this district actually has one assigned. */

const RECONNECT_ERRORS = {
  not_eligible: "You need to be actively restoring this district first.",
  not_available: 'Nothing to do here right now — refreshing…',
  no_open_mission: 'That mission just closed — refreshing…',
  mission_full: 'That mission just filled up.',
  mission_complete: 'That mission just finished.',
  mission_expired: 'That mission timed out — open a new one.',
  already_in_mission: "You're already in this mission.",
  already_completed: "You've already finished this together — refreshing…",
  already_paired_elsewhere: "You're already teamed up with someone else here — decline this invite first if you want to switch.",
  invitee_not_eligible: "That agent isn't actively restoring this district.",
  // Mixed-district teams (a goal with crossDistrictSeats).
  helper_seat_taken: 'Your team already has its recruit from Home Base.',
  district_seats_full: "This district's seats on your team are full — the last seat is for a recruit from Home Base.",
  invitee_retired: "That agent has retired and can't accept invites anymore — pick someone else.",
  invitee_required: 'Enter an agent number to invite.',
  cannot_invite_self: "You can't invite yourself.",
  not_in_mission: 'Open or join a mission before inviting someone.',
  no_pending_invite: "You don't have a pending invite here.",
  invite_expired: 'That invite expired after a day unanswered — ask them to send a new one.',
  target_required: 'Something went wrong picking who to remove.',
  cannot_remove_self: "You can't remove yourself — decline or leave isn't available here.",
  // Leaving is allowed now (see removeReconnectParticipant's isLeaving), so
  // cannot_remove_self should no longer reach a player; kept above only so an
  // older cached client still shows words rather than a raw error code.
  not_mission_creator: 'Only whoever opened this mission can remove someone from it.',
  already_contributed: "They're still streaming toward this — you can't remove someone who's helping, but you can leave if you'd rather team up elsewhere.",
  no_active_puzzle: 'Nothing to answer here right now.',
  already_solved: "You've already cracked this one.",
  no_attempts_left: "You're out of attempts on this one.",
  answer_required: 'Type an answer first.',
  youtube_url_required: "That doesn't look like a YouTube link — paste the full URL.",
  message_required: 'Type something first.',
}
function reconnectError(code) { return RECONNECT_ERRORS[code] || code || 'Something went wrong' }

/** Is this agent's own ARMY Bomb charged right now? War of Cards needs it. */
function bombIsCharged() {
  return Number(getState()?.agentCharge?.hoursRemaining) > 0
}

/** Stage two of a War of Cards quest (reconnect-war-stage.js): locked until
 *  the team reaches its streaming target, then one row per teammate showing
 *  who has finished a game, and — for me — what I still need to do. */
function warStageBlock(war, m, myRow) {
  const block = el('section', 'reconnect-war-stage' + (war.unlocked ? '' : ' is-locked'))
  block.appendChild(el('div', 'rws-head', `<span>Stage 2 · War of Cards</span><b>${war.unlocked ? `${war.done}/${war.total}` : '🔒'}</b>`))
  if (!war.unlocked) {
    block.appendChild(el('p', 'muted', `Unlocks when your team reaches ${m.sharedTrack?.target || ''} ${esc(m.sharedTrack?.label || '')} streams. Then all ${war.total} of you can play War of Cards for this quest — no album needed.`))
    return block
  }
  const names = new Map(m.participants.filter((p) => p.cardKey).map((p) => [p.cardKey, p]))
  const list = el('ul', 'rws-list')
  for (const member of war.members) {
    const p = names.get(member.cardKey)
    const who = p?.isMe ? 'You' : esc(p?.codename || 'Teammate')
    list.appendChild(el('li', member.played ? 'is-done' : '', `<span aria-hidden="true">${member.played ? '✓' : '○'}</span><b>${who}</b><i>${member.played ? 'Played' : 'Not yet'}</i>`))
  }
  block.appendChild(list)
  if (myRow?.status === 'joined' && !myRow?.warPlayed && m.status !== 'complete') {
    const actions = el('div', 'rws-actions')
    if (!bombIsCharged()) {
      actions.appendChild(el('p', 'rws-bomb', '⚡ Your ARMY Bomb isn’t charged. War of Cards needs a charged Bomb to play.'))
      const charge = el('button', 'btn', 'Charge my Bomb')
      charge.type = 'button'
      charge.onclick = () => openAgentCharge()
      actions.appendChild(charge)
    }
    const play = el('button', 'btn btn-primary', 'Play War of Cards')
    play.type = 'button'
    play.onclick = () => goRunAmi()
    actions.appendChild(play)
    actions.appendChild(el('p', 'muted', 'Winning isn’t needed. One game with your team counts for everyone at the table.'))
    block.appendChild(actions)
  }
  return block
}

function reconnectPanel(d) {
  const box = el('div', 'card reconnect-card')
  trackEngagementOnce(`reconnect:${d.id}`, 'reconnect_opened', { screen: 'district', districtId: d.id })
  const r = d.reconnect
  if (r.variant === 'connect' || r.variant === 'invite') {
    // call() never throws — a dropped connection resolves to
    // {success:false, error:'Network error...'} rather than rejecting (see
    // api.js). That means a flaky mobile connection used to leave this box
    // permanently blank: nothing painted the box on failure, nothing told
    // the player anything went wrong, and nothing ever retried. One real
    // report showed exactly that — an empty bordered box under "ReConnect
    // Mission," reachable on a phone showing a single, weak WiFi bar. The
    // server side turned out to be completely healthy; this was the whole
    // bug. Show a loading state immediately, and turn a failure into a
    // message with a real Retry button instead of permanent silence.
    box.appendChild(el('p', 'muted', 'Loading your mission…'))
    const load = () => call('getReconnectMission', { agentNo: getAgentNo(), districtId: d.id }).then((res) => {
      if (res?.success && res.available) { paintMissionPanel(box, d, res); return }
      box.innerHTML = ''
      box.appendChild(el('p', 'muted', reconnectError(res?.error) || "Couldn't load this — check your connection."))
      const retry = el('button', 'btn btn-ghost', 'Retry')
      retry.onclick = () => { box.innerHTML = ''; box.appendChild(el('p', 'muted', 'Loading your mission…')); load() }
      box.appendChild(retry)
    })
    box.refreshMission = load
    load()
  } else {
    paintPuzzlePanel(box, d, r)
  }
  return box
}

/** Why a teammate stopped counting, in words that match what happened
 *  (refreshMission's leftReason). Only a lapse is "ran out of time". */
export function leftDistrictNote(p, state, need) {
  const me = !!p.isMe
  const who = me ? 'You' : esc(p.codename)
  const place = (id) => {
    const d = (state?.map?.districts || []).find((x) => x.id === id)
    return esc(d ? districtDisplayName(d) : 'that district')
  }
  const below = need > 0 ? ' below' : ''
  switch (p.leftReason) {
    case 'finished': {
      const from = place(p.leftFrom)
      return me
        ? `You finished ${from}, so you no longer fill the ${from} spot on this team. Your plays so far still count.`
        : `${who} finished ${from}, so they no longer fill the ${from} spot on this team. Their plays so far still count. You can invite someone still restoring ${from}${below}.`
    }
    case 'restored_here':
      return me
        ? "You've finished restoring this district, so you no longer count toward this team."
        : `${who} finished restoring this district, so they no longer count toward this team. You're free to team up with someone else${below}.`
    case 'no_district':
      return me
        ? "You aren't restoring a district right now, so you don't count toward this team until you start one."
        : `${who} isn't restoring a district right now, so they don't count toward this team until they start one. You're free to team up with someone else${below}.`
    default:
      return me
        ? "Your time restoring this district ran out, so you can't contribute here until you start it again."
        : `${who} ran out of time restoring this district, so they can't contribute here until they start it again. You're free to team up with someone else${below}.`
  }
}

/** "You're helping …" links for ReConnect teams this agent joined as a
 *  recruit on another district (getMyRecruitMissions). Accepting used to be
 *  the last a recruit ever saw of their team. Only teams still in progress:
 *  a finished or timed-out quest has nothing left to do, so its card goes
 *  (the district itself still shows how it ended). */
export function recruitLinks(state, hereId) {
  return (state.reconnectHelping || []).filter((h) => h.districtId !== hereId && !h.complete && !h.expired).map((h) => {
    const link = el('button', 'recruit-link', `
      <span class="recruit-link-eyebrow">HELPING A TEAM · RECONNECT</span>
      <b>You're helping at ${esc(h.districtName)}</b>
      <small>${esc(h.trackLabel ? `Streaming ${h.trackLabel} together. Not your own district.` : 'Not your own district.')}</small>
      <span class="recruit-link-go">Go to team quest <i aria-hidden="true">→</i></span>`)
    link.setAttribute('aria-label', `You're helping at ${h.districtName}. Go to the team quest. This isn't your own district.`)
    link.type = 'button'
    link.onclick = (e) => goDistrict(h.wardId, h.districtId, { x: e.clientX, y: e.clientY })
    return link
  })
}

const RECRUIT_LEAVE_ERRORS = {
  use_quest_exit: "You're restoring this district, so use the quest's exit options instead.",
  not_in_mission: "You're no longer on this team.",
  mission_complete: 'This team already finished the quest.',
  contribution_unavailable: "Couldn't check your plays just now — try again in a moment.",
  contribution_changed: 'A new play just came in — try again in a moment.',
}

/** A recruit's way off the team (leaveRecruitTeam): free, and their pooled
 *  plays stay in the team's total. Sits where Quest Exit sits for everyone
 *  else, in the same style. */
function recruitLeaveRow(d, res, myRow) {
  const row = el('div', 'qs-row')
  const btn = el('button', 'qs-entry', `
    <span class="qs-entry-copy">
      <span class="qs-entry-title">Can't stay on this team?</span>
      <span class="qs-entry-sub">Leave team &middot; free</span>
    </span>
    <span class="qs-entry-go" aria-hidden="true">↗</span>
  `)
  btn.type = 'button'
  btn.onclick = async () => {
    const plays = Number(myRow.streams) || 0
    const seat = res.config.seats?.helperFrom ? `Your ${res.config.seats.helperFrom} seat` : 'Your seat'
    if (!window.confirm(`Leave this ${districtDisplayName(d)} team?

`
      + (plays ? `Your ${plays} play${plays === 1 ? '' : 's'} stay in the team's total. ` : '')
      + `${seat} opens for someone else.`)) return
    btn.disabled = true
    const r = await call('leaveRecruitTeam', { agentNo: getAgentNo(), districtId: d.id })
    if (!r.success) {
      btn.disabled = false
      toast(RECRUIT_LEAVE_ERRORS[r.error] || reconnectError(r.error))
      return
    }
    toast('You left the team')
    // The team is gone from this screen now — back to the agent's own district.
    const fresh = await call('getGameState', { agentNo: getAgentNo() })
    if (fresh?.success) setState(fresh)
    const home = fresh?.success ? fresh.activeDistrict : null
    if (home?.wardId) goDistrict(home.wardId, home.id)
    else goWorld()
  }
  row.appendChild(btn)
  return row
}

function reconnectMissionBlock(title, body, label = 'MISSION') {
  return el('section', 'reconnect-core reconnect-mission-core', `
    ${label ? `<span>${label}</span>` : ''}<b>${esc(title || 'ReConnect Quest')}</b>
    ${body ? `<p>${body}</p>` : ''}`)
}

function reconnectTeamBlock(body) {
  return el('section', 'reconnect-core reconnect-team-core', `<span>TEAM</span><b>${body}</b>`)
}

function reconnectNextBlock(title, body = '') {
  return el('section', 'reconnect-next', `<span>NEXT STEP</span><b>${title}</b>${body ? `<p>${body}</p>` : ''}`)
}

function reconnectDisclosure(label, content, open = false) {
  const details = el('details', 'reconnect-disclosure')
  details.open = open
  details.append(el('summary', '', label), content)
  return details
}

/* — Team Boost (see reconnect-missions.ts's teamBoost config) — the reward
   for a completed team-up mission: pick up to maxPicks of your own track/
   album goals here for a one-time progress bonus each. Self-contained
   card, loaded lazily since the mission-complete panel already renders
   without it — most agents on this quest never need it opened. */
function teamBoostPicker(d) {
  const box = el('div', 'card reconnect-team-boost')
  box.appendChild(el('div', 'eyebrow', 'TEAM BOOST'))
  const body = el('div', 'muted', 'Loading your boost…')
  box.appendChild(body)
  const paintProgress = (picks) => {
    body.innerHTML = ''
    body.appendChild(el('p', '', 'Boost active — every teammate’s streams count toward these, shared:'))
    const list = el('div', 'reconnect-boost-list')
    for (const p of picks) {
      list.appendChild(el('div', 'reconnect-boost-row',
        `<span>${esc(p.label)}</span><b>${p.progress}<i>/ ${p.target}</i></b>`))
    }
    body.appendChild(list)
  }
  call('getTeamBoostStatus', { agentNo: getAgentNo(), districtId: d.id }).then((res) => {
    if (!res?.success || !res.available) { box.remove(); return }
    body.innerHTML = ''
    if (res.alreadyPicked) { paintProgress(res.picks || []); return }
    body.innerHTML = `<p>Your team finished — pick up to ${res.maxPicks} tracks to pool across all ${res.requiredAgents} of you. Picking raises each one's target, but every teammate's real streams toward it count for everyone — this is your whole team's one shared pick, so agree in Team Chat first.</p>`
    const list = el('div', 'reconnect-boost-list')
    const checked = new Set()
    for (const g of res.goals || []) {
      const row = el('label', 'reconnect-boost-row')
      const box2 = el('input', '')
      box2.type = 'checkbox'
      box2.onchange = () => {
        if (box2.checked) {
          if (checked.size >= res.maxPicks) { box2.checked = false; return }
          checked.add(g.ref)
        } else checked.delete(g.ref)
        submit.disabled = checked.size === 0
      }
      row.append(box2, el('span', '', `${esc(g.label)} <small>(solo target ${g.target})</small>`))
      list.appendChild(row)
    }
    body.appendChild(list)
    const submit = el('button', 'btn btn-primary', 'Apply boost')
    submit.disabled = true
    submit.onclick = async () => {
      submit.disabled = true
      const r = await call('pickTeamBoostGoals', {
        agentNo: getAgentNo(), districtId: d.id,
        picks: [...checked].map((ref) => ({ ref })),
      })
      if (!r.success) { toast(r.error || 'Could not apply your boost'); submit.disabled = false; return }
      toast('Boost applied — check back for the team’s combined progress')
      paintProgress(r.picks.map((p) => ({ label: p.label, target: p.pooledTarget, progress: 0 })))
    }
    body.appendChild(submit)
  })
  return box
}

/* — Puzzle variants (sotd / cipher / memory) — */

const PUZZLE_EYEBROW = { sotd: 'SONG OF THE DAY', cipher: 'CIPHER', memory: 'MEMORY FRAGMENT' }

function paintPuzzlePanel(box, d, r) {
  box.innerHTML = ''
  box.appendChild(el('div', 'eyebrow', PUZZLE_EYEBROW[r.variant] || 'ReConnect SIGNAL'))
  box.appendChild(reconnectMissionBlock(d.reconnect?.label || 'ReConnect Quest', esc(r.prompt || 'Crack the signal.')))
  box.appendChild(reconnectTeamBlock('Solo signal'))

  if (r.done) {
    box.appendChild(reconnectNextBlock('Quest complete — finish the district'))
    return
  }
  if (r.attemptsLeft <= 0) {
    box.appendChild(reconnectNextBlock('No attempts left — ask for help'))
    const help = el('a', 'btn btn-ghost reconnect-help-link', 'Ask for help in ReConnect GC')
    help.href = 'https://ig.me/j/AbZYVFwKMMuh1zzV/'
    help.target = '_blank'
    help.rel = 'noopener noreferrer'
    box.appendChild(help)
    return
  }

  box.appendChild(reconnectNextBlock('Submit your answer', `${r.attemptsLeft} ${r.attemptsLeft === 1 ? 'try' : 'tries'} left`))
  const row = el('div', 'reconnect-invite-row')
  const input = el('input', 'ob-input')
  input.placeholder = r.variant === 'sotd' ? 'Paste the YouTube link' : 'Your answer'
  const submitBtn = el('button', 'btn btn-primary', 'Submit')
  submitBtn.onclick = async () => {
    const answer = input.value.trim()
    if (!answer) { toast(reconnectError(r.variant === 'sotd' ? 'youtube_url_required' : 'answer_required')); return }
    submitBtn.disabled = true
    const res = await call('submitReconnectPuzzleAnswer', { agentNo: getAgentNo(), districtId: d.id, answer })
    submitBtn.disabled = false
    if (!res.success) { toast(reconnectError(res.error)); return }
    toast(res.solved ? 'Correct — signal locked in.' : res.attemptsLeft > 0 ? 'Not quite — try again.' : "Out of attempts.")
    const fresh = await call('getGameState', { agentNo: getAgentNo() })
    if (fresh.success) setState(fresh)
  }
  row.append(input, submitBtn)
  box.appendChild(el('div', 'reconnect-primary-action')).appendChild(row)
}

/* — Co-op variants (connect / invite) — */

function reconnectQuestSignature(res) {
  const mission = res.mission ? { ...res.mission } : null
  if (mission) {
    delete mission.messages
    delete mission.messageCount
  }
  return JSON.stringify({
    available: res.available,
    variant: res.variant,
    config: res.config,
    idleThreshold: res.idleThreshold,
    mission,
  })
}

function refreshMountedMissionChat(box, mission) {
  if (!box._chat || box._chat.missionId !== mission?.id) return
  box._mission = mission
  updateChatThread(box._chat.node, mission.messages, { emptyText: 'No messages yet — say hi to your team.' })
  if (box._chat.node.isConnected) markReconnectChatSeen(mission.id, mission.messageCount)
  paintChatButton(box)
}

/** The Team Chat button, with its "N new" badge. */
function paintChatButton(box) {
  const m = box._mission
  if (!box._chatBtn || !m) return
  const badge = reconnectChatBadgeText(reconnectChatUnreadCount(m.messageCount, getReconnectChatSeen(m.id)))
  box._chatBtn.innerHTML = `${rcIcon('chat')}Team Chat${badge ? ` <span class="reconnect-chat-badge">${esc(badge)} new</span>` : ''}`
}

/** Team Chat in its own sheet: the same thread and message box as before. */
function openMissionChat(box) {
  const m = box._mission
  if (!m || !box._chat) return
  const sheet = el('div', 'sheet reconnect-chat-sheet', `
    <span class="rl-eyebrow">${rcIcon('handshake')}ReConnect</span>
    <h3 tabindex="-1" data-autofocus="true">Team Chat</h3>`)
  sheet.appendChild(box._chat.node)
  showOverlay(asBottomSheet(sheet, hideOverlay))
  markReconnectChatSeen(m.id, m.messageCount)
  paintChatButton(box)
  // The bell counts unread Team Chat too; repaint it so it drops now.
  const hud = document.getElementById('hud')
  if (hud && getState()) renderHud(hud, getState())
}

/** Options in its own sheet: How to play, Manage invites, Leave Quest. */
function openMissionOptions(box, body) {
  const sheet = el('div', 'sheet reconnect-options-sheet', `
    <span class="rl-eyebrow">${rcIcon('handshake')}ReConnect</span>
    <h3 tabindex="-1" data-autofocus="true">Options</h3>`)
  const holder = el('div', 'reconnect-options-body')
  holder.appendChild(body)
  box._optionsHolder = holder
  sheet.append(holder)
  showOverlay(asBottomSheet(sheet, hideOverlay))
}

/** One row of the Options sheet that opens only when tapped. */
function optionSection(label, nodes, icon) {
  const details = el('details', 'rl-opt')
  details.appendChild(el('summary', '', `<span>${icon ? rcIcon(icon) : ''}${label}</span>`))
  const body = el('div', 'rl-opt-body')
  body.append(...nodes)
  details.appendChild(body)
  return details
}

/** Progress milestones on a bar: three subtle ticks that light up as the
 *  team passes them; a tick crossed since the last look pulses once. */
function addMilestones(bar, pct, missionId) {
  const track = bar.querySelector('.pbar')
  if (!track) return
  track.classList.add('has-ticks')
  const { hit, fresh } = milestoneState(missionId, pct)
  for (const t of MILESTONES) {
    const tick = el('i', 'pbar-tick' + (hit.includes(t) ? ' is-hit' : '') + (fresh.includes(t) ? ' is-new' : ''))
    tick.style.left = `${t}%`
    track.appendChild(tick)
  }
}

/** Quest complete: a short celebration with the team and Share our win.
 *  Shown once per mission, on a device that saw the quest while open. */
export function maybeCelebrateQuest(d) {
  const m = d?.reconnect?.mission
  // Never over another open sheet (a badge reveal, say); it waits for the next render.
  const overlay = document.getElementById('overlay')
  if (overlay && !overlay.hidden) return
  if (!d?.reconnect?.done || m?.status !== 'complete' || !celebrateOnce(m.id)) return
  const team = (m.participants || []).filter((p) => p.status === 'joined')
  const seats = lobbySeats(team, team.length)
  const others = team.filter((p) => !p.isMe).map((p) => esc(p.codename))
  const what = m.sharedTrack ? `${esc(m.sharedTrack.label)} to ${m.sharedTrack.target} streams` : 'the ReConnect Quest'
  const sheet = el('div', 'sheet rl-win', `
    <span class="rl-eyebrow">${rcIcon('handshake')}ReConnect</span>
    <span class="rl-win-badge">${rcIcon('trophy')}</span>
    <h3 tabindex="-1" data-autofocus="true">Quest complete</h3>
    <div class="rl-seats rl-win-seats">${lobbySeatsHtml(seats)}</div>
    <p class="rl-win-line">${others.length ? `You, ${others.join(' and ')}` : 'Your team'} took ${what} together.</p>`)
  const share = el('button', 'btn btn-primary rl-win-share', `${rcIcon('share')}Share our win`)
  share.type = 'button'
  share.onclick = () => showOverlay(questShareSheet(d.id))
  sheet.appendChild(share)
  try { navigator.vibrate?.(30) } catch (_) {}
  showOverlay(sheet)
}

function refreshMountedMissionDeadline(box, mission) {
  const host = box.querySelector('.reconnect-problems')
  if (!host) return
  let deadline = host.querySelector('.reconnect-mission-deadline')
  const msLeft = mission?.expiresAt ? new Date(mission.expiresAt).getTime() - Date.now() : Infinity
  const daysLeft = Math.ceil(msLeft / 86400000)
  if (!Number.isFinite(daysLeft) || daysLeft > 3) {
    deadline?.remove()
    return
  }
  const urgent = daysLeft <= 2
  const text = daysLeft <= 0 ? 'Last day for this mission'
    : daysLeft === 1 ? '<b>1 day</b> left for this mission'
    : `<b>${daysLeft} days</b> left for this mission`
  const html = `<span class="deadline-kind">Team mission expires</span><span>⏳ ${text} — after that it expires and any invites are lost.</span>`
  if (!deadline) {
    deadline = el('div', 'board-deadline reconnect-mission-deadline')
    host.prepend(deadline)
  }
  deadline.className = 'board-deadline reconnect-mission-deadline' + (urgent ? ' is-urgent' : '')
  if (deadline.innerHTML !== html) deadline.innerHTML = html
}

export function paintMissionPanel(box, d, res) {
  const nextSignature = reconnectQuestSignature(res)
  if (box.dataset.questSignature === nextSignature) {
    refreshMountedMissionChat(box, res.mission)
    refreshMountedMissionDeadline(box, res.mission)
    return
  }
  box.dataset.questSignature = nextSignature

  const disclosureKey = (node) => {
    const text = node.querySelector(':scope > summary')?.textContent?.trim() || ''
    return text.startsWith('Team Chat') ? 'Team Chat' : text
  }
  const openDisclosures = new Set(
    [...box.querySelectorAll('details[open]')].map(disclosureKey).filter(Boolean),
  )
  const expandedChecklists = new Set(
    [...box.querySelectorAll('.reconnect-agent-toggle[aria-expanded="true"]')]
      .map((toggle) => toggle.closest('.reconnect-agent')?.dataset.agentCodename)
      .filter(Boolean),
  )
  const pageScroll = document.scrollingElement?.scrollTop ?? 0
  const restoreViewState = () => {
    for (const disclosure of box.querySelectorAll('details')) {
      if (openDisclosures.has(disclosureKey(disclosure))) disclosure.open = true
    }
    for (const row of box.querySelectorAll('.reconnect-agent[data-agent-codename]')) {
      if (!expandedChecklists.has(row.dataset.agentCodename)) continue
      row.querySelector('.reconnect-agent-toggle')?.setAttribute('aria-expanded', 'true')
      const detail = row.querySelector('.reconnect-checklist-detail')
      if (detail) detail.hidden = false
    }
    if (document.scrollingElement) document.scrollingElement.scrollTop = pageScroll
  }

  // The Team Chat node is kept on the box across repaints and shown in its
  // own sheet, so progress, roster and messages can all update without
  // replacing the composer the player may be typing into.
  if (box._chat && box._chat.missionId !== res.mission?.id) box._chat = null

  const refresh = async () => {
    const fresh = await call('getReconnectMission', { agentNo: getAgentNo(), districtId: d.id })
    if (fresh?.success) paintMissionPanel(box, d, fresh)
  }

  box.innerHTML = ''
  box.appendChild(el('div', 'eyebrow', res.variant === 'invite' ? 'INVITE BACKUP' : 'CONNECT'))
  const m = res.mission
  const me = getAgentNo()
  if (!res.recruit && ['open', 'complete'].includes(m?.status) && m.participants?.some(p => p.isMe && p.status === 'joined')) {
    const shareQuest = el('button', 'reconnect-quest-share', `${rcIcon('share')}Share Quest`)
    shareQuest.onclick = () => showOverlay(questShareSheet(d.id))
    box.appendChild(shareQuest)
  }
  const sharedProgressRatio = m?.sharedTrack
    ? Number(m.sharedTrack.progress || 0) / Math.max(1, Number(m.sharedTrack.target || 0))
    : m?.sharedTracks
      ? Number(m.sharedTracks.progress || 0) / Math.max(1, Number(m.sharedTracks.goal || 0))
      : m?.eraCards
        ? Number(m.eraCards.progress || 0) / Math.max(1, Number(m.eraCards.goal || 0))
        : 0
  box.classList.toggle('is-near-complete', m?.status === 'open' && sharedProgressRatio >= 0.8)
  box.classList.toggle('is-complete', m?.status === 'complete')

  if (res.skipped) {
    box.classList.add('is-complete')
    box.appendChild(reconnectMissionBlock(d.reconnect?.label || 'ReConnect Quest',
      'This district no longer requires the ReConnect Quest.'))
    box.appendChild(reconnectTeamBlock('ReConnect · Skipped'))
    box.appendChild(reconnectNextBlock('Finish your track and album goals',
      "The Quest wasn't completed. Mission Bond is only earned by completing one."))
    return
  }

  if (m?.status === 'complete') {
    // Name the partner. An agent who got here by ACCEPTING an invite never
    // sent one themselves, so a bare "everyone's in" reads as the mission
    // completing on its own — one player reported exactly that ("I didn't
    // invite anyone but it's completed"). Saying who they teamed up with
    // makes the other half of the flow visible after the fact.
    const others = (m.participants || []).filter((p) => !p.isMe && p.status === 'joined')
    const withWho = others.length ? ` with ${others.map(cardNameHtml).join(' and ')}` : ''
    const missionBody = m.sharedTrack
      ? `Team up and take ${esc(m.sharedTrack.label)} to ${m.sharedTrack.target} combined plays.${m.warOfCards ? ' Then everyone plays one game of War of Cards.' : ''}`
      : m.checklist
        ? `Build a team of ${m.requiredAgents} agents. Each agent streams all ${m.checklist.total} tracks once.`
        : m.sharedTracks
          ? esc(sharedTracksPitch(m.sharedTracks))
          : m.eraCards
            ? `All ${m.requiredAgents} of you completed ${m.eraCards.perMember} different Era Cards.`
            : 'Complete this district ReConnect Quest together.'
    box.appendChild(reconnectMissionBlock(d.reconnect?.label || 'ReConnect Quest', missionBody))
    box.appendChild(reconnectTeamBlock(m.participants.filter((p) => p.status === 'joined').map((p) => (p.isMe ? 'You' : cardNameHtml(p))).join(' + ') || 'Team complete'))
    const completeScoreline = el('section', 'reconnect-coop-progress reconnect-complete-progress')
    const joinedCount = m.participants.filter((p) => p.status === 'joined').length
    const completeScores = el('div', 'reconnect-scoreline')
    completeScores.appendChild(el('div', 'reconnect-score', `<b>${joinedCount}<i>/ ${m.requiredAgents}</i></b><span>ARMY together</span>`))
    if (m.sharedTrack) {
      completeScores.appendChild(el('div', 'reconnect-score', `<b>${m.sharedTrack.progress}<i>/ ${m.sharedTrack.target}</i></b><span>signal complete</span>`))
      if (m.warOfCards) completeScores.appendChild(el('div', 'reconnect-score', `<b>${m.warOfCards.done}<i>/ ${m.warOfCards.total}</i></b><span>War of Cards</span>`))
    } else if (m.checklist) {
      completeScores.appendChild(el('div', 'reconnect-score', `<b>${joinedCount}<i>/ ${joinedCount}</i></b><span>lists cleared</span>`))
    } else if (m.sharedTracks) {
      completeScores.appendChild(el('div', 'reconnect-score', `<b>${m.sharedTracks.cleared}<i>/ ${m.sharedTracks.total}</i></b><span>songs complete</span>`))
    } else if (m.eraCards) {
      completeScores.appendChild(el('div', 'reconnect-score', `<b>${m.eraCards.goal}<i>/ ${m.eraCards.goal}</i></b><span>Era Cards</span>`))
    }
    completeScoreline.appendChild(completeScores)
    if (m.sharedTracks) completeScoreline.appendChild(sharedSetlist(m.sharedTracks))
    if (m.eraCards) completeScoreline.appendChild(eraCardsRoster(m))
    box.appendChild(completeScoreline)
    box.appendChild(reconnectNextBlock(res.recruit ? 'Quest complete — thanks for helping' : 'Quest complete — finish the district',
      m.sharedTrack && m.warOfCards ? `${esc(m.sharedTrack.label)} reached ${m.sharedTrack.target} combined plays and everyone played War of Cards${withWho}.`
        : m.sharedTrack ? `${esc(m.sharedTrack.label)} reached ${m.sharedTrack.target} combined plays${withWho}.`
        : m.checklist ? `Everyone cleared all ${m.checklist.total} tracks${withWho}.`
        : m.sharedTracks ? `All ${m.sharedTracks.total} ${esc(m.sharedTracks.noun || 'songs')} reached ${m.sharedTracks.target}${withWho}.`
        : m.eraCards ? `Everyone completed ${m.eraCards.perMember} different Era Cards${withWho}.`
        : `You teamed up${withWho}.`))
    if (res.config.teamBoost) box.appendChild(teamBoostPicker(d))
    return
  }

  const myRow = m?.participants?.find((p) => p.isMe)

  if (!m || m.status !== 'open') {
    const st = res.config.sharedTrack
    const cl = res.config.checklist
    const ms = res.config.sharedTracks
    const ec = res.config.eraCards
    // A mixed-district team (config.seats, from crossDistrictSeats): say who
    // the team is made of, not just how big it is.
    const seats = res.config.seats
    const teamPhrase = seats
      ? `Team up with ${seats.local - 1} more agent${seats.local - 1 === 1 ? '' : 's'} from ${esc(districtDisplayName(d))} and recruit ${seats.helper} from ${esc(seats.helperFrom)}`
      : `Build a ${res.config.requiredAgents}-agent team`
    const missionBody = res.variant === 'invite'
      ? `${seats ? teamPhrase : `Build a ${res.config.requiredAgents}-agent team in ${esc(districtDisplayName(d))}`}.`
      : st
        ? `${teamPhrase}, then stream ${esc(st.label)} to ${st.target} combined plays.`
        : cl
          ? `${seats ? teamPhrase : `Build a team of ${res.config.requiredAgents} agents`}. Each agent streams all ${cl.tracks.length} tracks once.`
          : ms
            ? `${teamPhrase}. ${esc(sharedTracksPitch(ms))}`
          : ec
            ? `${teamPhrase}. ${esc(eraCardsPitch(ec.perMember, res.config.requiredAgents))}`
          : `${teamPhrase}.`
    const preNotes = questRuleNotes(res.config)
    box.appendChild(reconnectMissionBlock(d.reconnect?.label || 'ReConnect Quest', missionBody + (preNotes ? ` ${esc(preNotes)}` : '')))
    box.appendChild(reconnectTeamBlock(seats
      ? `You · ${seats.local - 1} seat${seats.local - 1 === 1 ? '' : 's'} for this district · ${seats.helper} for ${esc(seats.helperFrom)}`
      : `You · ${Math.max(0, res.config.requiredAgents - 1)} open seat${res.config.requiredAgents - 1 === 1 ? '' : 's'}`))
    box.appendChild(reconnectNextBlock('Open this quest to find teammates'))
    const moreBody = el('div', 'reconnect-details-body')
    const how = el('details', 'reconnect-how')
    how.innerHTML = ms?.copy && res.variant !== 'invite'
      ? `<summary>How this mission works</summary>${questCopyHtml(ms.copy)}`
      : `<summary>How this mission works</summary><p>${res.variant === 'invite'
      ? 'Invite active agents here. Their acceptance completes the team step—no extra streaming is needed.'
      : st
        ? `After everyone accepts, stream ${esc(st.label)}. Every team member's plays add up until the shared total reaches ${st.target}.`
        : cl
          ? `After everyone accepts, each team member streams every track on the list at least once — on their own, nothing pools between teammates.`
          : ms
            ? `After everyone accepts, stream the songs together: every teammate's plays add up per song, up to ${ms.target} each.${ms.hidden ? ` The list starts as ???: a song's name appears the first time any of you streams it${ms.tracks?.some((t) => t.quiz) ? ', and the one that isn’t on Spotify is a quiz you answer instead' : ''}.` : ''}`
          : ec
            ? `Each teammate completes ${ec.perMember} different Era Cards of their own — weekly, special or birthday cards all count. Only cards completed after that teammate joins count, each card once per agent. A card registers when its agent opens HT after finishing it.`
          : 'After everyone accepts, each team member streams at least one of their own active district goals.'}</p>`
    moreBody.appendChild(how)
    if (ms && res.variant !== 'invite') moreBody.appendChild(sharedSetlist(ms))
    // Who's already standing here, BEFORE committing to open anything. The
    // pickable list used to appear only after opening a mission, so this
    // screen — the one everybody sees first — could never say whether
    // anyone was actually around to team up with. "Open a mission" reads as
    // a shot in the dark without it, and as answering someone with it.
    const waiting = el('p', 'muted reconnect-waiting-now')
    moreBody.appendChild(waiting)
    call('getInviteCandidates', { agentNo: me, districtId: d.id }).then((res2) => {
      const n = res2?.success ? (res2.candidates?.length || 0) : 0
      if (n) {
        waiting.innerHTML = n === 1
          ? `<b>1 agent is waiting for a partner here right now.</b> Open a mission to invite them.`
          : `<b>${n} agents are waiting for a partner here right now.</b> Open a mission to invite one.`
        return
      }
      // Nobody free yet — say so only if there's a real reason more people
      // are coming (see getInviteCandidates), otherwise stay quiet rather
      // than announcing an empty list nobody asked about yet.
      if (res2?.stillOnHomeBase) {
        waiting.textContent = `Nobody's free to team up with yet — ${res2.stillOnHomeBase} `
          + `${res2.stillOnHomeBase === 1 ? 'agent is' : 'agents are'} still restoring Home Base and will be able to join here once they finish.`
      } else {
        waiting.remove()
      }
    })

    const openBtn = el('button', 'btn btn-primary', res.variant === 'invite' ? 'Start inviting' : 'Open a mission')
    openBtn.onclick = async () => {
      openBtn.disabled = true
      const r = await call('openReconnectMission', { agentNo: me, districtId: d.id })
      if (r.success) paintMissionPanel(box, d, { success: true, available: true, variant: res.variant, config: res.config, mission: r.mission })
      else { toast(reconnectError(r.error)); openBtn.disabled = false }
    }
    box.appendChild(el('div', 'reconnect-primary-action')).appendChild(openBtn)
    box.appendChild(reconnectDisclosure('Details', moreBody))
    return
  }

  // A mission is open — show live progress either way. "Ready" (joined) is
  // its own state, separate from "streamed" — a joined agent who hasn't
  // streamed yet is still fully counted toward the team, just with nothing
  // to show on the shared total yet. Leading with a plain-language status
  // line before the bars, because "1/2 joined" reads as a fraction to parse,
  // not a sentence to understand at a glance.
  // Someone whose own attempt here lapsed can't contribute or even open this
  // mission, so they don't count toward a ready team — otherwise the panel
  // claims "2 of 2 ready" for a pairing that can never finish.
  const joined = m.participants.filter((p) => p.status === 'joined' && !p.leftDistrict)
  const dropped = m.participants.filter((p) => p.status === 'joined' && p.leftDistrict)
  // An expired invite is not pending — nobody is going to answer it. Kept
  // separate so the "only N more acceptances needed" line below doesn't
  // count on a reply that can never come.
  const pending = m.participants.filter((p) => p.status === 'invited' && !p.inviteExpired)
  const expired = m.participants.filter((p) => p.status === 'invited' && p.inviteExpired)
  const need = Math.max(0, m.requiredAgents - joined.length)
  const idlers = m.participants.filter((p) => p.status === 'joined' && p.idle && !p.isMe && !p.leftDistrict)
  // A mixed-district team (Urmi Terrace: two from here + one from Home Base)
  // says exactly who is still needed.
  const seatInfo = res.config?.seats || null
  const needs = seatNeeds(m.participants, seatInfo)
  const localName = districtDisplayName(d)
  const findWho = needs && need > 0
    ? seatNeedsPhrase(needs, esc(localName), esc(seatInfo.helperFrom))
    : `${need} more ARMY${need === 1 ? '' : 's'}`
  const missionBody = res.variant === 'invite'
    ? `Build a ${m.requiredAgents}-agent team in ${esc(districtDisplayName(d))}.`
    : m.sharedTrack
      ? (need > 0
        ? `Find ${findWho} and stream ${esc(m.sharedTrack.label)} ${m.sharedTrack.target} times together!`
        : `Stream ${esc(m.sharedTrack.label)} ${m.sharedTrack.target} times together!`)
      : m.checklist
        ? `Build a team of ${m.requiredAgents} agents. Each agent streams all ${m.checklist.total} tracks once.`
        : m.sharedTracks
          ? `${need > 0 ? `Find ${findWho}. ` : ''}${esc(sharedTracksPitch(m.sharedTracks))}`
        : m.eraCards
          ? `${need > 0 ? `Find ${findWho}. ` : `Build a team of ${m.requiredAgents}. `}${esc(eraCardsPitch(m.eraCards.perMember, m.requiredAgents))}`
        : `Find ${need > 0 ? `${need} more ARMY${need === 1 ? '' : 's'}` : 'your team'} for ${esc(districtDisplayName(d))}.`
  box.classList.add('is-lobby')
  const ruleNotes = questRuleNotes(res.config)
  box.appendChild(reconnectMissionBlock(d.reconnect?.label || 'ReConnect Quest', missionBody
    + (ruleNotes ? ` ${esc(ruleNotes)}` : '')
    + (res.recruit ? ` You joined from ${esc(res.config.seats?.helperFrom || 'another district')} — your plays count toward this total.` : ''), ''))
  // How-it-works notes go under More options, not in the way of the lobby.
  const howNotes = el('div', 'reconnect-how-notes')
  box.appendChild(howNotes)
  const problemHost = el('div', 'reconnect-problems')
  box.appendChild(problemHost)

  // The mission's own 7-day clock — returned by the server (m.expiresAt) but
  // never shown anywhere until now. The DISTRICT's deadline already gets a
  // loud ⏳ banner the instant it's close (ui-district.js's board-deadline);
  // a stalled mission has the exact same shape of "this goes away soon" risk
  // and got none of that visibility — someone could watch an invite sit
  // unanswered for days with no idea the whole mission was about to expire
  // out from under them. Same class, same wording pattern, so it reads as
  // the same kind of warning a player has already learned to notice.
  refreshMountedMissionDeadline(box, m)

  const next = reconnectPlayerNext({
    variant: res.variant, myStatus: myRow?.status, need,
    pendingNames: pending.map((p) => p.codename), expiredCount: expired.length,
    idleCount: idlers.length, isCreator: m.isCreator, cipher: m.cipher,
    sharedTrack: m.sharedTrack, checklist: m.checklist, sharedTracks: m.sharedTracks, myChecklistDone: myRow?.streams,
    eraCards: m.eraCards, myEraCards: myRow?.streams,
    recruit: res.recruit ? { districtName: districtDisplayName(d) } : null,
    warOfCards: m.warOfCards, myWarPlayed: !!myRow?.warPlayed, bombActive: bombIsCharged(),
  })
  const nextTitle = esc(next.title)
  const nextBody = esc(next.body)
  const progressHost = el('section', 'reconnect-coop-progress')
  const scoreline = el('div', 'reconnect-scoreline')
  scoreline.appendChild(el('div', 'reconnect-score', `
    <b>${joined.length}<i>/ ${m.requiredAgents}</i></b><span>Teammates</span>
  `))
  progressHost.appendChild(scoreline)

  if (res.variant === 'connect' && m.sharedTrack) {
    const st = m.sharedTrack
    const pct = Math.min(100, Math.round((st.progress / Math.max(1, st.target)) * 100))
    scoreline.appendChild(el('div', 'reconnect-score', `
      <b>${st.progress}<i>/ ${st.target}</i></b><span>Streams</span>
    `))
    const war = m.warOfCards || null
    const stBar = labeledBar(war ? `Stage 1 · ${st.label} streams` : `${st.label} streams`, `${st.progress}/${st.target}`, pct, st.progress >= st.target)
    addMilestones(stBar, pct, m.id)
    progressHost.appendChild(stBar)
    if (war) {
      scoreline.appendChild(el('div', 'reconnect-score', war.unlocked
        ? `<b>${war.done}<i>/ ${war.total}</i></b><span>Played</span>`
        : `<b>🔒</b><span>War of Cards</span>`))
      progressHost.appendChild(warStageBlock(war, m, myRow))
    }
    howNotes.appendChild(el('p', 'muted reconnect-together-note', war
      ? `Build a team of ${m.requiredAgents}. Once everyone accepts, all your ${esc(st.label)} streams add up. Reaching ${st.target} opens War of Cards for all ${m.requiredAgents} of you for this quest; the quest completes once everyone has finished one game.`
      : `Build a team of ${m.requiredAgents}. Once everyone accepts, all your ${esc(st.label)} streams add up. Reach ${st.target} together to complete the quest.`))
  } else if (res.variant === 'connect' && m.sharedTracks) {
    const ms = m.sharedTracks
    scoreline.appendChild(el('div', 'reconnect-score', ms.clues
      ? `<b>${ms.solved}<i>/ ${ms.clues}</i></b><span>clues solved</span>`
      : ms.hidden
      ? `<b>${ms.found}<i>/ ${ms.total}</i></b><span>songs found</span>`
      : `<b>${ms.cleared}<i>/ ${ms.total}</i></b><span>songs complete</span>`))
    const msPct = Math.min(100, Math.round((ms.progress / Math.max(1, ms.goal)) * 100))
    const msBar = labeledBar('Streams together', `${ms.progress}/${ms.goal}`, msPct, ms.progress >= ms.goal)
    addMilestones(msBar, msPct, m.id)
    progressHost.appendChild(msBar)
    // Plays on an unguessed clue are pooled but not shown, so the team
    // total can sit below what the roster adds up to. Say so.
    if (ms.clues && ms.solved < ms.clues) progressHost.appendChild(el('p', 'muted reconnect-together-note',
      'This total counts revealed songs only. Eligible plays on hidden songs still count and show up once the song is guessed.'))
    // Rules before the clues, so nobody guesses without knowing the goal.
    if (ms.copy) {
      const how = el('details', 'reconnect-how')
      how.innerHTML = `<summary>How to complete this quest</summary>${questCopyHtml(ms.copy)}`
      progressHost.appendChild(how)
    }
    // Only a joined teammate guesses; a pending invitee sees the hint.
    progressHost.appendChild(sharedSetlist(ms, myRow?.status === 'joined' ? {
      onGuess: async (n, answer) => {
        const r = await call('answerReconnectSharedTrack', { agentNo: me, districtId: d.id, track: n, answer })
        if (r?.success && r.solved) {
          toast(r.complete ? '🎉 You got it — Quest complete!' : '🎉 You got it! The song is revealed for your team.', 4800)
          refresh()
        }
        return r
      },
    } : {}))
    if (!ms.copy) progressHost.appendChild(el('p', 'muted reconnect-together-note', ms.hidden
      ? `Every teammate's plays add up per song, up to ${ms.target} each. A ??? song shows its name the first time any of you streams it.`
      : `Every teammate's plays add up per song, up to ${ms.target} each.`))
  } else if (res.variant === 'connect' && m.eraCards) {
    const ec = m.eraCards
    scoreline.appendChild(el('div', 'reconnect-score', `
      <b>${ec.progress}<i>/ ${ec.goal}</i></b><span>Era Cards</span>
    `))
    const ecPct = Math.min(100, Math.round((ec.progress / Math.max(1, ec.goal)) * 100))
    const ecBar = labeledBar('Era Cards together', `${ec.progress}/${ec.goal}`, ecPct, ec.progress >= ec.goal)
    addMilestones(ecBar, ecPct, m.id)
    progressHost.appendChild(ecBar)
    progressHost.appendChild(eraCardsRoster(m))
  } else if (res.variant === 'connect' && m.checklist) {
    const total = m.checklist.total
    const myDone = Math.min(total, Number(myRow?.streams) || 0)
    const clearedCount = joined.filter((p) => Math.min(total, Number(p.streams) || 0) >= total).length
    scoreline.appendChild(el('div', 'reconnect-score', `
      <b>${clearedCount}<i>/ ${joined.length}</i></b><span>lists cleared</span>
    `))
    progressHost.appendChild(labeledBar('Your playlist progress', `${myDone}/${total} tracks`,
      Math.round((myDone / Math.max(1, total)) * 100), myDone >= total))
    progressHost.appendChild(el('p', 'muted reconnect-together-note', `Everyone clears the playlist once on their own.`))
    const playlistUrl = String(res.config.checklist?.playlistUrl || '')
    if (/^https:\/\/open\.spotify\.com\/playlist\//i.test(playlistUrl)) {
      const playlist = el('a', 'reconnect-playlist-link', `<span aria-hidden="true">♫</span><span><b>${esc(playlistLinkName(d.reconnect?.label))}</b><small>Open the mission playlist on Spotify</small></span><i aria-hidden="true">↗</i>`)
      playlist.href = playlistUrl
      playlist.target = '_blank'
      playlist.rel = 'noopener noreferrer'
      progressHost.appendChild(playlist)
    }
  } else if (res.variant === 'connect') {
    const streamedCount = joined.filter((p) => p.streamed).length
    scoreline.appendChild(el('div', 'reconnect-score', `
      <b>${streamedCount}<i>/ ${joined.length}</i></b><span>Streamed</span>
    `))
    progressHost.appendChild(el('p', 'muted reconnect-together-note', `${streamedCount}/${joined.length} have streamed toward their own goals here since joining.`))
  }
  box.appendChild(progressHost)

  // The team as seats: you, teammates, invited agents, open spots.
  // `openPicker` is set once the free-agent list has loaded (below).
  let openPicker = null
  const canInvite = myRow?.status === 'joined' && !res.recruit && need > pending.length
  const seatsHost = el('section', 'reconnect-seats')
  // A helper (recruit seat) can't invite: say their role, and open seats
  // stay plain labels rather than buttons that do nothing.
  const roleTag = res.recruit ? `<em class="rl-role">Helper · ${esc(seatInfo?.helperFrom || 'Home Base')}</em>` : ''
  seatsHost.innerHTML = `<div class="rl-head"><span>${rcIcon('users')}Your team${roleTag}</span><b>${spotsLeftLabel(need, pending.length)}</b></div>
    <div class="rl-seats">${lobbySeatsHtml(lobbySeats(m.participants, m.requiredAgents, seatInfo), {
      canInvite, canCancel: !!m.isCreator, localName, helperFrom: seatInfo?.helperFrom || '',
      openNote: res.recruit ? 'Team invites' : 'spot',
      // Each teammate's own count since joining; invite quests count nothing.
      countUnit: res.variant === 'invite' ? null : m.eraCards ? 'cards' : m.checklist ? 'tracks' : 'streams',
      countOf: m.eraCards?.perMember ?? m.checklist?.total ?? null })}</div>`
  for (const b of seatsHost.querySelectorAll('[data-seat-invite]')) {
    b.onclick = () => (openPicker ? openPicker() : openInviteDrawer({ d, res, mission: m, need, pending, onChanged: () => refresh() }))
  }
  for (const b of seatsHost.querySelectorAll('[data-seat-cancel]')) {
    const p = m.participants.find((x) => x.cardKey && x.cardKey === b.dataset.seatCancel)
    if (!p) continue
    b.onclick = async () => {
      if (!window.confirm(`Cancel the invite to ${p.codename}?\n\nThey will no longer count toward this ReConnect team.`)) return
      b.disabled = true
      const r = await call('removeReconnectParticipant', { agentNo: me, districtId: d.id, ...targetRef(p) })
      if (r.success) { toast(`Cancelled the invite to ${p.codename}`); refresh() }
      else { toast(reconnectError(r.error)); b.disabled = false }
    }
  }
  box.appendChild(seatsHost)
  noteMissionOpen(m.id)
  const joinedOthers = m.participants.filter((p) => p.status === 'joined' && !p.isMe && !p.leftDistrict)
  const fresh = newlyJoined(m.id, joinedOthers.map((p) => p.cardKey).filter(Boolean))
  if (fresh.length) {
    const seatOrder = lobbySeats(m.participants, m.requiredAgents, seatInfo)
    const tiles = seatsHost.querySelectorAll('.rl-seat')
    seatOrder.forEach((seat, i) => { if (seat.cardKey && fresh.includes(seat.cardKey)) tiles[i]?.classList.add('is-new') })
    const names = joinedOthers.filter((p) => fresh.includes(p.cardKey)).map((p) => p.codename)
    toast(`${names.join(' and ')} joined the team! 💜`)
    try { navigator.vibrate?.(20) } catch (_) {}
  }

  const nextBlock = el('section', 'reconnect-next reconnect-status', `<b>${nextTitle}</b>${nextBody ? `<p>${nextBody}</p>` : ''}`)
  box.appendChild(nextBlock)
  const primaryHost = el('div', 'reconnect-primary-action')
  box.appendChild(primaryHost)

  // Phase two, once the streaming target is hit and the goal carries a
  // cipher sequence (see reconnect-missions.ts's refreshMission) — the
  // whole team shares one prompt and one attempt pool, so this is deliberately
  // placed right above the team chat: solving it is meant to happen there,
  // not alone.
  if (res.variant === 'connect' && m.cipher) {
    const cipherPanel = el('div', 'reconnect-cipher-panel')
    cipherPanel.appendChild(el('div', 'eyebrow', 'CIPHER'))
    cipherPanel.appendChild(el('p', 'muted', `Cipher ${m.cipher.index + 1} of ${m.cipher.total} — talk it out, then submit one answer together.`))
    cipherPanel.appendChild(el('p', 'muted', m.cipher.prompt))
    if (m.cipher.attemptsLeft <= 0) {
      const help = el('a', 'btn btn-ghost reconnect-help-link', 'Ask for help in ReConnect GC')
      help.href = 'https://ig.me/j/AbZYVFwKMMuh1zzV/'
      help.target = '_blank'
      help.rel = 'noopener noreferrer'
      cipherPanel.appendChild(help)
    } else {
      const cipherRow = el('div', 'reconnect-invite-row reconnect-cipher-action')
      const cipherInput = el('input', 'ob-input')
      cipherInput.placeholder = 'Your answer'
      const cipherSubmit = el('button', 'btn btn-primary', 'Submit')
      cipherSubmit.onclick = async () => {
        const answer = cipherInput.value.trim()
        if (!answer) { toast(reconnectError('answer_required')); return }
        cipherSubmit.disabled = true
        const r = await call('submitReconnectMissionCipherAnswer', { agentNo: me, districtId: d.id, answer })
        cipherSubmit.disabled = false
        if (!r.success) { toast(reconnectError(r.error)); return }
        if (r.solved) toast(r.allSolved ? 'Cracked it — mission complete!' : `Cracked it — ${r.cipherIndex}/${r.ciphersTotal} down, on to the next one.`)
        else toast(r.attemptsLeft > 0 ? 'Not quite — try again.' : "Out of attempts on this one.")
        refresh()
      }
      cipherRow.append(cipherInput, cipherSubmit)
      cipherPanel.appendChild(cipherRow)
      cipherPanel.appendChild(el('div', 'dim', `${m.cipher.attemptsLeft} ${m.cipher.attemptsLeft === 1 ? 'try' : 'tries'} left on this cipher, shared across the team`))
    }
    primaryHost.appendChild(cipherPanel)
  }

  // The one thing the sender would otherwise never learn: their invite ran
  // out. Without this the name just disappeared from the roster (it used to
  // be hard-deleted) and they'd be left wondering whether they'd imagined
  // inviting anyone. Says plainly that the slot is theirs to use again.
  if (expired.length && need > 0) {
    const who = expired.map((p) => esc(p.codename)).join(', ')
    problemHost.appendChild(el('p', 'muted reconnect-expired-note',
      expired.length === 1
        ? `${who} didn't reply within a day, so that invite expired — the slot's free again, invite someone else below.`
        : `${who} didn't reply within a day, so those invites expired — the slots are free again, invite someone else below.`))
  }

  // The other way a teammate silently stops counting: their own 7-day
  // restoration window on this district ran out, which deletes their attempt
  // and leaves them unable to see this mission at all. Without this the
  // partner just watches the shared total stop moving forever.
  for (const p of dropped) {
    problemHost.appendChild(el('p', 'muted reconnect-expired-note', leftDistrictNote(p, getState(), need)))
  }

  // A teammate who's gone quiet. Named plainly so the person still playing
  // knows the stall isn't their own doing and has a way out — either drop
  // them (creator) or leave (anyone). Deliberately never says anything about
  // someone streaming *less*: only silence is called out, so nobody gets
  // pressured for playing at their own pace.
  if (idlers.length) {
    const who = idlers.map((p) => esc(p.codename)).join(', ')
    // On the final day the bar for "gone quiet" drops to a single day (see
    // idleThresholdFor) — say so, otherwise dropping someone who only missed
    // yesterday looks arbitrary next to the usual couple-of-days wording.
    const urgent = res.idleThreshold === 1
    problemHost.appendChild(el('p', 'muted reconnect-expired-note',
      `${who} ${idlers.length === 1 ? "hasn't" : "haven't"} streamed ${urgent ? 'today' : 'in a couple of days'}. `
      + (urgent ? "You're on the last day here, so you don't have to wait them out. " : '')
      + (m.isCreator
        ? 'You can drop them below and invite someone else, or give them more time — nothing is lost either way.'
        : "You can leave this mission and team up with someone else if you'd rather not wait.")))
  }

  // Only relevant while a slot is still open — once the team's full, extra
  // pending invites can't do anything either way.

  const list = el('div', 'reconnect-roster')
  for (const p of m.participants) {
    // Three separate states, not one blended one: still-pending, ready
    // (joined) with nothing counted yet, and ready with a real number.
    const statusText = p.inviteExpired ? 'No reply &middot; expired'
      : p.leftDistrict ? 'Ran out of time here'
      : p.status === 'invited' ? 'Invite pending'
      : p.idle ? `Quiet ${p.quietDays >= 3 ? '3+' : p.quietDays} day${p.quietDays === 1 ? '' : 's'}${p.streams ? ` &middot; ${p.streams}${m.checklist ? `/${m.checklist.total} tracks` : ` stream${p.streams === 1 ? '' : 's'}`}` : ''}`
      : res.variant === 'invite' ? '✓ Ready'
      : m.eraCards ? `Ready &middot; ${Math.min(p.streams ?? 0, m.eraCards.perMember)}/${m.eraCards.perMember} Era Cards`
      : m.checklist ? `Ready &middot; ${p.streams ?? 0}/${m.checklist.total} tracks`
      : `Ready &middot; ${p.streams ?? 0} stream${(p.streams ?? 0) === 1 ? '' : 's'}`
    // A checklist goal's roster can expand each row into that agent's own
    // tick-list — any teammate's, not just your own, since the aggregate
    // count next to their name already tells the whole team the same
    // information; this just breaks it out by track. Only offered once
    // refreshMission has actually computed a per-track array for them
    // (joined + counted this pass), same guard collectionBadgeIds-style
    // features use for "don't render a toggle with nothing to show."
    const checklistTracks = m.checklist && Array.isArray(p.checklistTracks) ? p.checklistTracks : null
    const trackList = res.config.checklist?.tracks || []
    const row = el('div', 'reconnect-agent'
      + (checklistTracks ? ' has-checklist' : '')
      + (p.status === 'invited' ? ' is-pending' : '')
      + (p.idle ? ' is-idle' : '')
      + (p.inviteExpired || p.leftDistrict ? ' is-expired' : ''))
    row.dataset.agentCodename = p.codename
    const head = el('div', 'reconnect-agent-head')
    let toggle = null
    if (checklistTracks) {
      const done = Math.min(m.checklist.total, Number(p.streams) || 0)
      toggle = el('button', 'reconnect-agent-toggle', `
        <span class="reconnect-agent-identity"><b>${esc(p.codename)}${p.isMe ? ' <small>(you)</small>' : ''}</b><small>${p.idle ? `Quiet ${p.quietDays >= 3 ? '3+' : p.quietDays} day${p.quietDays === 1 ? '' : 's'}` : 'Tap to view checklist'}</small></span>
        <span class="reconnect-agent-progress"><b>${done}<i>/</i>${m.checklist.total}</b><small>tracks</small></span>
        <span class="reconnect-agent-chevron" aria-hidden="true">⌄</span>
      `)
      toggle.type = 'button'
      toggle.setAttribute('aria-expanded', 'false')
      toggle.setAttribute('aria-label', `${p.codename}: ${done} of ${m.checklist.total} tracks. Show checklist`)
      head.appendChild(toggle)
    } else {
      head.innerHTML = `<span><span>${esc(p.codename)}${p.isMe ? ' (you)' : ''}</span>${socialLineHtml(p.social, { codename: p.codename })}</span><span>${statusText}</span>`
    }
    row.appendChild(head)
    // Checklist rows: the username line sits under the toggle, never inside
    // the <button> (it holds links).
    if (checklistTracks && p.social) row.appendChild(el('div', 'reconnect-agent-social', socialLineHtml(p.social, { codename: p.codename })))
    if (checklistTracks) {
      const detail = el('div', 'reconnect-checklist-detail')
      detail.hidden = true
      const done = Math.min(m.checklist.total, Number(p.streams) || 0)
      detail.innerHTML = `<div class="reconnect-checklist-summary"><span>${esc(p.codename)}'s checklist</span><b>${done} of ${m.checklist.total} complete</b></div>
        <div class="reconnect-checklist-mini"><i style="width:${Math.round((done / Math.max(1, m.checklist.total)) * 100)}%"></i></div>
        <ul class="reconnect-checklist-list">${
          trackList.map((t, i) => `<li class="${checklistTracks[i] ? 'is-done' : ''}"><span>${String(i + 1).padStart(2, '0')}</span><i aria-hidden="true">${checklistTracks[i] ? '✓' : '○'}</i><b>${esc(t.label)}</b></li>`).join('')
        }</ul>`
      toggle.onclick = () => {
        const opening = detail.hidden
        if (opening) {
          list.querySelectorAll('.reconnect-checklist-detail').forEach((other) => { other.hidden = true })
          list.querySelectorAll('.reconnect-agent-toggle').forEach((other) => { other.setAttribute('aria-expanded', 'false') })
        }
        detail.hidden = !opening
        toggle.setAttribute('aria-expanded', String(!detail.hidden))
        toggle.setAttribute('aria-label', `${p.codename}: ${done} of ${m.checklist.total} tracks. ${detail.hidden ? 'Show' : 'Hide'} checklist`)
      }
      row.appendChild(detail)
    }
    const msg = el('div', 'reconnect-row-msg')
    // Only the mission creator sees this, and only next to someone who
    // hasn't contributed anything yet — server already enforces both, this
    // is just not offering a button that would only come back as an error.
    // Still-pending vs. already-joined reads as two different actions even
    // though the server call is the same one either way.
    if (m.isCreator && p.removable) {
      const removeBtn = el('button', 'reconnect-remove',
        p.inviteExpired ? 'Clear'
          : p.status === 'invited' ? 'Cancel invite'
          : p.leftDistrict ? 'Clear'
          : p.idle ? 'Drop' : 'Remove')
      removeBtn.onclick = async (e) => {
        e.stopPropagation() // sits inside the same clickable head as the checklist toggle
        const action = p.status === 'invited' ? 'Cancel this invitation?' : `Remove ${p.codename} from this mission?`
        if (!window.confirm(`${action}\n\nThey will no longer count toward this ReConnect team.`)) return
        removeBtn.disabled = true
        msg.textContent = ''
        msg.classList.remove('is-error')
        const r = await call('removeReconnectParticipant', { agentNo: me, districtId: d.id, ...targetRef(p) })
        if (r.success) {
          toast(p.inviteExpired ? `Cleared the expired invite to ${p.codename}`
            : p.status === 'invited' ? `Cancelled the invite to ${p.codename}` : `Removed ${p.codename}`)
          refresh()
        } else {
          msg.textContent = reconnectError(r.error)
          msg.classList.add('is-error')
          removeBtn.disabled = false
        }
      }
      head.appendChild(removeBtn)
    }
    // The agent's own way out now lives in one priced entry point above
    // (quest-skip.js): a free Leave here would have sat beside it and made
    // Skip Quest pointless — and the old self-removal deleted the row, so
    // teammates lost the streams the leaver had already pooled.
    list.append(row, msg)
  }
  box.appendChild(list)

  if (myRow?.status === 'invited') {
    const inviteNote = el('p', 'muted', res.variant === 'invite'
      ? "You've been invited to team up here — accepting alone completes your part, no streaming needed."
      : m.sharedTrack
        ? `You've been invited to team up here. Accept to join — once you do, stream ${esc(m.sharedTrack.label)} along with everyone else here until you've hit ${m.sharedTrack.target} between you.`
        : m.checklist
          ? `You've been invited to team up here. Accept to join — then stream every one of the ${m.checklist.total} playlist tracks once on your own.`
          : m.sharedTracks
            ? `You've been invited to team up here. Accept to join, then: ${esc(sharedTracksPitch(m.sharedTracks))}`
          : m.eraCards
            ? `You've been invited to team up here. Accept to join, then complete ${m.eraCards.perMember} different Era Cards — only cards completed after you accept count.`
          : "You've been invited to team up here. Accept to join — once you do, stream toward your own goals here at least once.")
    box.appendChild(inviteNote)
    const accept = el('button', 'btn btn-primary', 'Accept')
    accept.onclick = async () => {
      accept.disabled = true
      const r = await call('respondReconnectInvite', { agentNo: me, districtId: d.id, accept: true })
      if (r.success) refresh(); else { toast(reconnectError(r.error)); accept.disabled = false }
    }
    const decline = el('button', 'btn btn-ghost', 'Decline')
    decline.onclick = async () => {
      if (!window.confirm('Decline this ReConnect invitation?\n\nThe sender can then invite someone else.')) return
      decline.disabled = true
      const r = await call('respondReconnectInvite', { agentNo: me, districtId: d.id, accept: false })
      if (r.success) refresh(); else { decline.disabled = false }
    }
    accept.classList.add('reconnect-main-action')
    primaryHost.appendChild(accept)
    decline.classList.add('reconnect-decline')
    primaryHost.appendChild(decline)
  } else if (myRow?.status === 'joined' && !res.recruit) {
    // A live pending invite already reserves that open seat. Do not offer a
    // second primary invite action while the screen says to wait for the
    // first response; only recruit when uncovered seats remain.
    if (need > pending.length) {
      // One clear action: the invite drawer. It always opens — while the
      // list loads, when nobody is free (then it offers the invite link),
      // or after a failed load (then it offers Retry). Open spots open it too.
      const findBtn = el('button', 'btn btn-primary reconnect-find-btn', `<span class="rl-find-label">${rcIcon('userPlus')}Invite teammates</span>`)
      findBtn.type = 'button'
      primaryHost.appendChild(findBtn)
      let loaded = null
      openPicker = () => openInviteDrawer({
        d, res, mission: m, need, pending, preload: loaded,
        onChanged: (o) => { if (!o?.quiet) refresh(); else setTimeout(refresh, 600) },
      })
      findBtn.onclick = openPicker
      // From the Pack's Friends strip (Invite friends): open once the list is in.
      const fromFriends = takeInviteDrawer(d.id)
      call('getInviteCandidates', { agentNo: me, districtId: d.id }).then((res2) => {
        if (fromFriends && findBtn.isConnected) { if (res2?.success) loaded = res2; openPicker() }
        if (!findBtn.isConnected || !res2?.success) return
        loaded = res2
        const n = res2.candidates?.length || 0
        const onlineCount = (res2.candidates || []).filter((c) => c.online).length
        if (n) findBtn.innerHTML = `<span class="rl-find-label">${rcIcon('userPlus')}Invite teammates</span><small>${n} can join${onlineCount ? ` · ${onlineCount} online` : ''}</small>`
        // Home Base: people sitting alone in their own team, one tap away.
        if (d.wardId === 'relay-zero' || d.id === 'relay-zero-hq') {
          const card = suggestionCard({ d, res2, onChanged: (o) => { if (!o?.quiet) refresh(); else setTimeout(refresh, 600) } })
          if (card) primaryHost.insertBefore(card, findBtn)
        }
      })
    }
  }
  // No third branch here anymore — getReconnectMission only ever returns a
  // mission the caller already participates in (invited or joined), so
  // reaching this panel with an open mission and no row of your own is no
  // longer possible. That was the "Join this mission" matchmaking button.

  // Everything outside the three player questions becomes secondary. The
  // controls still exist for recovery/support, but no longer compete with
  // Mission → Team → Next Step on first glance.
  // The exit is the first thing in Options: one tap from the card, never
  // inside a further collapsed section — the agents who need it most are
  // exactly the ones who won't go looking for it.
  // Quest Exit waives the quest on the leaver's OWN district — meaningless
  // for a recruit, who has no attempt here to waive.
  const exitRow = myRow?.status === 'joined' && !res.recruit ? questExitRow(d.id, refresh) : null
  const leaveRow = myRow?.status === 'joined' && res.recruit && m.status === 'open' ? recruitLeaveRow(d, res, myRow) : null
  const detailsBody = el('div', 'reconnect-details-body rl-options')
  const keep = new Set([
    box.querySelector(':scope > .eyebrow'),
    box.querySelector(':scope > .reconnect-mission-core'),
    box.querySelector(':scope > .reconnect-team-core'),
    box.querySelector(':scope > .reconnect-quest-share'),
    problemHost, progressHost, seatsHost, nextBlock, primaryHost,
  ].filter(Boolean))
  const leftovers = [...box.children].filter((child) => !keep.has(child))
  for (const child of leftovers) child.remove()
  const roster = leftovers.find((c) => c.classList.contains('reconnect-roster'))
  const howNodes = leftovers.filter((c) => c !== roster && c.childNodes.length)
  if (howNodes.length) detailsBody.appendChild(optionSection('How to play', howNodes, 'book'))
  // The team list only where it does something: cancelling or removing
  // (the creator), or each teammate's own checklist.
  const canManage = m.isCreator && m.participants.some((p) => p.removable)
  if (roster && (canManage || m.checklist)) {
    detailsBody.appendChild(optionSection(canManage ? 'Manage invites' : 'Team checklists', [roster], canManage ? 'mail' : 'listChecks'))
  }
  // Leave Quest: a plain row, never inside another section.
  if (exitRow || leaveRow) {
    const leave = el('div', 'rl-opt-leave')
    leave.append(...[exitRow, leaveRow].filter(Boolean))
    detailsBody.appendChild(leave)
  }

  // Two small buttons instead of collapsible sections, each opening its own
  // sheet like Find teammates: Team Chat, and Options (leaving the quest
  // first, then the details and invitation management).
  box._mission = m
  if (!box._chat) box._chat = { missionId: m.id, node: chatPanel(d, m, refresh) }
  else updateChatThread(box._chat.node, m.messages, { emptyText: 'No messages yet — say hi to your team.' })
  const tools = el('div', 'reconnect-tools')
  const chatBtn = el('button', 'btn btn-ghost reconnect-tool reconnect-chat-open')
  chatBtn.type = 'button'
  chatBtn.onclick = () => openMissionChat(box)
  box._chatBtn = chatBtn
  tools.appendChild(chatBtn)
  if (detailsBody.childElementCount) {
    const optionsBtn = el('button', 'btn btn-ghost reconnect-tool reconnect-options-open', `${rcIcon('more')}Options`)
    optionsBtn.type = 'button'
    optionsBtn.onclick = () => openMissionOptions(box, detailsBody)
    tools.appendChild(optionsBtn)
    // Options open during a repaint: show the fresh details in place.
    if (box._optionsHolder?.isConnected) box._optionsHolder.replaceChildren(detailsBody)
  }
  box.appendChild(tools)
  // Chat open during a repaint: the new messages are already read.
  if (box._chat.node.isConnected) markReconnectChatSeen(m.id, m.messageCount)
  paintChatButton(box)
  restoreViewState()
}

/** The mission's shared thread — an invite's optional note and the ongoing
 *  coordination chat once paired up are the same feature (see the
 *  migration's own comment), so this renders for anyone currently invited
 *  OR joined here, not just after both sides have accepted. Rendering
 *  itself now lives in chat-thread.js, shared with ARMY Comms
 *  (bomb-sheet.js) — this is just the ReConnect-specific wiring on top. */
function chatPanel(d, m, refresh) {
  const wrap = el('div')
  wrap.appendChild(chatThread(m.messages, {
    placeholder: 'Message your team…',
    quickReplies: QUICK_REPLIES,
    sendIcon: true,
    emptyText: 'No messages yet — say hi to your team.',
    onSend: (body) => call('sendReconnectMessage', { agentNo: getAgentNo(), districtId: d.id, message: body }),
    onSent: refresh,
    errorText: reconnectError,
  }))
  return wrap
}

/** A progress bar with its own label directly above it ("Team members —
 *  1/2", "Combined Haegeum streams — 22/100") instead of leaning on the
 *  number at the right alone to say what's being measured. */
function labeledBar(label, countText, pct, done) {
  const wrap = el('div', 'lbar')
  wrap.innerHTML = `
    <div class="lbar-head"><span>${esc(label)}</span><b>${esc(countText)}</b></div>
    <div class="pbar" role="progressbar" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.max(0, Math.min(100, pct))}"><div class="pfill${done ? ' done' : ''}" style="width:${Math.max(0, Math.min(100, pct))}%"></div></div>
  `
  return wrap
}

/** A quest's own words (sharedTracks.copy): its steps, numbered, then the
 *  team note and the closing line — shown as written. */
function questCopyHtml(copy) {
  const steps = (copy.steps || []).length
    ? `<p class="reconnect-how-lead">How to complete this quest:</p><ol class="reconnect-how-steps">${copy.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>`
    : ''
  return `${steps}${copy.note ? `<p>${esc(copy.note)}</p>` : ''}${copy.outro ? `<p>${esc(copy.outro)}</p>` : ''}`
}

/** One emoji-clue song (a clue track, reconnect-shared-tracks.js): the clue
 *  until a teammate guesses it, then its name and the team's plays. Plays on
 *  an unguessed clue are counted on the server but never sent. The guess box
 *  and the artist hint fold away so ten clues stay a short list. */
function clueSetlistRow(t, st, canGuess) {
  const num = `<span>${String(t.n).padStart(2, '0')}</span>`
  const emoji = `<span class="reconnect-clue-emoji">${esc(t.emoji)}</span>`
  if (t.label) {
    const progress = Math.min(Number(t.progress) || 0, st.target)
    return `<li class="reconnect-setlist-row is-clue is-solved${t.done ? ' is-done' : ''}">
      ${num}<b>${emoji}${esc(t.label)}</b>
      <small>${t.done ? '✓ ' : ''}${progress}<span aria-hidden="true">/</span><span class="reconnect-sr"> of </span>${st.target}</small>
      <i aria-hidden="true"><i style="width:${Math.round((progress / Math.max(1, st.target)) * 100)}%"></i></i>
      <p class="reconnect-setlist-hint">${t.solvedBy ? `Guessed by ${esc(t.solvedBy)}` : 'Revealed'}</p>
    </li>`
  }
  const hint = t.hint
    ? `<details class="reconnect-clue-hint"><summary>Need a hint?</summary><p>${esc(t.hint)}</p></details>`
    : ''
  const guess = canGuess ? `
      <details class="reconnect-clue-open">
        <summary>Guess</summary>
        <form class="reconnect-setlist-guess" data-track="${t.n}">
          <input class="ob-input" name="answer" maxlength="120" autocomplete="off" placeholder="Song title" aria-label="Your guess for clue ${t.n}">
          <button class="btn btn-primary" type="submit">Guess</button>
        </form>
        ${hint}
      </details>` : hint
  return `<li class="reconnect-setlist-row is-clue is-hidden">
      ${num}<b>${emoji}<span class="reconnect-sr">Hidden song, emoji clue</span></b><small>Clue</small>
      ${guess}
    </li>`
}

/** A pooled multi-track quest's songs (mission.sharedTracks, or the
 *  pre-mission config.sharedTracks), grouped by day. The server leaves a
 *  hidden song's name out until the team streams it, so "???" here is all
 *  the browser knows. A quiz song (not on Spotify) shows its hint and, when
 *  `onGuess` is given, a guess box; onGuess(n, answer) resolves to the
 *  server's reply. */
export function sharedSetlist(st, { onGuess = null } = {}) {
  const list = el('ul', 'reconnect-setlist')
  let group = null
  let html = ''
  for (const t of st.tracks || []) {
    if (t.group && t.group !== group) {
      group = t.group
      html += `<li class="reconnect-setlist-day" aria-hidden="true">${esc(group)}</li>`
    }
    if (t.guess) { html += clueSetlistRow(t, st, !!onGuess); continue }
    const progress = Number(t.progress) || 0
    const name = t.label ? esc(t.label) : '<span aria-hidden="true">???</span><span class="reconnect-sr">Not found yet</span>'
    const count = t.quiz
      ? (t.done ? `✓ ${t.solvedBy ? `Guessed by ${esc(t.solvedBy)}` : 'Guessed'}` : 'Quiz')
      : `${t.done ? '✓ ' : ''}${progress}<span aria-hidden="true">/</span><span class="reconnect-sr"> of </span>${st.target}`
    const quiz = t.quiz && !t.done
      ? `<p class="reconnect-setlist-hint">${esc(t.hint || 'Guess this song.')}</p>${onGuess ? `
        <form class="reconnect-setlist-guess" data-track="${t.n}">
          <input class="ob-input" name="answer" maxlength="120" autocomplete="off" placeholder="Song title" aria-label="Your guess for song ${t.n}">
          <button class="btn btn-primary" type="submit">Guess</button>
        </form>` : ''}`
      : ''
    html += `<li class="reconnect-setlist-row${t.done ? ' is-done' : ''}${t.label ? '' : ' is-hidden'}${t.quiz ? ' is-quiz' : ''}">
      <span>${String(t.n).padStart(2, '0')}</span><b>${name}</b><small>${count}</small>
      ${t.quiz ? '' : `<i aria-hidden="true"><i style="width:${Math.round((Math.min(progress, st.target) / Math.max(1, st.target)) * 100)}%"></i></i>`}
      ${quiz}
    </li>`
  }
  list.innerHTML = html
  if (onGuess) {
    for (const form of list.querySelectorAll('.reconnect-setlist-guess')) {
      form.onsubmit = async (e) => {
        e.preventDefault()
        const input = form.elements.answer
        const button = form.querySelector('button')
        const answer = input.value.trim()
        if (!answer) { input.focus(); return }
        button.disabled = true
        const r = await onGuess(Number(form.dataset.track), answer)
        button.disabled = false
        if (!r?.success) { toast(reconnectError(r?.error)); return }
        if (!r.solved) {
          toast('Not quite — try again.')
          input.select()
        }
      }
    }
  }
  return list
}

/* ── The shelf ──────────────────────────────────────────────────────────
   A restored district is somewhere you keep things. This is the difference
   between a light you switched on and a place that's yours: two agents with
   the same map still have different cities. */

function shelf(state, mapD) {
  // Only real collectibles: Backup Passes and tickets are used from the
  // Pack's front pocket, so they never show on a shelf or in the picker
  // (any already placed stay where they are and keep working).
  const kept = itemsAt(state, mapD.id).filter(isCollectible)
  const spare = itemsInPack(state).filter(isCollectible)
  const ctx = collectionContext(state)
  const wrap = el('section', 'shelf kept')
  const head = el('div', 'shelf-head')
  // ARMY's Corner: the player's own small spot in a big district, where
  // their BTS collectibles are on show.
  // n/7: every placed collectible counts (copies, and kinds the street
  // illustration doesn't draw) — the same rule the server enforces.
  const full = kept.length >= CORNER_LIMIT
  head.innerHTML = `<span class="shelf-title">ARMY's Corner <span class="kept-count${full ? ' is-full' : ''}" aria-label="${kept.length} of ${CORNER_LIMIT} places used">${kept.length}/${CORNER_LIMIT}</span></span>`
  const add = el('button', 'kept-add', '<span aria-hidden="true">+</span> Place')
  add.type = 'button'
  add.disabled = !spare.length || full
  add.setAttribute('aria-label', full ? CORNER_FULL_MSG : spare.length ? `Place a collectible at ${districtDisplayName(mapD)}` : 'No collectibles in your Pack to place')
  add.onclick = () => showOverlay(placeSheet(state, mapD, spare))
  head.appendChild(add)
  wrap.appendChild(head)
  if (full) wrap.appendChild(el('p', 'kept-full', CORNER_FULL_MSG))

  if (kept.length) {
    const grid = el('div', 'collection-shelf army-corner')
    for (const it of kept) {
      grid.appendChild(collectibleTile(it, ctx, {
        showPlace: false, plain: true,
        onPick: (item) => showOverlay(itemSheet(item, { districtId: mapD.id, districtName: districtDisplayName(mapD) })),
      }))
    }
    wrap.appendChild(grid)
  } else {
    wrap.appendChild(el('div', 'dim shelf-empty', spare.length
      ? 'Your corner is looking a little empty. Pick something from your Pack!'
      : 'Your corner is looking a little empty. Restore districts to find BTS collectibles to put here!'))
  }
  return wrap
}

/** Pick a collectible out of the Pack to put here: one tile per
 *  collectible (copies shown as ×2), and one tap places it. */
function placeSheet(state, mapD, spare) {
  const sheet = el('div', 'sheet place-sheet kept')
  sheet.appendChild(el('div', 'eyebrow', 'FROM YOUR PACK'))
  sheet.appendChild(el('h3', '', `Place a collectible at ${esc(districtDisplayName(mapD))}`))
  const groups = new Map()
  for (const it of spare) {
    const g = groups.get(it.itemId)
    if (g) g.count++
    else groups.set(it.itemId, { item: it, count: 1 })
  }
  if (!groups.size) {
    sheet.appendChild(el('p', 'muted', 'No collectibles in your Pack right now.'))
  } else {
    sheet.appendChild(el('p', 'muted place-hint', 'Tap one to place it here.'))
    const ctx = collectionContext(state)
    const grid = el('div', 'collection-shelf')
    for (const { item, count } of groups.values()) {
      grid.appendChild(collectibleTile(item, ctx, {
        showPlace: false, count, chipBelow: true,
        onPick: async (picked) => {
          hideOverlay()
          if (await moveItem(picked, mapD.id, districtDisplayName(mapD))) toast(`Placed at ${districtDisplayName(mapD)}`)
        },
      }))
    }
    sheet.appendChild(grid)
  }
  const close = el('button', 'btn btn-ghost', 'Close')
  close.onclick = hideOverlay
  sheet.appendChild(close)
  return sheet
}

export function teardownDistrictScreen() {
  if (teardown) { teardown(); teardown = null; sceneFor = null }
}

function friendly(err) {
  return {
    district_already_active: 'Finish the one you\'re on first — one at a time.',
    district_already_restored: 'This one\'s already online.',
    ward_locked: 'This ward\'s still sealed — finish the one before it.',
    district_unavailable: 'You can\'t start this one directly.',
    district_already_started: 'Already started — refreshing…',
    district_not_configured: 'This district has no goals assigned yet — check back soon.',
    on_leave: 'You\'re on leave — end it in Settings first, then start this district.',
  }[err] || err || 'Something went wrong'
}
