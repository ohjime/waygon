import { chromium } from 'playwright-core'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { checkDriver } from './mobile.mjs'

const port = Number(process.env.PORT)
const base = 'http://127.0.0.1:' + port
const issuer = 'http://127.0.0.1:' + Number(process.env.KEYCLOAK_PORT)
const preview = process.env.PREVIEW_DIR
const home = tab => tab.getByRole('table', { name: 'Sample rides' }).waitFor()
const logout = tab => tab.getByRole('button', { name: 'Log out', exact: true })
const login = tab => tab.getByRole('link', { name: 'Sign in', exact: true })

async function signIn(page, account) {
  await page.locator('#username').waitFor()
  assert.equal(new URL(page.url()).origin, issuer)
  await page.locator('#username').fill(account)
  const path = join(process.env.WAYGON_CREDENTIAL_DIR, account + '.txt')
  await page.locator('#password').fill(readFileSync(path, 'utf8').trim())
  await page.locator('#kc-login').click()
}

async function capture(page, name, width, height) {
  if (!preview) return
  mkdirSync(preview, { recursive: true })
  await page.setViewportSize({ width, height })
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(preview, 'waygon-' + name + '.png'), animations: 'disabled' })
}

const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const context = await browser.newContext()
  context.setDefaultTimeout(12000)
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  for (let remaining = 20; remaining > 0; remaining--) {
    if (await context.request.get(base + '/api/health').then(r => r.ok()).catch(() => false)) break
    await delay(500)
  }
  await page.goto(base)
  await login(page).waitFor()
  assert.equal(page.url(), base + '/')
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 780 })
    assert.equal(await page.evaluate(() => document.body.scrollWidth > innerWidth), false)
    const position = await page.locator('.map').evaluate(el => getComputedStyle(el).position)
    assert.equal(position, width === 360 ? 'static' : 'absolute')
  }
  await capture(page, 'login', 1316, 915)
  await login(page).click()
  await signIn(page, 'dispatch')
  await home(page)
  await page.reload()
  await home(page)
  await capture(page, 'dispatch', 1440, 960)
  await capture(page, 'phone', 390, 844)
  if (preview) {
    await logout(page).click()
    await login(page).waitFor()
    console.log('Saved Waygon login, desktop and narrow Dispatch screenshots in ' + preview)
  } else {
    // Keep the SSO provider cookie. Re-enter Dispatch without typing a second password.
    await context.clearCookies({ name: 'waygon_session' })
    await page.goto(base + '/auth/login')
    await home(page)
    const second = await context.newPage()
    await second.goto(base)
    await home(second)
    await checkRidesPreview(context, base)
    await page.goto(base + '/#/examples')
    await checkExamples(page)
    await page.getByRole('link', { name: 'Back to rides' }).click()
    await home(page)
    await page.route('**/api/auth/logout', route => route.fulfill({ status: 503 }), { times: 1 })
    await logout(page).click()
    await page.getByRole('alert').waitFor()
    await home(second)
    const result = page.waitForResponse(base + '/api/auth/logout')
    await logout(page).click()
    assert.equal((await result).status(), 204)
    for (const tab of [page, second]) {
      await login(tab).waitFor()
      assert.equal(tab.url(), base + '/')
    }
    assert.equal((await context.request.get(base + '/api/auth/session')).status(), 401)
    await login(page).click()
    await signIn(page, 'driver')
    await page.getByRole('alert').filter({ hasText: 'Dispatcher Admin' }).waitFor()
    assert.equal((await context.request.get(base + '/api/auth/session')).status(), 401)
    console.log('Dispatch passed SSO, session restore, logout retry, two-tab logout and Driver rejection.')
    await checkDriver(browser, port, issuer, signIn)
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}

