// rc_cache adapter for game-state-guard.js (service role only: rc_cache has
// RLS on, no policies and no anon/authenticated grants). Every failure is
// thrown tagged `guardStore`, so the guard falls back to its per-instance
// protection instead of failing the load.
import type { SupabaseDB } from './config.ts'
import { createGameStateGuard, createLocal } from './game-state-guard.js'

const fail = (e: unknown) => Object.assign(new Error(String((e as any)?.message || e)), { guardStore: true })
const iso = (ms: number) => new Date(ms).toISOString()
const row = (r: any) => (r ? { value: r.value, at: Date.parse(r.updated_at) } : null)

// One per instance: in-flight loads, fallback count, table back-off, sweep clock.
const local = createLocal()

export function gameStateGuard(sb: SupabaseDB) {
  const store = {
    /** The agent's kept copy and lock in one read. */
    async peek(copyKey: string, lockKey: string) {
      const { data, error } = await sb.from('rc_cache').select('key, value, updated_at').in('key', [copyKey, lockKey])
      if (error) throw fail(error)
      const rows = data || []
      return { copy: row(rows.find((r: any) => r.key === copyKey)), lock: row(rows.find((r: any) => r.key === lockKey)) }
    },
    async write(key: string, value: unknown) {
      const { error } = await sb.from('rc_cache').upsert({ key, value: value as Record<string, unknown>, updated_at: iso(Date.now()) })
      if (error) throw fail(error)
    },
    /** Take the lock if nobody holds it, or if the holder's lock is older
     *  than staleBefore (a load that died). Both steps are single-row atomic
     *  statements, so two instances can never both get it. */
    async tryLock(key: string, token: string, nowMs: number, staleBeforeMs: number) {
      const ins = await sb.from('rc_cache')
        .upsert({ key, value: { token }, updated_at: iso(nowMs) }, { onConflict: 'key', ignoreDuplicates: true })
        .select('key')
      if (ins.error) throw fail(ins.error)
      if ((ins.data || []).length) return true
      const up = await sb.from('rc_cache')
        .update({ value: { token }, updated_at: iso(nowMs) })
        .eq('key', key).lt('updated_at', iso(staleBeforeMs))
        .select('key')
      if (up.error) throw fail(up.error)
      return (up.data || []).length > 0
    },
    /** Heartbeat: only the holder's own lock is renewed. */
    async renew(key: string, token: string, nowMs: number) {
      const { data, error } = await sb.from('rc_cache')
        .update({ updated_at: iso(nowMs) })
        .eq('key', key).eq('value->>token', token)
        .select('key')
      if (error) throw fail(error)
      return (data || []).length > 0
    },
    async unlock(key: string, token: string) {
      const { error } = await sb.from('rc_cache').delete().eq('key', key).eq('value->>token', token)
      if (error) throw fail(error)
    },
    /** Drop game-state copies, markers and locks not touched since beforeMs.
     *  No other rc_cache key starts with "gs:" or "gs_lock:". */
    async sweep(beforeMs: number) {
      for (const prefix of ['gs:%', 'gs_lock:%']) {
        const { error } = await sb.from('rc_cache').delete().like('key', prefix).lt('updated_at', iso(beforeMs))
        if (error) throw fail(error)
      }
    },
  }
  return createGameStateGuard(store, { local })
}
