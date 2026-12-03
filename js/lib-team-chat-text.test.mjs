// Team GC rendering helpers: mentions shown by current codename (escaped),
// and the @ list (own side, never yourself, codename or username search).
import test from 'node:test'
import assert from 'node:assert/strict'
import { bodyHtml, textHtml, mentionMatches } from './lib-team-chat-text.js'

test('mentions render as the current codename in lavender; the rest is escaped', () => {
  const m = { body: 'go @Golden Hour <b>now</b>', mentions: [{ pos: 3, len: 12, name: 'Golden Hour 7', me: true }] }
  assert.equal(bodyHtml(m), 'go <span class="th-mention is-me">@Golden Hour 7</span> &lt;b&gt;now&lt;/b&gt;')
  assert.equal(bodyHtml({ body: 'a <i>' }), 'a &lt;i&gt;')
  // A bad offset is ignored, never mangles the text.
  assert.equal(bodyHtml({ body: 'hello', mentions: [{ pos: 9, len: 3, name: 'X' }] }), 'hello')
  assert.equal(bodyHtml({ body: 'x<y', mentions: [{ pos: 0, len: 1, name: '<b>' }] }), 'x&lt;y')
})

test('the @ list: own teammates with a key, not yourself; codename, Instagram or X', () => {
  const team = [
    { key: 'a', codename: 'Moonlit Comet', mine: true },
    { key: 'b', codename: 'Golden Hour', instagram: 'golden.hour.jk' },
    { key: 'c', codename: 'Spring Day', x: 'springday_x' },
    { key: null, codename: 'No Key' },
    { key: 'd', codename: 'Hope World' },
  ]
  assert.deepEqual(mentionMatches(team, '').map((m) => m.key), ['b', 'd', 'c'])
  assert.deepEqual(mentionMatches(team, 'gold').map((m) => m.key), ['b'])
  assert.deepEqual(mentionMatches(team, 'goldenhour').map((m) => m.key), ['b'])
  assert.deepEqual(mentionMatches(team, 'springday_').map((m) => m.key), ['c'])
  assert.deepEqual(mentionMatches(team, 'moon').map((m) => m.key), [])
})

test('Spotify and Apple Music links are tappable, labelled and escaped; nothing else links', () => {
  const sp = 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=a&b=1'
  assert.equal(textHtml(`go ${sp} now`), `go <a class="th-link" href="https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=a&amp;b=1" target="_blank" rel="noopener noreferrer"><span aria-hidden="true">♫</span>Spotify playlist</a> now`)
  assert.match(textHtml('https://music.apple.com/in/album/golden/1754817321?i=1754817327'), />Apple Music song<\/a>$/)
  assert.match(textHtml('https://open.spotify.com/track/4iV5W9uYEdYUVa79Axb7Rh'), /Spotify song/)
  assert.equal(textHtml('https://evil.com/x <b>'), 'https://evil.com/x &lt;b&gt;')
  assert.equal(textHtml('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M"><script>').includes('<script>'), false)
  // With a mention in the same message.
  const html = bodyHtml({ body: `@Golden Hour ${sp}`, mentions: [{ pos: 0, len: 12, name: 'Golden Hour' }] })
  assert.match(html, /^<span class="th-mention">@Golden Hour<\/span> <a class="th-link"/)
})
