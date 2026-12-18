// HUD header: codename + level (the frequent progression number), rank as
// smaller narrative status, streak, and — only when one's running — an
// active XP boost. Streaming mode used to live here as a pill; it's a
// once-in-a-while setting, not something that should compete for space with
// player progression, so it's Settings-only now (openModeSheet is still
// exported from here so that row can open the exact same sheet).
//
// The level ladder (frequent, escalating: level/xpIntoLevel/xpForNextLevel)
// and the rank ladder (rare, narrative titles) are two different systems the
// backend already computes — see leveling.ts / config.ts's rankFor. This
// used to show only rank progress, with XP-bar math approximated from a
// hardcoded rank-threshold guess (rankFloor, now gone) because the real
// per-rank floor wasn't in the payload. Showing level progress instead needs
// no guessing: xpIntoLevel/xpForNextLevel come straight from the server.

import { socialLineHtml } from './social-line.js'
import { noteCopy } from '../supabase/functions/op-reconnect/lib/quest-queue-rules.js'
import { badgeThumb } from './badge-art.js'
import { hasNewBackupRequests, hasUnseenBackupHelper, markBackupHelperSeen } from './backup-pass.js'
import { hasUnseenGroupChests, markGroupChestsSeen, unclaimedGroupChests } from './group-chest.js'
import { call } from './api.js'
import { el, esc, toast, setState, showOverlay, hideOverlay } from './state.js'
import { getScreen, goWorld, goResources, goSettings, goCandyStar, goRanking, goDistrict, goMoon, goLibBattle, goGda, goBulletin } from './router.js'
import { gdaVoteState, leftShort } from './gda-vote.js'
import { unseenConnectAdds, connectAddsLine, unseenNewUsernames, newUsernamesLine, connectRemind, connectRemindLine } from '../supabase/functions/op-reconnect/lib/connect-adds-rules.js'
import { libTeamUnread, libTeamUnreadCapped, libTeamMentions } from './lib-team-unread.js'
import { libView } from './love-is-blind-data.js'
import { teamById } from '../supabase/functions/op-reconnect/lib/love-is-blind-rules.js'
import { getAgentNo } from './session.js'
import { earnedBadgeCount, equippedBadge } from './badges.js'
import { districtDisplayName } from './ward-tiles.js'
import { redZonePercent } from './red-zone-ui.js'
import { getReconnectChatSeen, reconnectChatUnreadCount } from './reconnect-chat-unread.js'
import { navIcon, hudIcon } from './nav-icons.js'
import { isFramedArt } from './badge-frames.js'
import { openHelp, openHelpInbox } from './help.js'
import { paintHelpFab } from './help-fab.js'
import { photoOnly, photoOnlyCached } from './badge-photo-only.js'
import { hasMoonReview } from './moon-review-dot.js'
import { unseenFriendRequests, unseenFriendAccepts, markFriendRequestsSeen, markFriendAcceptsSeen, friendSignal, namesLine, openFriendRequests, friendSignalCards, signalContext, markFriendSignalsSeen, thankFriends, friendInviteCards, markInviteDone, endsLine, joinFriendRoom } from './friends.js'
import { openAgentCard } from './agent-card.js'
import { bulletinUnseen, markBulletinSeen, markAllBulletinSeen } from './bulletin-signal.js'
import { ambassadorNewsUnseen, markAmbassadorNewsSeen } from './ambassador-news.js'
import { ambassadorSignalsUnseen, markAmbassadorSignalSeen } from './ambassador-signal.js'
import { guideInviteUnseen, markGuideInviteSeen } from './guide-invite.js'
import { signalText } from './ambassador-signal-rules.js'
import { helpBellBlocks, helpBellCount } from './guide-help.js'
import { beginnerBellBlocks, beginnerBellCount } from './beginner-bell.js'
import { newsLine, agoText } from './ambassador-news-rules.js'
import { tagPinSvg } from './community-pins.js'
import { rcIcon } from './reconnect-icons.js'

/** { multiplier, minsLeft } while state.player.boost is live, else null. */
function activeBoost(boost) {
  if (!boost?.expiresAt) return null
  const msLeft = new Date(boost.expiresAt).getTime() - Date.now()
  if (msLeft <= 0) return null
  return { multiplier: boost.multiplier, minsLeft: Math.max(1, Math.round(msLeft / 60000)) }
}

/* ── Manual sync ────────────────────────────────────────────────────────
   getGameState already re-pulls ListenBrainz/stats.fm/etc. live on every
   call (see derive.ts's ensureDailyRollups — "today" is always in the
   refetch window), so a manual sync is just refresh() on demand instead of
   waiting for the 90s poll or a tab refocus. Module-level, not component
   state, because the button gets torn down and rebuilt by every renderHud
   call (each poll, each setState) and the in-flight/cooldown status has to
   survive that. The cooldown exists to stop someone mashing the button
   from hammering the upstream scrobble APIs — fetchListenBrainz already
   backs off on a 429, this just makes that rare in the first place. */
let syncInFlight = false
let lastSyncAt = 0
const SYNC_COOLDOWN_MS = 15_000

/* ── codename privacy toggle ──
   Streaming/screenshotting agents don't always want their codename visible
   on screen — the eye button swaps the HUD label for the generic "Agent"
   placeholder. Persisted in localStorage (not module state) so it survives
   a reload instead of quietly resetting mid-stream. */
const HUD_CODE_HIDDEN_KEY = 'rc_hud_codename_hidden'
function isCodenameHidden() {
  try { return localStorage.getItem(HUD_CODE_HIDDEN_KEY) === '1' } catch (_) { return false }
}
function setCodenameHidden(hidden) {
  try { localStorage.setItem(HUD_CODE_HIDDEN_KEY, hidden ? '1' : '0') } catch (_) {}
}

/** Sum of counted progress this agent can see change — good enough to tell
 *  "something new landed" from "nothing new yet" without pretending to be
 *  the server's own stream count. */
function countedTotal(state) {
  const d = state?.activeDistrict
  if (!d) return 0
  const t = (d.trackGoals || []).reduce((s, g) => s + Math.min(g.progress, g.target), 0)
  const a = (d.albums || []).reduce((s, x) => s + Math.min(x.passesDone, x.target), 0)
  return t + a
}

/** Real "you just did something" Red Zone feedback — see this session's own
 *  Red Zone brief: "+N streams" and the %→% DEFUSED line must only ever
 *  appear off a manual Sync's before/after diff, never off the 90s poll or
 *  a tab-focus refresh (those call refresh() in main.js, not syncNow()).
 *  Returns null unless THIS sync actually landed new streams of yours on
 *  the currently-active event — a same-magnitude poll a moment later stays
 *  silent because there's nothing new to diff against. */
function redZoneSyncFeedback(before, after) {
  if (!after) return null
  const sameEvent = before && before.id === after.id
  const gained = after.yourStreams - (sameEvent ? before.yourStreams : 0)
  if (gained <= 0) return null
  const toPct = redZonePercent(after.progress, after.target)
  const fromPct = sameEvent ? redZonePercent(before.progress, before.target) : toPct
  return { gained, fromPct, toPct }
}

/** A Sync tap is loading the game state (the background refresh waits). */
export const hudSyncing = () => syncInFlight

export async function syncNow(state) {
  if (syncInFlight || Date.now() - lastSyncAt < SYNC_COOLDOWN_MS) return
  syncInFlight = true
  paintSyncButton()
  const before = countedTotal(state)
  const beforeDefuse = state?.bomb?.defuse || null
  const res = await call('getGameState', { agentNo: getAgentNo(), manualSync: true }, { timeoutMs: 45_000 })
  syncInFlight = false
  lastSyncAt = Date.now()
  if (!res.success) {
    toast("Couldn't reach the network — try again in a moment.")
    paintSyncButton()
    return
  }
  setState(res)
  const gained = countedTotal(res) - before
  const rz = redZoneSyncFeedback(beforeDefuse, res?.bomb?.defuse || null)
  const parts = []
  if (gained > 0) parts.push(`${gained} new play${gained === 1 ? '' : 's'} counted`)
  if (rz) {
    const pctPart = rz.fromPct === rz.toPct ? `${rz.toPct}% DEFUSED` : `${rz.fromPct}% → ${rz.toPct}% DEFUSED`
    parts.push(`+${rz.gained} Red Zone stream${rz.gained === 1 ? '' : 's'} · ${pctPart}`)
  }
  toast(parts.length ? `🔄 Synced — ${parts.join(' · ')}` : "🔄 Synced — you're all caught up")
}

