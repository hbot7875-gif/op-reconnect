// getGameState guard under simultaneous requests (times scaled down: the
// guard's own constants are 30 s reuse, 90 s lock, 15 s wait, 2.5 s poll).
import test from 'node:test'
import assert from 'node:assert/strict'
import { createGameStateGuard, changesState, cacheKey } from './game-state-guard.js'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/** Shared table, as every instance sees it: atomic single-row lock ops.
 *  `calls` counts every request a guard makes to it. */
function table({ failAll = false } = {}) {
  const rows = new Map()
  const t = { rows, calls: 0, failAll }
  const hit = async () => { t.calls++; if (t.failAll) throw Object.assign(new Error('db down'), { guardStore: true }); await wait(1) }
  const get = (k) => { const r = rows.get(k); return r ? { value: structuredClone(r.value), at: r.at } : null }
  Object.assign(t, {
    async peek(ck, lk) { await hit(); return { copy: get(ck), lock: get(lk) } },
    async write(k, v) { await hit(); rows.set(k, { value: structuredClone(v), at: Date.now() }) },
    async tryLock(k, token, nowMs, staleBefore) {
      await hit()
      const r = rows.get(k)
      if (!r || r.at < staleBefore) { rows.set(k, { value: { token }, at: nowMs }); return true }
      return false
    },
    async renew(k, token, nowMs) { await hit(); const r = rows.get(k); if (r?.value?.token !== token) return false; r.at = nowMs; return true },
    async unlock(k, token) { await hit(); const r = rows.get(k); if (r?.value?.token === token) rows.delete(k) },
    async sweep(before) { await hit(); for (const [k, r] of rows) if ((k.startsWith('gs:') || k.startsWith('gs_lock:')) && r.at < before) rows.delete(k) },
  })
  return t
}

const fast = { cacheMs: 400, lockMs: 600, heartbeatMs: 150, maxRunMs: 5000, waitMs: 1500, pollMs: 25, storeBackoffMs: 300 }
// Each "instance" is its own guard over the one shared table.
const instances = (store, n, o = fast) => Array.from({ length: n }, () => createGameStateGuard(store, o))

function loader(agent, ms = 120) {
  let runs = 0
  const fn = async () => { runs++; await wait(ms); return { success: true, joined: true, agent, n: runs } }
  return { fn, runs: () => runs }
}

test('20 simultaneous loads for one agent across 5 instances: one build, everyone gets it', async () => {
  const store = table(); const gs = instances(store, 5); const L = loader('A1')
  const res = await Promise.all(Array.from({ length: 20 }, (_, i) => gs[i % 5].load('A1', {}, L.fn)))
  assert.equal(L.runs(), 1)
  for (const r of res) assert.deepEqual(r, { success: true, joined: true, agent: 'A1', n: 1 })
  assert.equal(store.rows.has('gs_lock:A1'), false, 'lock released')
})

test('different agents never share a load or a copy', async () => {
  const store = table(); const [g1, g2] = instances(store, 2); const A = loader('A1'); const B = loader('B2')
  const [a, b, a2, b2] = await Promise.all([g1.load('A1', {}, A.fn), g2.load('B2', {}, B.fn), g2.load('a1', {}, A.fn), g1.load('b2', {}, B.fn)])
  assert.equal(a.agent, 'A1'); assert.equal(a2.agent, 'A1'); assert.equal(b.agent, 'B2'); assert.equal(b2.agent, 'B2')
  assert.equal(A.runs(), 1); assert.equal(B.runs(), 1)
})

test('a good load is reused inside the window and rebuilt after it', async () => {
  const store = table(); const [g] = instances(store, 1); const L = loader('A1', 10)
  await g.load('A1', {}, L.fn); await g.load('A1', {}, L.fn)
  assert.equal(L.runs(), 1)
  await wait(fast.cacheMs + 50)
  const r = await g.load('A1', {}, L.fn)
  assert.equal(L.runs(), 2); assert.equal(r.n, 2)
})

