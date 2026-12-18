// Backup Pass — spend a Pack item to open one of your own active track/album
// goals to a helper. Backend (lib/backup-pass.ts) already does everything
// atomically; this is the missing UI to actually reach it — the feature had
// no frontend at all before this, so the item sat in the Pack unusable.

import { socialLineHtml } from './social-line.js'
import { el, esc, toast, showOverlay, hideOverlay, getState, setState } from './state.js'
import { call } from './api.js'
import { getAgentNo } from './session.js'
import { openFriendPicker, inviteErr } from './friends.js'
import { rcIcon } from './reconnect-icons.js'
import { BACKUP_REFUND_LINE, BACKUP_UNITS_LINE } from '../supabase/functions/op-reconnect/lib/backup-goal-progress.js'

/** The small "How does this work?" link: opens the Backup Pass visual guide
 *  (the shared viewer, static pictures, no server call); Back reopens the
 *  sheet it came from. */
function howLink(back) {
  const b = el('button', 'backup-how', `${rcIcon('book')}<span>How does this work?</span>`)
  b.type = 'button'
  b.onclick = () => import('./visual-guides.js').then((m) => m.openGuideViewer('backup', { back }))
  return b
}

/* Friends Phase 3: "Ask a friend". The request stays the normal public one
   (anyone can still join, first come); this only sends up to 3 friends a
   personal note with the goal, what's left and the deadline. */
export function openAskFriends(preloaded = null) {
  openFriendPicker({
    eyebrow: 'Backup Pass', title: 'Ask a friend',
    note: 'Your Backup Pass stays open to every agent. Friends you ask also get a personal note with your goal, what’s left and the deadline. The first agent to join helps.',
    actionLabel: 'Ask', sentLabel: 'Asked',
    stateLabel: { goal: 'Asked this week', busy: 'Helping someone' },
    limitNote: (left) => (left > 0 ? `You can ask ${left} more friend${left === 1 ? '' : 's'} for this Backup Pass.` : 'You’ve asked 3 friends for this Backup Pass.'),
    load: () => (preloaded ? Promise.resolve(preloaded) : call('backupAskFriends', { agentNo: getAgentNo() })),
    send: (cardKey) => call('backupAskFriend', { agentNo: getAgentNo(), cardKey }),
    errText: inviteErr,
  })
}

function eligibleGoals(state) {
  const d = state?.activeDistrict
  if (!d) return []
  const tracks = (d.trackGoals || []).filter((g) => !g.done)
    .map((g) => ({ kind: 'track', ref: g.id, label: g.label, progress: g.progress, target: g.target }))
  const albums = (d.albums || []).filter((a) => !a.done)
    .map((a) => ({ kind: 'album', ref: a.id, label: a.label, progress: a.passesDone, target: a.target }))
  return [...tracks, ...albums]
}

async function confirmOpen(item, district, goal) {
  const res = await call('openBackupRequest', {
    agentNo: getAgentNo(), districtId: district.id, goalKind: goal.kind, goalRef: goal.ref,
  })
  if (!res?.success) {
    const messages = {
      already_has_active_backup: 'You already have an open Backup Pass.',
      goal_already_done: "You've already finished that goal — nothing to open.",
      no_backup_pass: "That Backup Pass isn't available anymore.",
    }
    toast(messages[res?.error] || "Couldn't open that right now.")
    return
  }
  const state = getState()
  const list = state.items || []
  const hit = list.find((x) => x.id === item.id)
  if (hit) hit.usedAt = new Date().toISOString()
  setState({ ...state, items: [...list] })
  toast(`Backup Pass open on ${goal.label} — any agent can now help.`)
  // Straight on to asking friends (optional: Done just closes it).
  openAskFriends()
}

function goalPicker(item, district) {
  const sheet = el('div', 'sheet backup-sheet')
  sheet.append(el('div', 'eyebrow', 'BACKUP PASS'), el('h3', '', 'Open a goal to a helper'))

  const goals = eligibleGoals(getState())
  if (!goals.length) {
    sheet.appendChild(el('p', 'muted', `Every goal in ${esc(district.name || 'your district')} is already done — nothing left to open.`))
  } else {
    sheet.appendChild(el('p', 'muted',
      `Pick one unfinished goal in ${esc(district.name || 'your district')}. A helper's streams count toward it, and the target goes up about 20% while they help. You can still finish it on your own at the normal target.`))
    sheet.appendChild(el('p', 'muted', BACKUP_UNITS_LINE))
    const list = el('div', 'backup-goal-list')
    for (const g of goals) {
      const row = el('button', 'backup-goal-row')
      row.type = 'button'
      row.innerHTML = `
        <span class="bg-label">${g.kind === 'album' ? '💿' : '🎵'} ${esc(g.label)}</span>
        <span class="bg-progress muted">${g.progress}/${g.target}</span>
      `
      row.onclick = () => showOverlay(confirmGoalSheet(item, district, g))
      list.appendChild(row)
    }
    sheet.appendChild(list)
  }
  sheet.appendChild(howLink(() => showOverlay(goalPicker(item, district))))

  const close = el('button', 'btn btn-ghost', 'Close')
  close.onclick = hideOverlay
  sheet.appendChild(close)
  return sheet
}