async function checkExamples(page) {
  const button = name => page.getByRole('button', { name, exact: true })
  const toggle = page.getByText('API playground', { exact: true })
  await toggle.click()
  async function send(method, expected) {
    await button(method).click()
    if (method === 'PATCH') await page.getByLabel('Name', { exact: true }).fill('Sam')
    await button('Send request').click()
    await page.getByRole('status').filter({ hasText: expected }).waitFor()
  }
  await send('GET', 'Hello, World!')
  assert.match(await page.getByRole('status').innerText(), /"message": "Hello, World!"/)
  await send('POST', 'Hello, Alex!')
  await send('PUT', 'Hi, Alex!')
  await send('PATCH', 'Hi, Sam!')
  await send('HEAD', 'Content-Type: application/json')
  await send('OPTIONS', 'Allow: GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS')
  await page.setViewportSize({ width: 360, height: 780 })
  assert.equal(await page.evaluate(() => document.body.scrollWidth > innerWidth), false)
  await page.setViewportSize({ width: 1280, height: 780 })
  await send('DELETE', 'HTTP 204')
  await send('GET', 'Hello, World!')

  await button('Nearby drivers').click()
  await page.route('**/api/examples/nearby', route => route.fulfill({ status: 503 }), { times: 1 })
  await button('Find nearby drivers').click()
  await page.getByRole('alert').filter({ hasText: 'HTTP 503' }).waitFor()
  const search = page.waitForResponse(base + '/api/examples/nearby')
  await button('Find nearby drivers').click()
  const nearby = await search
  assert.equal(nearby.request().method(), 'GET')
  assert.deepEqual((await nearby.json()).drivers, [{ id: 'D1', meters: 1113 }, { id: 'D2', meters: 3340 }])
  const rows = page.getByRole('list', { name: 'Nearby drivers' }).getByRole('listitem')
  await rows.first().waitFor()
  assert.equal(await rows.count(), 2)
  assert.match(await rows.first().innerText(), /D1\s*1,113 m/)
  assert.match(await rows.last().innerText(), /D2\s*3,340 m/)
  await page.setViewportSize({ width: 360, height: 780 })
  assert.equal(await page.evaluate(() => document.body.scrollWidth > innerWidth), false)

  await button('Claim a ride').click()
  for (let round = 0; round < 2; round++) {
    const race = page.waitForResponse(base + '/api/examples/claim')
    await button('Run claim race').click()
    const response = await race
    assert.equal(response.request().method(), 'POST')
    assert.deepEqual(response.request().postDataJSON(), {})
    const { winner, attempts } = await response.json()
    assert.deepEqual(attempts.map(a => a.driver), ['D1', 'D2'])
    assert.deepEqual(attempts.filter(a => a.claimed).map(a => a.driver), [winner])
    await page.getByRole('heading', { name: winner + ' won the claim' }).waitFor()
    const results = page.getByRole('list', { name: 'Claim attempts' })
    for (const { driver, claimed } of attempts) {
      const row = results.getByRole('listitem').filter({ hasText: driver })
      await row.getByText(claimed ? 'Claimed' : 'Already taken', { exact: true }).waitFor()
    }
  }
  assert.equal(await page.evaluate(() => document.body.scrollWidth > innerWidth), false)
  await page.setViewportSize({ width: 1280, height: 780 })
  console.log('Chrome passed the 5 km driver search, retry and two claim races.')

  await button('WebSocket').click()
  const log = page.getByRole('log')
  await button('Connect').click()
  await log.filter({ hasText: '101 Switching Protocols' }).waitFor()
  for (const text of ['Hello', 'Again']) {
    await page.getByLabel('Message', { exact: true }).fill(text)
    await button('Send message').click()
    await log.filter({ hasText: 'Received ← ' + text }).waitFor()
  }
  await button('Disconnect').click()
  await log.filter({ hasText: 'Closed (1000)' }).waitFor()
  const opened = page.waitForEvent('websocket')
  await button('Connect').click()
  const connection = await opened
  await log.filter({ hasText: '101 Switching Protocols' }).waitFor()
  const closed = connection.waitForEvent('close')
  await toggle.click()
  await closed
  console.log('Chrome passed all seven greeting methods and a WebSocket echo exchange.')
}

async function checkRidesPreview(context, base) {
  const preview = await context.newPage()
  await preview.setViewportSize({ width: 1316, height: 915 })
  await preview.emulateMedia({ reducedMotion: 'reduce' })
  await preview.goto(base)
  await home(preview)
  // Chrome can fetch the document's own favicon again on hash navigation.
  const icon = new URL(await preview.locator('link[rel="icon"]').getAttribute('href'), base)
  assert.equal(icon.origin, base)
  assert.match(icon.pathname, /^\/assets\/marker-[\w-]+\.svg$/)
  const requests = []
  preview.on('request', request => {
    if (request.method() === 'GET' && request.resourceType() === 'other' && request.url() === icon.href) return
    if (request.method() === 'GET' && request.url() === base + '/api/auth/session') return
    requests.push([request.method(), request.resourceType(), new URL(request.url()).pathname])
  })
  preview.on('websocket', () => requests.push('websocket'))
  const table = preview.getByRole('table', { name: 'Sample rides' })
  const rows = table.locator('tbody tr')
  await rows.first().waitFor()
  assert.equal(await rows.count(), 40)
  assert.equal(await table.getByRole('columnheader').count(), 12)
  assert.equal((await rows.first().boundingBox()).height, 26.25)
  assert.equal(await preview.getByRole('navigation').getByRole('button', { name: 'Billing' }).isDisabled(), true)
  const dialog = preview.getByRole('dialog')
  const newBooking = preview.getByRole('button', { name: 'New Booking', exact: true })
  await newBooking.click()
  await dialog.waitFor()
  assert.deepEqual(await dialog.boundingBox(), { x: 0, y: 0, width: 855, height: 915 })
  assert.equal(await dialog.getByText('Booking Agent').count(), 0)
  assert.equal(await dialog.locator('input:enabled, select:enabled, textarea:enabled').count(), 0)
  assert.equal(await dialog.getByRole('button', { name: 'Book Ride', exact: true }).isDisabled(), true)
  const footer = dialog.locator('footer')
  const before = await footer.boundingBox()
  await dialog.locator('.ow-book-scroll').evaluate(el => { el.scrollTop = el.scrollHeight })
  assert.deepEqual(await footer.boundingBox(), before)
  await preview.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await rows.nth(1).locator('td').nth(3).click()
  await dialog.getByRole('heading', { name: 'Reservation RES-OW1001' }).waitFor()
  assert.deepEqual(await dialog.boundingBox(), { x: 461, y: 0, width: 855, height: 915 })
  assert.equal(await dialog.getByText('Booking Agent').count(), 0)
  assert.equal(await dialog.getByLabel('Reservation status').isDisabled(), true)
  assert.equal(await dialog.getByRole('button', { name: 'Update' }).isDisabled(), true)
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await rows.first().click()
  await dialog.waitFor()
  await preview.mouse.click(100, 200)
  await dialog.waitFor({ state: 'hidden' })
  await preview.locator('.ow-table-window').evaluate(el => { el.scrollTop = el.scrollHeight })
  await rows.nth(40).waitFor()
  await preview.setViewportSize({ width: 390, height: 844 })
  await newBooking.click()
  assert.equal((await dialog.boundingBox()).width, 390)
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.ok(await logout(preview).evaluate(el => el.getBoundingClientRect().right <= innerWidth))
  assert.deepEqual(requests, [])
  await preview.close()
  console.log('Rides preview passed mock paging, left booking, right reservation, inert controls and zero data requests.')
}
