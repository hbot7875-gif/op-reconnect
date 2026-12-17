import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { sortAgentsHere, restoredPct } from './agents-here-order.js'

const a = (codename, restored, online = false, extra = {}) => ({ codename, restored, online, ...extra })
const names = (list) => list.map((x) => x.codename)

test('closest to restoring first: 91 → 79 → 55 → 49 → 40 → 4 → 0', () => {
  const server = [a('E', 40, true), a('G', 0, true), a('B', 79), a('D', 49, true), a('A', 91), a('F', 4), a('C', 55, true)]
  assert.deepEqual(sortAgentsHere(server).map(restoredPct), [91, 79, 55, 49, 40, 4, 0])
  assert.deepEqual(names(sortAgentsHere(server)), ['A', 'B', 'C', 'D', 'E', 'F', 'G'])
})

test('same progress: online first; online never outranks progress', () => {
  const list = sortAgentsHere([a('off50', 50), a('on50', 50, true), a('on10', 10, true), a('off90', 90)])
  assert.deepEqual(names(list), ['off90', 'on50', 'off50', 'on10'])
})

test('full ties keep the server order; you are sorted like everyone else', () => {
  const list = sortAgentsHere([a('X', 30, true), a('Me', 30, true, { isMe: true }), a('Y', 30, true)])
  assert.deepEqual(names(list), ['X', 'Me', 'Y'])
  assert.deepEqual(names(sortAgentsHere([a('Me', 5, false, { isMe: true }), a('Z', 60)])), ['Z', 'Me'])
})

test('odd values sort as the % the row shows', () => {
  const list = sortAgentsHere([a('none', undefined), a('str', '72'), a('over', 140), a('neg', -3, true)])
  assert.deepEqual(names(list), ['over', 'str', 'neg', 'none'])
  assert.deepEqual(sortAgentsHere(null), [])
})

test('the sheet uses it; dots, names, socials and Message buttons unchanged; no new calls', () => {
  const src = readFileSync(new URL('./screen-district.js', import.meta.url), 'utf8')
  assert.match(src, /const agents = sortAgentsHere\(data\.agents\)/)
  assert.match(src, /agent-here-dot" title="\$\{agent\.online \? 'Online now' : 'Offline'\}"/)
  assert.match(src, /socialLineHtml\(agent\.social, \{ codename: agent\.codename \}\)/)
  assert.match(src, /const message = el\('button', 'agent-here-message', 'Message'\)/)
  assert.equal((src.match(/call\('getDistrictPresence'/g) || []).length, 1)
})
