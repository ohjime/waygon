import assert from 'node:assert/strict'

const base = 'http://127.0.0.1:18190'
const api = base + '/api/dispatch/'
const button = (root, name) => root.getByRole('button', { name, exact: typeof name === 'string' })
const dialog = (p, name) => p.getByRole('dialog', { name })
const unavailable = (route) => route.fulfill({ status: 503, json: {} })

export async function checkEditors(p, id) {
  assert.equal(new URL(p.url()).origin, base)
  await button(p, 'Standard shuttle').click()
  const editor = p.getByRole('form', { name: 'Service level settings' })
  await editor.waitFor()
  assert.equal(new URL(p.url()).hash, '#/pricing/serviceLevels/' + id)
  await button(editor, '+ Add surcharge').click()
  await button(editor, '+ Add surcharge').click()
  const amounts = editor.getByRole('spinbutton', { name: 'Charge (CAD)' })
  await amounts.first().fill('-1')
  await amounts.last().fill('2.75')
  await button(editor, 'Remove surcharge').first().click()
  assert.equal(await amounts.count(), 1)
  assert.equal(await amounts.inputValue(), '2.75')
  p.once('dialog', (d) => d.accept())
  await button(editor, 'Cancel').click()
  await p.waitForURL(base + '/#/pricing/serviceLevels')
  await editor.waitFor({ state: 'detached' })
  await p.goto(base + '/#/pricing/serviceLevels/missing')
  await p.getByText(/No matching service level/).waitFor()
  await button(p, 'New').click()
  await dialog(p, 'New Service Level').waitFor()
  await p.waitForURL(base + '/#/pricing/serviceLevels')
  await button(dialog(p, 'New Service Level'), 'Cancel').click()
  console.log(
    'Pricing preserved the correct surcharge on removal and closed a deep link without a second discard prompt.',
  )
}

export async function checkSettingsRecovery(p) {
  assert.equal(new URL(p.url()).origin, base)
  const company = p.getByLabel('Company name', { exact: true })
  const initial = await company.inputValue()
  const fail = (route) => (route.request().method() === 'PUT' ? unavailable(route) : route.continue())
  await p.route(api + 'settings', fail)
  await company.fill('Unconfirmed company')
  await button(p, 'Save changes').click()
  await button(p, 'Retry same request').waitFor()
  assert(await company.isDisabled())
  p.once('dialog', (d) => d.dismiss())
  await button(p, 'Check saved records').click()
  assert(await company.isDisabled())
  await p.unroute(api + 'settings', fail)
  p.once('dialog', (d) => d.accept())
  const latest = p.waitForResponse(
    (r) => r.url() === api + 'settings' && r.request().method() === 'GET' && r.ok(),
  )
  await button(p, 'Check saved records').click()
  await latest
  assert.equal(await company.inputValue(), initial)
  assert(await company.isEnabled())
  console.log('An uncertain policy save retained its draft until explicit review of the latest settings.')
}