/** Repaint just the sync button in place, without a full renderHud — used
 *  while a sync is in flight so the spin/disabled state shows up instantly
 *  instead of waiting on the request it's spinning for. */
function paintSyncButton() {
  const btn = document.getElementById('syncBtn')
  if (!btn) return
  const onCooldown = syncInFlight || Date.now() - lastSyncAt < SYNC_COOLDOWN_MS
  btn.disabled = onCooldown
  btn.classList.toggle('is-syncing', syncInFlight)
}

/* ── collapse-on-scroll ──
   The sticky header eats a real chunk of a phone screen at full height —
   fine at rest, wasteful once you're scrolled into the mission list and it's
   just sitting there unchanged at the top. Past a small scroll threshold it
   shrinks to a compact row (CSS only, via #hud.is-collapsed — see
   reconnect.css) that keeps exactly what the reviewer asked to keep: avatar,
   level progress, streak, sync. Installed once, lazily, from renderHud
   itself rather than a separate main.js wire-up — #hud's own node is stable
   across re-renders (only its innerHTML gets replaced each render), so one
   listener attached to it outlives every repaint. */
let hudScrollWired = false
function wireHudScrollCollapse() {
  if (hudScrollWired) return
  const hud = document.getElementById('hud')
  if (!hud) return
  hudScrollWired = true
  // Hysteresis gap between collapse/expand thresholds — a single shared
  // threshold flickers because collapsing shrinks the header's own height,
  // which shifts scrollY back across the line and immediately re-expands it.
  const COLLAPSE_AT = 80
  const EXPAND_AT = 20
  const onScroll = () => {
    // A sticky HUD that changes its own height while a phone is scrolling
    // can repeatedly move the scroll threshold underneath itself. Real
    // devices show that as a visible jump/flicker (and the local 375px
    // preview makes it especially obvious). Keep the mobile HUD mounted at
    // one stable height; the compact treatment remains useful on desktop,
    // where it does not compete with touch scrolling or the virtual browser
    // chrome.
    // `_rc_preview.html?w=375` deliberately constrains the document rather
    // than the automation browser's outer viewport, so also inspect the
    // actual document width. This keeps the preview faithful and prevents
    // the same compact/full oscillation there.
    // A screen with its own compact header (compact-hud.js, the MAMA hub)
    // owns the header's size while it is open.
    if (document.body?.classList.contains('hud-compact-screen')) {
      hud.classList.remove('is-collapsed')
      return
    }
    const renderedWidth = document.body?.getBoundingClientRect().width || window.innerWidth
    const narrowScreen = window.matchMedia('(max-width: 640px)').matches
      || renderedWidth <= 640
    if (narrowScreen) {
      hud.classList.remove('is-collapsed')
      return
    }
    const y = window.scrollY
    if (y > COLLAPSE_AT) hud.classList.add('is-collapsed')
    else if (y < EXPAND_AT) hud.classList.remove('is-collapsed')
  }
  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('resize', onScroll, { passive: true })
  onScroll()
}

function leaveEndLabel(iso) {
  try { return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) } catch { return '' }
}

export function renderHud(container, state) {
  const p = state.player
  const lvl = p.level
  const pct = Math.max(0, Math.min(100, Math.round((lvl.xpIntoLevel / Math.max(1, lvl.xpForNextLevel)) * 100)))
  const xpLeft = Math.max(0, lvl.xpForNextLevel - lvl.xpIntoLevel)
  const boost = activeBoost(p.boost)
  const agentBadge = equippedBadge(state)
  // Real Badge Collection artwork is resolved server-side. In the HUD it is
  // rendered as an inset medallion inside the normal agent crest rather than
  // an edge-to-edge social avatar; see .hud-crest.has-photo.
  const collectionBadge = p.equippedBadgeArtwork || null
  const badgeArt = collectionBadge?.artworkUrl || null
  const streakLabel = `${hudIcon('flame')}${p.streak.current > 0 ? p.streak.current : 0}D`
  // Authored pass: gold is reserved for things actually earned, so a
  // streak of zero renders muted instead. rarity comes off the equipped
  // badge payload (badge-profile.ts's resolveEquippedBadges) — an
  // equipped RARE badge is the one thing the crest halo now reports.
  const streakCold = p.streak.current > 0 ? '' : ' is-cold'
  // A Polaroid badge shows just the photo inside its frame here, like any
  // other badge (badge-photo-only.js). Until that cut is ready the whole
  // Polaroid is shown, with no ring or glow, and the HUD repaints once.
  const framedArt = isFramedArt(collectionBadge?.artFrame) && badgeArt ? collectionBadge.artFrame : null
  const photoOnlySrc = framedArt ? photoOnlyCached(badgeArt, framedArt) : null
  const crestFramed = framedArt && !photoOnlySrc ? ' is-polaroid' : ''
  const crestRare = collectionBadge?.rarity === 'rare' && !crestFramed ? ' is-rare' : ''

  const invites = state.invites || []
  const reconnectAlerts = state.reconnectAlerts || []
  // Private district signals ride the same bell as invites and partner
  // alerts. getDistrictMessageSummary has always returned this total and
  // nothing read it, so a message sent to someone who had left the
  // district was invisible until they happened to walk back into it.
  const districtUnread = unreadDistrictSignals(state)
  const unreadTotal = districtUnread.reduce((sum, row) => sum + row.unread, 0)
  // A helper joining your own Backup Pass is personal news, not city news:
  // their streams start pooling into your goal and its target rises, so it
  // belongs in the bell beside invites rather than in the public ticker.
  const backupMine = state?.player?.backupMine || null
  const backupSignal = hasUnseenBackupHelper(backupMine) ? 1 : 0
  // The VMA event is over, so unclaimed Group Chests are the last rewards
  // anyone can still collect — worth a personal nudge, once.
  const chestSignal = hasUnseenGroupChests(state?.vma) ? 1 : 0
  const teamChat = reconnectTeamChat(state)
  const helpSignal = (state?.help?.replyUnread || 0) + (state?.help?.inboxOpen || 0)
  // Is Love Blind? Team GC: one grouped count, own side only (lib-team-unread.js).
  const libTeamGc = libTeamUnread()
  // Each add counts; new usernames count once, however many.
  const connectSignal = connectAddsUnseen(state).length + (connectNewUnseen(state).length ? 1 : 0) + (connectReminder(state) ? 1 : 0)
  // Friends (Phase 2): requests waiting + accepted requests, from the
  // player row this poll already read (friendSignal), seen per device.
  // Friend Signals (Friends Phase 2) count once per card (grouped).
  const friendsBell = unseenFriendRequests(state) + unseenFriendAccepts(state).length + friendSignalCards(state).length + friendInviteCards(state).length
  // City Bulletin: one per post with something new (asks or replies).
  const bulletinBell = bulletinUnseen(state).posts.length
  // Ambassador Hub: new posts by other agents, one grouped entry however many.
  const ambNewsBell = ambassadorNewsUnseen(state).length ? 1 : 0
  // HT Ambassador: the HT team's decision on an Instagram account (one each).
  const ambSigBell = ambassadorSignalsUnseen(state).length
  // HT Guide invite: eligible, Happy to help off, not dismissed here.
  const guideBell = guideInviteUnseen(state) ? 1 : 0
  // HT Guide help: an offer, and chats with something new (one each).
  const guideHelpBell = helpBellCount(state) + beginnerBellCount(state)
  const signalCount = guideHelpBell + guideBell + invites.length + reconnectAlerts.length + unreadTotal + backupSignal + chestSignal + (teamChat?.unread || 0) + libTeamGc + helpSignal + connectSignal + friendsBell + bulletinBell + ambNewsBell + ambSigBell + (state.savedInviteAlert ? 1 : 0) + queueNotes(state).length
  // The sticky ReConnect banner was removed everywhere (2026-11-08): the
  // quest card carries the status, and unread Team Chat messages count on
  // the bell (reconnectTeamChat) as well as the card's Team Chat button.
  const codenameHidden = isCodenameHidden()
  const displayCode = codenameHidden ? 'Agent' : esc(p.codename)

  container.innerHTML = `
    <div class="hud-inner">
      <div class="hud-row">
        <div class="hud-identity" id="levelPill" role="button" tabindex="0" title="Open Agent Dossier">
          <span class="hud-crest${agentBadge || collectionBadge ? ' has-badge' : ''}${badgeArt ? ' has-photo' : ''}${crestRare}${crestFramed}" aria-hidden="true"><i></i>${
            photoOnlySrc ? `<img class="hud-crest-photo" src="${photoOnlySrc}" alt="">`
            : badgeArt ? `<img class="hud-crest-photo" src="${esc(badgeThumb(badgeArt))}" data-badge-full="${esc(badgeArt)}" alt="">` : `<b>${collectionBadge ? '🎖️' : agentBadge ? agentBadge.icon : '⟭⟬'}</b>`
          }</span>
          <span class="hud-who">
            <span class="hud-code-row">
              <span class="hud-code">${displayCode}</span>
              <button class="hud-eye" id="hudEyeBtn" type="button" title="${codenameHidden ? 'Show codename' : 'Hide codename'}" aria-label="${codenameHidden ? 'Show codename' : 'Hide codename'}">${hudIcon(codenameHidden ? 'eyeOff' : 'eye')}</button>
            </span>
            <span class="hud-meta">${lvl.name ? `<em>${esc(lvl.name)}</em><i>·</i>` : ''}<b>Level ${lvl.level}</b></span>
          </span>
        </div>
        <div class="hud-streak${streakCold}" title="${p.streak.current} days in a row">${streakLabel}</div>
        <button class="hud-sync" id="syncBtn" type="button" title="Sync streams now" aria-label="Sync streams now">${hudIcon('sync')}</button>
        <button class="hud-bell${unreadTotal ? ' has-messages' : ''}" id="bellBtn" type="button" title="Signals"
          aria-label="${signalCount ? `${signalCount} signal${signalCount === 1 ? '' : 's'}${unreadTotal ? `, including ${unreadTotal} unread message${unreadTotal === 1 ? '' : 's'}` : ''}` : 'No signals'}">
          ${hudIcon('bell')}${signalCount ? `<span class="hud-bell-count">${signalCount}</span>` : ''}
        </button>
      </div>
    </div>
    <div class="hud-xp">
      <span class="hud-xp-note">${xpLeft} XP to Level ${lvl.level + 1}</span>
      <div class="xp-bar" role="progressbar" aria-label="Level ${lvl.level} XP progress" aria-valuemin="0" aria-valuemax="${lvl.xpForNextLevel}" aria-valuenow="${lvl.xpIntoLevel}"><div class="xp-fill" style="width:${pct}%"></div></div>
      ${boost ? `<span class="hud-boost">${boost.multiplier}&times; BOOST &middot; ${boost.minsLeft}m</span>` : ''}
    </div>
    ${state.player?.leave ? `<button class="hud-reconnect-status hud-leave-status" id="hudLeaveStatus" type="button"><span>⏸ On leave</span><b>Clocks paused until ${esc(leaveEndLabel(state.player.leave.endsAt))}</b><i>›</i></button>` : ''}
  `
  const levelPill = container.querySelector('#levelPill')
  levelPill.onclick = () => showOverlay(progressSheet(state))
  levelPill.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showOverlay(progressSheet(state)) }
  }
  container.querySelector('#hudEyeBtn').onclick = (e) => {
    e.stopPropagation()
    setCodenameHidden(!codenameHidden)
    renderHud(container, state)
  }
  container.querySelector('#bellBtn').onclick = () => showOverlay(invitesSheet(state))
  const leaveButton = container.querySelector('#hudLeaveStatus')
  if (leaveButton) leaveButton.onclick = (e) => goSettings({ x: e.clientX, y: e.clientY })
  container.querySelector('#syncBtn').onclick = () => syncNow(state)
  paintHelpFab(state)
  if (framedArt && !photoOnlySrc) {
    photoOnly(badgeArt, framedArt).then((src) => { if (src && container.isConnected) renderHud(container, state) })
  }
  paintSyncButton()
  wireHudScrollCollapse()
}

