// Home Base's small "How to play" row. The beginner steps themselves live in
// beginner-journey.js (City) and the goals card there.
import { el } from './state.js'
import { rcIcon } from './reconnect-icons.js'

export const HOME_BASE_ID = 'relay-zero-hq'

/** A small "How to play" row on Home Base, always there once the goals card
 *  is dismissed. Opens the shared walkthrough viewer. */
export function homeBaseHowTo(d) {
  if (d?.id !== HOME_BASE_ID) return null
  const b = el('button', 'gk-open hb-howto')
  b.type = 'button'
  b.innerHTML = `${rcIcon('book')}<span><b>How to play</b><small>A quick visual guide to Home Base</small></span>${rcIcon('arrowRight')}`
  b.onclick = () => import('./visual-guides.js').then((m) => m.openGuideViewer('play'))
  return b
}
