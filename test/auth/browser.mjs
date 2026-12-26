// Disposable local instance only. The fixture arrives on stdin and never in argv.
import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const password = readFileSync(0, 'utf8').trim()
const base = 'http://127.0.0.1:18190'
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const context = await browser.newContext()
  context.setDefaultTimeout(8000)
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto(base)
  await page.getByLabel('Email address').waitFor()
  assert.equal(page.url(), base + '/')
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 780 })
    assert.equal(await page.evaluate(() => document.body.scrollWidth > innerWidth), false)
    const position = await page.locator('.map').evaluate(el => getComputedStyle(el).position)
    assert.equal(position, width === 360 ? 'static' : 'absolute')
  }
  const submit = page.getByRole('button', { name: 'Sign in', exact: true })
  assert.equal(await submit.isDisabled(), true)
  await page.locator('#email').fill('dispatcher@example.test')
  await page.locator('#password').fill('incorrect')
  await submit.click()
  await page.getByRole('alert').waitFor()
  assert.equal(await page.locator('#password').inputValue(), '')
  await page.locator('#password').fill(password)
  await submit.click()
  const home = tab => tab.getByRole('heading', { name: 'Home', exact: true }).waitFor()
  await home(page)
  await page.reload()
  await home(page)
  const second = await context.newPage()
  await second.goto(base)
  await home(second)
  const signOut = page.getByRole('button', { name: 'Sign out' })
  await page.route('**/api/auth/logout', route => route.fulfill({ status: 503 }))
  await signOut.click()
  await page.getByRole('alert').waitFor()
  await home(second)
  await page.unroute('**/api/auth/logout')
  await signOut.click()
  for (const tab of [page, second]) {
    await tab.getByLabel('Email address').waitFor()
    assert.equal(tab.url(), base + '/')
  }
  assert.equal((await context.request.get(base + '/api/auth/session')).status(), 401)
  assert.deepEqual(errors, [])
  console.log('Chrome passed: responsive login, Home reload, session restore, sign-out retry and two-tab logout.')
} finally {
  await browser.close()
}