/** LEVEL {n}, XP progress, next-level rewards, active boost (if any), rank +
 *  next rank, badge count — everything the compact HUD strip leaves out. */
function progressSheet(state) {
  const p = state.player
  const lvl = p.level
  const pct = Math.max(0, Math.min(100, Math.round((lvl.xpIntoLevel / Math.max(1, lvl.xpForNextLevel)) * 100)))
  const rewards = lvl.nextRewards || {}
  const boost = activeBoost(p.boost)

  const sheet = el('div', 'sheet')
  sheet.appendChild(el('div', 'eyebrow', `LEVEL ${lvl.level}`))
  if (lvl.name) sheet.appendChild(el('h3', '', esc(lvl.name)))
  sheet.appendChild(el('div', 'goal-line', `
    <div class="pbar" style="flex:1" role="progressbar" aria-label="Level ${lvl.level} XP progress" aria-valuemin="0" aria-valuemax="${lvl.xpForNextLevel}" aria-valuenow="${lvl.xpIntoLevel}"><div class="pfill" style="width:${pct}%"></div></div>
    <span class="count">${lvl.xpIntoLevel} / ${lvl.xpForNextLevel} this level</span>
  `))
  // Same number, same "total XP" wording as the Ranking board (see
  // screen-ranking.js) — the in-level count above resets every level-up and
  // the lifetime total on Ranking never does, so showing only one of them
  // here (as this sheet used to, bare "XP" with no qualifier on either
  // screen) reads as a mismatch/bug the moment a player checks both. Both
  // numbers are real; they're just answering different questions.
  sheet.appendChild(el('div', 'dim', `${p.xp.toLocaleString()} total XP`))
  // A third real number appears only once an agent has actually spent XP
  // (Skip Quest is the only sink today). Same reasoning as the two above:
  // two figures that disagree with no label read as a bug, so the wallet is
  // named — and it says plainly that spending never costs a level.
  if (typeof p.spendableXp === 'number' && p.spendableXp !== p.xp) {
    sheet.appendChild(el('div', 'dim xp-spendable',
      `${p.spendableXp.toLocaleString()} XP to spend <small>Spending XP never lowers your level or rank.</small>`))
  }

  const rewardLines = []
  if (rewards.extensionCharge) rewardLines.push(`<div class="bd-line"><span>Deadline Extension</span><b>+${rewards.extensionCharge}</b></div>`)
  if (rewards.streakFreeze) rewardLines.push(`<div class="bd-line"><span>Streak freeze</span><b>+${rewards.streakFreeze}</b></div>`)
  if (rewards.boostMultiplier > 1) rewardLines.push(`<div class="bd-line"><span>XP boost</span><b>${rewards.boostMultiplier}&times; for ${rewards.boostMinutes}m</b></div>`)
  // Backup Passes alternate, so the server says whether the NEXT level pays
  // one. Listing it unconditionally would promise a pass every other level
  // that never arrives.
  if (rewards.backupPass) rewardLines.push(`<div class="bd-line"><span>Backup Pass</span><b>+1</b></div>`)
  if (rewardLines.length) {
    sheet.appendChild(el('div', 'bd-block', `<div class="bd-block-head">Next level rewards</div>${rewardLines.join('')}`))
  }

  if (boost) {
    sheet.appendChild(el('div', 'bd-block', `
      <div class="bd-block-head">Active boost</div>
      <div class="bd-line"><span>Multiplier</span><b>${boost.multiplier}&times;</b></div>
      <div class="bd-line"><span>Time left</span><b>${boost.minsLeft}m</b></div>
    `))
  }

  sheet.appendChild(el('div', 'bd-block', `
    <div class="bd-block-head">Collection</div>
    <div class="bd-line"><span>Badges earned</span><b>${earnedBadgeCount(state)}</b></div>
  `))

  const close = el('button', 'btn btn-ghost', 'Close')
  close.onclick = hideOverlay
  sheet.appendChild(close)
  return sheet
}

