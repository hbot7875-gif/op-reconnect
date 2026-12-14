// What a player pastes as a ListenBrainz / Stats.fm / Musicat name.
// settings.ts cannot be imported from node (Deno-only imports), so the pure
// stripWrapper function is lifted out of the source and run directly.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('./settings.ts', import.meta.url), 'utf8')
const m = src.match(/function stripWrapper\(input: string\): string \{([\s\S]*?)\n\}/)
const stripWrapper = new Function('input', m[1].replace(/\/\* not a URL — use as-is \*\//, ''))

test('links with or without https:// reduce to the name', () => {
  assert.equal(stripWrapper('musicat.fm/applemusictiff'), 'applemusictiff')
  assert.equal(stripWrapper('https://musicat.fm/applemusictiff'), 'applemusictiff')
  assert.equal(stripWrapper('www.musicat.fm/applemusictiff/'), 'applemusictiff')
  assert.equal(stripWrapper('listenbrainz.org/user/foo/'), 'foo')
  assert.equal(stripWrapper('stats.fm/user/bar'), 'bar')
})

test('plain names and Musicat ids are untouched', () => {
  assert.equal(stripWrapper('applemusictiff'), 'applemusictiff')
  assert.equal(stripWrapper('@soty_swim'), 'soty_swim')
  assert.equal(stripWrapper('first.last'), 'first.last')
  assert.equal(stripWrapper('5dcfd286-d6bf-4115-98c4-73ecd5601234'), '5dcfd286-d6bf-4115-98c4-73ecd5601234')
})

test('Musicat input is cleaned too, and a 400 reads as not found', () => {
  assert.match(src, /mus = stripWrapper\(mus\)\r?\n\s*const resolvedMus = await resolveMusicatId\(mus\)/)
  assert.match(src, /res\?\.status === 404 \|\| res\?\.status === 400\) return \{ error: 'musicat_user_not_found' \}/)
})
