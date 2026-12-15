// getGameState guard: one load per agent at a time, across every Edge
// Function instance, and a 30-second reuse of the last good load.
//
// Why: under load a game-state load (many reads in a row) can outlast the
// app's patience. The app gives up and asks again, but the server keeps
// running the first load, so every slow load spawned more loads and the API
// layer stayed saturated (Dec 3, Round 2). This makes a repeat ask cheap:
//
//   • A good load is kept for CACHE_MS. A normal load inside that window
//     gets the kept copy instead of a rebuild.
//   • Only one load per agent runs at once. The lock is a row in the shared
//     cache table, so it holds across instances. Within one instance, asks
//     for the same agent share a single trip (no table traffic at all).
//   • A running load renews its lock every HEARTBEAT_MS, so a slow load
//     (up to the platform's wall-clock limit) never loses it. A load whose
//     worker died stops renewing, and its lock counts as gone LOCK_MS after
//     the last renewal. Renewal stops after MAX_RUN_MS whatever happens.
//     Release removes only the caller's own lock (by token).
//   • A second ask waits, checking the table with ONE small read every
//     POLL_MS, for at most WAIT_MS; then it answers
//     { success: false, error: 'busy', retryable: true } and the app retries
//     (old apps: 3 s later; new apps: with back-off).
//   • Manual Sync (`manual`) never takes the kept copy, but it does respect
//     the lock: it waits for a running load, then runs its own.
//   • Any player action other than a read clears the agent's kept copy
//     (`invalidate`), so the next load shows the change.
//   • Keys are per agent and the guard only runs after the session check
//     for that agent, so one agent can never be served another's state.
//   • If the cache table can't be reached, the guard stops using it for
//     STORE_BACKOFF_MS and falls back to per-instance protection: one load
//     per agent and at most FALLBACK_MAX loads at once per instance; more
//     than that answer busy. So a table outage can't restart the storm.
//   • Old copies and locks are swept (rows older than SWEEP_AGE_MS) at most
//     once per SWEEP_EVERY_MS per instance, so snapshots never pile up.

export const CACHE_MS = 30_000
export const LOCK_MS = 90_000
export const HEARTBEAT_MS = 20_000
export const MAX_RUN_MS = 420_000
export const WAIT_MS = 15_000
export const POLL_MS = 3_000
export const STORE_BACKOFF_MS = 30_000
export const FALLBACK_MAX = 4
export const SWEEP_EVERY_MS = 300_000
export const SWEEP_AGE_MS = 600_000

export const cacheKey = (agentNo) => `gs:${agentNo}`
export const lockKey = (agentNo) => `gs_lock:${agentNo}`
export const BUSY = Object.freeze({ success: false, error: 'busy', retryable: true })

// Actions that only read, or that touch things the game state doesn't carry
// (analytics, event chats): they never clear the kept copy. Everything else
// an agent does clears it.
const READ_ONLY = /^(get|ping|lookup|check|list|search|preview|validate)/i
const NOT_STATE = new Set([
  'trackEngagement', 'albumState', 'amIPlaylistMaker', 'guideHelpChat', 'guideHelpSend',
  'sendLibChat', 'reactLibChat', 'reportLibChat', 'sendLibTeamChat', 'reactLibTeamChat', 'reportLibTeamChat',
  'libPickWord', 'libFriendSearch', 'libFriendMark',
  'sendBattleChat', 'reactBattleChat', 'reportBattleChat',
])
export const changesState = (action) => !!action && action !== 'getGameState' && !READ_ONLY.test(action) && !NOT_STATE.has(action)

/** Per-instance state: share one across every guard in an instance. */
export const createLocal = () => ({ inflight: new Map(), fallbackRunning: 0, storeDownUntil: 0, lastSweep: 0 })

/**
 * store: {
 *   peek(cacheKey, lockKey) → { copy: {value, at}|null, lock: {value, at}|null }   (one read)
 *   write(key, value)
 *   tryLock(key, token, nowMs, staleBeforeMs) → boolean   (atomic)
 *   renew(key, token, nowMs) → boolean                     (false = lock lost)
 *   unlock(key, token)
 *   sweep(beforeMs)                                        (drop old gs rows)
 * }
 */