export function openProgressSheet(state) {
  showOverlay(progressSheet(state))
}

/** Pending reconnect-mission invites — another agent already restoring a
 *  district asked you to join them there. Backend resolves invited_by to a
 *  codename before this ever reaches the client (reconnect-missions.ts's
 *  getMyInvites), so there's no agent number to leak here. A full reload on
 *  respond rather than a local state patch: accepting can change the
 *  invitee's own district goals (the reconnect goal gets frozen in), and
 *  that's exactly the kind of derived state not worth hand-patching. */
/** Districts holding unread private signals for this agent, busiest first.
 *  The count comes from the server (getDistrictMessageSummary); the name and
 *  ward come from the map the client already has, so a district that has
 *  since left the map still lists rather than disappearing silently. */
function unreadDistrictSignals(state) {
  const byDistrict = state.districtMessages?.unreadByDistrict || {}
  const districts = state.map?.districts || []
  return Object.entries(byDistrict)
    .map(([districtId, unread]) => {
      const district = districts.find((d) => d.id === districtId)
      return {
        districtId,
        wardId: district?.wardId || null,
        name: districtDisplayName(district) || 'A district',
        unread: Number(unread) || 0,
      }
    })
    .filter((row) => row.unread > 0)
    .sort((a, b) => b.unread - a.unread || a.name.localeCompare(b.name))
}

/** Unread ReConnect Team Chat messages on the agent's current district
 *  quest: { unread, district }, or null. Same per-device "seen" count the
 *  quest card's Team Chat badge uses (reconnect-chat-unread.js), so opening
 *  the chat clears both. */
// ARMY Connect: agents who added this agent's username, not yet seen here.
const CONNECT_SEEN = 'rc_connect_seen:'
function connectAddsUnseen(state) {
  let seenAt = null
  try { seenAt = localStorage.getItem(CONNECT_SEEN + getAgentNo()) } catch { /* no storage */ }
  return unseenConnectAdds(state?.connectAdds, seenAt)
}
// ARMY Connect: ARMYs who newly shared a username (one grouped row).
const CONNECT_NEW_SEEN = 'rc_connect_new_seen:'
function connectNewUnseen(state) {
  let seenAt = null
  try { seenAt = localStorage.getItem(CONNECT_NEW_SEEN + getAgentNo()) } catch { /* no storage */ }
  return unseenNewUsernames(state?.connectAdds, seenAt)
}
// ARMY Connect: no username shared yet — a reminder before / during GDA
// voting, once per phase (closing it puts it away until voting opens).
const CONNECT_REMIND = 'rc_connect_remind:'
function connectReminder(state) {
  let dismissed = null
  try { dismissed = localStorage.getItem(CONNECT_REMIND + getAgentNo()) } catch { /* no storage */ }
  return connectRemind(state?.connectAdds, gdaVoteState(Date.now()), dismissed)
}
function dismissConnectReminder(r) {
  if (r) try { localStorage.setItem(CONNECT_REMIND + getAgentNo(), r.phase) } catch { /* no storage */ }
}
function markConnectAddsSeen(state) {
  const at = state?.connectAdds?.latestAt
  const newAt = state?.connectAdds?.newLatestAt
  try {
    if (at) localStorage.setItem(CONNECT_SEEN + getAgentNo(), at)
    if (newAt) localStorage.setItem(CONNECT_NEW_SEEN + getAgentNo(), newAt)
  } catch { /* no storage */ }
}

function reconnectTeamChat(state) {
  const district = state?.activeDistrict
  const mission = district?.reconnect?.mission
  if (!mission?.id) return null
  // A finished quest folds into a "done" row with no Team Chat to open
  // (screen-district.js only mounts the quest panel while it's not done), so
  // its unread count could never be cleared: Signals kept saying "2 new
  // messages" and Open quest led nowhere (Nov 2026 report).
  if (district.reconnect.done) return null
  const unread = reconnectChatUnreadCount(mission.messageCount, getReconnectChatSeen(mission.id))
  return unread > 0 ? { unread, district } : null
}

