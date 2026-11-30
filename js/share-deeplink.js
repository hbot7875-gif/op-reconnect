// A shared Quest link opens that Quest's district — game?screen=district&
// d=<districtId>&focus=quest (worker/index.js questLanding). The district's
// ward and status only exist once the game state has loaded, and a visitor
// may first have to sign in or sign up, so the link is remembered in
// sessionStorage at boot and taken once, right after the first state.
const KEY = 'rc_open_district'
const ID = /^[a-z0-9][a-z0-9-]{0,79}$/

/** Remember a district link from the URL; null when there isn't one. */
export function rememberDistrictLink(search, storage) {
  const q = new URLSearchParams(search || '')
  if (q.get('screen') !== 'district') return null
  const districtId = q.get('d') || ''
  if (!ID.test(districtId)) return null
  const link = { districtId, focus: q.get('focus') === 'quest' ? 'quest' : null }
  try { storage.setItem(KEY, JSON.stringify(link)) } catch { /* no storage: the link is just lost */ }
  return link
}

/** The remembered link resolved against the loaded map, once; null when
 *  there's none or the district doesn't exist. */
export function takeDistrictLink(state, storage) {
  let link = null
  try { link = JSON.parse(storage.getItem(KEY) || 'null') } catch { link = null }
  if (!link) return null
  try { storage.removeItem(KEY) } catch { /* already gone */ }
  if (!ID.test(String(link.districtId || ''))) return null
  const d = (state?.map?.districts || []).find((x) => x.id === link.districtId)
  if (!d) return null
  return { wardId: d.wardId, districtId: d.id, focus: link.focus === 'quest' ? 'quest' : null }
}

/** The URL without the one-time district link, so a refresh doesn't reopen it. */
export function withoutDistrictLink(href) {
  const u = new URL(href)
  if (u.searchParams.get('screen') !== 'district') return null
  for (const k of ['screen', 'd', 'focus']) u.searchParams.delete(k)
  return u.pathname + (u.search ? u.search : '') + u.hash
}

/** Bring the Quest panel into view once the district screen has drawn it. */
export function focusQuestPanel(doc = document, timeoutMs = 6000) {
  const started = Date.now()
  const tick = () => {
    const panel = doc.querySelector('.reconnect-card')
    if (panel) { panel.scrollIntoView({ block: 'center', behavior: 'smooth' }); return }
    if (Date.now() - started < timeoutMs) setTimeout(tick, 200)
  }
  tick()
}
