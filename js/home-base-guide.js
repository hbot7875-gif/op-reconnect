// Home Base checklist for new agents (HT Guide, Community Tags Phase 2).
// Built only from the district data the page already has — no extra read,
// no polling. The first unfinished step carries "Ask a Guide", which opens
// the Bulletin-based ask sheet with that step's topic. Hidable on this device.
import { el, esc } from './state.js'
import { getAgentNo } from './session.js'
import { rcIcon } from './reconnect-icons.js'
import { districtPercent } from './district-progress.js'

export const HOME_BASE_ID = 'relay-zero-hq'
const hideKey = () => `rc_hb_guide_hidden:${getAgentNo() || ''}`

/** Pure: the three steps and which one is current. */
export function homeBaseSteps(d) {
  const pct = Number(districtPercent(d)) || 0
  const streamed = (d?.trackGoals || []).some((g) => Number(g.progress) > 0) || (d?.albums || []).some((a) => Number(a.passesDone) > 0)
  const teamDone = !!d?.reconnect?.done
  const steps = [
    { id: 'streams', title: 'Start streaming', body: 'Play the Home Base songs. Plays show here after your next sync.', done: streamed || pct > 0 },
    { id: 'team', title: 'Team up in ReConnect', body: 'Open or join a team and stream the mission song together.', done: teamDone || !d?.reconnect },
    { id: 'plays', title: 'Finish the Home Base goals', body: 'Reach 100% to restore Home Base.', done: pct >= 100 },
  ]
  const current = steps.findIndex((s) => !s.done)
  return { steps, current }
}

/** Pure HTML (the harness renders this too). */
export function homeBaseGuideHtml(d) {
  const { steps, current } = homeBaseSteps(d)
  return `<div class="hbg-head"><b>New to Home Base?</b><button type="button" class="hbg-hide" data-hbg-hide aria-label="Hide this checklist">Hide</button></div>
    <ol class="hbg-steps">${steps.map((s, i) => `<li class="hbg-step${s.done ? ' is-done' : ''}${i === current ? ' is-now' : ''}">
      <span class="hbg-dot" aria-hidden="true">${s.done ? rcIcon('check') : i + 1}</span>
      <span class="hbg-txt"><b>${esc(s.title)}</b>${i === current ? `<small>${esc(s.body)}</small>` : ''}</span>
      ${i === current ? `<button type="button" class="btn-mini hbg-ask" data-hbg-ask="${s.id}">${rcIcon('wand')}Ask a Guide</button>` : ''}
    </li>`).join('')}</ol>`
}

/** A small "How to play" row on Home Base, always there (also after the
 *  checklist is hidden or done). Opens the shared walkthrough viewer. */
export function homeBaseHowTo(d) {
  if (d?.id !== HOME_BASE_ID) return null
  const b = el('button', 'gk-open hb-howto')
  b.type = 'button'
  b.innerHTML = `${rcIcon('book')}<span><b>How to play</b><small>A quick visual guide to Home Base</small></span>${rcIcon('arrowRight')}`
  b.onclick = () => import('./visual-guides.js').then((m) => m.openGuideViewer('play'))
  return b
}

/** The card, or null when it shouldn't show (not Home Base, done, hidden). */
export function homeBaseGuideCard(d) {
  if (d?.id !== HOME_BASE_ID) return null
  try { if (localStorage.getItem(hideKey())) return null } catch {}
  if (homeBaseSteps(d).current < 0) return null
  const card = el('section', 'card hbg-card')
  card.innerHTML = homeBaseGuideHtml(d)
  card.querySelector('[data-hbg-hide]').onclick = () => {
    try { localStorage.setItem(hideKey(), '1') } catch {}
    card.remove()
  }
  const ask = card.querySelector('[data-hbg-ask]')
  if (ask) ask.onclick = () => import('./screen-bulletin.js').then((m) => m.openAskGuide({ step: ask.dataset.hbgAsk }))
  return card
}
