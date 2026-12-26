// Exercise the real Expo middleware with an independent HTTP cookie jar.
// The system browser approves the code and never shares its cookies with the app.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { authBridge } from './auth-bridge.cjs'

export async function checkDriver(browser, port, issuer, signIn, checkRides) {
  const proxy = createServer(authBridge((req, res) => res.writeHead(404).end(), port))
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  const origin = 'http://127.0.0.1:' + proxy.address().port
  const system = await browser.newContext()
  const native = await browser.newContext({ extraHTTPHeaders: { 'X-Waygon': 'expo-go' } })
  const get = path => native.request.get(origin + path)
  const post = (path, data = {}) => native.request.post(origin + path, { data })
  try {
    const page = await system.newPage()
    page.setDefaultTimeout(10000)
    assert.equal((await get('/api/auth/session')).status(), 401)
    const start = await post('/api/auth/device')
    assert.equal(start.status(), 200)
    const { code, verificationURL, interval } = await start.json()
    assert.equal(verificationURL, issuer + '/realms/waygon/device')
    assert.ok(Number.isInteger(interval) && interval >= 5 && interval <= 60)
    assert.equal((await native.cookies(origin + '/status')).length, 0)
    await page.goto(verificationURL + '?user_code=' + encodeURIComponent(code))
    await signIn(page, 'driver')
    await page.locator('#kc-login').click()
    await page.waitForURL(issuer + '/realms/waygon/device/status*')
    await delay(interval * 1000)
    assert.equal((await post('/api/auth/device/poll')).status(), 200)
    const session = await get('/api/auth/session')
    assert.equal(session.status(), 200)
    assert.equal((await session.json()).user.role, 'Driver')
    const cookies = await native.cookies()
    assert.deepEqual(cookies.map(c => [c.name, c.path, c.httpOnly]), [['waygon_session', '/api', true]])
    assert.equal((await get('/api/examples/nearby')).status(), 200)
    assert.equal((await post('/api/examples/claim')).status(), 200)
    const put = (path, data) => native.request.put(origin + path, { data })
    await checkRides(get, post, put)
    assert.equal((await post('/api/auth/logout')).status(), 204)
    assert.equal((await get('/api/auth/session')).status(), 401)
    console.log('Driver passed browser approval, Metro cookie isolation, examples and logout.')
  } finally {
    await system.close()
    await native.close()
    proxy.close()
  }
}
