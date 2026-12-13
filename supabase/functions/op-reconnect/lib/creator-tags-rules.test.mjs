import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  starsFor, nextStar, creatorTag, publicCreator, ownCreator, playlistKey, playlistCount, mergePlaylists,
  creatorHidden, unitText, STAR_THRESHOLDS,
} from './creator-tags-rules.js'

test('approved thresholds', () => {
  assert.deepEqual(STAR_THRESHOLDS.badge, [1, 10, 50, 100, 250])
  assert.deepEqual(STAR_THRESHOLDS.playlist, [1, 5, 10, 25, 50])
})

test('stars per kind, from real counts', () => {
  // Badge makers on 2026-12-13.
  assert.equal(starsFor('badge', 314), 5)
  assert.equal(starsFor('badge', 101), 4)
  assert.equal(starsFor('badge', 66), 3)
  assert.equal(starsFor('badge', 55), 3)
  assert.equal(starsFor('badge', 9), 1)
  assert.equal(starsFor('badge', 0), 0)
  // Playlist makers.
  assert.equal(starsFor('playlist', 15), 3)
  assert.equal(starsFor('playlist', 9), 2)
  assert.equal(starsFor('playlist', 1), 1)
  assert.equal(starsFor('playlist', 50), 5)
  assert.equal(starsFor('nope', 99), 0)
  assert.equal(starsFor('badge', 'x'), 0)
})

test('next star progress, none at five', () => {
  assert.deepEqual(nextStar('badge', 66), { stars: 4, need: 100, toGo: 34, pct: 66 })
  assert.deepEqual(nextStar('badge', 101), { stars: 5, need: 250, toGo: 149, pct: 40 })
  assert.deepEqual(nextStar('playlist', 0), { stars: 1, need: 1, toGo: 1, pct: 0 })
  assert.deepEqual(nextStar('playlist', 7), { stars: 3, need: 10, toGo: 3, pct: 70 })
  assert.equal(nextStar('badge', 314), null)
})

test('public tag only from one star; gold at five', () => {
  assert.equal(creatorTag('badge', 0), null)
  assert.deepEqual(creatorTag('badge', 314), { stars: 5, count: 314, gold: true })
  assert.deepEqual(creatorTag('playlist', 12), { stars: 3, count: 12, gold: false })
  assert.equal(publicCreator({ badge: 0, playlist: 0 }), null)
  assert.deepEqual(publicCreator({ badge: 0, playlist: 3 }), { playlist: { stars: 1, count: 3, gold: false } })
})

test('owner view: progress and the nudge for makers with nothing yet', () => {
  assert.equal(ownCreator({ badge: 0, playlist: 0 }, {}), null)
  const own = ownCreator({ badge: 0, playlist: 3 }, { badge: true, playlist: true })
  assert.deepEqual(own.badge, { count: 0, stars: 0, next: { stars: 1, need: 1, toGo: 1, pct: 0 }, canMake: true })
  assert.equal(own.playlist.stars, 1)
  // Access removed later: the work still shows.
  assert.equal(ownCreator({ playlist: 2 }, {}).playlist.canMake, false)
})

test('admin account is hidden', () => {
  assert.equal(creatorHidden('agent000'), true)
  assert.equal(creatorHidden('AGENT061'), false)
})

test('one playlist key whichever list it came from', () => {
  const id = '37i9dQZF1DXcBWIGoYBM5M'
  assert.equal(playlistKey(id), `spotify:${id}`)
  assert.equal(playlistKey('spotify', `https://open.spotify.com/playlist/${id}?si=abc`), `spotify:${id}`)
  assert.equal(playlistKey('spotify', `https://open.spotify.com/intl-de/playlist/${id}`), `spotify:${id}`)
  assert.equal(playlistKey('apple', 'https://music.apple.com/us/playlist/bts/pl.u-AbCd123?l=en'), 'apple:pl.u-abcd123')
  assert.equal(playlistKey('bad'), null)
  assert.equal(playlistCount([{ playlist_id: id }, { playlist_id: id }], [
    { platform: 'spotify', url: `https://open.spotify.com/playlist/${id}?si=1` },
    { platform: 'apple', url: 'https://music.apple.com/us/playlist/x/pl.u-1111' },
  ]), 2)
})