// Picking a goal only selects it: the pass is spent on Open, here.
function confirmGoalSheet(item, district, goal) {
  const sheet = el('div', 'sheet backup-sheet')
  sheet.append(el('div', 'eyebrow', 'BACKUP PASS'), el('h3', '', 'Open this goal to a helper?'),
    el('p', 'muted', `${goal.kind === 'album' ? '💿' : '🎵'} ${esc(goal.label)} · ${goal.progress}/${goal.target}`),
    el('p', 'muted', `This uses 1 Backup Pass. ${BACKUP_REFUND_LINE}`))
  const open = el('button', 'btn btn-primary', 'Open Backup Pass')
  open.type = 'button'
  open.onclick = async () => {
    open.disabled = true
    open.textContent = 'Opening…'
    await confirmOpen(item, district, goal)
    if (open.isConnected) hideOverlay() // not opened (the toast says why)
  }
  const back = el('button', 'btn btn-ghost', 'Back')
  back.type = 'button'
  back.onclick = () => showOverlay(goalPicker(item, district))
  sheet.append(open, back)
  return sheet
}

function statusSheet(status) {
  const sheet = el('div', 'sheet backup-sheet')
  sheet.append(el('div', 'eyebrow', 'BACKUP PASS'), el('h3', '', 'Already active'))
  const req = status.asOwner
  sheet.appendChild(el('p', 'muted',
    req.status === 'joined'
      ? `A helper joined your ${esc(req.goalKind)} goal — their streams are counting toward it now.`
      : 'Open, waiting for a helper to join.'))
  sheet.appendChild(el('p', 'muted', BACKUP_REFUND_LINE))
  sheet.appendChild(el('p', 'muted', `Expires ${new Date(req.expiresAt).toLocaleDateString()}.`))
  if (req.status === 'open' && !req.hasHelper) {
    const ask = el('button', 'btn btn-primary', 'Ask a friend')
    ask.onclick = openAskFriends
    sheet.appendChild(ask)
  }
  sheet.appendChild(howLink(() => showOverlay(statusSheet(status))))
  const close = el('button', 'btn btn-ghost', 'Close')
  close.onclick = hideOverlay
  sheet.appendChild(close)
  return sheet
}

/** Opened from items.js's itemSheet when the tapped item is an unused
 *  Backup Pass. Checks live status first — an agent can only ever have one
 *  open/joined request at a time (see rc_backup_open), so if one's already
 *  running this shows its status instead of a picker that would just fail. */
export async function openBackupPassFlow(item) {
  const state = getState()
  const district = state?.activeDistrict
  if (!district) {
    showOverlay((() => {
      const sheet = el('div', 'sheet backup-sheet')
      sheet.append(el('div', 'eyebrow', 'BACKUP PASS'),
        el('p', 'muted', 'You need an active district to open a Backup Pass on. Start restoring one first.'))
      const close = el('button', 'btn btn-ghost', 'Close')
      close.onclick = hideOverlay
      sheet.appendChild(close)
      return sheet
    })())
    return
  }

  const status = await call('getBackupStatus', { agentNo: getAgentNo() })
  if (status?.success && status.asOwner) {
    showOverlay(statusSheet(status))
    return
  }
  showOverlay(goalPicker(item, district))
}

/* ── The helper side ──────────────────────────────────────────────────────
   The audit found the reason no Backup Pass had EVER been joined in five
   weeks of production: listOpenBackupRequests and joinBackupRequest were
   routed and working on the server, but nothing in the client ever called
   them. Owners could open a request; nobody could ever answer it, so all 41
   requests expired unhelped. This is that missing half.

   Helping costs nothing and needs no pass of your own — only the owner
   spends one (see rc_backup_open) — so this is reachable whether or not the
   agent is holding a Backup Pass. */

const JOIN_ERRORS = {
  not_found: 'That request is no longer available.',
  not_open: 'Someone else got there first.',
  expired: 'That request just expired.',
  cannot_help_self: "That's your own request.",
  already_helping_elsewhere: "You're already helping another agent — finish that one first.",
  already_paired_this_goal: "You've already helped this agent with that goal.",
}

