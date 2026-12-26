import assert from 'node:assert/strict'
import { checkMaps } from './maps.mjs'
import {
  checkBill,
  checkEditors,
  checkImports,
  checkSettingsRecovery,
  checkNotificationRetry,
} from './recovery.mjs'
import { randomUUID } from 'node:crypto'

const routes = {
  'rides/uploads': 'Uploads',
  'billing/unsettled': 'Unsettled',
  'billing/settled': 'Settled',
  'billing/invoices': 'Invoices',
  'billing/disputes': 'Disputes',
  map: 'Map',
  customers: 'Customers',
  corporate: 'Accounts',
  affiliate: 'Affiliates',
  drivers: 'Drivers',
  vehicles: 'Vehicles',
  reports: 'Reports',
  'pricing/serviceLevels': 'Service Levels',
  'pricing/coupons': 'Coupon Codes',
  'pricing/zones': 'Zones',
  'pricing/rateGroups': 'Rate Groups',
  'settings/company': 'Company Details',
  'settings/billing/cards': 'Billing Settings',
  'settings/notifications': 'Notifications',
  'settings/permissions': 'Permissions',
  'settings/integrations': 'Integrations',
  'settings/administrators': 'Administrators',
  'settings/dispatchers': 'Dispatchers',
  'settings/banking': 'Banking',
}
const button = (root, name) => root.getByRole('button', { name, exact: typeof name === 'string' })
const dialog = (p, name) => p.getByRole('dialog', { name })
const act = async (p, url, method, trigger, status = 200) => {
  const [response] = await Promise.all([
    p.waitForResponse((r) => r.url() === url && r.request().method() === method),
    trigger(),
  ])
  assert.equal(response.status(), status, method + ' ' + new URL(url).pathname)
  return response.json()
}