export async function checkImports(p) {
  assert.equal(new URL(p.url()).origin, base)
  const batches = []
  const path = api + 'uploads'
  const choose = async (code) => {
    await button(p, 'Import CSV').click()
    const input = p.getByLabel('Choose CSV file')
    const csv =
      'First name,Last name,Phone,Email,Pickup date,Pickup time,Pickup,Destination,Passengers,Service,Payment,External trip ID,Pickup instructions,Distance km,Duration minutes\r\n' +
      'Sample,P6,7805550102,,2026-12-28,11:10,North entrance,Station,1,Standard shuttle,External,' +
      code +
      ',,2.45,10\r\n'
    await input.setInputFiles({ name: code + '.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
    await button(p, 'Import 1 ride').click()
    await button(p, 'Import bookings').click()
    await button(p, 'Retry same request').waitFor()
  }
  const replies = async (route) => {
    const r = route.request()
    if (r.method() !== 'POST') return route.continue()
    batches.push(r.postDataJSON())
    if (batches.length === 1) return unavailable(route)
    if (batches.length === 2) {
      const reply = await route.fetch()
      assert.equal(reply.status(), 200)
      return route.abort()
    }
    return route.continue()
  }
  await p.route(path, replies)
  await choose('FIRST')
  const modal = dialog(p, 'Confirm import')
  await button(modal, 'Close anyway').click()
  await modal.getByText('Close without confirming the result?').waitFor()
  await button(modal, 'Close and check records').click()
  await p.getByText(/No bookings have been imported/).waitFor()
  await choose('SECOND')
  assert.notEqual(batches[0].requestId, batches[1].requestId)
  assert.deepEqual(
    batches.map((r) => r.bookings[0].externalTripId),
    ['FIRST', 'SECOND'],
  )
  await button(modal, 'Retry same request').click()
  await modal.waitFor({ state: 'detached' })
  await p.getByRole('table', { name: 'Upload history' }).locator('tbody tr').first().waitFor()
  assert.equal(batches.length, 3)
  assert.deepEqual(batches[2], batches[1])
  const history = await (await p.context().request.get(path)).json()
  assert.equal(history.batches.length, 1)
  assert.equal(history.batches[0].ids.length, 1)
  await p.unroute(path, replies)
  console.log(
    'CSV recovery kept separate batches separate. Repeating an import after a lost reply created one ride.',
  )
}

// Simulate a lost delivery acknowledgement in a separate browser page.
// No message is submitted, even to the disposable server.
export async function checkNotificationRetry(context, id) {
  const p = await context.newPage()
  const path = api + 'rides/' + id
  const attempts = []
  let policy = 0
  await p.addInitScript(() => {
    const interval = window.setInterval
    window.setInterval = (fn, ms, ...args) => {
      if (ms === 60000) window.addEventListener('test-minute', () => fn(...args))
      return interval(fn, ms, ...args)
    }
  })
  await p.route(api + 'connections', async (route) => {
    const config = await (await route.fetch()).json()
    config.email = { enabled: true, configured: true, credential: true, provider: 'Fixture' }
    await route.fulfill({ json: config })
  })
  await p.route(api + 'settings', async (route) => {
    const settings = await (await route.fetch()).json()
    settings.version += policy
    await route.fulfill({ json: settings })
  })
  await p.route(path + '/notification-preview', async (route) => {
    const { settingsVersion } = route.request().postDataJSON()
    await route.fulfill({
      json: { subject: 'Preview ' + settingsVersion, to: 'sample@example.test', body: 'Fixture' },
    })
  })
  await p.route(path + '/notify', (route) => {
    attempts.push(route.request().postDataJSON())
    return unavailable(route)
  })
  await p.goto(base + '/')
  const search = p.getByLabel('Search rides')
  await search.fill(id)
  await button(p, id).click()
  const reservation = dialog(p, 'Reservation')
  await button(reservation, /^Actions/).click()
  await button(reservation, 'Notifications').click()
  const preview = dialog(p, /Passenger confirmation/)
  const consent = preview.getByRole('checkbox', { name: /verified this recipient/ })
  const queue = button(preview, 'Queue delivery')
  await consent.check()
  await queue.click()
  await button(preview, 'Retry same request').waitFor()
  assert.equal(attempts.length, 1)
  policy++
  await p.evaluate(() => window.dispatchEvent(new Event('test-minute')))
  await preview.getByText('Preview ' + (attempts[0].settingsVersion + 1), { exact: true }).waitFor()
  assert(await queue.isDisabled())
  assert(!(await consent.isChecked()))
  await button(preview, 'Retry same request').click()
  await button(preview, 'Retry same request').waitFor()
  assert.equal(attempts.length, 2)
  assert.deepEqual(attempts[0], attempts[1])
  await p.close()
  console.log('An updated message policy reset consent without changing the original retry. No message sent.')
}

export async function checkBill(p, id, version) {
  assert.equal(new URL(p.url()).origin, base)
  const path = api + 'rides/' + id
  const reservation = dialog(p, 'Reservation')
  await button(p, id).click()
  const retry = button(reservation, 'Map unavailable · Retry')
  const [maps] = await Promise.all([p.waitForResponse(api + 'maps'), retry.click()])
  assert.equal(maps.status(), 200)
  assert.ok((await maps.json()).browserKey === '', 'a disabled map must withhold its browser key')
  await retry.waitFor()
  assert(await reservation.getByLabel('Pickup Location *').isEditable())
  assert(await button(reservation, 'Update').isDisabled())
  assert.equal(await reservation.getByLabel('Set a pin on map').count(), 0)
  await button(reservation, 'Actions').click()
  await button(reservation, 'Close billing').click()
  const editor = dialog(p, id + ' · External')
  const tip = editor.getByRole('spinbutton', { name: /Tip override/ })
  await tip.fill('1.25')
  const hold = Promise.withResolvers()
  const started = Promise.withResolvers()
  await p.route(
    path + '/bill-preview',
    async (route) => {
      started.resolve(route.request().postDataJSON())
      await hold.promise
      await route.continue()
    },
    { times: 1 },
  )
  await button(editor, 'Review total').click()
  const input = await started.promise
  try {
    assert.equal(input.adjustments.tipCents, 125)
    assert.equal(input.version, version)
    assert(await tip.isDisabled())
    assert(await button(editor, 'Calculating…').isDisabled())
  } finally {
    hold.resolve()
  }
  await editor.getByText('$1.25', { exact: true }).waitFor()
  const final = p.waitForResponse((r) => r.url() === path + '/close')
  await button(editor, 'Record & close').click()
  const response = await final
  assert.equal(response.status(), 200)
  assert.deepEqual(response.request().postDataJSON().adjustments, input.adjustments)
  assert.equal(response.request().postDataJSON().version, input.version)
  await editor.waitFor({ state: 'detached' })
  await button(reservation, 'Close').click()
  await reservation.waitFor({state:'detached'})
  // Confirm a correction from the unsaved changes dialog on a closed
  // reservation. Re-read it independently before continuing to settlement.
  const read = async () => (await p.context().request.get(path)).json()
  const paid = await read()
  assert.equal(paid.billing, 'closed')
  await button(p, id).click()
  const pickup = reservation.getByLabel('Pickup Location *')
  await pickup.fill('Corrected pickup entrance')
  assert(await button(reservation, 'Update').isEnabled())
  await button(reservation, 'Close').click()
  const saved = p.waitForResponse(r => r.url() === path && r.request().method() === 'PUT')
  await button(dialog(p, 'Unsaved changes'), 'Update').click()
  assert.equal((await saved).status(), 200)
  await reservation.waitFor({state:'detached'})
  const corrected = await read()
  assert.equal(corrected.booking.pickup, 'Corrected pickup entrance')
  assert.equal(corrected.version, paid.version + 1)
  assert.equal(corrected.billing, 'closed')
  assert.deepEqual(corrected.fare, paid.fare)
  assert.deepEqual(corrected.deliveries, paid.deliveries)
  console.log(
    'A completed ride accepted a correction after billing and kept the reviewed fare and driver notices.',
  )
}
