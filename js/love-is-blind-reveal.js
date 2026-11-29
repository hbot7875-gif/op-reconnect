// LOVE IS BLIND? — the winner announcement. Shown once per agent per
// approved result (the owner approves it in admin; nothing is revealed
// before that), on the City or the event screen, then always available on
// the event page as the final result and archive.
import { el, esc, showOverlay, hideOverlay } from './state.js'
import { getAgentNo } from './session.js'
import { team as teamOf } from './love-is-blind-data.js'

const SEEN = 'rc_lib_reveal:'

const fmt = (n) => Number(n || 0).toLocaleString('en-US')

export function resultHeadline(r) {
  if (!r) return ''
  return r.winner === 'tie' ? 'It’s a tie' : `${teamOf(r.winner).short} wins`
}

/** Show the reveal if this agent hasn't seen this result yet. */
export function checkForLibReveal(v, { onOpen } = {}) {
  const r = v?.result
  if (!r?.approvedAt) return
  const key = `${SEEN}${getAgentNo() || 'me'}:${r.approvedAt}`
  try { if (localStorage.getItem(key)) return; localStorage.setItem(key, '1') } catch { return }
  const overlay = document.getElementById('overlay')
  if (overlay && !overlay.hidden) return
  openLibReveal(v, { onOpen })
}

export function openLibReveal(v, { onOpen } = {}) {
  const r = v.result
  const w = r.winner === 'tie' ? null : teamOf(r.winner)
  const sheet = el('div', `sheet lib-pop lib-reveal${w ? ` lib-reveal--${w.id}` : ''}`)
  sheet.setAttribute('aria-labelledby', 'lib-reveal-title')
  const row = (t) => `<div class="lib-reveal-row lib-reveal-row--${t.id}${r.winner === t.id ? ' is-win' : ''}">
      <span class="lib-reveal-team">${t.mark} ${esc(t.short)}</span>
      <b>${fmt(r.scores.total[t.id])}</b>
      <small>${fmt(r.scores.streaming[t.id])} streaming + ${fmt(r.scores.debate[t.id])} debate${r.scores.penalties?.[t.id] ? ` (after 💦 −${r.scores.penalties[t.id]})` : ''} + ${fmt(r.scores.invites?.[t.id])} invites${r.scores.gda?.[t.id] ? ` + ${fmt(r.scores.gda[t.id])} CHOEAEDOL` : ''}</small>
    </div>`
  sheet.innerHTML = `
    <p class="lib-eyebrow">Is Love Blind? · the final result</p>
    <h2 class="lib-pop-title" id="lib-reveal-title">And the winner is…</h2>
    <div class="lib-reveal-drum" aria-hidden="true"><i></i><i></i><i></i></div>
    <div class="lib-reveal-stage" hidden>
      <div class="lib-pop-done ${w ? `lib-pop-done--${w.id}` : 'lib-pop-done--tie'}" role="status">
        <span class="lib-pop-done-ico" aria-hidden="true">${w ? w.mark : '♡ 🙈'}</span>
        <b class="lib-pop-done-team">${esc(resultHeadline(r))}</b>
        <span class="lib-pop-done-sub">${w ? `Team ${esc(w.short)} takes IS LOVE BLIND?` : 'Both sides finish level. Love and blindness, in perfect balance.'}</span>
      </div>
      <div class="lib-reveal-rows">${['love', 'people'].map((id) => row(teamOf(id))).join('')}</div>
      ${r.me?.team ? `<p class="lib-fine lib-center">Your part: ${r.me.lib + r.me.rapline} streams · ${r.me.argued.length}/3 rounds argued${r.me.invites ? ` · ${r.me.invites} ARMY invited` : ''}</p>` : ''}
      <div class="lib-pop-acts">
        <button type="button" class="lib-btn lib-btn--primary" data-act="open">See the results</button>
      </div>
    </div>`
  showOverlay(sheet)
  const reduce = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
  const reveal = () => {
    if (!sheet.isConnected) return
    sheet.querySelector('.lib-reveal-drum').hidden = true
    sheet.querySelector('.lib-reveal-stage').hidden = false
    sheet.querySelector('[data-act="open"]').focus({ preventScroll: true })
    if (!reduce) celebrate(sheet, w)
  }
  setTimeout(reveal, reduce ? 0 : 1800)
  sheet.querySelector('[data-act="open"]').onclick = () => { hideOverlay(); onOpen?.() }
}

/** The finale, once: a few streamers burst from behind the winning ticket
 *  and fall away, a light sweeps across it, and the totals count up.
 *  Ivory / muted lilac / ink only. Skipped for reduced motion. */
function celebrate(sheet, w) {
  const done = sheet.querySelector('.lib-pop-done')
  if (!done) return
  const fx = document.createElement('div')
  fx.className = 'lib-reveal-fx'
  fx.setAttribute('aria-hidden', 'true')
  const colours = ['var(--lib-ink)', 'var(--lib-accent)', '#8f8b84']
  let html = ''
  for (let i = 0; i < 12; i++) {
    const a = (-160 + (i * 140) / 11) * Math.PI / 180 // a fan above the ticket
    const dist = 90 + (i % 4) * 26
    html += `<i style="--dx:${Math.round(Math.cos(a) * dist)}px;--dy:${Math.round(Math.sin(a) * dist * 0.8)}px;--r:${(i % 2 ? 1 : -1) * (120 + i * 22)}deg;--c:${colours[i % 3]};--d:${(i % 3) * 60}ms"></i>`
  }
  fx.innerHTML = html
  done.parentNode.insertBefore(fx, done)
  done.classList.add('is-cheer')
  setTimeout(() => fx.remove(), 2200)
  // Totals count up to the final numbers.
  for (const b of sheet.querySelectorAll('.lib-reveal-row > b')) {
    const end = Number(b.textContent.replace(/,/g, '')) || 0
    const t0 = performance.now()
    const tick = (t) => {
      const k = Math.min(1, (t - t0) / 900)
      b.textContent = fmt(Math.round(end * (1 - Math.pow(1 - k, 3))))
      if (k < 1 && b.isConnected) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }
}
