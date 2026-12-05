// Candy Star -> District Goals: what a ReConnect quest asks, for playlist
// makers. Plain JS so the Deno function and node tests share it.
import { publicSharedTracks } from './reconnect-shared-tracks.js'

/** Short, player-safe description of a ReConnect goal for playlist makers.
 *  Puzzle prompts/answers deliberately stay out of this payload; only shared
 *  streaming requirements can affect how somebody builds a playlist. */
export function reconnectGuide(goal) {
  const cfg = goal.config || {}
  const shared = cfg.sharedTrack || null
  return {
    id: goal.id,
    label: goal.label,
    variant: goal.variant,
    requiredAgents: Number(cfg.requiredAgents) || null,
    sharedTrack: shared ? {
      label: String(shared.label || goal.label),
      target: Number(shared.target) || null,
    } : null,
    // Several pooled tracks: how many, and their names unless the quest
    // hides them — a playlist maker must not be the one who spoils it.
    sharedTracks: publicSharedTracks(cfg),
    // The other quest shapes, so the guide states the real requirement
    // instead of the generic "own district goal" line. Cipher prompts and
    // answers stay out: only how many there are.
    checklist: Array.isArray(cfg.checklist?.tracks) && cfg.checklist.tracks.length
      ? { tracks: cfg.checklist.tracks.map((t) => ({ label: String(t?.label || '') })) }
      : null,
    eraCards: Number(cfg.eraCards?.perMember) > 0 ? { perMember: Math.floor(Number(cfg.eraCards.perMember)) } : null,
    warOfCards: cfg.warOfCards ? { gamesEach: Math.max(1, Math.floor(Number(cfg.warOfCards.gamesEach) || 1)) } : null,
    ciphers: Array.isArray(cfg.ciphers) && cfg.ciphers.length ? cfg.ciphers.length : null,
  }
}
