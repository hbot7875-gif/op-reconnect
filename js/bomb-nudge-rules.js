// Pure rules for bomb-nudge-popup.js (testable in Node).
//
// Charging the ARMY Bomb (or, while a voting event runs, a verified vote)
// resets the 14-day clock the nightly cleanup deletes agent files by
// (feedHealth, agent-charge.ts); streaming doesn't. So an agent on that clock
// gets a popup on day 6 (once per dark spell) and on day 13 (once per KST
// day, the last day).

const SEEN_KEY = 'rc_seen_bomb_nudge:'

const kstDay = (now) => new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10)

/** 6, 13 or null: which warning `feedHealth` is at. */
export function bombNudgeStage(feedHealth) {
  const d = Number(feedHealth?.daysSinceFeed)
  const left = Number(feedHealth?.daysLeft)
  if (!Number.isFinite(d) || !Number.isFinite(left) || left <= 0) return null
  if (d >= 13) return 13
  if (d >= 6) return 6
  return null
}

const seenKey = (agentNo, feedHealth, stage, now) =>
  `${SEEN_KEY}${agentNo}:${feedHealth.lastFedAt || ''}:${stage}${stage === 13 ? `:${kstDay(now)}` : ''}`

/** The stage due now and not yet shown on this device. Storage failing reads
 *  as "seen", so a broken store never repeats the popup on every poll. */
export function bombNudgeDue(feedHealth, { agentNo, storage, now = new Date() } = {}) {
  const stage = bombNudgeStage(feedHealth)
  if (!agentNo || !stage) return null
  try { return storage.getItem(seenKey(agentNo, feedHealth, stage, now)) !== '1' ? stage : null } catch (_) { return null }
}

export function markBombNudgeSeen(storage, agentNo, feedHealth, stage, now = new Date()) {
  try { storage.setItem(seenKey(agentNo, feedHealth, stage, now), '1') } catch (_) {}
}

/** The words, by whether they have Charge Cells to charge with (the
 *  balance already in state.agentCharge.chargeCells). Days left are the
 *  server's own (feedHealth.daysLeft, the deletion clock). */
export function bombNudgeCopy(stage, feedHealth, chargeCells = 0) {
  const left = Math.max(1, Math.ceil(Number(feedHealth?.daysLeft) || 1))
  const hasCells = Number(chargeCells) > 0
  return {
    tone: stage === 13 ? 'err' : 'warn',
    eyebrow: `ARMY Bomb · ${left} day${left === 1 ? '' : 's'} left`,
    title: 'Your ARMY Bomb needs charging',
    body: hasCells
      ? 'Use your Charge Cells to keep your Agent File safe.'
      : 'Complete Album goals to earn Charge Cells, or ask an HT Guide for help.',
    action: hasCells ? 'Charge my Bomb' : 'Got it',
    opensCharge: hasCells,
  }
}
