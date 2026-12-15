import test from 'node:test'
import assert from 'node:assert/strict'

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} }
globalThis.location ??= { hash: '', search: '', pathname: '/', hostname: 'x' }
globalThis.window ??= globalThis
globalThis.document ??= { createElement: () => ({}), getElementById: () => null, addEventListener() {} }
const { existingOrNewPin } = await import('./settings-streams.js')

const api = (replies) => { const calls = []; const f = async (a) => { calls.push(a); return replies[a] }; f.calls = calls; return f }

test('an agent with a PIN sees that one; nothing is generated', async () => {
  const f = api({ getWebhookPin: { success: true, pin: 'OLD1' } })
  assert.equal((await existingOrNewPin(f)).pin, 'OLD1')
  assert.deepEqual(f.calls, ['getWebhookPin'])
})

test('a PIN is made only when the server says there is none', async () => {
  const f = api({ getWebhookPin: { success: false, error: 'no_pin' }, generateScrobblePin: { success: true, pin: 'NEW1' } })
  assert.deepEqual(await existingOrNewPin(f), { success: true, pin: 'NEW1', created: true })
})

test('a failed check never replaces a PIN', async () => {
  const f = api({ getWebhookPin: { success: false, error: 'timeout' } })
  assert.equal((await existingOrNewPin(f)).success, false)
  assert.deepEqual(f.calls, ['getWebhookPin'])
})
