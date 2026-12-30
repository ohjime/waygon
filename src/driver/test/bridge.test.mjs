import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import test from 'node:test'
import { authBridge } from '../dev/auth-bridge.cjs'

async function local(t, handler) {
  const server = createServer(handler).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  return server.address().port
}

test('Metro forwards only authorized app routes with a scoped session', async (t) => {
  const log = []
  const activity = []
  const port = await local(t, (req, res) => {
    if (req.headers['waygon-driver-activity']) activity.push([req.url, req.headers['waygon-driver-activity']])
    log.push([req.method, req.url, req.headers.cookie, req.headers.authorization])
    if (req.url === '/api/auth/device') {
      res.setHeader('Set-Cookie', 'waygon_device=challenge; Path=/; HttpOnly; SameSite=Lax')
    }
    if (req.url === '/api/auth/device/poll') {
      res.setHeader('Set-Cookie', [
        'waygon_device=; Path=/; Max-Age=0; HttpOnly',
        'waygon_session=demo; Path=/; HttpOnly; SameSite=Lax',
        'other=ignored; Path=/;',
      ])
    }
    if (req.url === '/api/auth/logout') {
      res.setHeader('Set-Cookie', 'waygon_session=; Max-Age=0; HttpOnly; path=/')
    }
    res.writeHead(req.url === '/api/auth/logout' ? 204 : 200).end()
  })
  const metro = await local(
    t,
    authBridge((req, res) => res.end('metro'), port),
  )
  const base = 'http://127.0.0.1:' + metro
  const headers = { 'X-Waygon': 'expo-go', 'Content-Type': 'application/json' }
  const post = { method: 'POST', headers, body: '{}' }
  assert.equal(await (await fetch(base + '/status')).text(), 'metro')
  assert.equal((await fetch(base + '/api/auth/session')).status, 403)
  assert.equal(
    (await fetch(base + '/api/auth/device', { ...post, headers: { ...headers, Origin: 'https://other.test' } }))
      .status,
    403,
  )
  assert.equal(
    (await fetch(base + '/api/auth/device', { method: 'POST', headers: { 'X-Waygon': 'expo-go' } })).status,
    415,
  )
  assert.equal((await fetch(base + '/api/examples/greeting', { headers })).status, 404)
  assert.equal((await fetch(base + '/api/examples/claim', { headers })).status, 404)
  assert.equal((await fetch(base + '/api/examples/nearby', post)).status, 404)
  assert.equal((await fetch(base + '/api/examples/nearby?radius=100', { headers })).status, 404)
  assert.equal((await fetch(base + '/api/examples/nearby')).status, 403)
  assert.equal((await fetch(base + '/api/auth/logout', { headers })).status, 404)
  const login = await fetch(base + '/api/auth/device', {
    ...post,
    headers: { ...headers, 'Content-Type': 'application/json; charset=UTF-8' },
  })
  assert.equal(login.headers.get('set-cookie'), 'waygon_device=challenge; Path=/api; HttpOnly; SameSite=Lax')
  const poll = await fetch(base + '/api/auth/device/poll', {
    ...post,
    headers: { ...headers, cookie: 'waygon_device=challenge' },
  })
  assert.deepEqual(poll.headers.getSetCookie(), [
    'waygon_device=; Path=/api; Max-Age=0; HttpOnly',
    'waygon_session=demo; Path=/api; HttpOnly; SameSite=Lax',
  ])
  const session = { ...headers, cookie: 'other=1; waygon_session=demo; ignore=2', authorization: 'ignored',
    'Waygon-Driver-Activity': 'foreground' }
  const upgraded = { ...session, cookie: 'unrelated=legacy; ' + session.cookie }
  assert.equal((await fetch(base + '/api/auth/session', { headers: upgraded })).status, 200)
  assert.equal((await fetch(base + '/api/examples/nearby', { headers: session })).status, 200)
  assert.equal((await fetch(base + '/api/examples/claim', { ...post, headers: session })).status, 200)
  for (const route of [
    '/api/driver/work?debug=true',
    '/api/driver/rides/id/claim',
    '/api/driver/rides/RES-OW1001/cancel',
    '/api/driver/rides/RES-OW1001/claim?query=x',
    '/api/driver/rides/RES-OW1001%2Fprogress',
    '/api/dispatch/rides',
    '/api/driver/work',
  ]) {
    assert.equal((await fetch(base + route, { ...post, headers: session })).status, 404)
  }
  assert.equal((await fetch(base + '/api/driver/presence', { headers: session })).status, 404)
  assert.equal((await fetch(base + '/api/driver/work', { headers: session })).status, 200)
  assert.equal((await fetch(base + '/api/driver/presence', { ...post, headers: session })).status, 200)
  for (const action of ['claim', 'progress', 'close']) {
    const route = base + '/api/driver/rides/RES-OW1001/' + action
    assert.equal((await fetch(route, { headers: session })).status, 404)
    assert.equal((await fetch(route, { ...post, headers: session })).status, 200)
  }
  const logout = await fetch(base + '/api/auth/logout', { ...post, headers: session })
  assert.equal(logout.status, 204)
  assert.deepEqual(activity, [['/api/auth/session', 'foreground']])
  assert.equal(logout.headers.get('set-cookie'), 'waygon_session=; Max-Age=0; HttpOnly; Path=/api')
  assert.deepEqual(log, [
    ['POST', '/api/auth/device', undefined, undefined],
    ['POST', '/api/auth/device/poll', 'waygon_device=challenge', undefined],
    ['GET', '/api/auth/session', 'waygon_session=demo', undefined],
    ['GET', '/api/examples/nearby', 'waygon_session=demo', undefined],
    ['POST', '/api/examples/claim', 'waygon_session=demo', undefined],
    ['GET', '/api/driver/work', 'waygon_session=demo', undefined],
    ['POST', '/api/driver/presence', 'waygon_session=demo', undefined],
    ['POST', '/api/driver/rides/RES-OW1001/claim', 'waygon_session=demo', undefined],
    ['POST', '/api/driver/rides/RES-OW1001/progress', 'waygon_session=demo', undefined],
    ['POST', '/api/driver/rides/RES-OW1001/close', 'waygon_session=demo', undefined],
    ['POST', '/api/auth/logout', 'waygon_session=demo', undefined],
  ])
})

