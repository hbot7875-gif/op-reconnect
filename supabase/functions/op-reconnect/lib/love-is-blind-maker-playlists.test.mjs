// IS LOVE BLIND? Playlist Corner: playlist makers add their own playlists.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createLibService } from './love-is-blind-service.js'
import { memStore } from './love-is-blind-test-store.mjs'
import { makerPlaylistLink } from './love-is-blind-rules.js'

const SP = 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc'
const SP2 = 'https://open.spotify.com/playlist/5ABCDEFGHIJKLMNOPQRSTU'
const AM = 'https://music.apple.com/in/playlist/closer-to-you/pl.u-abc123'

async function setup() {
  const store = memStore({ names: [['M1', 'Moonlit Comet'], ['M2', 'Golden Hour'], ['P1', 'Agent Jin']] })
  store.s.makers = new Set(['M1', 'M2'])
  const now = Date.parse('2026-12-03T12:00:00+05:30')
  const svc = createLibService(store, () => now)
  await svc.adminSetConfig({ patch: { enabled: true, playlists: [{ platform: 'spotify', title: 'HT focus', url: 'https://open.spotify.com/playlist/0HTHTHTHTHTHTHTHTHTHTH' }] } })
  return { store, svc }
}

test('only Spotify / Apple Music playlist links', () => {
  assert.deepEqual(makerPlaylistLink(` ${SP} `), { platform: 'spotify', url: SP })
  assert.deepEqual(makerPlaylistLink(AM), { platform: 'apple', url: AM })
  assert.equal(makerPlaylistLink('http://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M').url, 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M')
  for (const bad of ['https://open.spotify.com/track/4iV5W9uYEdYUVa79Axb7Rh', 'https://music.apple.com/in/album/golden/1754817321', 'https://youtube.com/playlist?list=x', `${SP} extra`, 'javascript:alert(1)'])
    assert.equal(makerPlaylistLink(bad), null, bad)
})

test('makers add as many as they like, live at once, credited by codename; others can’t add', async () => {
  const { store, svc } = await setup()
  assert.equal((await svc.addMakerPlaylist({ agentNo: 'P1', title: 'mine', url: SP })).error, 'not_playlist_maker')
  const a = await svc.addMakerPlaylist({ agentNo: 'M1', title: 'Closer loop', url: SP })
  assert.equal(a.success, true)
  assert.equal((await svc.addMakerPlaylist({ agentNo: 'M2', title: 'again', url: SP })).error, 'duplicate')
  assert.equal((await svc.addMakerPlaylist({ agentNo: 'M2', title: 'admin one', url: 'https://open.spotify.com/playlist/0HTHTHTHTHTHTHTHTHTHTH' })).error, 'duplicate')
  assert.equal((await svc.addMakerPlaylist({ agentNo: 'M1', title: 'x', url: 'https://bts.com' })).error, 'bad_link')
  assert.equal((await svc.addMakerPlaylist({ agentNo: 'M1', title: 'follow @me', url: SP2 })).error, 'bad_title')
  assert.equal((await svc.addMakerPlaylist({ agentNo: 'M1', title: 'Apple loop', url: AM })).success, true)
  // Everyone sees them in the event view: codename, never an agent number.
  const v = await svc.getEvent({ agentNo: 'P1' })
  assert.deepEqual(v.config.makerPlaylists.map((p) => [p.platform, p.title, p.by, p.mine]), [['apple', 'Apple loop', 'Moonlit Comet', false], ['spotify', 'Closer loop', 'Moonlit Comet', false]])
  assert.equal(JSON.stringify(v.config.makerPlaylists).includes('M1'), false)
  assert.equal((await svc.getEvent({ agentNo: 'M1' })).config.makerPlaylists[0].mine, true)
  assert.equal(v.config.playlists.length, 1) // the admin's list is unchanged
  assert.ok(store.s.mplInvalidated >= 2)
})

test('a maker removes only their own; the admin removes any', async () => {
  const { store, svc } = await setup()
  const a = await svc.addMakerPlaylist({ agentNo: 'M1', title: 'Closer loop', url: SP })
  const b = await svc.addMakerPlaylist({ agentNo: 'M2', title: 'Golden', url: SP2 })
  assert.equal((await svc.removeMakerPlaylist({ agentNo: 'M2', id: a.id })).error, 'not_found')
  assert.equal((await svc.removeMakerPlaylist({ agentNo: 'M1', id: a.id })).success, true)
  const list = await svc.adminMakerPlaylists()
  assert.deepEqual(list.playlists.map((p) => [p.agentNo, p.title]), [['M2', 'Golden']])
  assert.equal((await svc.adminRemoveMakerPlaylist({ id: b.id })).success, true)
  assert.deepEqual(store.s.mpl, [])
})

test('the name comes from the link when none is typed (cleaned, filtered)', async () => {
  const { cleanAutoTitle } = await import('./love-is-blind-playlists.js')
  assert.equal(cleanAutoTitle('Today’s Top Hits'), 'Today’s Top Hits')
  assert.equal(cleanAutoTitle('#JK @bts focus https://x.co/a'), 'JK bts focus')
  assert.equal(cleanAutoTitle(''), null)
  const { store, svc } = await setup()
  store.s.plTitles = { [SP]: 'JK Golden Hour', [AM]: null }
  assert.deepEqual(await svc.lookupMakerPlaylist({ agentNo: 'M1', url: SP }), { success: true, platform: 'spotify', title: 'JK Golden Hour' })
  assert.equal((await svc.lookupMakerPlaylist({ agentNo: 'P1', url: SP })).error, 'not_playlist_maker')
  assert.equal((await svc.lookupMakerPlaylist({ agentNo: 'M1', url: 'https://bts.com' })).error, 'bad_link')
  const a = await svc.addMakerPlaylist({ agentNo: 'M1', title: '', url: SP })
  assert.equal(a.playlists[0].title, 'JK Golden Hour')
  assert.equal((await svc.addMakerPlaylist({ agentNo: 'M1', title: '  ', url: AM })).error, 'no_title')
})
