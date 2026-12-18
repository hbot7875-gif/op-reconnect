import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  GUIDES, PROMO_SLIDES, BEGINNER_QA, guideSrc, refCodeFromLink, stampText, guideCaption, guideFileName, cleanGuideCode,
} from './visual-guides-rules.js'

const pub = (p) => fileURLToPath(new URL(`../public${p}`, import.meta.url))

test('every slide of every tutorial exists once per format', () => {
  const all = new Set([...GUIDES.flatMap((g) => g.slides), ...PROMO_SLIDES.map((p) => p.slide)])
  for (const s of all) for (const f of ['post', 'story']) assert.ok(existsSync(pub(guideSrc(s, f))), `${s}-${f}`)
})

test('the Backup Pass guide is listed everywhere the shared guides are', () => {
  const g = GUIDES.find((x) => x.id === 'backup')
  assert.equal(g?.title, 'How to use a Backup Pass')
  assert.equal(g.slides.length, 9)
  // Guide chats store "guide-<id>" (isKitId: [a-z0-9]{1,20}).
  assert.match(`guide-${g.id}`, /^guide-[a-z0-9]{1,20}$/)
  assert.ok(PROMO_SLIDES.some((p) => p.slide === 'backup-8'), 'flowchart in the Promotion Kit')
})

test('slide paths only come from slide names', () => {
  assert.equal(guideSrc('play-3', 'story'), '/guides/play-3-story.jpg')
  assert.equal(guideSrc('play-3', 'weird'), '/guides/play-3-post.jpg')
  assert.equal(guideSrc('../x', 'post'), null)
})

test('invite code: from the link, stamped, captioned', () => {
  assert.equal(refCodeFromLink('https://hopetrackers.org/j/AB3CDEF'), 'AB3CDEF')
  assert.equal(refCodeFromLink('https://hopetrackers.org/?ref=AB3CDEF'), null)
  assert.equal(cleanGuideCode(' ab3cdef '), 'AB3CDEF')
  assert.equal(cleanGuideCode('<b>'), null)
  assert.deepEqual(stampText('AB3CDEF'), { kicker: 'NEW TO HT? SIGN UP WITH MY CODE', main: 'AB3CDEF', link: 'hopetrackers.org/j/AB3CDEF' })
  assert.equal(stampText(null).link, 'hopetrackers.org')
  assert.match(guideCaption('How to play ReConnect', 'AB3CDEF'), /hopetrackers\.org\/j\/AB3CDEF$/)
  assert.doesNotMatch(guideCaption('X', null), /\/j\//)
  assert.equal(guideFileName('How to play ReConnect', 2, 'story'), 'ht-how-to-play-reconnect-3-story.jpg')
})

test('the beginner answers state the real rules', () => {
  const text = BEGINNER_QA.map((x) => x.a).join(' ')
  for (const rule of ['7 days', '20 album goal streams', '+2 hours', '+10 hours', '14 days dark', 'every 14 days', 'Auto Feed doesn’t count']) assert.ok(text.includes(rule), rule)
})