// Only test/auth/run.sh creates this disposable fleet. Refuse to seed a
// developer database even if this function is called accidentally by preview.
export async function checkPlatform(context, base) {
  assert.equal(base, 'http://127.0.0.1:18190')
  const p = await context.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  const network = new Set()
  p.on('request', (req) => {
    if (new URL(req.url()).origin !== base) network.add(new URL(req.url()).origin)
  })
  const api = base + '/api/dispatch/'
  const goto = async (route) => {
    await p.goto(base + '/#/' + route)
    if (routes[route]) await p.locator('.desk-heading h2').filter({ hasText: routes[route] }).waitFor()
    else await p.getByRole('table', { name: 'Rides' }).waitFor()
  }
  await goto('rides/all')
  for (const route of [
    'rides/unassigned',
    'rides/assigned',
    'rides/in-progress',
    'rides/canceled',
    'rides/deleted',
    'rides/all',
  ]) {
    const target = { 'in-progress': 'active' }[route.split('/')[1]] ?? route.split('/')[1]
    const pending = p.waitForRequest(
      (r) => r.url() === api + 'rides/search' && r.postDataJSON().status === target,
    )
    await goto(route)
    const request = await pending
    assert.equal(
      request.postDataJSON().status,
      { 'in-progress': 'active' }[route.split('/')[1]] ?? route.split('/')[1],
    )
  }
  for (const route of Object.keys(routes)) {
    const ledger = route.startsWith('billing/') || route === 'settings/banking'
    const request =
      ledger &&
      p.waitForRequest(
        (r) => r.url() === api + 'billing/search' && r.postDataJSON().section === route.split('/').at(-1),
      )
    await goto(route)
    if (request) await request
    await p.setViewportSize({ width: 380, height: 800 })
    assert.equal(await p.evaluate(() => document.body.scrollWidth > innerWidth), false, route)
    await p.setViewportSize({ width: 1280, height: 820 })
  }
  assert.deepEqual(errors, [])
  assert.deepEqual([...network], [])
  console.log(
    'Chrome rendered 30 Dispatch routes. Ledger filters follow the active section. No Google traffic while disabled.',
  )

  await checkMaps(context, base)
  await goto('customers')
  await button(p, '+ Add Customer').click()
  const editor = dialog(p, 'Add Customer')
  await editor.getByLabel('First name').fill('Sample')
  for (let i = 0; i < 2; i++) {
    await p.keyboard.press('Escape')
    await button(editor, 'Keep editing').waitFor()
    await p.keyboard.press('Escape')
    await editor.getByLabel('First name').waitFor()
  }
  await editor.getByLabel('Last name').fill('P3')
  await editor.getByLabel('Phone').fill('7805550100')
  await editor.getByLabel('Email').fill('sample@example.test')
  await act(p, api + 'directory', 'PUT', () => button(editor, 'Save').click())
  await button(p, /Sample P3/).waitFor()
  await p.reload()
  await button(p, /Sample P3/).waitFor()
  await goto('pricing/serviceLevels')
  await button(p, '+ Add Service Level').click()
  const service = dialog(p, 'Add Service Level')
  await service.getByLabel('Name', { exact: true }).fill('Standard shuttle')
  await service.getByRole('spinbutton', { name: 'Flat fare' }).fill('18.95')
  const level = await act(p, api + 'pricing', 'PUT', () => button(service, 'Save').click())
  await button(p, /Standard shuttle/).waitFor()
  await checkEditors(p, level.id)
  await goto('settings/company')
  const company = p.getByLabel('Company name')
  const name = await company.inputValue()
  await company.fill('Unsaved')
  p.once('dialog', (d) => d.dismiss())
  await p.evaluate(() => {
    location.hash = '/settings/permissions'
  })
  await p.waitForURL('**/#/settings/company')
  assert.equal(await company.inputValue(), 'Unsaved')
  await button(p, 'Discard changes').click()
  assert.equal(await company.inputValue(), name)
  await checkSettingsRecovery(p)
  console.log(
    'Customer persisted, repeated Escape kept the draft, service level saved and navigation respected dirty settings.',
  )

  await goto('settings/integrations')
  await p.getByRole('checkbox', { name: /Customer requests/ }).check()
  await p.getByRole('checkbox', { name: /Concierge requests/ }).check()
  await act(p, api + 'settings', 'PUT', () => button(p, 'Save changes').click())
  for (const channel of ['customer', 'concierge']) {
    const form = await context.newPage()
    const publicAPI = base + '/api/schedule/' + channel
    const seen = []
    form.on('request', (r) => {
      if (r.url().includes('/api/')) seen.push(r)
    })
    await form.goto(base + '/schedule/' + channel)
    await form.getByRole('combobox', { name: /Service/ }).selectOption(level.id)
    await form.getByLabel('First name').fill('Widget')
    await form.getByLabel('Last name').fill('P4')
    await form.getByLabel('Phone').fill('7805550101')
    await form.getByLabel('Pickup address').fill('Sample centre')
    await form.getByLabel('Destination').fill('Sample plaza')
    await form
      .getByLabel('Pickup date and time')
      .fill(new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10) + 'T12:00')
    await act(form, publicAPI, 'POST', () => button(form, 'Send ride request').click())
    await form.getByText('Request received').waitFor()
    for (const r of seen) {
      assert.equal(r.url(), publicAPI)
      assert.equal(await r.headerValue('cookie'), null)
    }
    await form.close()
  }
  const incoming = await (await context.request.get(api + 'requests')).json()
  assert.equal(incoming.requests.filter((r) => r.decision === 'pending').length, 2)
  await goto('rides/uploads')
  await p
    .getByText(/Widget P4/)
    .first()
    .waitFor()
  await checkImports(p)
  console.log('Both public widgets omitted staff cookies and created pending requests only.')

  const board = await (await context.request.post(api + 'rides/search', { data: {} })).json()
  const driverId = board.drivers[0].id
  const booking = {
    service: 'Standard shuttle',
    serviceId: level.id,
    guest: { firstName: 'Synthetic', lastName: 'P5', email: 'demo@example.test', phone: '7805550101' },
    passengers: 1,
    pickupLocal: '2026-12-26T12:00',
    pickup: 'Pickup Centre',
    destination: 'Destination Centre',
    payment: 'External',
  }
  const command = async (path, data) => {
    const response = await context.request.post(api + path, { data: { requestId: randomUUID(), ...data } })
    assert.equal(response.status(), 200, path)
    return response.json()
  }
  const { id } = await command('rides', { booking, driverId })
  await checkNotificationRetry(context, id)
  await goto('rides/all')
  await button(p, 'Messages').click()
  await button(dialog(p, 'Driver messages'), new RegExp(id)).click()
  const chat = dialog(p, new RegExp(id + ' · '))
  await chat.locator('textarea').fill('Synthetic dispatch message')
  await act(p, api + 'rides/' + id + '/messages', 'POST', () => button(chat, 'Send message').click())
  await chat.getByText('Synthetic dispatch message', { exact: true }).waitFor()
  await button(chat, 'Close').click()
  const reservation = dialog(p, 'Reservation')
  await button(reservation, /^Actions/).click()
  await button(reservation, 'Passenger confirmation').click()
  const preview = dialog(p, /Passenger confirmation/)
  await preview.getByText(/preview only/).waitFor()
  assert.equal(await button(preview, 'Queue delivery').isDisabled(), true)
  let version = 1
  await command('rides/' + id + '/progress', { version: version++, progress: 'en_route', confirm: true })
  await preview.getByText(/This ride changed/).waitFor()
  await button(preview, 'Close').click()
  await button(reservation, 'Close').click()
  for (const progress of ['arrived', 'in_progress', 'completed'])
    await command('rides/' + id + '/progress', { version: version++, progress, confirm: true })
  await p.getByLabel('Search rides').fill(id)
  await p.getByRole('table', { name: 'Rides' }).locator('tbody tr').nth(1).waitFor({ state: 'detached' })
  await checkBill(p, id, version)
  // Exercise opt-in screens without accessing any processor. Never follow a payment URL.
  await p.route(api + 'connections', async (route) => {
    const response = await route.fetch()
    const config = await response.json()
    config.payment = { provider: 'Mock checkout', enabled: true, configured: true, credential: true }
    config.livePayments = false
    await route.fulfill({ json: config })
  })
  let links = 0
  const fake = 'https://checkout.example.test/link'
  await p.route(api + 'billing/checkout', (route) => {
    assert.equal(route.request().postDataJSON().live, false)
    links++
    return route.fulfill({ json: { url: fake, expires: '2027-01-01T15:00:00Z', live: false } })
  })
  await goto('billing/unsettled')
  await button(p.locator('.desk-page'), id).click()
  await button(p, /Sandbox payment link/).click()
  const pay = dialog(p, /Mock checkout/)
  await pay.getByRole('checkbox').check()
  await button(pay, 'Create private link').click()
  assert.equal(await pay.getByLabel('Private checkout link').inputValue(), fake)
  assert.equal(links, 1)
  await pay.getByText('Close', { exact: true }).click()
  await button(p.locator('.desk-page'), id).click()
  await button(p, 'Record settlement').click()
  const settle = dialog(p, /Record settlement/)
  await settle.getByLabel(/Payment reference/).fill('synthetic-001')
  await act(p, api + 'billing', 'POST', () => button(settle, 'Record settlement').click())
  await goto('billing/settled')
  await button(p.locator('.desk-page'), id).waitFor()
  await goto('reports')
  await p.route(api + 'reports/*', (route) => route.fulfill({ status: 503, json: {} }), { times: 1 })
  await act(p, api + 'reports', 'POST', () => button(p, 'Generate report').click())
  await button(p.locator('.report-lines'), 'Retry').click()
  await p.getByRole('table', { name: 'Report results' }).waitFor()
  assert.deepEqual(errors, [])
  assert.deepEqual([...network], [])
  await p.close()
  console.log(
    'Chrome verified messages, consent preview, sandbox dialog, recorded settlement and saved reports.',
  )
}
