import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { assertCentered, assertSheet, checkDirectorySheets, openDrawer } from './sheets.mjs'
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

async function checkCardReturn(p, link, customer, base) {
  // Intercept the new tab at context level, before its very first request.
  const setupURL = 'https://checkout.stripe.com/example-test'
  const simulatedForm = (route) => route.fulfill({
    contentType: 'text/html',
    body: '<a href="' + base + '/payment/return">Return from test form</a>',
  })
  assert.equal(await link.getAttribute('href'), setupURL)
  await p.context().route(setupURL, simulatedForm)
  try {
    await p.evaluate(() => window.dispatchEvent(new Event('focus')))
    assert.ok(await link.isVisible(), 'focus should not dismiss an unopened link')
    const [stripe] = await Promise.all([p.context().waitForEvent('page'), link.click()])
    const back = stripe.getByRole('link', { name: 'Return from test form' })
    await back.waitFor()
    assert.ok(await stripe.evaluate(() => !window.opener && !document.referrer))
    await Promise.all([stripe.waitForEvent('close'), back.click({ noWaitAfter: true })])
    await link.waitFor({ state: 'detached' })
    await customer.getByRole('img', { name: 'Visa' }).waitFor()
    await customer.getByRole('img', { name: 'Mastercard' }).waitFor()
    for (const img of await customer.locator('.saved-card-label img').all()) {
      await img.evaluate((element) => element.decode())
      assert.equal(new URL(await img.evaluate((element) => element.src)).origin, base)
    }
    assert.ok(await button(customer, 'Add card').isDisabled())
  } finally {
    await p.context().unroute(setupURL, simulatedForm)
  }

  // A browser can refuse to close a manually opened tab.
  const fallback = await p.context().newPage()
  try {
    await fallback.setViewportSize({ width: 360, height: 740 })
    await fallback.addInitScript(() => { window.close = () => {} })
    await fallback.goto(base + '/payment/return?next=https://example.invalid&status=paid')
    const home = fallback.getByRole('link', { name: 'Back to Dispatch' })
    assert.equal(await home.getAttribute('href'), '/')
    assert.ok(await home.evaluate((el) => el.getBoundingClientRect().height >= 44))
    await home.click()
    assert.equal(fallback.url(), base + '/')
  } finally {
    await fallback.close()
  }
}

