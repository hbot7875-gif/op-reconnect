// HT Guide Kit: what a Guide needs to help a new agent, in one sheet. The
// shared visual walkthroughs, copyable answers to the questions new agents
// ask most, where to find agents who need help, and how Guide stars are
// earned. Reached from the HT Guide sheet and the Helping Zone. No server
// calls: everything here is static, and the star ladder uses the count the
// opening sheet already has (or none).
import { el, esc, toast, showOverlay, hideOverlay } from './state.js'
import { rcIcon } from './reconnect-icons.js'
import { starLadderHtml } from './tag-ladder.js'
import { guideListHtml, wireGuideList, promoHtml, wirePromo } from './visual-guides.js'
import { BEGINNER_QA, FIND_HELP_STEPS } from './visual-guides-rules.js'

/** Pure: the Guide Kit body. `assists` is the Guide's count when known. */
export function guideKitHtml({ assists = null } = {}) {
  return `<div class="eyebrow">HT Guide</div><h3 class="ac-ts-title" tabindex="-1" data-autofocus="true">Guide kit</h3>
    <p class="ac-ts-sub">Everything you need to help a new ARMY with Home Base. 💜</p>
    <div class="amb-sec"><b>Game walkthroughs</b><small>Send them to a new agent</small></div>
    ${guideListHtml()}
    <div class="amb-sec"><b>Flowcharts</b><small>The whole game in one image</small></div>
    ${promoHtml()}
    <div class="amb-sec"><b>Beginner questions</b><small>Tap to copy an answer</small></div>
    <ul class="gk-qa">${BEGINNER_QA.map((x, i) => `<li><button type="button" data-qa="${i}"><b>${esc(x.q)}</b><span>${esc(x.a)}</span>${rcIcon('copy')}</button></li>`).join('')}</ul>
    <div class="amb-sec"><b>Find agents who need help</b></div>
    <ol class="gk-steps">${FIND_HELP_STEPS.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>
    <div class="amb-sec"><b>How Guide stars are earned</b></div>
    <div class="gd-counts gk-counts"><ul><li>Finishing or banking a Backup Pass for their Home Base</li><li>Streaming in their Home Base ReConnect team</li><li>Your reply marked <i>Helpful answer</i> on their question</li></ul>
      <small>It counts when they restore Home Base within 14 days. Once per agent.</small></div>
    ${starLadderHtml('guide', Number(assists) || 0, ['agent helped', 'agents helped'])}`
}

export function openGuideKit({ back = null, assists = null } = {}) {
  const sheet = el('div', 'sheet ac-sheet cn-sheet gk-sheet')
  sheet.setAttribute('aria-label', 'Guide kit')
  sheet.innerHTML = `<div class="ac-sheet-body">${guideKitHtml({ assists })}
    <div class="ac-actions is-one"><button class="btn btn-ghost ac-act" type="button" data-back>${back ? 'Back' : 'Close'}</button></div></div>`
  showOverlay(sheet)
  wireGuideList(sheet, { back: () => openGuideKit({ back, assists }) })
  wirePromo(sheet, { back: () => openGuideKit({ back, assists }) })
  for (const b of sheet.querySelectorAll('[data-qa]')) b.onclick = async () => {
    const a = BEGINNER_QA[Number(b.dataset.qa)].a
    try { await navigator.clipboard.writeText(a); toast('Answer copied') } catch { toast(a) }
  }
  sheet.querySelector('[data-back]').onclick = () => (back ? back() : hideOverlay())
}
