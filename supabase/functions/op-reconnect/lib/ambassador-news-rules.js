// Ambassador Hub news on the bell: which of the newest published posts this
// agent should hear about. Pure, so the edge function and tests share it.
//
// Entries come from one shared cached list (ambassador-news.ts):
//   { i: post id, a: author agent number, c: codename, p: 'ig' | 'x',
//     at: published_at, bw: agents the author is blocked with either way }
// What goes to the client has no agent number: { i, c, p, at }.

export const NEWS_LIMIT = 5

export function ambassadorNewsFor(entries, agentNo, limit = NEWS_LIMIT) {
  const out = []
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || typeof e.i !== 'string' || !e.at || (e.p !== 'ig' && e.p !== 'x')) continue
    if (e.a === agentNo) continue // never the author's own post
    if (Array.isArray(e.bw) && e.bw.includes(agentNo)) continue
    out.push({ i: e.i, c: String(e.c || 'Agent'), p: e.p, at: e.at })
    if (out.length >= limit) break
  }
  return out
}
