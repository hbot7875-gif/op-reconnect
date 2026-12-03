// IS LOVE BLIND? Playlist Corner: playlists ARMY playlist makers add.
//
// Who: any playlist maker (the same rule as the Playlist Maker page:
// rc_config.playlist_makers or a badge maker). What: any number of
// Spotify / Apple Music playlist links, each with a short name. They go live straight away, credited to the maker's codename
// (never an agent number). A maker can take their own down; the admin can
// remove any. The list is one cached read for everyone (store side), so the
// event view gains no per-agent query.
import { makerPlaylistLink } from './love-is-blind-rules.js'
import { checkChatText } from './battle-text-filter.js'

const fail = (error, extra = {}) => ({ success: false, error, ...extra })
const agentOf = (p) => String(p?.agentNo || '').trim().toUpperCase()
const idOf = (v) => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : null }

export function createLibPlaylists(store, clock, config) {
  /** For the event view: newest first, `mine` for the caller's own. */
  async function forAgent(agentNo) {
    const rows = await store.makerPlaylists().catch(() => [])
    return rows.map((r) => ({ id: r.id, platform: r.platform, title: r.title, url: r.url, by: r.by, mine: r.agent_no === agentNo }))
  }

  async function add(params) {
    const agentNo = agentOf(params)
    const cfg = await config()
    if (!cfg.enabled) return fail('event_off')
    if (!(await store.isPlaylistMaker(agentNo))) return fail('not_playlist_maker')
    const link = makerPlaylistLink(params?.url)
    if (!link) return fail('bad_link')
    const t = checkChatText(String(params?.title || '').slice(0, 200))
    if (!t.ok) return fail('bad_title', { reason: t.reason })
    const title = t.value.slice(0, 60)
    if (!(await store.throttle(`lib_pl:${agentNo}`, 6, 60))) return fail('slow_down')
    const rows = await store.makerPlaylists({ fresh: true })
    if (rows.some((r) => r.url === link.url) || (cfg.playlists || []).some((p) => p.url === link.url)) return fail('duplicate')
    const id = await store.insertMakerPlaylist({ agent_no: agentNo, platform: link.platform, title, url: link.url })
    if (!id) return fail('duplicate')
    await store.invalidateMakerPlaylists()
    await store.audit(agentNo, 'lib_playlist_add', { id, platform: link.platform })
    return { success: true, id, playlists: await forAgent(agentNo) }
  }

  async function remove(params) {
    const agentNo = agentOf(params)
    const id = idOf(params?.id)
    if (!id) return fail('bad_request')
    const gone = await store.deleteMakerPlaylist(id, agentNo)
    if (!gone) return fail('not_found')
    await store.invalidateMakerPlaylists()
    await store.audit(agentNo, 'lib_playlist_remove', { id })
    return { success: true, playlists: await forAgent(agentNo) }
  }

  /** Admin: every maker playlist with the maker's agent number. */
  async function adminList() {
    const rows = await store.makerPlaylists({ fresh: true })
    return { success: true, playlists: rows.map((r) => ({ id: r.id, agentNo: r.agent_no, by: r.by, platform: r.platform, title: r.title, url: r.url, at: r.created_at })) }
  }

  async function adminRemove(params) {
    const id = idOf(params?.id)
    if (!id) return fail('bad_request')
    const gone = await store.deleteMakerPlaylist(id, null)
    if (!gone) return fail('not_found')
    await store.invalidateMakerPlaylists()
    await store.audit('admin', 'lib_playlist_remove', { id, agentNo: gone.agent_no })
    return { success: true }
  }

  return { forAgent, add, remove, adminList, adminRemove }
}
