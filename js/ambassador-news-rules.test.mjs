import { test } from 'node:test'
import assert from 'node:assert/strict'
import { unseenNews, newestAt, newsLine } from './ambassador-news-rules.js'
import { ambassadorNewsFor } from '../supabase/functions/op-reconnect/lib/ambassador-news-rules.js'

const e = (i, a, c, p, at, bw = []) => ({ i, a, c, p, at, bw })

test('server list: never the author, never a blocked author, no agent numbers out', () => {
  const list = [e('p3', 'AGENT010', 'Moonchild', 'ig', '2026-12-14T10:00:00Z'), e('p2', 'AGENT011', 'Koya', 'x', '2026-12-14T09:00:00Z', ['AGENT012']),
    e('p1', 'AGENT012', 'Mochi', 'ig', '2026-12-14T08:00:00Z')]
  assert.deepEqual(ambassadorNewsFor(list, 'AGENT010').map((n) => n.i), ['p2', 'p1'])
  assert.deepEqual(ambassadorNewsFor(list, 'AGENT012').map((n) => n.i), ['p3'])
  assert.ok(ambassadorNewsFor(list, 'AGENT099').every((n) => !('a' in n) && !('bw' in n)))
})

test('device: only posts after the seen time, grouped into one line', () => {
  const news = [{ i: 'p3', c: 'Moonchild', p: 'ig', at: '2026-12-14T10:00:00Z' }, { i: 'p2', c: 'Koya', p: 'x', at: '2026-12-14T09:00:00Z' },
    { i: 'p1', c: 'Mochi', p: 'ig', at: '2026-12-14T08:00:00Z' }]
  assert.deepEqual(unseenNews(news, '2026-12-14T08:30:00Z').map((n) => n.i), ['p3', 'p2'])
  assert.equal(unseenNews(news, newestAt(news)).length, 0)
  assert.equal(newsLine([news[0]]), "Moonchild shared a new post about HopeTrackers on Instagram. Let's help it reach more ARMYs. 💜")
  assert.equal(newsLine(news), "Moonchild, Koya and 1 more shared 3 new posts about HopeTrackers on Instagram and X. Let's help them reach more ARMYs. 💜")
})