function invitesSheet(state) {
  const sheet = el('div', 'sheet')
  sheet.appendChild(el('div', 'eyebrow', '🔔 SIGNALS'))
  const invites = state.invites || []
  const alerts = state.reconnectAlerts || []
  const unreadSignals = unreadDistrictSignals(state)
  const backupMine = state?.player?.backupMine || null
  const backupNew = hasUnseenBackupHelper(backupMine)
  const chestsNew = hasUnseenGroupChests(state?.vma)
  const chestCount = unclaimedGroupChests(state?.vma)

  const teamChat = reconnectTeamChat(state)
  const libTeamGc = libTeamUnread()
  const helpReplies = state?.help?.replyUnread || 0
  const helpOpen = state?.help?.inboxOpen || 0
  const connectNew = connectAddsUnseen(state)
  const connectJoined = connectNewUnseen(state)
  const connectRemindNow = connectReminder(state)
  const friendReqs = friendSignal(state).r
  const friendAccepts = unseenFriendAccepts(state)
  const friendCards = friendSignalCards(state)
  const friendInvites = friendInviteCards(state)
  const bulletinNew = bulletinUnseen(state).posts
  const ambNews = ambassadorNewsUnseen(state)
  const ambSigs = ambassadorSignalsUnseen(state)
  const guideAsk = guideInviteUnseen(state)
  const beginnerNews = beginnerBellBlocks(state)
  const guideHelp = helpBellBlocks(state)
  for (const block of guideHelp) sheet.appendChild(block)
  // Queued to Join: joined, approved or ended (server notes, newest first).
  const qNotes = queueNotes(state)
  if (qNotes.length) {
    const block = el('div', 'bd-block qn-block')
    block.innerHTML = qNotes.map((n) => `<div class="qn-item"><div class="qn-title">${esc(n.title)}</div><p class="muted qn-body">${esc(n.body)}</p></div>`).join('')
    const actions = el('div', 'invite-actions')
    const ok = el('button', 'btn btn-ghost', 'Got it')
    ok.onclick = () => {
      call('dismissQueueNotes', { agentNo: getAgentNo() }).catch(() => {})
      state.questQueueNotes = null
      hideOverlay(); setState(state)
    }
    actions.appendChild(ok)
    block.appendChild(actions)
    sheet.appendChild(block)
  }
  // A saved invite whose team (or another team there) has a spot now.
  const savedAlert = state.savedInviteAlert || null
  if (savedAlert) {
    const block = el('div', 'bd-block')
    block.innerHTML = `
      <div class="bd-block-head">${esc(savedAlert.districtName)} has a spot</div>
      <p class="muted invite-body">${savedAlert.kind === 'saved' ? 'The team you saved' : 'Another team there'} · ${savedAlert.openSpots} open</p>
    `
    const actions = el('div', 'invite-actions')
    const view = el('button', 'btn btn-primary', 'View')
    view.onclick = async () => {
      hideOverlay()
      call('dismissSavedInviteAlert', { agentNo: getAgentNo() }).catch(() => {})
      state.savedInviteAlert = null
      const { openQuestInvite } = await import('./quest-invite-sheet.js')
      openQuestInvite(savedAlert.shareId)
    }
    const later = el('button', 'btn btn-ghost', 'Later')
    later.onclick = () => {
      call('dismissSavedInviteAlert', { agentNo: getAgentNo() }).catch(() => {})
      state.savedInviteAlert = null
      hideOverlay(); setState(state)
    }
    actions.append(view, later)
    block.appendChild(actions)
    sheet.appendChild(block)
  }
  if (!savedAlert && !qNotes.length && !invites.length && !alerts.length && !unreadSignals.length && !backupNew && !chestsNew && !teamChat && !libTeamGc && !helpReplies && !helpOpen && !connectNew.length && !connectJoined.length && !connectRemindNow && !friendReqs && !friendAccepts.length && !friendCards.length && !friendInvites.length && !bulletinNew.length && !ambNews.length && !ambSigs.length && !guideAsk && !guideHelp.length && !beginnerNews.length) {
    sheet.appendChild(el('p', 'muted', "No messages, invites or partner alerts. If another agent signals you, it shows up here."))
  }

  // Friends: requests waiting (shown while any wait; counted on the bell
  // only until seen) and requests that were accepted this week.
  if (friendReqs) {
    const block = el('div', 'bd-block')
    block.innerHTML = `
      <div class="bd-block-head">Friend requests</div>
      <p class="muted invite-body">${friendReqs === 1 ? 'An agent sent you a friend request.' : `${friendReqs} agents sent you friend requests.`}</p>
    `
    const actions = el('div', 'invite-actions')
    const view = el('button', 'btn btn-primary', 'View requests')
    view.onclick = () => { markFriendRequestsSeen(state); hideOverlay(); openFriendRequests() }
    const later = el('button', 'btn btn-ghost', 'Later')
    later.onclick = () => { markFriendRequestsSeen(state); hideOverlay(); setState(state) }
    actions.append(view, later)
    block.appendChild(actions)
    sheet.appendChild(block)
  }
  if (friendAccepts.length) {
    const block = el('div', 'bd-block')
    const names = friendAccepts.map((a) => a.c || 'An agent')
    block.innerHTML = `
      <div class="bd-block-head">New friend${friendAccepts.length === 1 ? '' : 's'}</div>
      <p class="muted invite-body">${esc(namesLine(names))} accepted your friend request.</p>
    `
    const actions = el('div', 'invite-actions')
    const view = el('button', 'btn btn-primary', 'View card')
    view.onclick = () => { markFriendAcceptsSeen(state); hideOverlay(); openAgentCard(friendAccepts[0].k) }
    const ok = el('button', 'btn btn-ghost', 'OK')
    ok.onclick = () => { markFriendAcceptsSeen(state); hideOverlay(); setState(state) }
    actions.append(view, ok)
    block.appendChild(actions)
    sheet.appendChild(block)
  }
  // Friends Phase 3: War of Cards invites and Backup Pass asks, one card
  // each. Not now / Decline only clears it here; the sender isn't told.
  if (friendInvites.length) {
    const block = el('div', 'bd-block frd-sigs')
    block.innerHTML = `<div class="bd-block-head">Friend invites</div>`
    for (const c of friendInvites) {
      const card = el('div', `frd-sig-card is-${c.kind}`)
      const x = c.ctx || {}
      const detail = c.kind === 'backup'
        ? `<dl class="frd-ask">
            <div><dt>District</dt><dd>${esc(x.d || '')}</dd></div>
            <div><dt>${x.k === 'album' ? 'Album' : 'Track'}</dt><dd>${esc(x.g || '')}</dd></div>
            <div><dt>Still to go</dt><dd data-togo data-album="${x.k === 'album' ? 1 : ''}">${esc(togoText(x.r ?? '', x.k === 'album'))}</dd></div>
            <div><dt>Deadline</dt><dd data-ends>${esc(endsLine(x.e))}</dd></div></dl>`
        : ''
      card.innerHTML = `<p class="frd-sig-text">${esc(c.text)}</p>${detail}`
      const row = el('div', 'frd-sig-acts')
      const yes = el('button', 'btn btn-primary btn-sm', c.kind === 'woc' ? 'Join room' : 'Accept')
      const no = el('button', 'btn btn-ghost btn-sm frd-thanks', c.kind === 'woc' ? 'Not now' : 'Decline')
      no.onclick = () => { markInviteDone(c.id); card.remove(); if (!block.querySelector('.frd-sig-card')) block.remove(); setState(state) }
      yes.onclick = async () => {
        if (c.kind === 'woc') {
          markInviteDone(c.id)
          hideOverlay(); joinFriendRoom(x.code)
          return
        }
        yes.disabled = true
        const res = await call('joinBackupRequest', { agentNo: getAgentNo(), requestId: x.rq }).catch(() => null)
        if (!res?.success) {
          const why = { not_open: 'Another agent is already helping with this one.', expired: 'This Backup Pass has ended.', not_found: 'This Backup Pass isn’t available any more.',
            already_helping_elsewhere: 'You’re already helping another agent.', already_paired_this_goal: 'You’ve already helped them with this goal.' }
          toast(why[res?.error] || 'Couldn’t join right now. Try again.')
          if (['not_open', 'expired', 'not_found'].includes(res?.error)) { markInviteDone(c.id); card.remove() } else yes.disabled = false
          return
        }
        markInviteDone(c.id)
        toast(`You’re helping ${c.name} with ${x.g || 'their goal'}`)
        hideOverlay(); setState(state)
      }
      row.append(yes, no)
      card.appendChild(row)
      card.dataset.sig = c.id
      block.appendChild(card)
    }
    sheet.appendChild(block)
    // Backup Pass cards: make "still to go" and the deadline current (one
    // call, only now), and drop any that someone else has already taken.
    const askIds = friendInvites.filter((c) => c.kind === 'backup').map((c) => c.id)
    if (askIds.length) {
      call('backupAskStatus', { agentNo: getAgentNo(), ids: askIds }).then((res) => {
        for (const [id, a] of Object.entries(res?.asks || {})) {
          const card = block.querySelector(`.frd-sig-card[data-sig="${Number(id)}"]`)
          if (!card) continue
          if (!a.open) { markInviteDone(Number(id)); card.remove(); continue }
          const togo = card.querySelector('[data-togo]')
          const ends = card.querySelector('[data-ends]')
          if (togo) togo.textContent = togoText(a.r, togo.dataset.album)
          if (ends) ends.textContent = endsLine(a.e)
        }
        if (!block.querySelector('.frd-sig-card')) block.remove()
      }).catch(() => {})
    }
  }
  // Friend Signals: one card per kind (cheers / congrats per district).
  // 💜 Thanks answers every signal on the card; OK just clears them.
  if (friendCards.length) {
    const block = el('div', 'bd-block frd-sigs')
    block.innerHTML = `<div class="bd-block-head">From your friends</div>`
    for (const c of friendCards) {
      const card = el('div', `frd-sig-card is-${c.kind}`)
      const ctx = signalContext(c)
      card.innerHTML = `<p class="frd-sig-text">${esc(c.text)}</p>${ctx ? `<p class="frd-sig-ctx">${esc(ctx)}</p>` : ''}`
      const row = el('div', 'frd-sig-acts')
      if (c.kind === 'charge') {
        const go = el('a', 'btn btn-primary btn-sm', 'Charge')
        go.href = 'botz.html' + (getAgentNo() ? `?agent=${encodeURIComponent(getAgentNo())}` : '')
        go.onclick = () => markFriendSignalsSeen(state)
        row.appendChild(go)
      }
      // Cheers are about the agent's own district: open it while it's still theirs.
      const ad = state.activeDistrict
      if (c.kind === 'cheer' && ad?.id && ad.wardId && (!c.ctx?.di || c.ctx.di === ad.id)) {
        const open = el('button', 'btn btn-primary btn-sm', 'Open district')
        open.onclick = () => { markFriendSignalsSeen(state); hideOverlay(); goDistrict(ad.wardId, ad.id) }
        row.appendChild(open)
      }
      if (c.kind !== 'thanks') {
        const thanks = el('button', 'btn btn-ghost btn-sm frd-thanks', c.open.length ? '💜 Thanks' : '💜 Thanked')
        thanks.disabled = !c.open.length
        thanks.onclick = async () => {
          thanks.disabled = true
          const res = await thankFriends(c.open)
          if (!res?.success) { thanks.disabled = false; toast('Couldn’t send that. Try again.'); return }
          thanks.textContent = '💜 Thanked'
          for (const s of friendSignal(state).sig) if (c.open.includes(s.i)) s.t = true
          c.open = []
        }
        row.appendChild(thanks)
      }
      if (row.childNodes.length) card.appendChild(row)
      block.appendChild(card)
    }
    const ok = el('button', 'btn btn-ghost frd-sig-ok-all', 'OK')
    ok.onclick = () => { markFriendSignalsSeen(state); hideOverlay(); setState(state) }
    block.appendChild(ok)
    sheet.appendChild(block)
  }
  // City Bulletin: one block for all of the agent's posts, a line per post.
  if (bulletinNew.length) {
    const block = el('div', 'bd-block')
    const line = (p) => {
      const place = districtDisplayName((state.map?.districts || []).find((d) => d.id === p.districtId))
      if (p.kind === 'team') return p.unseen === 1 ? `An agent asked to join your ${esc(place || 'team')}${place ? ' team' : ''}.` : `${p.unseen} agents asked to join your ${esc(place || 'team')}${place ? ' team' : ''}.`
      if (p.kind === 'playlist') return p.unseen === 1 ? 'A playlist was shared for your request.' : `${p.unseen} playlists were shared for your request.`
      return p.unseen === 1 ? 'A new reply to your question.' : `${p.unseen} new replies to your question.`
    }
    block.innerHTML = `
      <div class="bd-block-head">📌 City Bulletin</div>
      ${bulletinNew.map((p) => `<p class="muted invite-body">${line(p)}</p>`).join('')}
    `
    const actions = el('div', 'invite-actions')
    const first = bulletinNew[0]
    const view = el('button', 'btn btn-primary', first.kind === 'team' ? 'View' : 'Open')
    view.onclick = () => {
      for (const p of bulletinNew) if (p.kind === 'team') markBulletinSeen(p.id, (state.player?.bulletinSignal || []).find((x) => x.i === p.id)?.e)
      hideOverlay()
      goBulletin(null, first.kind, first.kind === 'team' ? null : first.id)
    }
    const later = el('button', 'btn btn-ghost', 'Later')
    later.onclick = () => { markAllBulletinSeen(state); hideOverlay(); setState(state) }
    actions.append(view, later)
    block.appendChild(actions)
    sheet.appendChild(block)
  }

  // HT Ambassador: the HT team verified an Instagram account (the code can
  // come out of the bio) or couldn't yet (their message, and Check again
  // once the bio is fixed). Seen marks live on this device.
  // HT Guide invite: only if they want to. Turning it on happens in the
  // existing Guide sheet (its own switch).
  if (guideAsk) {
    const block = el('div', 'bd-block')
    block.innerHTML = `
      <div class="bd-block-head">Want to be an HT Guide?</div>
      <p class="muted invite-body">You can help new agents restore Home Base. Turn on Happy to help to see who needs help in your Helping Zone. Only if you want to.</p>
    `
    const actions = el('div', 'invite-actions')
    const open = el('button', 'btn btn-primary', 'Open HT Guide')
    open.onclick = async () => {
      markGuideInviteSeen()
      hideOverlay(); setState(state)
      const { openGuide } = await import('./agent-card-tags.js')
      openGuide()
    }
    const later = el('button', 'btn btn-ghost', 'Not now')
    later.onclick = () => { markGuideInviteSeen(); hideOverlay(); setState(state) }
    actions.append(open, later)
    block.appendChild(actions)
    sheet.appendChild(block)
  }

  for (const block of beginnerNews) sheet.appendChild(block)

  for (const sig of ambSigs) {
    const t = signalText(sig)
    const block = el('div', 'bd-block amb-news amb-sig')
    block.innerHTML = `
      <div class="amb-news-head">${tagPinSvg('a', 3, 'amb-news-pin')}<b>${esc(t.title)}</b></div>
      <p class="invite-body">${esc(t.body)}</p>${t.after ? `<small class="amb-news-at">${esc(t.after)}</small>` : ''}
    `
    const actions = el('div', 'invite-actions')
    if (sig.k === 'fix') {
      const again = el('button', 'btn btn-primary', 'Check again')
      again.onclick = async () => {
        again.disabled = true
        const r = await call('requestAmbassadorRecheck', { agentNo: getAgentNo(), accountId: sig.i }).catch(() => null)
        if (!r?.success) { again.disabled = false; toast(r?.error === 'slow_down' ? 'Please wait a little before asking again.' : 'Couldn’t send that. Try again.'); return }
        markAmbassadorSignalSeen([sig])
        toast('Sent. The HT team will check your bio again.')
        hideOverlay(); setState(state)
      }
      const later = el('button', 'btn btn-ghost', 'Later')
      later.onclick = () => { markAmbassadorSignalSeen([sig]); hideOverlay(); setState(state) }
      actions.append(again, later)
    } else {
      const ok = el('button', 'btn btn-primary', 'OK')
      ok.onclick = () => { markAmbassadorSignalSeen([sig]); hideOverlay(); setState(state) }
      actions.append(ok)
    }
    block.appendChild(actions)
    sheet.appendChild(block)
  }

  // Ambassador Hub: one grouped entry for new posts by other agents
  // (ambassador-news.js). View opens the Hub at the newest one; supporting
  // a post stays optional, so Later just clears it.
  if (ambNews.length) {
    const block = el('div', 'bd-block amb-news')
    block.innerHTML = `
      <div class="amb-news-head">${tagPinSvg('a', 3, 'amb-news-pin')}<b>A signal beyond the city</b></div>
      <p class="invite-body">${esc(newsLine(ambNews))}</p>
      <small class="amb-news-at">${esc(agoText(ambNews[0].at))}</small>
    `
    const actions = el('div', 'invite-actions')
    const view = el('button', 'btn btn-primary amb-news-view')
    view.innerHTML = `${ambNews.length === 1 ? 'View post' : 'View posts'}${rcIcon('external')}`
    view.onclick = () => { markAmbassadorNewsSeen(state); hideOverlay(); goBulletin(null, 'hub', ambNews[0].i) }
    const later = el('button', 'btn btn-ghost', 'Later')
    later.onclick = () => { markAmbassadorNewsSeen(state); hideOverlay(); setState(state) }
    actions.append(view, later)
    block.appendChild(actions)
    sheet.appendChild(block)
  }
  // ARMY Connect: someone added this agent's username.
  if (connectNew.length || connectJoined.length || connectRemindNow) {
    const block = el('div', 'bd-block')
    block.innerHTML = `
      <div class="bd-block-head">💌 ARMY Connect</div>
      ${connectNew.length ? `<p class="muted invite-body">${esc(connectAddsLine(connectNew))} on ARMY Connect.</p>` : ''}
      ${connectJoined.length ? `<p class="muted invite-body">${esc(newUsernamesLine(connectJoined))}. ${connectRemindNow ? 'Add yours too!' : 'Add them on ARMY Connect.'}</p>` : ''}
      ${connectRemindNow ? `<p class="muted invite-body">${esc(connectRemindLine(connectRemindNow.phase, leftShort(gdaVoteState(Date.now()).ms)))}</p>` : ''}
    `
    const actions = el('div', 'invite-actions')
    const open = el('button', 'btn btn-primary', connectRemindNow ? 'Add my username' : 'Open ARMY Connect')
    open.onclick = () => { markConnectAddsSeen(state); dismissConnectReminder(connectRemindNow); hideOverlay(); goGda() }
    const ok = el('button', 'btn btn-ghost', connectRemindNow ? 'Later' : 'OK')
    ok.onclick = () => { markConnectAddsSeen(state); dismissConnectReminder(connectRemindNow); hideOverlay(); setState(state) }
    actions.append(open, ok)
    block.appendChild(actions)
    sheet.appendChild(block)
  }
  // Help portal: the team answered this agent (or, for AGENT000, open requests).
  if (helpReplies) {
    const block = el('div', 'bd-block')
    block.innerHTML = `
      <div class="bd-block-head">💬 The ReConnect team replied</div>
      <p class="muted invite-body">${helpReplies === 1 ? 'There is a reply' : `There are ${helpReplies} replies`} to your help request.</p>
    `
    const actions = el('div', 'invite-actions')
    const read = el('button', 'btn btn-primary', 'Read reply')
    read.onclick = () => { hideOverlay(); openHelp({ tab: 'mine' }) }
    actions.appendChild(read)
    block.appendChild(actions)
    sheet.appendChild(block)
  }
  if (helpOpen) {
    const block = el('div', 'bd-block')
    block.innerHTML = `
      <div class="bd-block-head">📨 ${helpOpen} open help request${helpOpen === 1 ? '' : 's'}</div>
      <p class="muted invite-body">Agents are waiting for an answer.</p>
    `
    const actions = el('div', 'invite-actions')
    const open = el('button', 'btn btn-primary', 'Open inbox')
    open.onclick = () => { hideOverlay(); openHelpInbox() }
    actions.appendChild(open)
    block.appendChild(actions)
    sheet.appendChild(block)
  }

  // One grouped item for every unread Team GC message; opening the chat
  // clears it (and the server's read marker moves with it).
  // @mentions first: each one jumps to its message in the Team GC.
  const mentioned = libTeamMentions()
  const openGc = async (focus = null) => {
    hideOverlay()
    const { openLibBattleAt } = await import('./screen-lib-battle.js')
    openLibBattleAt('team', 'chat', { focus })
    goLibBattle()
  }
  if (mentioned.length) {
    const block = el('div', 'bd-block lib-bell-mentions')
    block.innerHTML = `<div class="bd-block-head">💜 You were mentioned in your Team GC</div>${mentioned.map((m) => `
      <button type="button" class="lib-bell-mention" data-mention="${Number(m.id)}"><b>${esc(m.by)}</b><span>${esc(m.snippet)}</span><i aria-hidden="true">›</i></button>`).join('')}`
    block.onclick = (e) => { const b = e.target.closest('[data-mention]'); if (b) openGc(Number(b.dataset.mention)) }
    sheet.appendChild(block)
  }
  if (libTeamGc) {
    const side = teamById(libView()?.me?.team)
    const block = el('div', 'bd-block')
    block.innerHTML = `
      <div class="bd-block-head">💌 ${side ? `${esc(side.short)} · ` : ''}Team GC</div>
      <p class="muted invite-body">${libTeamUnreadCapped(libTeamGc)} new message${libTeamGc === 1 ? '' : 's'} from your team.</p>
    `
    const actions = el('div', 'invite-actions')
    const open = el('button', 'btn btn-primary', 'Open Team GC')
    open.onclick = () => openGc()
    actions.appendChild(open)
    block.appendChild(actions)
    sheet.appendChild(block)
  }

  if (teamChat) {
    const block = el('div', 'bd-block')
    block.innerHTML = `
      <div class="bd-block-head">💬 ReConnect Team Chat</div>
      <p class="muted invite-body">${teamChat.unread} new message${teamChat.unread === 1 ? '' : 's'} from your team.</p>
    `
    const actions = el('div', 'invite-actions')
    // Opens the quest; the messages count as read once Team Chat is opened.
    const open = el('button', 'btn btn-primary', 'Open quest')
    open.onclick = () => { hideOverlay(); goDistrict(teamChat.district.wardId, teamChat.district.id) }
    actions.appendChild(open)
    block.appendChild(actions)
    sheet.appendChild(block)
  }

  if (chestsNew) {
    const block = el('div', 'bd-block')
    block.innerHTML = `
      <div class="bd-block-head">🎁 ${chestCount} Group Supply Chest${chestCount === 1 ? '' : 's'} waiting</div>
      <p class="muted invite-body">ARMY unlocked ${chestCount === 1 ? 'one' : 'these'} together during the VMA mission and ${chestCount === 1 ? 'it is' : 'they are'} still unclaimed. Voting has closed, so nothing more will be added — but what you have earned is still yours to open.</p>
    `
    const actions = el('div', 'invite-actions')
    const claim = el('button', 'btn btn-primary', 'Claim now')
    // Goes to the City rather than opening the mission sheet from here.
    // vma.js statically imports tesseract.js for vote-proof OCR, and
    // ui-hud.js is pulled in by main, the district screen and settings —
    // importing it here (even dynamically) put the OCR engine in a
    // widely-shared chunk and the production build ran out of memory. The
    // City is where the event card already lives, with its own working
    // CLAIM CHEST button, so this lands them exactly one tap away.
    claim.onclick = () => { markGroupChestsSeen(state.vma); hideOverlay(); goWorld() }
    const ok = el('button', 'btn btn-ghost', 'Later')
    // setState re-renders the HUD so the bell's own count drops straight
    // away. Without it the badge keeps claiming a signal the sheet no
    // longer shows, until the next poll happens to correct it.
    ok.onclick = () => { markGroupChestsSeen(state.vma); hideOverlay(); setState(state) }
    actions.append(claim, ok)
    block.appendChild(actions)
    sheet.appendChild(block)
  }

  if (backupNew) {
    const block = el('div', 'bd-block')
    block.innerHTML = `
      <div class="bd-block-head">🤝 ${esc(backupMine.helperCodename)} is backing you up</div>
      <p class="muted invite-body">They joined your Backup Pass, so their streams now count toward that goal with you. Its target rose from ${backupMine.originalTarget} to ${backupMine.boostedTarget} while they help.</p>
    `
    const actions = el('div', 'invite-actions')
    const view = el('button', 'btn btn-primary', 'View goal')
    view.onclick = () => {
      markBackupHelperSeen(backupMine)
      hideOverlay()
      const d = state.activeDistrict
      if (d && d.id === backupMine.districtId) goDistrict(d.wardId, d.id)
      else goWorld()
    }
    const ok = el('button', 'btn btn-ghost', 'Got it')
    ok.onclick = () => { markBackupHelperSeen(backupMine); hideOverlay(); setState(state) }
    actions.append(view, ok)
    block.appendChild(actions)
    sheet.appendChild(block)
  }

  for (const row of unreadSignals) {
    const block = el('div', 'bd-block')
    block.innerHTML = `
      <div class="bd-block-head">${esc(row.name)}</div>
      <p class="muted invite-body">${row.unread} private signal${row.unread === 1 ? '' : 's'} waiting for you.</p>
    `
    const actions = el('div', 'invite-actions')
    const open = el('button', 'btn btn-primary', 'Read')
    // Straight to the district that holds them — the agents-here button on
    // its stage carries the same unread count and opens the thread.
    open.onclick = () => {
      hideOverlay()
      if (row.wardId) goDistrict(row.wardId, row.districtId)
      else goWorld()
    }
    actions.appendChild(open)
    block.appendChild(actions)
    sheet.appendChild(block)
  }

  for (const alert of alerts) {
    const row = el('div', 'bd-block reconnect-alert-block')
    row.innerHTML = `
      <div class="bd-block-head">${esc(alert.districtName)}</div>
      <p class="muted invite-body">${alert.available} compatible agent${alert.available === 1 ? ' is' : 's are'} free now.</p>
    `
    const actions = el('div', 'invite-actions')
    const open = el('button', 'btn btn-primary', 'Open district')
    open.onclick = () => {
      const district = (state.map?.districts || []).find((d) => d.id === alert.districtId)
      hideOverlay()
      if (district) goDistrict(district.wardId, district.id)
    }
    const dismiss = el('button', 'btn btn-ghost', 'Stop alert')
    dismiss.onclick = async () => {
      dismiss.disabled = true
      const res = await call('setReconnectMatchAlert', { agentNo: getAgentNo(), districtId: alert.districtId, active: false })
      if (!res.success) { dismiss.disabled = false; toast("Couldn't update that alert"); return }
      state.reconnectAlerts = alerts.filter((item) => item.districtId !== alert.districtId)
      hideOverlay()
      toast('Partner alert turned off')
    }
    actions.append(open, dismiss)
    row.appendChild(actions)
    sheet.appendChild(row)
  }

  for (const inv of invites) {
    const row = el('div', 'bd-block')
    row.innerHTML = `
      <div class="bd-block-head">${esc(inv.districtName)}</div>
      ${socialLineHtml(inv.fromSocial, { codename: inv.fromCodename })}
      <p class="muted invite-body">${esc(inv.fromCodename)} invited you to ${inv.needsStart ? 'start this district and join their team' : 'help restore this district'}.</p>
    `
    const actions = el('div', 'invite-actions')
    const accept = el('button', 'btn btn-primary', 'Accept')
    const decline = el('button', 'btn btn-ghost', 'Decline')
    const respond = async (accepted) => {
      // Invited while between districts: accepting also starts the district,
      // so it is said plainly first (one transaction on the server).
      if (accepted && inv.needsStart && !window.confirm(`Start ${inv.districtName} and join?

It becomes your district and its 7-day clock starts now.`)) return
      accept.disabled = true
      decline.disabled = true
      const res = await call('respondReconnectInvite', { agentNo: getAgentNo(), districtId: inv.districtId, accept: accepted, start: accepted && !!inv.needsStart })
      if (!res.success) {
        toast(res.error || "Couldn't reach that invite")
        accept.disabled = false
        decline.disabled = false
        return
      }
      hideOverlay()
      toast(accepted ? 'Joined the mission' : 'Invite declined')
      // Land on the team just joined. The reload went to the City, and a
      // recruit from another district had no other road back to it.
      if (accepted) {
        const fresh = await call('getGameState', { agentNo: getAgentNo() })
        const district = fresh?.success && (fresh.map?.districts || []).find((d) => d.id === inv.districtId)
        if (district) { setState(fresh); goDistrict(district.wardId, district.id); return }
      }
      location.reload()
    }
    accept.onclick = () => respond(true)
    decline.onclick = () => {
      if (window.confirm('Decline this ReConnect invitation?\n\nThe sender will be able to invite someone else.')) respond(false)
    }
    actions.append(accept, decline)
    row.appendChild(actions)
    sheet.appendChild(row)
  }

  const close = el('button', 'btn btn-ghost', 'Close')
  close.onclick = hideOverlay
  sheet.appendChild(close)
  return sheet
}

