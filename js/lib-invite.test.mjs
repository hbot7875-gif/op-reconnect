// LOVE IS BLIND? invite links: kept on the device until sign-up, sent once.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { rememberLibInvite, readLibInvite, libInviteUrl } from './lib-invite.js'

function mem() { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) } }

test('an ?inv= code is kept and read back; junk is ignored', () => {
  const s = mem()
  assert.equal(rememberLibInvite('?inv=k7mq4p', s, 1000), 'K7MQ4P')
  assert.equal(readLibInvite(s, 2000), 'K7MQ4P')
  assert.equal(rememberLibInvite('?inv=<script>', s, 3000), null)
  assert.equal(readLibInvite(s, 4000), 'K7MQ4P', 'a bad code never replaces a good one')
})

test('a remembered code expires after three weeks', () => {
  const s = mem()
  rememberLibInvite('?inv=K7MQ4P', s, 0)
  assert.equal(readLibInvite(s, 21 * 86_400_000 + 1), null)
})

test('no storage never breaks sign-up', () => {
  const broken = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') } }
  assert.equal(rememberLibInvite('?inv=K7MQ4P', broken), 'K7MQ4P')
  assert.equal(readLibInvite(broken), null)
})

test('invite URLs carry only a valid code', () => {
  assert.equal(libInviteUrl('K7MQ4P'), 'https://hopetrackers.org/love-is-blind?inv=K7MQ4P')
  assert.equal(libInviteUrl('nope!'), 'https://hopetrackers.org/love-is-blind')
})

test('the game keeps the code at boot and sign-up sends it', () => {
  const main = readFileSync(new URL('./main.js', import.meta.url), 'utf8')
  assert.match(main, /rememberLibInvite\(location\.search, localStorage\)/)
  const auth = readFileSync(new URL('./ui-auth.js', import.meta.url), 'utf8')
  // The remembered code fills the (optional, editable) invite field, and
  // the field's value is what sign-up sends.
  assert.match(auth, /invite\.value = readRef\(\) \|\| readLibInvite\(\) \|\| ''/)
  assert.match(auth, /inviteCode: cleanAnyCode\(code\) \|\| null,/)
  const server = readFileSync(new URL('../supabase/functions/op-reconnect/lib/auth.ts', import.meta.url), 'utf8')
  assert.match(server, /const invite = code && LIB_CODE_RE\.test\(code\) \? await attributeLibInvite\(supabase, agentNo, code\) : null/)
  assert.match(server, /if \(code\) await attributeReferral\(supabase, agentNo, code\)/)
  assert.match(server, /invite: \{ attributed: !!invite\.attributed, reason: invite\.reason \|\| null \}/)
})
