// HT Ambassador rules: link parsing (every spelling of one post gives one
// key), handles, trust, stars, captions, and the privacy guard on the wire.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parsePostUrl, cleanHandle, newVerifyCode, VERIFY_RE, mentionsHT, oembedAuthor, oembedText, ambassadorTrust, promoCaptions, ambErrorText } from './ambassador-rules.js'
import { starsFor, STAR_THRESHOLDS } from './creator-tags-rules.js'
import { ownAmbassador, tagsFromRow, LIVE_TAGS } from './community-tags-rules.js'

test('Instagram: every spelling of one post gives one key', () => {
  const keys = ['https://www.instagram.com/p/C9xYz12AbC/', 'instagram.com/reel/C9xYz12AbC?igsh=abc', 'https://m.instagram.com/reels/C9xYz12AbC/',
    'https://instagram.com/someone/p/C9xYz12AbC/?utm_source=ig_web', 'http://instagr.am/p/C9xYz12AbC', 'https://www.instagram.com/tv/C9xYz12AbC']
    .map((u) => parsePostUrl(u))
  for (const k of keys) { assert.equal(k.key, 'ig:C9xYz12AbC'); assert.equal(k.url, 'https://www.instagram.com/p/C9xYz12AbC/') }
  // Case matters in Instagram codes: a different case is a different post.
  assert.notEqual(parsePostUrl('https://www.instagram.com/p/c9xyz12abc/').key, 'ig:C9xYz12AbC')
  assert.equal(parsePostUrl('https://www.instagram.com/stories/someone/123/').error, 'ig_story')
  assert.equal(parsePostUrl('https://www.instagram.com/someone/').error, 'bad_link')
})

test('X: every spelling of one post gives one key; the username is ignored', () => {
  for (const u of ['https://x.com/army/status/1867000000000000001', 'twitter.com/someoneelse/status/1867000000000000001?s=20',
    'https://mobile.twitter.com/a/statuses/1867000000000000001', 'https://x.com/i/web/status/1867000000000000001',
    'https://fxtwitter.com/a/status/1867000000000000001/photo/1', 'https://vxtwitter.com/i/status/01867000000000000001']) {
    const p = parsePostUrl(u)
    assert.equal(p.key, 'x:1867000000000000001', u)
    assert.equal(p.url, 'https://x.com/i/status/1867000000000000001')
  }
  assert.equal(parsePostUrl('https://evil.example/x.com/a/status/1').error, 'bad_host')
  assert.equal(parsePostUrl('https://x.com.evil.example/a/status/1').error, 'bad_host')
  assert.equal(parsePostUrl('').error, 'empty')
})

test('handles, codes, oEmbed, HT mention', () => {
  assert.equal(cleanHandle('ig', '@Moon.Child_7'), 'moon.child_7')
  assert.equal(cleanHandle('x', '@Moon.Child'), null)
  assert.equal(cleanHandle('x', 'https://x.com/Army_One'), 'army_one')
  assert.match(newVerifyCode(), VERIFY_RE)
  assert.equal(oembedAuthor('https://twitter.com/Jack'), 'jack')
  assert.equal(oembedAuthor('https://evil.example/jack'), null)
  assert.match(oembedText('<blockquote><p>Streaming with <a href="#">HopeTrackers</a> 💜</p>&mdash; x</blockquote>'), /Streaming with HopeTrackers/)
  // Only the post's words count: not the author line, not a bare "HT".
  const byline = '<blockquote class="twitter-tweet"><p lang="en">just BTS</p>&mdash; HopeTrackers fan (@ht_fan) <a href="#">Dec 1</a></blockquote>'
  assert.equal(mentionsHT(oembedText(byline)), false)
  assert.equal(mentionsHT(oembedText('<blockquote><p>join me <a href="https://t.co/x">hopetrackers.org/j/AB12CD</a></p></blockquote>')), true)
  assert.equal(mentionsHT('Streaming with HopeTrackers'), true)
  assert.equal(mentionsHT('Hope Trackers is fun'), true)
  assert.equal(mentionsHT('HT city is lit, HT forever'), false)
  assert.equal(mentionsHT('just BTS'), false)
})

test('trust and stars 1/5/15/30/50', () => {
  assert.deepEqual(ambassadorTrust({ approved: 1 }), { trusted: false, reason: 'new', toGo: 2 })
  assert.equal(ambassadorTrust({ approved: 3 }).trusted, true)
  assert.equal(ambassadorTrust({ approved: 9, rejected30: 3 }).reason, 'paused')
  assert.equal(ambassadorTrust({ approved: 9, reviewAll: true }).reason, 'review_all')
  assert.deepEqual(STAR_THRESHOLDS.ambassador, [1, 5, 15, 30, 50])
  assert.deepEqual([0, 1, 4, 5, 15, 30, 49, 50].map((n) => starsFor('ambassador', n)), [0, 1, 1, 2, 3, 4, 4, 5])
  const own = ownAmbassador({ ambassador_n: 7 })
  assert.equal(own.stars, 2); assert.equal(own.next.need, 15)
  assert.ok(LIVE_TAGS.includes('ambassador'))
  assert.equal(tagsFromRow({ agent_no: 'A', ambassador_n: 5 }).ambassador?.stars, 2)
  for (const c of promoCaptions('https://hopetrackers.org/j/AB12CD')) { assert.match(c, /hopetrackers\.org\/j\/AB12CD/); assert.doesNotMatch(c, /https:/) }
  assert.equal(typeof ambErrorText('duplicate'), 'string')
})

test('privacy: no agent numbers or handles in Hub output', () => {
  const src = readFileSync(new URL('./ambassador.ts', import.meta.url), 'utf8')
  const hub = src.slice(src.indexOf('export async function getAmbassadorHub'), src.indexOf('export async function reportAmbassadorPost'))
  const ret = hub.slice(hub.indexOf('const posts = page'))
  assert.doesNotMatch(ret, /[{,]\s*(agentNo|agent_no|author_handle|handle)\s*:/)
})
