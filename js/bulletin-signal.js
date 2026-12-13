// City Bulletin bell: what's new on the agent's own posts, from the player
// row the game poll already reads (state.player.bulletinSignal: one entry per
// open post with activity, { i post id, k kind, e event count, at, d
// district, n requests or replies }). Seen marks live on this device, per
// agent and per post: the last event count seen. Seeing writes nothing to
// the server, and an undo or re-ask can't count again (e only grows).
import { getAgentNo } from './session.js'

const key = () => `rc_blt_seen:${getAgentNo() || ''}`
function readSeen() {
  try { return JSON.parse(localStorage.getItem(key()) || '{}') || {} } catch { return {} }
}

export function bulletinSignal(state) {
  const s = state?.player?.bulletinSignal
  return (Array.isArray(s) ? s : []).filter((x) => x && typeof x.i === 'string' && Number(x.e) > 0)
}

/** { total, posts: [{ id, kind, unseen, n, at, districtId }] }, unseen only. */
export function bulletinUnseen(state) {
  const seen = readSeen()
  const posts = []
  for (const x of bulletinSignal(state)) {
    const unseen = Math.max(0, Number(x.e) - (Number(seen[x.i]) || 0))
    if (unseen) posts.push({ id: x.i, kind: x.k, unseen, n: Number(x.n) || 0, at: x.at || null, districtId: x.d || null })
  }
  return { total: posts.reduce((a, p) => a + p.unseen, 0), posts }
}

/** Mark a post seen up to event count e (from the signal, or a thread read). */
export function markBulletinSeen(postId, e) {
  if (!postId) return
  const seen = readSeen()
  const live = Number(e) || 0
  if ((Number(seen[postId]) || 0) >= live) return
  seen[postId] = live
  // Keep the store small: only the 20 most recently marked posts.
  const keys = Object.keys(seen)
  if (keys.length > 20) for (const k of keys.slice(0, keys.length - 20)) delete seen[k]
  try { localStorage.setItem(key(), JSON.stringify(seen)) } catch { /* private mode */ }
}

/** Everything in the signal seen (the bell's Later). */
export function markAllBulletinSeen(state) {
  for (const x of bulletinSignal(state)) markBulletinSeen(x.i, x.e)
}

// Map dot: other agents' new posts. The server sends the creation time of
// the newest post this agent may see (state.player.bulletinNewAt); the device keeps
// when it last opened the board. Nothing is written to the server.
const boardKey = () => `rc_blt_board_seen:${getAgentNo() || ''}`
const ms = (v) => { const t = Date.parse(v || ''); return Number.isFinite(t) ? t : 0 }

/** A post newer than the last board visit (the pulsing red map dot). */
export function bulletinFreshNew(state) {
  const at = ms(state?.player?.bulletinNewAt)
  if (!at) return false
  let seen = 0
  try { seen = ms(localStorage.getItem(boardKey())) } catch { /* private mode */ }
  return at > seen
}

/** Opening the board clears the dot up to the newest post it knows of. */
export function markBoardSeen(...times) {
  const best = Math.max(0, ...times.map(ms))
  if (!best) return
  try {
    if (best > ms(localStorage.getItem(boardKey()))) localStorage.setItem(boardKey(), new Date(best).toISOString())
  } catch { /* private mode */ }
}