// Candy Star, BOTZ and Rankings used to be cards inside the Pack screen —
// one tap to Pack, then a second to whichever tool you actually wanted. They
// get their own tabs now, directly reachable from every screen; Pack keeps
// The 148 Protocol, the Badge Drawer, and the resource/merch view, which
// don't fit a tab (no icon
// alone says "what you're carrying"). BOTZ leaves the app entirely
// (botz.html is its own page), so it's the one tab that's a real `<a href>`
// rather than a router push — it can never show as "selected" the way the
// others do, same as any link out.
const TABS = [
  { key: 'network', icon: 'city', label: 'City', go: goWorld,
    sel: (here) => here !== 'resources' && here !== 'moon' && here !== 'settings' && here !== 'candystar' && here !== 'ranking' },
  { key: 'resources', icon: 'pack', label: 'Pack', go: goResources,
    sel: (here) => here === 'resources' },
  { key: 'candystar', icon: 'candy', label: 'Candy', go: goCandyStar,
    sel: (here) => here === 'candystar' },
  { key: 'botz', icon: 'botz', label: 'BOTZ',
    href: () => 'botz.html' + (getAgentNo() ? `?agent=${encodeURIComponent(getAgentNo())}` : '') },
  // A real screen since 2026-10-09, so it routes and lights up like the
  // rest. It was a sheet, which is why this tab used to be an onClick with
  // no `sel` — there was no "here" for it to be. Being a screen is also what
  // lets botz.html's standalone tab bar link to it; while it was a sheet it
  // had no ?screen= target, which is exactly how MOON went missing there.
  { key: 'moonstation', icon: 'moon', label: 'Moon', go: goMoon,
    sel: (here) => here === 'moon' },
  { key: 'ranking', icon: 'ranks', label: 'Ranks', go: goRanking,
    sel: (here) => here === 'ranking' },
  { key: 'settings', icon: 'settings', label: 'Settings', go: goSettings,
    sel: (here) => here === 'settings' },
]

