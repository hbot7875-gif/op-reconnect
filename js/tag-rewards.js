// Community tag milestone XP: one combined pop-up for every milestone the
// server paid since the last one (rc_players.tag_reward_signal, in game
// state as player.tagRewards — no extra read). Shown once, never over
// another sheet or a War of Cards game; checked on each state update like
// the other announcements in main.js, so it simply waits its turn.
import { el, esc, showOverlay, hideOverlay } from './state.js'
import { call } from './api.js'
import { getAgentNo } from './session.js'
import { getScreen } from './router.js'
import { tagPinSvg } from './community-pins.js'
import { PIN_CODE } from '../supabase/functions/op-reconnect/lib/community-tags-rules.js'

export const TAG_NAME = { badge: 'Badge Maker', playlist: 'Playlist Maker', connector: 'ARMY Connector', guide: 'HT Guide', ambassador: 'HT Ambassador' }
const ORDER = ['badge', 'playlist', 'connector', 'guide', 'ambassador']
const KEY = 'rc_tag_reward_seen:'
const ordinal = (n) => ['First', 'Second', 'Third', 'Fourth', 'Fifth'][n - 1] || `${n}th`
const starsText = (n) => '★'.repeat(Math.max(0, Math.min(5, n)))

/** Pure: per tag, the highest star reached in this batch and its XP. */
export function groupRewards(sig) {
  const by = new Map()
  for (const it of Array.isArray(sig?.items) ? sig.items : []) {
    if (!TAG_NAME[it.t]) continue
    const g = by.get(it.t) || { tag: it.t, stars: [], xp: 0 }
    g.stars.push(Number(it.s) || 0)
    g.xp += Number(it.xp) || 0
    by.set(it.t, g)
  }
  return ORDER.filter((t) => by.has(t)).map((t) => {
    const g = by.get(t)
    return { tag: t, top: Math.max(...g.stars), count: g.stars.length, xp: g.xp }
  })
}

/** Pure: the pop-up body. */
export function tagRewardsHtml(sig) {
  const groups = groupRewards(sig)
  const total = groups.reduce((s, g) => s + g.xp, 0)
  return `<span class="help-eyebrow">Community tags</span>
    <div class="tr-total"><b>+${total} XP</b><small>${groups.length === 1 && groups[0].count === 1 ? 'for a new star' : `for ${groups.reduce((s, g) => s + g.count, 0)} star milestones`}</small></div>
    <ul class="tr-list">${groups.map((g) => `<li>${tagPinSvg(PIN_CODE[g.tag], g.top, 'tr-pin')}
      <span><b>${esc(TAG_NAME[g.tag])} ${starsText(g.top)}</b><small>${g.count === 1 ? `${g.top === 1 ? 'First' : ordinal(g.top)} star reached` : `${g.count} stars reached`}</small></span>
      <em>+${g.xp} XP</em></li>`).join('')}</ul>
    <p class="help-lede tr-note">Thank you for what you give to HT. XP is awarded once per star.</p>`
}

const seen = (no, at) => { try { return localStorage.getItem(KEY + no) === at } catch (_) { return true } }
const markSeen = (no, at) => { try { localStorage.setItem(KEY + no, at) } catch (_) {} }
const overlayFree = () => {
  if (document.body.classList.contains('ra-playing') || getScreen()?.name === 'runami') return false
  const o = document.getElementById('overlay')
  return !o || o.hidden
}

export function checkForTagRewards(state) {
  const sig = state?.player?.tagRewards
  const no = getAgentNo()
  if (!no || !sig?.at || !(Number(sig.xp) > 0) || seen(no, sig.at) || !overlayFree()) return false
  if (!groupRewards(sig).length) return false
  markSeen(no, sig.at)
  call('ackTagRewards', { agentNo: no, at: sig.at }).catch(() => {})
  const s = el('div', 'sheet help-sheet tr-sheet')
  s.innerHTML = tagRewardsHtml(sig)
  const ok = el('button', 'btn btn-primary help-send', 'Continue')
  ok.type = 'button'
  ok.onclick = hideOverlay
  s.append(ok)
  showOverlay(s)
  return true
}
