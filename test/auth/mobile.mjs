// Exercise the real Go session via the same restricted bridge used by Expo Go.
// The disposable container's synthetic fixture comes from stdin.
import { authBridge } from '../../src/driver/dev/auth-bridge.cjs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const server = createServer(authBridge((_, res) => res.writeHead(404).end(), 18190))
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const url = 'http://127.0.0.1:' + server.address().port + '/api/'
  const headers = { 'X-Open-Wagon': 'expo-go', 'Content-Type': 'application/json' }
  const email = 'driver@example.test'
  const password = readFileSync(0, 'utf8').trim()
  const session = () => fetch(url + 'auth/session', { headers })
  const nearby = () => fetch(url + 'examples/nearby', { headers })
  const post = (path, body = {}) => fetch(url + path, { method: 'POST', headers, body: JSON.stringify(body) })
  assert.equal((await session()).status, 401)
  assert.equal((await nearby()).status, 401)
  const login = await post('auth/login', { email, password })
  assert.equal(login.status, 200)
  const user = { email, role: 'Driver' }
  assert.deepEqual((await login.json()).user, user)
  const cookie = login.headers.get('set-cookie')
  assert.ok(cookie?.includes('Path=/api;') && cookie.includes('HttpOnly'))
  headers.Cookie = cookie.split(';')[0]
  assert.deepEqual((await (await session()).json()).user, user)
  const response = await nearby()
  assert.equal(response.status, 200)
  assert.deepEqual((await response.json()).drivers, [{ id: 'D1', meters: 1113 }, { id: 'D2', meters: 3340 }])
  for (let round = 0; round < 2; round++) {
    const claim = await post('examples/claim')
    assert.equal(claim.status, 200)
    const { winner, attempts } = await claim.json()
    assert.deepEqual(attempts.map(a => a.driver).sort(), ['D1', 'D2'])
    assert.deepEqual(attempts.filter(a => a.claimed).map(a => a.driver), [winner])
  }
  assert.equal((await post('auth/logout')).status, 204)
  assert.equal((await session()).status, 401)
  assert.equal((await post('examples/claim')).status, 401)
  console.log('Driver bridge passed session restore, nearby search, two claim races, logout and revoked-cookie rejection against Go.')
} finally {
  server.close()
}
