// Public LOVE IS BLIND? page (/love-is-blind). No sign-in, no agent data:
// getLibPublic returns the schedule and how many agents are on each side.
// An ?inv= code is kept on this device until sign-up (lib-invite.js).
import { call } from './api.js'
import { rememberLibInvite, readLibInvite } from './lib-invite.js'
import { applyLibTheme } from './love-is-blind-theme.js'
import { teamById, LIB_DEFAULTS, libConfig, countdownOf, splitDuration, timeLabels, LIB_INVITE } from '../supabase/functions/op-reconnect/lib/love-is-blind-rules.js'

const $ = (id) => document.getElementById(id)
const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone } catch { return 'UTC' } })()
const pad = (n) => String(n).padStart(2, '0')
let offset = 0
let cfg = libConfig(null)

try { rememberLibInvite(location.search, localStorage) } catch { /* no storage */ }
try { if (readLibInvite(localStorage)) $('inv').hidden = false } catch { /* ok */ }
// The invitation's wording lives in one place (LIB_INVITE); the HTML holds
// the same words for a first paint.
for (const k of ['title', 'body', 'cta']) {
  const node = document.querySelector(`[data-inv="${k}"]`)
  if (node) node.textContent = k === 'title' ? LIB_INVITE.title : LIB_INVITE.long[k]
}
try { if (localStorage.getItem('rc_agent')) $('cta').textContent = 'Open the event' } catch { /* ok */ }

function sched() {
  const rows = [['Love Is Blind releases', cfg.releaseAt], ...cfg.rounds.map((r) => [`Debate Round ${r.n} · ${r.minutes} min`, r.opensAt]), ['First-day tracking ends (Fri)', cfg.trackingEndsAt]]
  $('sched').innerHTML = rows.map(([label, iso]) => {
    const t = timeLabels(iso, { timeZone: tz, locale: navigator.language || 'en' })
    return `<li><b>${label}</b><span>${t.ist}${t.local ? `<small>${t.local} your time</small>` : ''}</span></li>`
  }).join('')
}

function tick() {
  const c = countdownOf(cfg, Date.now() + offset)
  $('cdt').textContent = c.kind === 'release' ? 'Love Is Blind drops in' : c.kind === 'tracking' ? 'First-day tracking ends in' : 'First-day tracking complete'
  if (c.kind === 'complete') { $('cd').innerHTML = '<p class="fine">Results are being finalized.</p>'; return }
  const d = splitDuration(c.leftMs)
  const parts = d.d ? [[d.d, 'days'], [d.h, 'hrs'], [d.m, 'min'], [d.s, 'sec']] : [[d.h, 'hrs'], [d.m, 'min'], [d.s, 'sec']]
  $('cd').innerHTML = parts.map(([n, u]) => `<span><b>${pad(n)}</b><small>${u}</small></span>`).join('')
}

async function load() {
  const r = await call('getLibPublic')
  if (r?.success && r.enabled) {
    offset = Date.parse(r.serverNow) - Date.now() || 0
    applyLibTheme(r.config.theme)
    cfg = libConfig({ ...LIB_DEFAULTS, releaseAt: r.config.releaseAt, trackingEndsAt: r.config.trackingEndsAt, rounds: r.config.rounds })
    // Side sizes stay hidden until you've picked (and visitors haven't).
    for (const id of ['n-love', 'n-people']) { const n = $(id); if (n) { n.textContent = r.teams ? String(r.teams[id === 'n-love' ? 'love' : 'people'] ?? 0) : '?'; n.nextElementSibling?.toggleAttribute('hidden', !r.teams) } }
    $('state').textContent = r.phase === 'pre' ? 'Pre-event' : r.phase === 'tracking' ? 'Live today' : r.result ? 'Results are in' : 'Results soon'
    if (r.result) {
      const t = r.result.scores.total
      $('result').hidden = false
      $('r-head').textContent = r.result.winner === 'tie' ? 'It’s a tie' : `${teamById(r.result.winner).short} wins`
      $('r-score').textContent = `♡ ${Number(t.love).toLocaleString('en-US')} · 🙈 ${Number(t.people).toLocaleString('en-US')} team points`
      $('cta').textContent = 'Join HopeTrackers'
    }
  }
  sched()
  tick()
}

load()
setInterval(tick, 1000)
setInterval(() => { if (!document.hidden) load() }, 120_000)
