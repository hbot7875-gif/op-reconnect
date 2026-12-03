// LOVE IS BLIND? — the event view (getLibEvent), cached for the City card,
// the popup and the event screen, plus the server-clock offset every
// countdown uses. A phone with a wrong clock still counts to the real time.
import { call } from './api.js'
import { getAgentNo } from './session.js'
import { applyLibTheme } from './love-is-blind-theme.js'
import { teamById, timeLabels, libConfig, countdownOf, roundsAt, wordWindow } from '../supabase/functions/op-reconnect/lib/love-is-blind-rules.js'

const FRESH_MS = 60_000
let view = null
let fetchedAt = 0
let offset = 0
let inflight = null
const subs = new Set()

/** Every event request goes through here (the preview harness swaps it). */
export function libCall(action, params = {}) {
  if (typeof globalThis.__libMock === 'function') return globalThis.__libMock(action, params)
  return call(action, { agentNo: getAgentNo(), ...params })
}

export const serverNow = () => Date.now() + offset
export const libView = () => view
// When the request behind the current view was sent (stale-reply checks).
let viewStartedAt = 0
export const libViewStartedAt = () => viewStartedAt

export function onLibChange(fn) { subs.add(fn); return () => subs.delete(fn) }
function emit() { for (const fn of subs) { try { fn(view) } catch (e) { console.error(e) } } }

/** Fetch (or reuse a fresh copy of) the event view. */
export async function loadLib({ force = false } = {}) {
  if (!force && view && Date.now() - fetchedAt < FRESH_MS) return view
  if (inflight) return inflight
  inflight = (async () => {
    const started = Date.now()
    const r = await libCall('getLibEvent')
    inflight = null
    if (!r?.success) return view
    const sent = Date.parse(r.serverNow)
    if (Number.isFinite(sent)) offset = sent - Date.now()
    view = r
    viewStartedAt = started
    if (r.enabled) applyLibTheme(r.config?.theme)
    fetchedAt = Date.now()
    emit()
    return view
  })()
  return inflight
}

/** Apply a local change (a pick, a saved username) without a refetch. */
export function patchLib(fn) {
  if (!view) return
  view = fn(view)
  emit()
}

// ── Formatting ────────────────────────────────────────────────────────

export const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } catch { return 'UTC' } }
export const locale = () => (globalThis.navigator?.languages?.[0]) || globalThis.navigator?.language || 'en'

/** { ist: '6:00 PM IST', local: 'Thu 9:30 PM' | null } */
export const at = (iso) => timeLabels(iso, { timeZone: zone(), locale: locale() })

/** "6:00 PM IST · 9:30 PM your time" (one line). */
export function timeLine(iso) {
  const t = at(iso)
  return t.local ? `${t.ist} · ${t.local} your time` : t.ist
}

export function dayLabel(iso, tz = 'Asia/Kolkata') {
  try { return new Intl.DateTimeFormat(locale(), { weekday: 'short', month: 'short', day: 'numeric', timeZone: tz }).format(new Date(iso)) } catch { return '' }
}

export const team = (id) => teamById(id)
export const pad = (n) => String(n).padStart(2, '0')

/** The view's schedule as a full config, for counting on this device. */
function clientCfg(v) {
  return libConfig({
    releaseAt: v.config.releaseAt,
    trackingEndsAt: v.config.trackingEndsAt,
    rounds: v.config.rounds.map((r) => ({ opensAt: r.opensAt, minutes: r.minutes, question: r.question || undefined })),
    forbiddenWords: v.config.forbiddenWords,
    wordPickMinutes: v.config.wordPickMinutes,
    resultApprovedAt: v.phase === 'final' ? v.config.trackingEndsAt : null,
  })
}
/** Countdown right now, on the server's clock. */
export const liveCountdown = (v, now = serverNow()) => countdownOf(clientCfg(v), now)
/** Round statuses right now (questions still come only from the server). */
export const liveRounds = (v, now = serverNow()) => roundsAt(clientCfg(v), now)
/** Is the forbidden-word suggestion box open for round n right now? */
export function wordPickOpenNow(v, n, now = serverNow()) {
  const cfg = clientCfg(v)
  if (!cfg.forbiddenWords) return false
  const w = wordWindow(cfg, n)
  return !!w && now >= Date.parse(w.from) && now < Date.parse(w.until)
}
