import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  tagsFromRow, chosenTags, rankingPins, ownConnector, cleanCardTags, cleanRefCode, cleanAnyCode, newRefCode, refLink, referralState, REF_RE,
} from './community-tags-rules.js'
import { skinUnlocked, publicCardView } from './agent-card-rules.js'

const row = { badge_n: 101, playlist_n: 7, connector_q: 11, connector_p: 4, connector_f: 1 }

test('summary row → tags with stars (connector 1/5/10/25/50); admin hidden', () => {
  const t = tagsFromRow(row, 'AGENT042')
  assert.deepEqual(t.connector, { stars: 3, count: 11, gold: false })
  assert.equal(t.badge.stars, 4)
  assert.deepEqual(tagsFromRow({ connector_q: 50 }, 'AGENT042').connector, { stars: 5, count: 50, gold: true })
  assert.deepEqual(tagsFromRow({ connector_q: 0, connector_p: 3 }, 'AGENT042'), {})
  assert.deepEqual(tagsFromRow(row, 'AGENT000'), {})
  assert.deepEqual(tagsFromRow(null, 'AGENT042'), {})
})

test('card shows up to 4 chosen tags; Rankings the first 2', () => {
  const t = tagsFromRow(row, 'AGENT042')
  assert.deepEqual(chosenTags(t, null), ['badge', 'connector', 'playlist'])
  assert.deepEqual(chosenTags(t, ['playlist', 'guide', 'connector']), ['playlist', 'connector'], 'unearned tags drop out')
  assert.deepEqual(chosenTags(t, []), [], 'empty = show none')
  const four = { ...t, guide: { stars: 1, count: 1 } }
  assert.deepEqual(chosenTags(four, ['playlist', 'guide', 'badge', 'connector']), ['playlist', 'guide', 'badge', 'connector'], 'all 4 chosen tags show')
  assert.equal(chosenTags(four, null).length, 4)
  assert.deepEqual(rankingPins(t, ['connector', 'playlist', 'badge']), [['c', 3], ['p', 2]])
  assert.equal(rankingPins({}, null), null)
  assert.deepEqual(cleanCardTags(['badge', 'badge', 'x']), ['badge'], 'duplicates and unknown tags dropped')
  assert.deepEqual(cleanCardTags(['connector', 'badge']), ['connector', 'badge'])
  assert.deepEqual(cleanCardTags(['badge', 'playlist', 'connector', 'guide', 'partner']), ['badge', 'playlist', 'connector', 'guide'], 'kept to 4')
})

test('connector progress for the owner', () => {
  const c = ownConnector(row)
  assert.deepEqual({ q: c.qualified, p: c.pending, r: c.review, t: c.total, s: c.stars }, { q: 11, p: 4, r: 1, t: 16, s: 3 })
  assert.deepEqual(c.next && [c.next.stars, c.next.need, c.next.toGo], [4, 25, 14])
  assert.equal(ownConnector(null).total, 0)
})

test('codes and links', () => {
  for (let i = 0; i < 50; i++) assert.match(newRefCode(), REF_RE)
  assert.equal(cleanRefCode(' gh7k2qx '), 'GH7K2QX')
  assert.equal(cleanRefCode('GH7K2Q0'), null, 'no 0/O/1/I')
  assert.equal(cleanAnyCode('k7mq4p'), 'K7MQ4P', 'LOVE IS BLIND? codes still work')
  assert.equal(refLink('GH7K2QX'), 'https://hopetrackers.org/j/GH7K2QX')
  assert.equal(referralState('flagged'), 'review')
  assert.equal(referralState('pending'), 'home_base')
})

test('Purple / Golden Connection open at Connector 3★ / 5★ only', () => {
  assert.equal(skinUnlocked('connection-purple', { connectorStars: 2 }), false)
  assert.equal(skinUnlocked('connection-purple', { connectorStars: 3 }), true)
  assert.equal(skinUnlocked('connection-gold', { connectorStars: 4, championPro: true, restored: 99 }), false)
  assert.equal(skinUnlocked('connection-gold', { connectorStars: 5 }), true)
  const v = publicCardView({ player: { codename: 'X', card_key: 'k' }, tags: { connector: { stars: 3, count: 11 } }, shown: ['connector'] })
  assert.deepEqual(v.shown, ['connector'])
  assert.equal(JSON.stringify(v).includes('agent_no'), false)
})
