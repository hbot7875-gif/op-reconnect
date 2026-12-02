// Quest share links: the district leads the title and description, the
// button opens that district's Quest whatever state the Quest is in, and
// links shared before the district was recorded keep working as before.
import test from 'node:test'
import assert from 'node:assert/strict'
import { questLanding } from '../worker/index.js'
import { publicQuest } from '../supabase/functions/op-reconnect/lib/quest-share-rules.js'
import { rememberDistrictLink, takeDistrictLink, withoutDistrictLink } from './share-deeplink.js'

const place = { districtId: 'mono-puple-sky-overlook', districtName: 'Puple Sky Overlook', wardId: 'mono' }
const page = (o = {}) => questLanding({ id: 'x', kind: 'quest', data: publicQuest({ title: 'My You / Still With You', countingType: 'pooled', progress: 96, target: 250, joined: 1, capacity: 3, availableSeats: 2, ...place, ...o }) }, 'AAAAAAAAAAAAAAAAAAAAAA')
const meta = (html, k) => (html.match(new RegExp(`<meta (?:property|name)="${k}" content="([^"]*)"`)) || [])[1]
const action = (html) => (html.match(/<a class="action" href="([^"]*)">([^<]*)</) || []).slice(1)
const JOIN = '/game?screen=district&amp;d=mono-puple-sky-overlook&amp;focus=quest'

test('the district leads the link title and description, on X too', () => {
  const html = page()
  assert.equal(meta(html, 'og:title'), 'Puple Sky Overlook · ReConnect Quest')
  assert.equal(meta(html, 'og:description'), 'My You / Still With You · 96 / 250 streams together · 2 spots open')
  assert.equal(meta(html, 'twitter:title'), meta(html, 'og:title'))
  assert.equal(meta(html, 'twitter:description'), meta(html, 'og:description'))
})

test('open, full and completed Quests all link to the district', () => {
  assert.deepEqual(action(page()), [JOIN, 'JOIN THE QUEST'])
  assert.deepEqual(action(page({ joined: 3, availableSeats: 0 })), [JOIN, 'SEE THE QUEST'])
  assert.deepEqual(action(page({ progress: 250, joined: 3, availableSeats: 0, complete: true })), [JOIN, 'SEE THE QUEST'])
})

test('older links (no district recorded) are unchanged', () => {
  const html = questLanding({ id: 'y', kind: 'quest', data: publicQuest({ title: 'Haegeum', countingType: 'pooled', progress: 3, target: 100, joined: 1, capacity: 2, availableSeats: 1 }) }, 'BBBBBBBBBBBBBBBBBBBBBB')
  assert.equal(meta(html, 'og:title'), 'Haegeum · ReConnect Quest')
  assert.deepEqual(action(html), ['/', 'DISCOVER RECONNECT'])
})

test('only plain slugs can become a district or ward id', () => {
  assert.equal(publicQuest({ title: 't', districtId: '../admin', districtName: 'x' }).districtId, undefined)
  assert.equal(publicQuest({ title: 't', districtId: 'mono-a', districtName: 'x', wardId: 'BAD WARD' }).wardId, '')
})

test('the deep link is kept through sign-in, opened once, and ignores junk', () => {
  const store = new Map()
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }
  assert.deepEqual(rememberDistrictLink('?screen=district&d=mono-puple-sky-overlook&focus=quest', storage), { districtId: 'mono-puple-sky-overlook', focus: 'quest' })
  assert.equal(withoutDistrictLink('https://hopetrackers.org/game?screen=district&d=mono-puple-sky-overlook&focus=quest&inv=abc'), '/game?inv=abc')
  for (const status of ['active', 'restored', 'available', 'locked']) {
    rememberDistrictLink('?screen=district&d=mono-puple-sky-overlook&focus=quest', storage)
    assert.deepEqual(takeDistrictLink({ map: { districts: [{ id: 'mono-puple-sky-overlook', wardId: 'mono', status }] } }, storage),
      { wardId: 'mono', districtId: 'mono-puple-sky-overlook', focus: 'quest' })
  }
  assert.equal(takeDistrictLink({ map: { districts: [] } }, storage), null, 'taken once')
  assert.equal(rememberDistrictLink('?screen=district&d=%3Cscript%3E', storage), null)
  rememberDistrictLink('?screen=district&d=gone-district', storage)
  assert.equal(takeDistrictLink({ map: { districts: [] } }, storage), null, 'unknown district: stay on the City')
  assert.equal(rememberDistrictLink('?screen=resources', storage), null, 'other links untouched')
})