/** The nav strip — a separate element from the status header above so it can
 *  sit fixed to the bottom of the screen (reconnect.css's #tabbar), in thumb
 *  reach on a phone. Reads state fresh each call (screen changes repaint the
 *  whole HUD anyway, see main.js), so there's no state to keep in sync
 *  between the two containers. */
/** A Backup Pass ask's "Still to go": streams for a Track goal, album passes
 *  for an Album goal (the server counts each in the goal's own unit). */
const togoText = (r, album) => `${r} ${album ? `album pass${r === 1 ? '' : 'es'}` : `stream${r === 1 ? '' : 's'}`}`

export function renderTabbar(container, state) {
  const here = getScreen().name
  // A dot on Pack when another agent has opened a Backup Pass since this one
  // last looked. Backup requests were invisible until you happened to open
  // the Pack, which is why 41 of them expired without a single helper.
  const backupDot = hasNewBackupRequests(state?.player?.backupHelp)
  // Moon is still, like every other tab. It used to pulse red all the time,
  // which said "alarm" whether or not anything was wrong. The crimson dot is
  // the state now, and only this page load's own check can turn it on
  // (moon-review-dot.js).
  const moonDot = hasMoonReview()
  const tabsHtml = TABS.map((t) => {
    const isSel = t.sel ? t.sel(here) : false
    const tag = t.href ? 'a' : 'button'
    const attrs = t.href ? ` href="${esc(t.href())}"` : ' type="button"'
    const dot = (t.key === 'resources' && backupDot) ? 'backup'
      : (t.key === 'moonstation' && moonDot) ? 'review' : null
    const title = dot === 'backup' ? 'An agent needs backup'
      : dot === 'review' ? 'Moon Station: streams to review' : t.title || t.label
    return `<${tag} class="hud-tab${isSel ? ' sel' : ''}${dot ? ' has-dot' : ''}" data-tab="${t.key}" title="${esc(title)}"${attrs}>
      <span class="hud-tab-ico" aria-hidden="true">${navIcon(t.icon)}</span>
      <span class="hud-tab-lbl">${esc(t.label)}</span>
      ${dot === 'backup' ? '<span class="hud-tab-dot" aria-label="An agent needs backup"></span>' : ''}
      ${dot === 'review' ? '<span class="hud-tab-dot is-review" aria-label="Streams to review"></span>' : ''}
    </${tag}>`
  }).join('')
  container.innerHTML = `<div class="hud-tabs">${tabsHtml}</div>`

  for (const t of TABS) {
    if (!t.go && !t.onClick) continue
    const node = container.querySelector(`[data-tab="${t.key}"]`)
    if (node.classList.contains('sel')) continue
    node.onclick = t.go ? (e) => t.go({ x: e.clientX, y: e.clientY }) : () => t.onClick()
  }
}

