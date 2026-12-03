// The bell's Team GC count (lib-team-unread.js): grouped, own side only,
// silent while reading, cleared on open, and never brought back by a reply
// that left before the chat was read.
import test from 'node:test'
import assert from 'node:assert/strict'
import { syncLibTeamUnread, setLibTeamReading, libTeamUnread, libTeamUnreadCapped, onLibTeamUnread, _resetLibTeamUnread } from './lib-team-unread.js'

// No doorbell in tests: topic null (no socket is opened).
const view = (unread, team = 'love') => ({ enabled: true, me: { team }, teamChat: { topic: null, unread, open: true } })

test('one grouped count from the event view; none without a side', () => {
  _resetLibTeamUnread()
  const seen = []
  onLibTeamUnread((n) => seen.push(n))
  syncLibTeamUnread(view(3))
  assert.equal(libTeamUnread(), 3)
  syncLibTeamUnread(view(3)) // unchanged: no repaint
  syncLibTeamUnread(view(5))
  assert.deepEqual(seen, [3, 5])
  syncLibTeamUnread({ enabled: true, me: { team: null }, teamChat: null })
  assert.equal(libTeamUnread(), 0)
  syncLibTeamUnread({ enabled: false })
  assert.equal(libTeamUnread(), 0)
  assert.equal(libTeamUnreadCapped(10), '10+')
  assert.equal(libTeamUnreadCapped(4), '4')
})

test('reading the chat clears the bell and keeps it quiet; a stale reply cannot bring it back', () => {
  _resetLibTeamUnread()
  syncLibTeamUnread(view(4))
  const before = Date.now() - 5_000 // a request sent before the chat was read
  setLibTeamReading(true)
  assert.equal(libTeamUnread(), 0)
  syncLibTeamUnread(view(6)) // arrives while reading
  assert.equal(libTeamUnread(), 0)
  setLibTeamReading(false)
  assert.equal(libTeamUnread(), 0)
  syncLibTeamUnread(view(4), before) // left before the read: ignored
  assert.equal(libTeamUnread(), 0)
  syncLibTeamUnread(view(1), Date.now() + 1) // a fresh view: counts
  assert.equal(libTeamUnread(), 1)
})
