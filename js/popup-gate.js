// Is anything on screen that an automatic pop-up must not cover? One answer
// for the pop-up queue (popup-queue.js) and the badge reveal's own queue.
import { getScreen } from './router.js'
import { interrupting } from './popup-queue-rules.js'

export function popupContext() {
  const overlay = document.getElementById('overlay')
  return {
    overlayOpen: !!overlay && !overlay.hidden,
    playing: document.body.classList.contains('ra-playing'),
    screen: getScreen()?.name || '',
    hidden: document.visibilityState === 'hidden',
  }
}

export const popupBlocked = () => interrupting(popupContext())
