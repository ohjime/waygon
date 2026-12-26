import assert from 'node:assert/strict'
import test from 'node:test'
import { browserClient } from '../src/core/clients/http.ts'
import { createAuthProvider } from '../src/core/providers/auth.ts'
import { createAuthRepository } from '../src/core/repositories/auth.ts'

const auth = createAuthRepository(createAuthProvider(browserClient))
test('only a confirmed Dispatcher Admin session opens rides', async (t) => {
  const identity = (role: string) => Response.json({ user: { username: 'operator', role } })
  const responses = [
    identity('Dispatcher Admin'),
    identity('Driver'),
    new Response(null, { status: 401 }),
    new Response(null, { status: 403 }),
    Response.json({ user: {} }),
    new Response(null, { status: 503 }),
    new Response('bad'),
  ]
  const fetch = t.mock.method(globalThis, 'fetch', async () => responses.shift())
  for (const state of [
    'signedIn',
    'signedOut',
    'signedOut',
    'signedOut',
    'unavailable',
    'unavailable',
    'unavailable',
  ]) {
    assert.equal(await auth.session(), state)
  }
  const [path, options] = fetch.mock.calls[0].arguments
  assert.equal(path, '/api/auth/session')
  assert.equal(options?.method, 'GET')
  assert.equal(options?.credentials, 'same-origin')
  assert.equal(options?.cache, 'no-store')
})

test('logout distinguishes a failed request from an incomplete provider sign-out', async (t) => {
  const responses = [
    new Response(null, { status: 204 }),
    Response.json({ ssoEnded: false }),
    new Response(null, { status: 503 }),
  ]
  const mock = t.mock.method(globalThis, 'fetch', async () => {
    if (!responses.length) throw new Error('offline')
    return responses.shift()
  })
  for (const result of ['done', 'localOnly', 'failed', 'failed']) assert.equal(await auth.logout(), result)
  const [path, options] = mock.mock.calls[0].arguments
  assert.equal(path, '/api/auth/logout')
  assert.equal(options?.method, 'POST')
})