async function checkProcessor(p, api, goto) {
  const view = api + 'billing/processor?*'
  const cards = api + 'billing/cards'
  await button(p, /Sample P3/).click()
  const customer = dialog(p, 'Edit Customer')
  await assertSheet(customer)
  await button(customer, 'Billing').click()
  await customer.getByText(/Stripe is off/).waitFor()
  assert.equal(await button(customer, 'Add card').count(), 0)
  const archive = button(customer, 'Archive')
  await archive.click()
  const prompt = dialog(p, 'Archive Customer?')
  await prompt.waitFor()
  await assertCentered(prompt)
  await p.keyboard.press('Escape')
  await prompt.waitFor({ state: 'detached' })
  assert.ok(await archive.evaluate((el) => document.activeElement === el))
  await assertSheet(customer)
  await button(customer, 'Close').click()
  let cardReads = 0
  const fake = (route) => {
    const q = new URL(route.request().url()).searchParams
    const mode = q.get('view')
    const shared = { enabled: true, live: false }
    if (mode === 'cards') {
      assert.ok(q.get('customer'))
      cardReads++
      return route.fulfill({
        json: {
          ...shared,
          linked: true,
          cards: cardReads === 1
            ? [{ brand: 'Sample card', last4: '1234' }]
            : [{ brand: 'visa', last4: '4242' }, { brand: 'mastercard', last4: '4444' }],
        },
      })
    }
    const item = { id: 'sample', status: 'paid', currency: 'CAD', amount: 1000, date: '2026-12-20T17:00:00Z' }
    if (mode === 'banking')
      return route.fulfill({
        json: {
          ...shared,
          bank: { submitted: true, charges: true, payouts: false, pending: 1, due: 0 },
          items: [item],
        },
      })
    assert.equal(mode, 'disputes')
    return route.fulfill({
      json: { ...shared, items: [{ ...item, reason: 'duplicate', status: 'needs_response' }] },
    })
  }
  await p.route(view, fake)
  let attempts = 0
  const setup = (route) => {
    attempts++
    const command = route.request().postDataJSON()
    assert.equal(command.consent, true)
    assert.equal(command.action, 'add')
    assert.equal(command.live, false)
    return route.fulfill({ json: { url: 'https://checkout.stripe.com/example-test' } })
  }
  await p.route(cards, setup)
  await button(p, /Sample P3/).click()
  await button(customer, 'Billing').click()
  await customer.getByText(/Sample card •••• 1234/).waitFor()
  assert.equal(await button(customer, 'Add card').isDisabled(), true)
  await customer.getByLabel(/The customer authorizes/).check()
  await button(customer, 'Add card').click()
  const link = customer.getByRole('link', { name: /Continue in Stripe/ })
  await checkCardReturn(p, link, customer, new URL(api).origin)
  assert.equal(cardReads, 2)
  assert.equal(attempts, 1)
  await button(customer, 'Close').click()
  await goto('settings/banking')
  await p.getByText('In review', { exact: true }).waitFor()
  const bank = p.getByRole('region', { name: 'Recent payouts' })
  await bank.getByText('sample', { exact: true }).waitFor()
  await button(bank, 'Edit banking details').click()
  const modal = dialog(p, 'Edit banking details')
  await assertSheet(modal, 540)
  await modal.getByLabel('Bank name').fill('Fictional Bank')
  await modal.getByLabel('Last four digits').fill('1278')
  await act(p, api + 'settings', 'PUT', () => button(modal, 'Save').click())
  await bank.getByText(/Fictional Bank/).waitFor()
  await goto('billing/disputes')
  await p.getByRole('region', { name: 'Stripe disputes' }).getByText('duplicate').waitFor()
  await p.unroute(view, fake)
  await p.unroute(cards, setup)
  console.log(
    'Chrome verified disabled payments, masked cards, explicit setup consent, banking details and read-only disputes with local responses.',
  )
}

// The mobile flow has finished a shift on this disposable fleet. Assign
// from the driver, reopen the record, then confirm the inverse vehicle link.
async function checkDriverEntry(p, api, goto) {
  const createVehicle = async (suffix) => {
    const reply = await p.context().request.put(api + 'directory', { data: {
      requestId: randomUUID(), version: 0, archived: false, kind: 'vehicle',
      data: {name:'Sample Van ' + suffix, make:'Example', model:'Shuttle', year:2025,
        plate:'TEST-' + suffix, status:'active', capacity:6, vehicleType:'Van', features:['WAV']},
    } })
    assert.equal(reply.status(), 200)
    return (await reply.json()).id
  }
  const first = await createVehicle('A')
  const second = await createVehicle('B')
  await goto('drivers')
  await p.reload()
  const list = p.locator('.directory-list')
  const row = list.locator('tbody tr').first()
  const profile = dialog(p, /^Driver: /)
  const vehicle = profile.getByRole('combobox', {name:'Vehicle',exact:true})
  await row.locator('td').nth(1).click()
  await vehicle.selectOption(first)
  await profile.getByRole('combobox',{name:'Add a vehicle',exact:true}).selectOption(second)
  assert.equal(await vehicle.inputValue(), first)
  await profile.getByLabel('City',{exact:true}).fill('Sample City')
  const image = await p.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = c.height = 8
    c.getContext('2d').fillRect(0,0,8,8)
    return c.toDataURL().split(',')[1]
  })
  await profile.getByLabel('Driver photo',{exact:true}).setInputFiles({
    name:'sample.png',mimeType:'image/png',buffer:Buffer.from(image,'base64'),
  })
  await button(profile,'Remove Photo').waitFor()
  const saved = await act(p, api + 'members', 'PUT', () => button(profile,'Save').click())
  await profile.waitFor({state:'detached'})
  await p.reload()
  await row.locator('.directory-photo img.loaded').waitFor()
  await row.locator('td').nth(1).click()
  assert.equal(await vehicle.inputValue(), first)
  assert.equal(await profile.getByLabel('City',{exact:true}).inputValue(), 'Sample City')
  await button(profile,'Remove Sample Van B').waitFor()
  await button(profile,'Reports').click()
  for (const [label,prefix] of [['Ride History','driver-rides-'],['Online History','driver-online-']]) {
    const file = p.waitForEvent('download')
    await button(profile.getByRole('region',{name:label}), 'Download (CSV)').click()
    assert((await file).suggestedFilename().startsWith(prefix))
  }
  await button(profile,'Cancel').click()
  await goto('vehicles')
  await button(list,'Sample Van A').click()
  const sheet = dialog(p, 'Edit Vehicle')
  assert.equal(await sheet.getByRole('combobox',{name:'Assigned driver'}).inputValue(),saved.id)
  await button(sheet,'Cancel').click()
  console.log('Saved driver details, photo, primary and additional vehicles, inverse link and both driver CSVs passed.')
}