test('manual Sync skips the copy but never runs beside a load in progress', async () => {
  const store = table(); const [g1, g2] = instances(store, 2)
  let running = 0, maxRunning = 0, runs = 0
  const fn = async () => { runs++; running++; maxRunning = Math.max(maxRunning, running); await wait(150); running--; return { success: true, joined: true, n: runs } }
  await g1.load('A1', {}, fn) // copy now kept
  const manual = await g2.load('A1', { manual: true }, fn)
  assert.equal(manual.n, 2, 'manual rebuilt instead of taking the copy')
  // A background load and a Sync tap at the same moment: one at a time.
  await wait(fast.cacheMs + 50)
  const before = runs
  const [, synced] = await Promise.all([g1.load('A1', {}, fn), g2.load('A1', { manual: true }, fn)])
  assert.equal(maxRunning, 1, 'never two loads at once')
  assert.ok(synced.n > before, 'the Sync got a build of its own, never an older copy')
  assert.ok(runs - before <= 2)
})

test('a failed or thrown load leaves no lock and no copy', async () => {
  const store = table(); const [g] = instances(store, 1)
  let n = 0
  const bad = async () => { n++; return { success: false, error: 'x' } }
  const boom = async () => { n++; throw new Error('kaboom') }
  assert.deepEqual(await g.load('A1', {}, bad), { success: false, error: 'x' })
  await assert.rejects(g.load('A1', {}, boom), /kaboom/)
  assert.equal(store.rows.size, 0)
  const ok = loader('A1', 5)
  assert.equal((await g.load('A1', {}, ok.fn)).success, true)
})

test('a lock left by a load that died is taken over after the lock time', async () => {
  const store = table(); const [g] = instances(store, 1)
  store.rows.set('gs_lock:A1', { value: { token: 'dead' }, at: Date.now() })
  const L = loader('A1', 5)
  const t = Date.now()
  const r = await g.load('A1', {}, L.fn)
  assert.equal(r.success, true); assert.equal(L.runs(), 1)
  assert.ok(Date.now() - t >= fast.lockMs - 50, 'waited for the dead lock to expire')
})

test('a waiter that waits too long answers busy (the app backs off); no build of its own', async () => {
  const store = table(); const o = { ...fast, waitMs: 200, lockMs: 5000 }; const [g1, g2] = instances(store, 2, o)
  const slow = loader('A1', 800); const other = loader('A1', 5)
  const p = g1.load('A1', {}, slow.fn)
  await wait(20)
  assert.deepEqual(await g2.load('A1', {}, other.fn), { success: false, error: 'busy', retryable: true })
  assert.equal(other.runs(), 0)
  await p
})

test('an action during a load stops that load from being kept', async () => {
  const store = table(); const [g] = instances(store, 1); const L = loader('A1', 100)
  const p = g.load('A1', {}, L.fn)
  await wait(30)
  await g.invalidate('A1') // e.g. startDistrict landed mid-load
  await p
  assert.equal(store.rows.get(cacheKey('A1'))?.value?.success, undefined, 'not kept')
  await g.load('A1', {}, L.fn)
  assert.equal(L.runs(), 2, 'next load rebuilt')
})

test('invalidate drops a kept copy', async () => {
  const store = table(); const [g] = instances(store, 1); const L = loader('A1', 5)
  await g.load('A1', {}, L.fn); await g.invalidate('A1'); await g.load('A1', {}, L.fn)
  assert.equal(L.runs(), 2)
})

test('cache table down: loads still run, never more than the cap at once, one per agent', async () => {
  const store = table({ failAll: true }); const [g] = instances(store, 1, { ...fast, fallbackMax: 3 })
  let running = 0, maxRunning = 0, runs = 0
  const fn = (agent) => async () => { runs++; running++; maxRunning = Math.max(maxRunning, running); await wait(100); running--; return { success: true, joined: true, agent } }
  // 10 agents x 3 asks each, all at once.
  const res = await Promise.all(Array.from({ length: 30 }, (_, i) => g.load('A' + (i % 10), {}, fn('A' + (i % 10)))))
  assert.ok(maxRunning <= 3, `at most 3 at once (saw ${maxRunning})`)
  assert.ok(runs <= 3, `no agent built twice, cap respected (${runs} builds)`)
  for (const r of res) assert.ok(r.success === true || r.error === 'busy')
  await g.invalidate('A1') // never throws
  // While the table is marked down, the guard doesn't keep hitting it.
  const before = store.calls
  await g.load('B1', {}, fn('B1'))
  assert.equal(store.calls, before, 'no table calls during the back-off')
  // Table back: after the back-off the guard uses it again.
  store.failAll = false
  await wait(fast.storeBackoffMs + 50)
  await g.load('B2', {}, fn('B2'))
  assert.ok(store.calls > before, 'table used again')
  assert.ok(store.rows.has('gs:B2'))
})

