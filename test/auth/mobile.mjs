// Exercise the real Expo middleware with an independent HTTP cookie jar.
// The system browser approves the code and never shares its cookies with the app.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { authBridge } from './auth-bridge.cjs'

// A separate, synthetic local device approval. Screenshots are taken before typing
// and only where the browser does not display the temporary approval code.
export async function previewDriverLogin(browser, origin, issuer, signIn, capture) {
  const system = await browser.newContext({ viewport: { width: 390, height: 660 } })
  const native = await browser.newContext()
  const post = path => native.request.post(origin + '/api/auth/' + path, { data: {} })
  try {
    const page = await system.newPage()
    page.setDefaultTimeout(10000)
    await page.goto(issuer + '/realms/waygon/device')
    await page.locator('#device_user_code').waitFor()
    await capture(page, 'device-manual', 390, 660)
    const start = await post('device')
    assert.equal(start.status(), 200)
    const { code, verificationURL, interval } = await start.json()
    assert.equal(verificationURL, issuer + '/realms/waygon/device')
    await page.goto(verificationURL + '?user_code=' + encodeURIComponent(code))
    async function preview(name) {
      await page.locator('.waygon-main').waitFor()
      assert.ok(!(await page.locator('body').innerText()).includes(code))
      await capture(page, name, 390, 660)
    }
    await page.locator('#username').waitFor()
    await preview('driver-sign-in')
    await page.locator('#password').focus()
    await capture(page, 'driver-sign-in-compact', 320, 480)
    await page.locator('#kc-login').click()
    await page.locator('#username[aria-invalid=true]').waitFor()
    await preview('driver-sign-in-error')
    await signIn(page, 'driver', 'Driver')
    await page.locator('#kc-oauth').waitFor()
    await page.getByRole('button', {name: 'Approve'}).waitFor()
    await page.getByRole('button', {name: 'Decline'}).waitFor()
    await preview('driver-approve')
    await page.locator('#kc-login').click()
    await page.waitForURL(issuer + '/realms/waygon/device/status*')
    await preview('driver-approved')
    await delay(interval * 1000)
    assert.equal((await post('device/poll')).status(), 200)
    assert.equal((await post('logout')).status(), 204)
  } finally {
    await system.close()
    await native.close()
  }
}

export async function checkDriver(browser, port, issuer, signIn, checkRides) {
  const proxy = createServer(authBridge((req, res) => res.writeHead(404).end(), port))
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  const origin = 'http://127.0.0.1:' + proxy.address().port
  const system = await browser.newContext()
  const native = await browser.newContext({ extraHTTPHeaders: { 'X-Waygon': 'expo-go' } })
  const get = path => native.request.get(origin + path)
  const activeSession = () => native.request.get(origin + '/api/auth/session', { headers: { 'Waygon-Driver-Activity': 'foreground' } })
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
    await signIn(page, 'driver', 'Driver')
    await page.locator('.waygon-main #kc-oauth').waitFor()
    await page.locator('#kc-login').click()
    await page.waitForURL(issuer + '/realms/waygon/device/status*')
    await page.locator('.waygon-main').waitFor()
    await delay(interval * 1000)
    assert.equal((await post('/api/auth/device/poll')).status(), 200)
    const session = await activeSession()
    assert.equal(session.status(), 200)
    assert(/Max-Age=604800\b/.test(session.headers()['set-cookie'] ?? ''), 'Approved Driver must renew for seven days on foreground use')
    assert.equal((await session.json()).user.role, 'Driver')
    const cookies = await native.cookies()
    assert.deepEqual(cookies.map(c => [c.name, c.path, c.httpOnly]), [['waygon_session', '/api', true]])
    const remaining = cookies[0].expires - Date.now() / 1000
    assert(remaining > 604770 && remaining <= 604805, 'Driver lifetime must be one week')
    assert.equal((await get('/api/auth/session')).headers()['set-cookie'], undefined, 'A passive read must not roll the deadline')
    assert.equal((await get('/api/examples/nearby')).status(), 200)
    assert.equal((await post('/api/examples/claim')).status(), 200)
    const put = (path, data) => native.request.put(origin + path, { data })
    await checkRides(get, post, put)
    if (process.env.WAYGON_CHECK_DRIVER_RENEWAL === '1') {
      // Let the first Keycloak token expire with the app idle. The same
      // session must resume without another approval or a keep-alive.
      console.log('Checking Driver resume after the five-minute token lifetime.')
      await delay(310_000)
      const resumed = await activeSession()
      assert.equal(resumed.status(), 200, 'Driver must renew on return to the app')
      assert(/Max-Age=604800\b/.test(resumed.headers()['set-cookie'] ?? ''), 'Renewed approval retains its idle window')
      assert.equal((await resumed.json()).user.role, 'Driver')
      assert.equal((await get('/api/driver/work')).status(), 200)
      console.log('Driver resumed and read its work after 310 idle seconds without signing in.')
    }
    assert.equal((await post('/api/auth/logout')).status(), 204)
    assert.equal((await get('/api/auth/session')).status(), 401)
    console.log('Driver passed browser approval, Metro cookie isolation, examples and logout.')
  } finally {
    await system.close()
    await native.close()
    proxy.close()
  }
}