async function checkPricing(p, api, goto) {
  const path = api + 'pricing'
  await goto('pricing/zones')
  await button(p, 'Add Zone').click()
  await p.getByLabel('Name', { exact: true }).fill('Test District')
  await button(p, 'Draw New Shape').click()
  const canvas = p.locator('.zone-map canvas')
  await canvas.waitFor()
  const bounds = await canvas.boundingBox()
  for (const [x, y] of [
    [0.3, 0.3],
    [0.6, 0.3],
    [0.55, 0.65],
    [0.3, 0.3],
  ]) {
    await canvas.click({ position: { x: bounds.width * x, y: bounds.height * y } })
  }
  await button(p, 'Edit Shape 1').click()
  await button(p, 'Undo point').click()
  assert.equal(await button(p, 'Done Drawing').isDisabled(), true)
  await canvas.click({ position: { x: bounds.width * 0.5, y: bounds.height * 0.6 } })
  await button(p, 'Done Drawing').click()
  if (process.env.WAYGON_POSTAL_CHECK === '1') {
    await button(p, 'Enter Postal Code').click()
    const postal = dialog(p, 'Enter Postal Code')
    await postal.getByLabel('Postal Code', { exact: true }).fill('T5J 1A1')
    await button(postal, 'Add to Map').click()
    await p.getByText('CA T5J', { exact: true }).waitFor()
    await button(p, 'Enter Postal Code').click()
    await postal.getByLabel('Country').selectOption('US')
    await postal.getByLabel('Postal Code', { exact: true }).fill('10001')
    await button(postal, 'Add to Map').click()
    await p.getByText('US 10001', { exact: true }).waitFor()
    await button(p, 'Remove US 10001').click()
  }
  const zone = await act(p, path, 'PUT', () => button(p, 'Save').click())
  await button(p, 'Hide Test District on map').click()
  await button(p, 'Show Test District on map').click()
  await p.setViewportSize({ width: 390, height: 844 })
  await button(p, 'Test District').click()
  await button(p, 'Edit Shape 1').waitFor()
  assert.ok((await canvas.boundingBox()).height > 250)
  await button(p, 'Back').click()
  await p.setViewportSize({ width: 1280, height: 820 })
  await goto('pricing/serviceLevels')
  await button(p, 'Standard shuttle').click()
  const service = p.getByRole('form', { name: 'Service level settings' })
  const coverage = service.getByRole('combobox', { name: 'Zone', exact: true })
  const map = service.locator('.service-coverage .zone-map')
  await coverage.selectOption(zone.id)
  await map.waitFor()
  const fares = await service.locator('.service-fares').boundingBox()
  assert((await map.boundingBox()).x > fares.x + fares.width)
  await act(p, path, 'PUT', () => button(service, 'Save').click())
  await p.reload()
  await map.waitFor()
  assert.equal(await coverage.inputValue(), zone.id)
  await p.setViewportSize({ width: 390, height: 844 })
  const narrow = await service.locator('.service-fares').boundingBox()
  assert((await map.boundingBox()).y > narrow.y + narrow.height)
  await coverage.selectOption('')
  await act(p, path, 'PUT', () => button(service, 'Save').click())
  await p.setViewportSize({ width: 1280, height: 820 })
  await goto('pricing/rateGroups')
  await button(p, 'New').click()
  const group = dialog(p, 'New Rate Group')
  await assertCentered(group)
  await group.getByLabel('Name *', { exact: true }).fill('Test tariff')
  await act(p, path, 'PUT', () => button(group, 'Create').click())
  const rate = dialog(p, 'New Custom Rate')
  await openDrawer(button(p, '+ New Rate'), rate, 'right')
  await assertSheet(rate)
  await rate.getByRole('combobox', { name: 'Start Zone', exact: true }).selectOption(zone.id)
  await rate.getByLabel('Rate Name').fill('One way')
  await rate.getByLabel('Flat fare', { exact: true }).fill('12.34')
  await act(p, path, 'PUT', () => button(rate, 'Save').click())
  await button(p, 'One way').waitFor()
  const download = p.waitForEvent('download')
  await button(p, 'Download CSV').click()
  assert.equal((await download).suggestedFilename(), 'rate-group.csv')
  await button(p, 'Upload CSV').click()
  const upload = dialog(p, 'Upload CSV')
  await assertCentered(upload)
  await upload
    .getByLabel('Choose rates CSV')
    .setInputFiles({
      name: 'rates.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Name,Start Zone,End Zone,Base Fare\nFrom district,Test District,,12.40\n'),
    })
  await act(p, path, 'PUT', () => button(upload, 'Replace rates').click())
  await button(p, 'From district').waitFor()
  await goto('pricing/coupons')
  await button(p, 'New Coupon').click()
  await p.getByLabel('Code *', { exact: true }).fill('TESTCODE')
  await p.getByLabel('Discount *', { exact: true }).fill('10')
  await p.getByLabel('Unlimited').first().uncheck()
  await act(p, path, 'PUT', () => button(p, 'Save').click())
  await button(p, /TESTCODE/).waitFor()
  console.log(
    'Chrome verified shape drawing, reopening, rate-group CSV round trip and coupon limits.',
    process.env.WAYGON_POSTAL_CHECK === '1' ? 'Canadian and US boundaries verified.' : 'Postal index absent.',
  )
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
    'Chrome rendered all Dispatch routes. Ledger filters follow the active section. No Google traffic while disabled.',
  )

  await checkMaps(context, base)
  // The disposable test fleet has no Google key. Verify the default and
  // explicitly enable development maps before exercising local zone editing.
  await goto('settings/integrations')
  const maps = p.getByRole('combobox', { name: /Map and address search/ })
  assert.equal(await maps.inputValue(), 'google')
  await maps.selectOption('local')
  await act(p, api + 'settings', 'PUT', () => button(p, 'Save changes').click())
  await p.reload()
  assert.equal(await maps.inputValue(), 'local')
  await checkDirectorySheets(p, goto, api)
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
  await editor.getByLabel('Email', { exact: true }).fill('sample@example.test')
  await act(p, api + 'directory', 'PUT', () => button(editor, 'Save').click())
  await button(p, /Sample P3/).waitFor()
  await p.reload()
  await button(p, /Sample P3/).waitFor()
  await checkProcessor(p, api, goto)
  await goto('pricing/serviceLevels')
  await button(p, 'New').click()
  const service = dialog(p, 'New Service Level')
  await assertCentered(service)
  await service.getByLabel('Name *', { exact: true }).fill('Standard shuttle')
  const level = await act(p, api + 'pricing', 'PUT', () => button(service, 'Create').click())
  const pricing = p.getByRole('form', { name: 'Service level settings' })
  await pricing.getByRole('spinbutton', { name: 'Base fare' }).fill('18.95')
  await act(p, api + 'pricing', 'PUT', () => button(pricing, 'Save').click())
  await button(p, 'Back').or(button(p, '‹ Back')).first().click()
  await button(p, 'Standard shuttle').waitFor()
  await checkEditors(p, level.id)
  await checkPricing(p, api, goto)
  await goto('settings/company')
  const company = p.getByLabel('Company name', { exact: true })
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
    if (channel === 'concierge') {
      await form.getByLabel('Organization').fill('Sample group')
      await form.getByLabel('Your name').fill('Sample booker')
      await form.getByLabel('Work email').fill('contact@example.test')
    }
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
  assert.equal(incoming.requests.find((r) => r.channel === 'concierge').booker.name, 'Sample booker')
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
  await button(reservation, 'Notifications').click()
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
  // A completed ride leaves the default board even when its ID matches.
  await p.getByText('No matching rides.', { exact: false }).waitFor()
  await button(p, 'Status').click()
  await p.getByRole('group', { name: 'Ride statuses' }).getByLabel('Completed').check()
  await p.keyboard.press('Escape')
  assert.equal(await p.getByLabel('Search rides').inputValue(), id)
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
  await assertSheet(dialog(p, 'Billing · ' + id))
  await button(p, /Sandbox payment link/).click()
  const pay = dialog(p, /Mock checkout/)
  await assertSheet(pay, 540)
  await pay.getByRole('checkbox').check()
  await button(pay, 'Create private link').click()
  assert.equal(await pay.getByLabel('Private checkout link').inputValue(), fake)
  assert.equal(links, 1)
  await pay.getByText('Close', { exact: true }).click()
  await button(p.locator('.desk-page'), id).click()
  await button(p, 'Record settlement').click()
  const settle = dialog(p, /Record settlement/)
  await assertSheet(settle, 540)
  await settle.getByLabel(/Payment reference/).fill('synthetic-001')
  await act(p, api + 'billing', 'POST', () => button(settle, 'Record settlement').click())
  await goto('billing/settled')
  await button(p.locator('.desk-page'), id).waitFor()
  await goto('reports')
  await p.getByRole('article').nth(5).waitFor()
  const latest = p.getByRole('article').first()
  const [start,end] = await latest.locator('time').evaluateAll(nodes => nodes.map(n => n.dateTime))
  const files = []
  for (const [name, kind, header] of [
    ['Weekly Report (CSV)', 'trips', 'Ride Summary'],
    ['Driver Revenue Report (CSV)', 'drivers', 'Driver Summary'],
  ]) {
    const downloaded = p.waitForEvent('download')
    await act(p, api + 'reports', 'POST', () => button(latest, name).click())
    const file = await downloaded
    assert.equal(file.suggestedFilename(), 'report-' + kind + '-' + start + '-' + end + '.csv')
    const contents = await readFile(await file.path(), 'utf8')
    assert(contents.includes(header) && contents.includes('Billed'))
    if (kind === 'trips') assert(contents.includes('Pickup (') && contents.includes('Status'))
    else assert(contents.includes('Driver ID'))
    files.push(contents)
    await latest.waitFor()
  }
  await p.route(api + 'reports/*', (route) => route.fulfill({ status: 503, json: {} }), { times: 1 })
  const reportDownload = p.waitForEvent('download')
  await act(p, api + 'reports', 'POST', () => button(p, 'Custom Report (CSV)').click())
  await button(p.locator('.report-lines'), 'Retry').click()
  await p.getByRole('table', { name: 'Report results' }).waitFor()
  assert.match((await reportDownload).suggestedFilename(), /^report-trips-.*\.csv$/)
  await button(p, 'View Report History').click()
  const history = p.getByRole('complementary', { name: 'Saved reports' })
  await history.waitFor()
  const saved = history.getByRole('row').filter({hasText:'Driver Summary'}).filter({hasText:start}).first()
  const again = p.waitForEvent('download')
  await button(saved, 'Download CSV').click()
  assert.equal(await readFile(await (await again).path(), 'utf8'), files[1])
  await saved.getByRole('button', {name:/View Driver Summary/}).click()
  await history.waitFor({state:'detached'})
  await p.getByRole('table', {name:'Report results'}).waitFor()
  await checkDriverEntry(p, api, goto)
  assert.deepEqual(errors, [])
  assert.deepEqual([...network], [])
  await p.close()
  console.log(
    'Chrome verified messages, consent preview, sandbox dialog, recorded settlement and saved reports.',
  )
}
