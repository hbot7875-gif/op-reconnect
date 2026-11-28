// GDA Friend Exchange as its own screen (City map → GDA Friends,
// ?screen=gda). Independent of the LOVE IS BLIND? event: it stays open
// before, during and after Dec 3 and with the event switched off.
import { el } from './state.js'
import { goWorld } from './router.js'
import { mountGdaExchange } from './gda-exchange.js'

let root = null
let ctl = null

export function renderGda(scene) {
  // A data refresh on the same screen keeps the exchange as it is.
  if (root?.isConnected && scene.contains(root)) return
  teardownGda()
  scene.innerHTML = ''
  document.body.classList.add('lib-on')
  root = el('div', 'lib-screen lib-gda-screen')
  root.innerHTML = `
    <header class="lib-hero lib-hero--gda">
      <button type="button" class="lib-back" data-gda="back" aria-label="Back to City">‹</button>
      <div class="lib-hero-txt">
        <p class="lib-eyebrow">CHOEAEDOL · GDA</p>
        <h1 class="lib-h1">Friend <em>Exchange</em></h1>
        <p class="lib-tag">Find ARMY friends, swap hearts, get GDA ready.</p>
      </div>
    </header>
    <div class="lib-panel" data-gda-body></div>`
  scene.appendChild(root)
  root.querySelector('[data-gda="back"]').onclick = () => goWorld()
  ctl = mountGdaExchange(root.querySelector('[data-gda-body]'))
}

export function teardownGda() {
  ctl?.destroy(); ctl = null
  if (root) document.body.classList.remove('lib-on')
  root = null
}