function helpRow(req, onJoined) {
  const row = el('div', 'backup-help-row')
  const label = req.goalKind === 'album' ? '💿 an album goal' : '🎵 a track goal'
  row.innerHTML = `
    <span class="bh-copy">
      <span class="bh-name">${esc(req.ownerCodename)}</span>
      ${socialLineHtml(req.ownerSocial, { codename: req.ownerCodename })}
      <span class="bh-goal">${label} · ${req.originalTarget} → ${req.boostedTarget} while you help</span>
    </span>
  `
  const join = el('button', 'btn btn-primary bh-join', 'Help')
  join.type = 'button'
  join.onclick = async () => {
    join.disabled = true
    join.textContent = 'Joining…'
    const res = await call('joinBackupRequest', { agentNo: getAgentNo(), requestId: req.id })
    if (!res?.success) {
      join.disabled = false
      join.textContent = 'Help'
      toast(JOIN_ERRORS[res?.error] || "Couldn't join that one.")
      return
    }
    hideOverlay()
    toast(`You're backing up ${req.ownerCodename} — your streams on that goal now count for them.`)
    onJoined?.()
  }
  row.appendChild(join)
  return row
}

function helpSheet(requests, onJoined) {
  const sheet = el('div', 'sheet backup-sheet')
  sheet.append(el('div', 'eyebrow', 'BACKUP PASS'), el('h3', '', 'Agents needing backup'))
  if (!requests.length) {
    sheet.appendChild(el('p', 'muted', 'Nobody has an open Backup Pass right now. Check back later — they only last a few days.'))
  } else {
    sheet.appendChild(el('p', 'muted',
      "Your own streams on their goal count toward it while you help. It costs you nothing, and you keep every stream for your own goals too."))
    sheet.appendChild(el('p', 'muted', BACKUP_UNITS_LINE))
    const list = el('div', 'backup-help-list')
    for (const r of requests) list.appendChild(helpRow(r, onJoined))
    sheet.appendChild(list)
  }
  sheet.appendChild(howLink(() => showOverlay(helpSheet(requests, onJoined))))
  const close = el('button', 'btn btn-ghost', 'Close')
  close.onclick = hideOverlay
  sheet.appendChild(close)
  return sheet
}

/* Whether the owner has been told that a helper joined THEIR Backup Pass.
   Keyed by request id, so each new pairing announces itself exactly once and
   the bell doesn't nag for the whole time the helper is active. */
const MINE_SEEN_KEY = 'rc_backup_mine_seen'

export function hasUnseenBackupHelper(backupMine) {
  if (!backupMine?.requestId) return false
  try { return localStorage.getItem(MINE_SEEN_KEY) !== backupMine.requestId } catch { return true }
}

export function markBackupHelperSeen(backupMine) {
  try { if (backupMine?.requestId) localStorage.setItem(MINE_SEEN_KEY, backupMine.requestId) } catch { /* private mode */ }
}

/* Which open requests this agent has already looked at. The Pack tab's dot
   means "someone opened one since you last checked", not merely "requests
   exist" — otherwise it would be permanently lit and stop meaning anything. */
const SEEN_KEY = 'rc_backup_help_seen'

export function backupHelpSeenAt() {
  try { return localStorage.getItem(SEEN_KEY) || null } catch { return null }
}

export function markBackupHelpSeen(latestAt) {
  try { if (latestAt) localStorage.setItem(SEEN_KEY, latestAt) } catch { /* private mode */ }
}

/** True when there is at least one open request newer than the last one this
 *  agent looked at. */
export function hasNewBackupRequests(backupHelp) {
  if (!backupHelp?.open || !backupHelp.latestAt) return false
  const seen = backupHelpSeenAt()
  return !seen || new Date(backupHelp.latestAt).getTime() > new Date(seen).getTime()
}

/** The Pack's "Help an agent" slot. Helping needs no pass, so this is always
 *  available — it just may have nobody to show. */
export async function openBackupHelpFlow(onJoined) {
  const res = await call('listOpenBackupRequests', { agentNo: getAgentNo() })
  if (!res?.success) { toast("Couldn't load who needs backup."); return }
  // Looking at the list is what clears the dot.
  const newest = (res.requests || []).map((r) => r.expiresAt).sort().slice(-1)[0]
  const state = getState()
  markBackupHelpSeen(state?.player?.backupHelp?.latestAt || newest || new Date().toISOString())
  showOverlay(helpSheet(res.requests || [], onJoined))
}

/** How many agents are currently waiting for a helper — for the Pack slot's
 *  subtitle, so the count is visible without opening anything. */
export async function countOpenBackupRequests() {
  const res = await call('listOpenBackupRequests', { agentNo: getAgentNo() })
  return res?.success ? (res.requests || []).length : null
}