export function createGameStateGuard(store, opts = {}) {
  const now = opts.now || (() => Date.now())
  const sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)))
  const token = opts.token || (() => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`)
  const cacheMs = opts.cacheMs ?? CACHE_MS
  const lockMs = opts.lockMs ?? LOCK_MS
  const heartbeatMs = opts.heartbeatMs ?? HEARTBEAT_MS
  const maxRunMs = opts.maxRunMs ?? MAX_RUN_MS
  const waitMs = opts.waitMs ?? WAIT_MS
  const pollMs = opts.pollMs ?? POLL_MS
  const storeBackoffMs = opts.storeBackoffMs ?? STORE_BACKOFF_MS
  const fallbackMax = opts.fallbackMax ?? FALLBACK_MAX
  const sweepEveryMs = opts.sweepEveryMs ?? SWEEP_EVERY_MS
  const sweepAgeMs = opts.sweepAgeMs ?? SWEEP_AGE_MS
  const local = opts.local || createLocal()

  const fresh = (row, since) => row && row.value?.success === true && row.at >= since
  const held = (row) => row && row.value?.token && row.at >= now() - lockMs

  function storeFailed() { local.storeDownUntil = now() + storeBackoffMs }

  function maybeSweep() {
    if (now() - local.lastSweep < sweepEveryMs) return
    local.lastSweep = now()
    Promise.resolve().then(() => store.sweep(now() - sweepAgeMs)).catch(() => { /* next sweep */ })
  }

  // Table unreachable: one load per agent (single-flight already covers it)
  // and a cap on loads at once in this instance.
  async function fallback(compute) {
    if (local.fallbackRunning >= fallbackMax) return BUSY
    local.fallbackRunning++
    try { return await compute() } finally { local.fallbackRunning-- }
  }

  async function run(id, compute, tok) {
    const begun = now()
    let done = false
    let lost = false
    // Keep the lock alive while this load runs.
    const beat = (async () => {
      while (!done && now() - begun < maxRunMs) {
        await sleep(heartbeatMs)
        if (done) break
        try { if (!(await store.renew(lockKey(id), tok, now()))) { lost = true; break } } catch { /* try next beat */ }
      }
    })()
    try {
      const res = await compute()
      if (res?.success === true && res.joined !== false && !lost) {
        try {
          // A player action that landed while this load ran left a marker
          // newer than the load's start: this copy may predate it, so it
          // isn't kept (the next load rebuilds).
          const { copy } = await store.peek(cacheKey(id), lockKey(id))
          if (!(Number(copy?.value?.inv) >= begun)) await store.write(cacheKey(id), res)
        } catch { /* next load rebuilds */ }
      }
      return res
    } finally {
      done = true
      beat.catch(() => {})
      try { await store.unlock(lockKey(id), tok) } catch { /* expires after LOCK_MS */ }
    }
  }

  async function viaStore(id, manual, compute) {
    if (now() < local.storeDownUntil) return fallback(compute)
    const started = now()
    try {
      maybeSweep()
      let { copy, lock } = await store.peek(cacheKey(id), lockKey(id))
      if (!manual && fresh(copy, started - cacheMs)) return copy.value
      const until = started + waitMs
      for (;;) {
        if (!held(lock)) {
          const tok = token()
          if (await store.tryLock(lockKey(id), tok, now(), now() - lockMs)) {
            // The other load may have just finished: a normal ask takes its copy.
            if (!manual && fresh(copy, started - cacheMs)) {
              try { await store.unlock(lockKey(id), tok) } catch { /* expires */ }
              return copy.value
            }
            return run(id, compute, tok)
          }
        }
        if (now() + pollMs > until) return BUSY
        await sleep(pollMs)
        ;({ copy, lock } = await store.peek(cacheKey(id), lockKey(id)))
        if (!manual && fresh(copy, started - cacheMs)) return copy.value
      }
    } catch (e) {
      if (e && e.guardStore) { storeFailed(); return fallback(compute) }
      throw e
    }
  }

  async function load(agentNo, { manual = false } = {}, compute) {
    const id = String(agentNo || '').trim().toUpperCase()
    if (!id) return compute()
    // Same agent, same instance: share the trip already under way. A Sync
    // lets it finish and then makes its own.
    const ongoing = local.inflight.get(id)
    if (ongoing) {
      if (!manual) return ongoing
      try { await ongoing } catch { /* its own caller sees it */ }
    }
    const p = viaStore(id, manual, compute)
    local.inflight.set(id, p)
    try { return await p } finally { if (local.inflight.get(id) === p) local.inflight.delete(id) }
  }

  /** A player action changed this agent's state: drop the kept copy. */
  async function invalidate(agentNo) {
    const id = String(agentNo || '').trim().toUpperCase()
    if (!id || now() < local.storeDownUntil) return
    // A marker, not a delete: it is never served (no success flag) and it
    // stops a load that began before this action from keeping its copy.
    try { await store.write(cacheKey(id), { inv: now() }) } catch { storeFailed() }
  }

  return { load, invalidate }
}
