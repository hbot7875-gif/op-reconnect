// The new-agent journey: one card above the City map with only the next
// step, and the short "Your goals here" card on Home Base. Rules and copy
// are in beginner-rules.js. Gone for good once Home Base is restored.
import { el, esc, getState, setState, showOverlay } from './state.js'
import { getAgentNo } from './session.js'
import { call } from './api.js'
import { goDistrict } from './router.js'
import { rcIcon } from './reconnect-icons.js'
import { HOME_BASE_WARD } from './ward-tiles.js'
import { BEGINNER_HOME, beginnerSteps, isBeginner, readMark, setMark } from './beginner-rules.js'

const marks = () => ({ home: readMark(localStorage, 'home', getAgentNo()), goals: readMark(localStorage, 'goals', getAgentNo()) })
let expanded = false
let picked = null // a step the agent tapped in the list, this visit only

export function journeyHtml(view, { open = false, at = view.current, help = true } = {}) {
  const s = view.steps[at]
  return `<div class="bj-eye">Start here · step ${at + 1} of ${view.steps.length}</div>
    <div class="bj-title">${esc(s.title)}</div><p class="bj-body">${esc(s.body)}</p>
    <div class="bj-seg" aria-hidden="true">${view.steps.map((x, i) => `<i class="${x.done ? 'is-done' : i === at ? 'is-now' : ''}"></i>`).join('')}</div>
    <button type="button" class="btn btn-primary bj-go" data-bj-go="${s.id}">${esc(s.go)}</button>
    ${s.id === 'connect' && help ? `<button type="button" class="bj-help" data-bj-help>${rcIcon('heartHandshake')}Need help connecting?</button>` : ''}
    ${s.pics ? `<button type="button" class="bj-help" data-bj-pics="${s.pics}">${rcIcon('book')}See pictures</button>` : ''}
    ${open ? `<ol class="bj-steps">${view.steps.map((x, i) => `<li><button type="button" data-bj-step="${i}" class="${x.done ? 'is-done' : i === at ? 'is-now' : ''}" ${x.done ? `disabled aria-label="${esc(x.list || x.title)}, done"` : ''}><i aria-hidden="true">${x.done ? '✓' : i + 1}</i>${esc(x.list || x.title)}</button></li>`).join('')}</ol>` : ''}
    <div class="bj-foot"><button type="button" data-bj-open aria-expanded="${open}">${open ? 'Show less' : 'See all steps'}</button><button type="button" data-bj-hide>Hide for now</button></div>`
}

async function runStep(id, btn) {
  const state = getState()
  if (id === 'connect') {
    btn.disabled = true
    const [res, m] = await Promise.all([
      call('getAccount', { agentNo: getAgentNo() }).catch(() => null), import('./settings-streams.js'),
    ])
    btn.disabled = false
    if (!res?.success) return
    m.openStreamSource(res.account, async () => {
      const fresh = await call('getGameState', { agentNo: getAgentNo() }).catch(() => null)
      if (fresh?.success) setState(fresh)
    })
    return
  }
  if (id === 'bomb') {
    const { agentChargeSheet } = await import('./agent-charge.js')
    showOverlay(agentChargeSheet())
    return
  }
  const ad = state?.activeDistrict
  goDistrict(ad?.id === BEGINNER_HOME && ad.wardId ? ad.wardId : HOME_BASE_WARD, BEGINNER_HOME)
  if (id === 'partner') import('./share-deeplink.js').then((m) => m.focusQuestPanel())
}

/** The City card, or null when there is nothing to show. */
export function beginnerCard(state) {
  const agentNo = getAgentNo()
  if (!agentNo || !isBeginner(state)) return null
  const view = beginnerSteps(state, marks())
  if (view.current < 0) return null
  const card = el('section', 'bj-card')
  card.setAttribute('aria-label', 'Beginner steps')
  const paint = () => {
    const hidden = readMark(localStorage, 'hidden', agentNo)
    card.classList.toggle('is-hidden', hidden)
    if (hidden) {
      card.innerHTML = `<button type="button" class="bj-show" data-bj-show><span>Beginner steps · ${view.doneCount} of ${view.steps.length} done</span><b>Show</b></button>`
      card.querySelector('[data-bj-show]').onclick = () => { setMark(localStorage, 'hidden', agentNo, false); paint() }
      return
    }
    const at = picked != null && !view.steps[picked].done ? picked : view.current
    card.innerHTML = journeyHtml(view, { open: expanded, at, help: !state.player?.guideHelp?.h })
    const go = card.querySelector('[data-bj-go]')
    go.onclick = () => runStep(go.dataset.bjGo, go)
    card.querySelector('[data-bj-help]')?.addEventListener('click', () => import('./guide-help.js').then((m) => m.openAskGuide({ topic: 'connect' })))
    const pics = card.querySelector('[data-bj-pics]')
    if (pics) pics.onclick = () => import('./visual-guides.js').then((m) => m.openGuideViewer(pics.dataset.bjPics))
    for (const b of card.querySelectorAll('[data-bj-step]')) b.onclick = () => { picked = Number(b.dataset.bjStep); paint() }
    card.querySelector('[data-bj-open]').onclick = () => { expanded = !expanded; paint() }
    card.querySelector('[data-bj-hide]').onclick = () => { setMark(localStorage, 'hidden', agentNo); paint() }
  }
  paint()
  return card
}

export const goalsCardHtml = () => `<div class="bj-eye">Your goals here</div>
  <ul class="bj-goals">
    <li><span><b>Track goals</b>Play each song the number of times shown.</span></li>
    <li><span><b>Album goals</b>Play every song on the album. 1 full play = 1 pass.</span></li>
    <li><span><b>ReConnect</b>A quest for 2 agents. Find a partner first.</span></li>
  </ul>
  <p class="bj-note"><b>You have 7 days for all of it.</b> These are not daily goals.</p>
  <div class="bj-two"><button type="button" class="btn btn-ghost" data-bj-pics>See pictures</button><button type="button" class="btn btn-primary" data-bj-ok>Got it</button></div>`

/** Home Base: the goals card until "Got it". Also marks Home Base opened. */
export function beginnerGoalsCard(d) {
  const agentNo = getAgentNo()
  if (d?.id !== BEGINNER_HOME || !isBeginner(getState())) return null
  setMark(localStorage, 'home', agentNo)
  let hidBefore = false // the older "New to Home Base?" checklist, hidden here
  try { hidBefore = !!localStorage.getItem(`rc_hb_guide_hidden:${agentNo}`) } catch { /* no storage */ }
  if (hidBefore || readMark(localStorage, 'goals', agentNo)) return null
  const card = el('section', 'bj-card bj-goalcard', goalsCardHtml())
  card.querySelector('[data-bj-ok]').onclick = () => { setMark(localStorage, 'goals', agentNo); card.remove() }
  card.querySelector('[data-bj-pics]').onclick = () => import('./visual-guides.js').then((m) => m.openGuideViewer('play'))
  return card
}