test('only exact driver routes, expected methods and numeric offsets pass through Metro', async (t) => {
  const seen = []
  const port = await local(t, (req, res) => {
    seen.push([req.method, req.url])
    res.writeHead(200).end()
  })
  const metro = await local(
    t,
    authBridge((_req, res) => res.writeHead(404).end(), port),
  )
  const headers = { 'X-Waygon': 'expo-go', 'Content-Type': 'application/json' }
  const allowed = [
    ['PUT', 'profile'],
    ['PUT', 'push'],
    ['GET', 'profile'],
    ['GET', 'history?offset=25'],
    ['GET', 'push'],
    ['GET', 'rides/RES-OW77/thread'],
    ...['actions', 'bill-preview', 'messages', 'rating'].map((k) => ['POST', 'rides/RES-OW77/' + k]),
  ]
  const root = 'http://127.0.0.1:' + metro + '/api/driver/'
  for (const [method, path] of allowed)
    assert.equal((await fetch(root + path, { headers, method })).status, 200)
  for (const [method, path] of [
    ['DELETE', 'profile'],
    ['POST', 'profile'],
    ['GET', 'history?offset=-1'],
    ['PUT', 'push?token=x'],
    ['GET', 'history?offset=25&x=2'],
    ['POST', 'rides/RES-OW77/thread'],
    ['GET', 'rides/RES-OW77/messages'],
    ['PUT', 'rides/RES-OW77/close'],
  ]) {
    assert.equal((await fetch(root + path, { headers, method })).status, 404)
  }
  assert.equal(
    (await fetch(root + 'push', { method: 'PUT', headers: { ...headers, Origin: 'https://outside.test' } }))
      .status,
    403,
  )
  assert.equal(
    (await fetch(root + 'profile', { method: 'PUT', headers: { 'X-Waygon': 'expo-go' } })).status,
    415,
  )
  assert.deepEqual(
    seen,
    allowed.map(([method, path]) => [method, '/api/driver/' + path]),
  )
})
