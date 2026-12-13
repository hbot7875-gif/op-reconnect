// One combined, one-time Community Tags announcement for every agent. It
// replaces the separate Creator Tags, HT Ambassador and HT Guide intro
// pop-ups: the five tags with their enamel pins, one line each, and the five
// star rewards in a row. No rules here: each tag's own sheet has them.
//
// Shown only once an agent has restored 2 districts (Home Base counts), so
// brand-new agents meet the game first. Everyone can still open Community
// Tags, earn stars and get earned-XP pop-ups before that.
//
// Same pattern as the other one-time pop-ups: a localStorage flag per agent,
// checked on each state update, never over another sheet or a War of Cards
// game. Static content, so no server call. Earned-XP pop-ups stay separate
// (tag-rewards.js), one combined pop-up for any number of new stars.
// HT Partner is left out until it's released.
import { el, esc, showOverlay, hideOverlay, getState } from './state.js'
import { getAgentNo } from './session.js'
import { getScreen } from './router.js'
import { tagPinSvg } from './community-pins.js'
import { TAG_STAR_XP } from '../supabase/functions/op-reconnect/lib/creator-tags-rules.js'

const KEY = 'rc_community_tags_intro:'

export const ANNOUNCE_TAGS = [
  ['b', 'Badge Maker', 'Create badges'],
  ['p', 'Playlist Maker', 'Share playlists'],
  ['c', 'ARMY Connector', 'Bring new ARMYs to HT'],
  ['a', 'HT Ambassador', 'Spread the word about HT'],
  ['g', 'HT Guide', 'Help ARMYs restore Home Base'],
]

/** Pure: restored districts in game state (Home Base included; centerpieces aren't districts). */
export const restoredDistricts = (state) => (state?.map?.districts || []).filter((d) => d.status === 'restored').length
export const ANNOUNCE_AFTER = 2

const seen = (no) => { try { return localStorage.getItem(KEY + no) === '1' } catch { return true } } // no storage: never show
const markSeen = (no) => { try { localStorage.setItem(KEY + no, '1') } catch {} }
const overlayFree = () => {
  if (document.body.classList.contains('ra-playing') || getScreen()?.name === 'runami') return false
  const o = document.getElementById('overlay')
  return !o || o.hidden
}

/** Pure: the announcement body. */
export function communityTagsAnnounceHtml() {
  return `<div class="cta">
    <span class="cta-eyebrow">Community Tags</span>
    <h3 tabindex="-1" data-autofocus="true">Every contribution counts 💜</h3>
    <p class="cta-sub">Earn stars and XP by contributing to HT.</p>
    <ul class="cta-tags">${ANNOUNCE_TAGS.map(([code, name, line]) => `<li><span class="cta-pin" aria-hidden="true">${tagPinSvg(code, 3)}</span>
      <span><b>${esc(name)}</b><small>${esc(line)}</small></span></li>`).join('')}</ul>
    <div class="cta-xp" aria-label="Star rewards">${TAG_STAR_XP.map((xp, i) => `<span><i>${'★'.repeat(i + 1)}</i><b>+${xp} XP</b></span>`).join('')}</div>
    <button type="button" class="btn btn-primary cta-go" data-cta-go>Explore Community Tags</button>
    <button type="button" class="cta-later" data-cta-later>Maybe later</button>
  </div>`
}

export function communityTagsAnnounceSheet() {
  const sheet = el('div', 'sheet ac-sheet cta-sheet')
  sheet.setAttribute('aria-label', 'Community Tags')
  sheet.innerHTML = communityTagsAnnounceHtml()
  sheet.querySelector('[data-cta-later]').onclick = hideOverlay
  sheet.querySelector('[data-cta-go]').onclick = async () => {
    const key = getState()?.player?.card?.cardKey
    if (!key) { hideOverlay(); return }
    const { openAgentCard } = await import('./agent-card.js')
    openAgentCard(key)
  }
  return sheet
}

export function checkForCommunityTagsAnnounce(state) {
  const no = getAgentNo()
  if (!no || !state?.player || restoredDistricts(state) < ANNOUNCE_AFTER || seen(no) || !overlayFree()) return false
  markSeen(no)
  showOverlay(communityTagsAnnounceSheet())
  return true
}
