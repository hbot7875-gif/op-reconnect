// The full five-star ladder for a community tag's own sheet: what each star
// takes and the one-time XP it pays (migration 20261220130000), reached
// stars marked. Badge Maker, Playlist Maker, ARMY Connector, HT Guide and
// HT Ambassador all use it.
import { esc } from './state.js'
import { rcIcon } from './reconnect-icons.js'
import { STAR_THRESHOLDS, TAG_STAR_XP } from '../supabase/functions/op-reconnect/lib/creator-tags-rules.js'

const starsText = (n) => '★'.repeat(Math.max(0, Math.min(5, n)))

export function starLadderHtml(kind, count, unit) {
  const t = STAR_THRESHOLDS[kind] || []
  return `<ol class="amb-ladder" aria-label="All stars and their XP">${t.map((need, i) => {
    const done = count >= need
    return `<li class="${done ? 'is-done' : ''}"><b>${starsText(i + 1)}</b><span>${need} ${esc(need === 1 ? unit[0] : unit[1])}</span>
      <em class="amb-xp">+${TAG_STAR_XP[i]} XP</em>${done ? rcIcon('check') : '<i aria-hidden="true"></i>'}</li>`
  }).join('')}</ol><p class="amb-xp-note">XP is awarded once per star.</p>`
}
