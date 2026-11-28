// LOVE IS BLIND? theme: the configured colours (rc_config love_is_blind.theme,
// checked by libTheme) set as CSS custom properties on <html>, so the popup,
// pass, debate room and City card all follow one palette. Share cards read
// the same object for the canvas.
import { libTheme } from '../supabase/functions/op-reconnect/lib/love-is-blind-rules.js'

const VARS = { bg: '--lib-bg', surface: '--lib-surface', ink: '--lib-ink', muted: '--lib-muted', accent: '--lib-accent', love: '--lib-love', people: '--lib-people' }

export function applyLibTheme(raw, root = globalThis.document?.documentElement) {
  const t = libTheme(raw)
  if (root?.style) for (const [k, v] of Object.entries(VARS)) root.style.setProperty(v, t[k])
  return t
}