test('not-joined replies are never kept', async () => {
  const store = table(); const [g] = instances(store, 1)
  let n = 0; const fn = async () => { n++; return { success: true, joined: false } }
  await g.load('A1', {}, fn); await g.load('A1', {}, fn)
  assert.equal(n, 2)
})

test('a load slower than the lock time keeps its lock (heartbeat): no second build beside it', async () => {
  const store = table(); const gs = instances(store, 3)
  let running = 0, maxRunning = 0, runs = 0
  const fn = async () => { runs++; running++; maxRunning = Math.max(maxRunning, running); await wait(fast.lockMs * 2.5); running--; return { success: true, joined: true, n: runs } }
  const first = gs[0].load('A1', {}, fn)
  // Asks from other instances keep arriving well past the lock time.
  const later = []
  for (let i = 0; i < 6; i++) { await wait(fast.lockMs / 3); later.push(gs[1 + (i % 2)].load('A1', { manual: i % 3 === 0 }, fn)) }
  await first
  await Promise.all(later)
  assert.equal(maxRunning, 1, 'never two builds at once')
})

test('heartbeat stops after the max run time, so a stuck load cannot hold the lock for ever', async () => {
  const store = table(); const o = { ...fast, maxRunMs: 300 }; const [g1, g2] = instances(store, 2, o)
  const stuck = g1.load('A1', {}, () => new Promise(() => {})) // never settles
  void stuck
  await wait(o.maxRunMs + o.lockMs + o.heartbeatMs + 100)
  const L = loader('A1', 5)
  const r = await g2.load('A1', {}, L.fn)
  assert.equal(r.success, true); assert.equal(L.runs(), 1)
})

test('a waiter makes one small read per poll, and asks on one instance share one trip', async () => {
  const store = table(); const o = { ...fast, waitMs: 400, pollMs: 100, lockMs: 5000 }; const [g1, g2] = instances(store, 2, o)
  const slow = loader('A1', 1200)
  const p = g1.load('A1', {}, slow.fn)
  await wait(20)
  const before = store.calls
  // 25 asks for the same agent on another instance while the load runs.
  const res = await Promise.all(Array.from({ length: 25 }, () => g2.load('A1', {}, slow.fn)))
  for (const r of res) assert.deepEqual(r, { success: false, error: 'busy', retryable: true })
  const used = store.calls - before
  assert.ok(used <= o.waitMs / o.pollMs + 3, `25 waiters cost ${used} table calls`)
  await p
  assert.equal(slow.runs(), 1)
})

test('old copies, markers and locks are swept; other cache keys are left alone', async () => {
  const store = table(); const o = { ...fast, sweepEveryMs: 10_000, sweepAgeMs: 200 }; const [g] = instances(store, 1, o)
  const old = Date.now() - 1000
  store.rows.set('gs:OLD', { value: { success: true }, at: old })
  store.rows.set('gs_lock:OLD', { value: { token: 'x' }, at: old })
  store.rows.set('distribution', { value: { keep: 1 }, at: old })
  store.rows.set('gs:NEW', { value: { success: true }, at: Date.now() })
  await g.load('A1', {}, loader('A1', 5).fn)
  await wait(30)
  assert.equal(store.rows.has('gs:OLD'), false); assert.equal(store.rows.has('gs_lock:OLD'), false)
  assert.equal(store.rows.has('distribution'), true); assert.equal(store.rows.has('gs:NEW'), true)
  // At most one sweep per interval per instance.
  store.rows.set('gs:OLD2', { value: { success: true }, at: old })
  await g.load('A2', {}, loader('A2', 5).fn)
  await wait(30)
  assert.equal(store.rows.has('gs:OLD2'), true)
})

test('which actions clear the copy', () => {
  for (const a of ['startDistrict', 'setMode', 'joinGame', 'useItem', 'openChest', 'chooseTeam', 'skipQuest']) assert.equal(changesState(a), true, a)
  for (const a of ['getGameState', 'getLibEvent', 'pingLibPresence', 'checkHandle', 'trackEngagement', 'sendLibChat', 'reactLibTeamChat', 'libPickWord']) assert.equal(changesState(a), false, a)
})
