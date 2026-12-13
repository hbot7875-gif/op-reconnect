// Ambassador Hub news on the bell: new posts other agents published, from
// state.player.ambassadorNews (one shared server list, already in the game
// state; see lib/ambassador-news.ts). The seen time lives on this device,
// per agent; seeing writes nothing to the server.
//
// The first time a phone sees the list it only starts the clock, so posts
// published before then (or before this agent joined) don't all arrive at
// once.
import { getAgentNo } from './session.js'
import { unseenNews, newestAt } from './ambassador-news-rules.js'

const key = () => `rc_amb_news_seen:${getAgentNo() || ''}`
const news = (state) => state?.player?.ambassadorNews

function seenAt(state) {
  try {
    const v = localStorage.getItem(key())
    if (v) return v
    const list = news(state)
    if (!Array.isArray(list)) return null // not loaded yet: decide next time
    const start = newestAt(list) || new Date().toISOString()
    localStorage.setItem(key(), start)
    return start
  } catch { return new Date().toISOString() } // no storage: never nag
}

/** New posts since this device last saw the Hub news, newest first. */
export function ambassadorNewsUnseen(state) {
  const seen = seenAt(state)
  return seen ? unseenNews(news(state), seen) : []
}

/** Seen up to the newest post in the list (bell View / Later, opening the Hub). */
export function markAmbassadorNewsSeen(state) {
  const at = newestAt(news(state))
  if (!at) return
  try {
    if (Date.parse(at) > Date.parse(localStorage.getItem(key()) || '') || !localStorage.getItem(key())) localStorage.setItem(key(), at)
  } catch { /* private mode */ }
}