test('merged playlist list: no duplicates, Vault entry wins, newest first', () => {
  const id = '37i9dQZF1DXcBWIGoYBM5M'
  const list = mergePlaylists(
    [{ playlist_id: id, name: 'Vault one', district: 'Urmi Terrace', saves: 2, created_at: '2026-12-01T00:00:00Z' }],
    [{ platform: 'spotify', url: `https://open.spotify.com/playlist/${id}`, title: 'Dup', created_at: '2026-12-05T00:00:00Z' },
      { platform: 'apple', url: 'https://music.apple.com/us/playlist/x/pl.u-2222', title: 'LIB one', created_at: '2026-12-03T00:00:00Z' }],
  )
  assert.deepEqual(list.map((p) => p.name), ['LIB one', 'Vault one'])
  assert.equal(list[1].district, 'Urmi Terrace')
  assert.equal(list[0].event, 'IS LOVE BLIND?')
})

test('unit text', () => {
  assert.equal(unitText('badge', 1), '1 photo')
  assert.equal(unitText('playlist', 3), '3 playlists')
})

test('paging: whole pages, capped, next only while more remain', async () => {
  const { worksOffset, nextOffset, WORKS_LIMIT } = await import('./creator-tags-rules.js')
  assert.equal(worksOffset('abc'), 0)
  assert.equal(worksOffset(-30), 0)
  assert.equal(worksOffset(45), 30)
  assert.equal(worksOffset(60), 60)
  assert.equal(worksOffset(99999), 990)
  assert.equal(nextOffset(0, 101), WORKS_LIMIT)
  assert.equal(nextOffset(90, 101), null)
  assert.equal(nextOffset(0, 30), null)
  const rows = Array.from({ length: 40 }, (_, i) => ({ playlist_id: `p${String(i).padStart(10, '0')}`, name: `P${i}`, created_at: new Date(Date.UTC(2026, 0, 1 + i)).toISOString() }))
  const { mergePlaylists } = await import('./creator-tags-rules.js')
  assert.equal(mergePlaylists(rows, [], { offset: 30 }).length, 10)
  assert.equal(mergePlaylists(rows, [], { offset: 30 })[0].name, 'P9')
})

test('announcement kind: contributors, starters, nobody else', async () => {
  const { announceKind, ownCreator } = await import('./creator-tags-rules.js')
  assert.equal(announceKind(null), null)
  assert.equal(announceKind(ownCreator({ badge: 101, playlist: 0 }, { badge: true, playlist: true })), 'contributor')
  assert.equal(announceKind(ownCreator({ badge: 0, playlist: 2 }, {})), 'contributor')
  assert.equal(announceKind(ownCreator({ badge: 0, playlist: 0 }, { playlist: true })), 'starter')
  assert.equal(announceKind(ownCreator({}, {})), null)
})

test('rankings: stars per agent in one pass, same counting as the card, admin out', async () => {
  const { rankingCreators, playlistCount, starsFor } = await import('./creator-tags-rules.js')
  const id = '37i9dQZF1DXcBWIGoYBM5M'
  const art = [...Array(101)].map(() => ({ uploaded_by: 'AGENT001' })).concat([...Array(300)].map(() => ({ uploaded_by: 'AGENT000' })))
  const vault = [{ agent_no: 'AGENT002', playlist_id: id }, { agent_no: 'AGENT002', playlist_id: 'abcdefghij12' }, { agent_no: 'AGENT001', playlist_id: 'zzzzzzzzzz12' }]
  const lib = [{ agent_no: 'AGENT002', platform: 'spotify', url: `https://open.spotify.com/playlist/${id}?si=x` }]
  const m = rankingCreators(art, vault, lib)
  assert.deepEqual(m.get('AGENT001'), { b: 4, p: 1 })
  assert.deepEqual(m.get('AGENT002'), { p: starsFor('playlist', playlistCount(vault.slice(0, 2), lib)) })
  assert.equal(playlistCount(vault.slice(0, 2), lib), 2) // the LIB copy counts once
  assert.equal(m.has('AGENT000'), false)
})
