// Social identity on the client: the line under a codename, its placement
// in the pure renderers (lobby seats, War of Cards board), the sheet's
// labels, and that chats stay codename only.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { socialLineHtml, socialItems } from './social-line.js'
import { lobbySeats, lobbySeatsHtml } from './reconnect-lobby.js'
import { boardHtml } from './war-leaderboard-view.js'

const links = (html) => [...html.matchAll(/<a [^>]*>/g)].map((m) => m[0])

test('nothing to show → empty string, so callers can append unconditionally', () => {
  for (const v of [null, undefined, {}, { ig: '' }, { ig: 'bad handle!' }, { x: 'way_too_long_for_x_1' }]) assert.equal(socialLineHtml(v), '')
})

test('full fit: every username as text, safe links', () => {
  const html = socialLineHtml({ ig: 'mata.pak95', x: 'matapak95' }, { codename: 'Mata' })
  const a = links(html)
  assert.equal(a.length, 2)
  assert.ok(a[0].includes('href="https://www.instagram.com/mata.pak95/"'))
  assert.ok(a[1].includes('href="https://x.com/matapak95"'))
  for (const tag of a) {
    assert.ok(tag.includes('target="_blank"') && tag.includes('rel="noopener noreferrer"'))
    assert.ok(!tag.includes('is-icon'), 'both shown as text where there is room')
  }
  assert.ok(html.includes('aria-label="Mata on Instagram, @mata.pak95"'))
  assert.ok(html.includes('rc-dot'))
})

test('tight fit: second username icon-only; icons fit: all icon-only', () => {
  const tight = links(socialLineHtml({ ig: 'a.b', x: 'c' }, { fit: 'tight' }))
  assert.ok(!tight[0].includes('is-icon') && tight[1].includes('is-icon'))
  const one = links(socialLineHtml({ x: 'c' }, { fit: 'tight' }))
  assert.ok(!one[0].includes('is-icon'), 'a single username stays text')
  assert.ok(links(socialLineHtml({ ig: 'a.b', x: 'c' }, { fit: 'icons' })).every((t) => t.includes('is-icon')))
})

test('defence in depth: injected or invalid spellings never render', () => {
  assert.deepEqual(socialItems({ ig: '"><script>', x: 'ok_x' }).map((i) => i.k), ['x'])
  assert.equal(socialLineHtml({ ig: 'a/../../evil' }), '')
})

test('lobby seats carry the username, own seat included; tile uses tight fit', () => {
  const seats = lobbySeats([
    { isMe: true, status: 'joined', codename: 'Me', social: { ig: 'me.ig', x: 'mex' } },
    { status: 'joined', codename: 'Mate', social: { x: 'matex' } },
    { status: 'invited', codename: 'NoSocial' },
  ], 4)
  assert.deepEqual(seats[0].social, { ig: 'me.ig', x: 'mex' })
  assert.ok(!('social' in seats[2]), 'no empty key')
  const html = lobbySeatsHtml(seats)
  assert.ok(html.includes('@me.ig') && html.includes('@matex'))
  assert.equal((html.match(/is-icon/g) || []).length, 1, 'only the second network on a seat goes icon-only')
  assert.ok(!/<button[^>]*>[^]*?rc-soc[^]*?<\/button>/.test(html.replace(/<button class="rl-cancel"[^>]*>×<\/button>/g, '')), 'no link inside a button')
})

test('War of Cards board: usernames on rows and the own row', () => {
  const html = boardHtml({ period: 'all', rows: [{ position: 1, codename: 'A', social: { ig: 'a.ig', x: 'ax' }, wins: 3, played: 4 }], me: { position: 9, codename: 'Me', isMe: true, social: { x: 'mex' }, wins: 1, played: 2 } })
  assert.ok(html.includes('@a.ig') && html.includes('@ax') && html.includes('@mex'))
  assert.ok(!html.includes('is-icon'), 'board rows have room: both as text')
})

test('chats stay codename only', () => {
  for (const f of ['chat-thread.js', 'reconnect-chat.js']) {
    let src = ''
    try { src = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8') } catch { continue }
    assert.ok(!src.includes('socialLineHtml'), `${f} must not render usernames`)
  }
})