const MODES = {
  exam: { title: 'School/Exam', sub: 'Lighter goals for busy weeks · 5 goal streams = 1 XP' },
  easy: { title: 'Easy', sub: '1 account · normal targets · 10 goal streams = 1 XP' },
  steady: { title: 'Easy+', sub: 'Around 2 accounts · 2.5× targets · 15 goal streams = 1 XP' },
  medium: { title: 'Medium', sub: '2–4 accounts · 5× targets · 20 goal streams = 1 XP' },
  hard: { title: 'Hard', sub: '5–6 accounts · 10× targets · 30 goal streams = 1 XP' },
}

/** Exported so the Settings screen's "Streaming mode" row opens the same
 *  sheet the HUD pill does — one difficulty picker, not two that drift. */
export function openModeSheet(state) {
  const sheet = el('div', 'sheet')
  sheet.append(
    el('div', 'eyebrow', 'STREAMING MODE'),
    el('h3', '', 'How many accounts are you running?'),
    el('p', 'muted', 'Pick what fits you. School/Exam gives lighter goals for busy weeks. Changes start with your next district; your current targets stay the same.'),
  )
  const grid = el('div', 'mode-grid')
  for (const key of ['exam', 'easy', 'steady', 'medium', 'hard']) {
    const m = MODES[key]
    const opt = el('button', 'mode-opt' + (state.player.mode === key ? ' sel' : ''),
      `<div class="t">${m.title}</div><div class="s">${m.sub}</div>`)
    opt.onclick = async () => {
      hideOverlay()
      const res = await call('setMode', { agentNo: getAgentNo(), mode: key })
      if (res.success) { setState(res); toast(`You're on ${key} now`) }
      else toast(res.error || "Couldn't change mode")
    }
    grid.appendChild(opt)
  }
  sheet.appendChild(grid)
  const close = el('button', 'btn btn-ghost', 'Close')
  close.onclick = hideOverlay
  sheet.appendChild(close)
  showOverlay(sheet)
}

/** Queued to Join bell notes, newest first, as { title, body }. */
function queueNotes(state) {
  const list = Array.isArray(state?.questQueueNotes) ? state.questQueueNotes : []
  return list.slice().reverse().map(noteCopy).filter(Boolean)
}
