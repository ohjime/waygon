import assert from 'node:assert/strict'
import test from 'node:test'
import { restoredSession, createAuthProvider, createAuthRepository, type User } from '@open-wagon/shared/core/auth'
import { canSubmit, loginReducer, emptyLogin } from '@open-wagon/shared/features/auth/login'
import { browserClient } from '../src/core/clients/http.ts'

const authRepository = createAuthRepository(createAuthProvider(browserClient))
const user: User = { email: 'demo@example.test', role: 'Dispatcher Admin' }

test('session recovery distinguishes signed out, signed in, and unavailable', () => {
  assert.deepEqual(restoredSession({ error: 'rejected' }), { status: 'signedOut' })
  assert.deepEqual(restoredSession({ error: 'unavailable' }), { status: 'unavailable' })
  assert.deepEqual(restoredSession({ user }), { status: 'signedIn', user })
})

test('login blocks incomplete and duplicate submissions and clears errors on edit', () => {
  assert.equal(canSubmit(emptyLogin), false)
  const edited = loginReducer(emptyLogin, { type: 'changed', field: 'email', value: user.email })
  assert.equal(canSubmit(edited), false)
  const ready = loginReducer(edited, { type: 'changed', field: 'password', value: 'sample' })
  assert.equal(canSubmit(ready), true)
  const sending = loginReducer(ready, { type: 'submitted' })
  assert.equal(canSubmit(sending), false)
  assert.equal(loginReducer(sending, { type: 'submitted' }), sending)
  const failed = loginReducer(sending, { type: 'failed', error: 'rejected' })
  assert.equal(failed.email, user.email)
  assert.equal(failed.password, '')
  assert.equal(failed.error, 'rejected')
  const retry = loginReducer(failed, { type: 'changed', field: 'password', value: 'next' })
  assert.equal(retry.error, undefined)
  assert.equal(canSubmit(retry), true)
})

test('login sends just the two fields, preserving password whitespace', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ user }))
  const result = await authRepository.login({ ...emptyLogin, email: ' ' + user.email, password: ' test ' })
  assert.deepEqual(result, { user })
  const [path, options] = fetch.mock.calls[0].arguments
  assert.equal(path, '/api/auth/login')
  assert.equal(options?.method, 'POST')
  assert.equal(options?.credentials, 'same-origin')
  assert.equal(options?.cache, 'no-store')
  assert.deepEqual(JSON.parse(String(options?.body)), { email: user.email, password: ' test ' })
})

test('one provider works with an injected transport and one repository owns the dispatcher role', async () => {
  const provider = createAuthProvider(async (path, options) => {
    assert.equal(path, '/api/auth/session')
    assert.equal(options.method, 'GET')
    return Response.json({ user: { ...user, role: 'Driver' } })
  })
  assert.deepEqual(await provider.session(), { ...user, role: 'Driver' })
  assert.deepEqual(await createAuthRepository(provider).session(), { error: 'rejected' })
})

test('the repository fails closed on malformed data or the wrong role', async t => {
  const responses = [Response.json({}), Response.json({ user: { ...user, role: 'Driver' } }), new Response('invalid')]
  t.mock.method(globalThis, 'fetch', async () => responses.shift())
  for (const error of ['unavailable', 'rejected', 'unavailable']) assert.deepEqual(await authRepository.session(), { error })
})

test('repository distinguishes rejection, throttling and transport errors', async t => {
  const responses = [401, 429, 500]
  t.mock.method(globalThis, 'fetch', async () => {
    if (!responses.length) throw new Error('offline')
    return new Response(null, { status: responses.shift() })
  })
  for (const error of ['rejected', 'limited', 'unavailable', 'unavailable']) {
    assert.deepEqual(await authRepository.session(), { error })
  }
})

test('logout only clears the screen after confirmation or an expired session', async t => {
  const statuses = [204, 401, 503]
  t.mock.method(globalThis, 'fetch', async () => {
    if (!statuses.length) throw new Error('offline')
    return new Response(null, { status: statuses.shift() })
  })
  for (const expected of [true, true, false, false]) {
    assert.equal(await authRepository.logout(), expected)
  }
})
