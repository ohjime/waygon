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

test('Metro forwards only auth and the two driver examples with a scoped session', async t => {
  const log = []
  const port = await local(t, (req, res) => {
    log.push([req.method, req.url, req.headers.cookie, req.headers.authorization])
    if (req.url === '/api/auth/login') {
      res.setHeader('Set-Cookie', 'dispatcher_session=demo; Path=/; HttpOnly; SameSite=Strict')
    }
    if (req.url === '/api/auth/logout') {
      res.setHeader('Set-Cookie', 'dispatcher_session=; Path=/; Max-Age=0; HttpOnly')
    }
    res.writeHead(req.url === '/api/auth/logout' ? 204 : 200).end()
  })
  const metro = await local(t, authBridge((req, res) => res.end('metro'), port))
  const base = 'http://127.0.0.1:' + metro
  const headers = { 'X-Open-Wagon': 'expo-go', 'Content-Type': 'application/json' }
  const post = { method: 'POST', headers, body: '{}' }
  assert.equal(await (await fetch(base + '/status')).text(), 'metro')
  assert.equal((await fetch(base + '/api/auth/session')).status, 403)
  assert.equal((await fetch(base + '/api/auth/login', { ...post, headers: { ...headers, Origin: 'https://other.test' } })).status, 403)
  assert.equal((await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'X-Open-Wagon': 'expo-go' } })).status, 415)
  assert.equal((await fetch(base + '/api/examples/greeting', { headers })).status, 404)
  assert.equal((await fetch(base + '/api/examples/claim', { headers })).status, 404)
  assert.equal((await fetch(base + '/api/examples/nearby', post)).status, 404)
  assert.equal((await fetch(base + '/api/examples/nearby?radius=100', { headers })).status, 404)
  assert.equal((await fetch(base + '/api/examples/nearby')).status, 403)
  assert.equal((await fetch(base + '/api/auth/logout', { headers })).status, 404)
  const login = await fetch(base + '/api/auth/login', post)
  assert.equal(login.headers.get('set-cookie'), 'dispatcher_session=demo; Path=/api; HttpOnly; SameSite=Strict')
  const session = { ...headers, cookie: 'other=1; dispatcher_session=demo; ignore=2', authorization: 'ignored' }
  const upgraded = { ...session, cookie: 'dispatcher_session=legacy; ' + session.cookie }
  assert.equal((await fetch(base + '/api/auth/session', { headers: upgraded })).status, 200)
  assert.equal((await fetch(base + '/api/examples/nearby', { headers: session })).status, 200)
  assert.equal((await fetch(base + '/api/examples/claim', { ...post, headers: session })).status, 200)
  const logout = await fetch(base + '/api/auth/logout', { ...post, headers: session })
  assert.equal(logout.status, 204)
  assert.equal(logout.headers.get('set-cookie'), 'dispatcher_session=; Path=/api; Max-Age=0; HttpOnly')
  assert.deepEqual(log, [
    ['POST', '/api/auth/login', undefined, undefined],
    ['GET', '/api/auth/session', 'dispatcher_session=demo', undefined],
    ['GET', '/api/examples/nearby', 'dispatcher_session=demo', undefined],
    ['POST', '/api/examples/claim', 'dispatcher_session=demo', undefined],
    ['POST', '/api/auth/logout', 'dispatcher_session=demo', undefined],
  ])
})
