import assert from 'node:assert/strict'

const button = (root, name) => root.getByRole('button', { name, exact: true })
const createButton = (root, label) => button(root, (label === 'Account' ? '+ New ' : '+ Add ') + label)
const dialog = (page, name) => page.getByRole('dialog', { name, exact: true })

const directories = [
  ['customers', 'Customer', 'Passenger P1'],
  ['corporate', 'Account', 'Northview Centre'],
  ['vehicles', 'Vehicle', 'Van 01'],
  ['drivers', 'Driver', 'Driver D1'],
  ['settings/administrators', 'Administrator', 'Other Admin'],
  ['settings/dispatchers', 'Dispatcher', 'Dispatcher S1'],
]

// These fixtures are only returned to the preview browser. No record is written.
export function directoryFixtures(drivers) {
  const common = { archived: false, version: 1, creator: 'Dispatcher', changedAt: '2026-12-21T18:00:00Z' }
  const account = {
    ...common, id: 'C1', kind: 'account',
    data: {
      name: 'Northview Centre', status: 'active', phone: '780-555-0150', email: 'office@example.test',
      address: '12 Cedar Avenue', rateGroupId: 'regional', reference: 'NV-100', settlementMethods: ['Invoice'],
      concierges: [{ name: 'Coordinator C1', phone: '780-555-0151', email: 'coordinator@example.test' }],
    },
  }
  const examples = drivers.length > 2 ? [
    ['Spruce House', '28 Aspen Street'], ['Westside Transit Club', '105 Birch Road'],
    ['Brookside Lodge', '35 Willow Way'], ['Maple Community Centre', '87 Park Avenue'],
  ] : []
  const passengers = ['Passenger','Passenger','Morgan','Taylor','Sam','Rowan','Drew','Parker','Quinn','Riley','Avery']
  const vehicles = [['Ford','Transit'],['Toyota','Sienna'],['Ram','ProMaster'],['Chrysler','Pacifica']]
  return [
    account,
    ...examples.map(([name, address], i) => ({
      ...common, id: 'C' + (i + 2), kind: 'account',
      data: { name, address, status: 'active', phone: '780-555-016' + i,
        email: 'dispatch' + (i + 2) + '@example.test', reference: 'ORG-' + (101 + i), settlementMethods: ['Invoice'] },
    })),
    ...drivers.flatMap(({ id }, i) => [
      {
        ...common, id: 'P' + (i + 1), kind: 'customer',
        data: {
          name: passengers[i] ?? 'Passenger', lastName: 'P' + (i + 1), status: 'active', accountId: i < 2 ? account.id : undefined,
          phone: '780-555-' + (100 + i).toString().padStart(4, '0'), email: 'p' + (i + 1) + '@example.test',
          address: 'Northview Centre, 12 Cedar Avenue', reference: 'NV-' + (201 + i),
          notes: 'Confirm the pickup entrance when booking.',
        },
      },
      {
        ...common, id: 'V' + (i + 1), kind: 'vehicle',
        data: {
          name: 'Van ' + String(i + 1).padStart(2, '0'), status: 'active',
          make: vehicles[i % vehicles.length][0], model: vehicles[i % vehicles.length][1],
          year: 2024 - i % 4, plate: 'TEST-' + (i + 1), color: 'White', capacity: 6, vehicleType: 'Van',
          features: ['WAV'], driverId: id, reference: 'Unit ' + (101 + i),
        },
      },
    ]),
  ]
}

export function ledgerFixture({ section, invoiceId }) {
  const issuedAt = '2026-12-21T18:00:00Z'
  const invoice = {
    id: 'INV-1001', company: 'Waygon', customer: 'Northview Centre', address: '12 Cedar Avenue',
    issuedAt, dueOn: '2027-01-21', count: 1, total: 2100, version: 1,
  }
  const entry = {
    id: invoiceId ? 'RES-OW1006' : 'RES-OW1014', version: 1, passenger: 'Passenger P1', driver: 'Driver D1',
    method: 'Invoice', account: invoice.customer, accountId: 'C1', flags: [], recordedAt: issuedAt,
    pickupAt: issuedAt, adjustments: {}, charges: { subtotal: 2000, tax: 100, total: invoice.total },
  }
  if (section === 'settled' || section === 'disputes') {
    const disputed = section === 'disputes'
    const id = disputed ? 'RES-OW1009' : 'RES-OW1008'
    const dispute = { status: 'open', amount: 2100, openedAt: issuedAt, reason: 'Duplicate entry' }
    return {
      invoices: [], more: false,
      entries: [{ ...entry, id, method: 'External', account: '', accountId: '', settledAt: issuedAt,
        ...(disputed && { dispute }) }],
      events: [{ rideId: id, action: 'Recorded settlement', at: issuedAt, author: 'Dispatcher' }],
    }
  }
  return { invoices: [invoice], entries: section === 'invoices' ? [] : [entry], events: [], more: false }
}

// Pause the real CSS animation at frame zero so a fast machine can't miss it.
// Check the entrance even when the final drawer covers the entire phone screen.
export async function openDrawer(trigger, panel, side) {
  const pause = await trigger.page().evaluateHandle(() => {
    const style = new CSSStyleSheet()
    style.replaceSync('.ow-drawer[open] { animation-play-state: paused !important }')
    document.adoptedStyleSheets.push(style)
    return style
  })
  try {
    await trigger.click()
    const from = await panel.evaluate((el) => {
      const { left, right } = el.getBoundingClientRect()
      return left === innerWidth ? 'right' : right === 0 ? 'left' : 'inside viewport'
    })
    assert.equal(from, side, await panel.getAttribute('aria-label') + ' opening edge')
  } finally {
    await pause.evaluate((style) => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== style)
    })
    await pause.dispose()
  }
  await panel.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((a) => a.finished))
  })
}

export async function assertCentered(dialog) {
  const layout = await dialog.evaluate((el) => {
    const { left, top, right, bottom } = el.getBoundingClientRect()
    return {
      centered: Math.abs(left + right - innerWidth) < 1,
      inset: left > 0 && top > 0 && bottom < innerHeight,
      clipped: el.scrollWidth > el.clientWidth,
    }
  })
  assert.deepEqual(layout, { centered: true, inset: true, clipped: false }, await dialog.getAttribute('aria-label'))
}

export async function assertSheet(sheet, width = 855) {
  await sheet.waitFor()
  const layout = await sheet.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((animation) => animation.finished))
    const box = el.getBoundingClientRect()
    const head = el.querySelector(':scope > header').getBoundingClientRect()
    const foot = el.querySelector('.desk-actions').getBoundingClientRect()
    const body = el.querySelector('.desk-scroll, .desk-body')
    const tabs = el.querySelector('.directory-tabs > .desk-tabs')
    const pane = tabs?.parentElement.querySelector(':scope > :not(.desk-tabs, [hidden])')
    return {
      side: el.dataset.side, right: box.right, top: box.top, width: box.width, height: box.height,
      viewport: [innerWidth, innerHeight], header: head.top, footer: foot.bottom,
      clipped: el.scrollWidth > el.clientWidth || body.scrollWidth > body.clientWidth,
      tabsAboveFields: !pane || pane.getBoundingClientRect().top >= tabs.getBoundingClientRect().bottom - 1,
    }
  })
  const [vw, vh] = layout.viewport
  assert.deepEqual(layout, {
    side: 'right', right: vw, top: 0,
    width: width === 855 || width===780 ? Math.min(vw, 1248, Math.max(width, Math.round(vw * 0.65))) : Math.min(width, vw),
    height: vh,
    viewport: [vw, vh], header: 0, footer: vh, clipped: false, tabsAboveFields:true,
  }, await sheet.getAttribute('aria-label'))
}

// Exercise the restricted staff UI with browser-only records and no
// provider or write requests. The server suite separately tests the role.
async function checkRestrictedDirectory(context, api) {
  const page = await context.newPage()
  const base = new URL(api).origin
  assert.equal(base, 'http://127.0.0.1:18190')
  const requests = []
  const records = directoryFixtures([{id:'D1'},{id:'D2'}])
  records.push({...records[1],id:'archived',archived:true,data:{...records[1].data,lastName:'Removed'}})
  const members = ['D1','D2'].map(id => ({
    id, role:'driver', username:'sample-' + id, disabled:id === 'D2', pending:false, version:1,
    profile:{name:'Driver',lastName:id,phone:'7805550123',reference:'Test ' + id},
  }))
  await page.route('**/*', async r => {
    const req = r.request(), url = new URL(req.url())
    if (url.origin !== base || (req.method() !== 'GET' && !url.pathname.endsWith('/rides/search'))) {
      requests.push(req.method())
      return r.abort()
    }
    return r.continue()
  })
  await page.route(api + 'settings', async r => {
    const settings = await (await r.fetch()).json()
    await r.fulfill({ json: { ...settings, dispatchOnly:true } })
  })
  await page.route(api + 'drivers/D1', r=>r.fulfill({json:{...members[0],details:{},vehicleId:'V1',photo:''}}))
  await page.route(api + 'members', r => r.fulfill({json:{members}}))
  await page.route(api + 'directory', r => r.fulfill({json:{records}}))
  await page.route(api + 'billing/processor?*', r => r.fulfill({json:{
    enabled:true, live:false, linked:true, cards:[{brand:'Private card',last4:'0000'}],
  }}))
  const goto = route => page.goto(base + '/#/' + route)
  const list = page.locator('.directory-list')
  for (const [route,label,example] of directories.slice(0,4)) {
    await goto(route)
    await button(list, example).waitFor()
    await button(list, 'Download CSV').waitFor()
    const search = list.getByRole('searchbox')
    await search.fill('No matching item')
    assert.equal(await list.locator('tbody tr').count(),0)
    await search.fill('')
    if (label === 'Customer') {
      const sort = list.getByRole('combobox', {name:'Sort customers'})
      await sort.selectOption('-Customer')
      await button(list.locator('tbody tr').first(), 'Passenger P2').waitFor()
      await sort.selectOption('Customer')
      await button(list.locator('tbody tr').first(), 'Passenger P1').waitFor()
    }
    if (label !== 'Driver') {
      await button(list, 'Deleted').click()
      assert.equal(await button(list, example).count(), 0)
      if (label === 'Customer') await button(list, 'Passenger Removed').waitFor()
      await button(list, 'Active').click()
      await button(list, example).waitFor()
    }
    for (const width of [320,390,760,1080,1316]) {
      await page.setViewportSize({width,height:740})
      assert(await list.evaluate(el => el.scrollWidth <= el.clientWidth), label + ' list overflow at ' + width)
      assert(await list.locator('.desk-table-scroll').evaluate(el => el.scrollWidth <= el.clientWidth), label + ' table overflow at ' + width)
    }
    if (label === 'Driver') {
      assert.equal(await createButton(list, label).count(),1)
      await list.getByRole('combobox', {name:'Driver status filter'}).selectOption('suspended')
      assert.equal(await list.locator('tbody tr').count(),1)
      assert.equal(await button(list,'Driver D1').count(),0)
      await list.getByRole('combobox', {name:'Driver status filter'}).selectOption('all')
      await list.locator('tbody td').nth(1).click()
      const sheet = dialog(page,'Driver: Driver D1')
      assert(await sheet.getByLabel('First Name',{exact:true}).isEditable())
      assert(await sheet.getByRole('combobox',{name:'Vehicle',exact:true}).isEnabled())
      await sheet.getByLabel('First Name',{exact:true}).fill('Edited')
      assert(await button(sheet,'Save').isEnabled())
      await button(sheet,'Details').click()
      assert(await sheet.getByLabel('Keycloak username').evaluate(n=>n.readOnly))
      await page.keyboard.press('Escape')
      await button(page,'Discard').click()
      await sheet.waitFor({state:'detached'})
    }
  }
  await goto('customers')
  await button(list,'Passenger P1').click()
  const customer = dialog(page,'Edit Customer')
  for (const label of ['First name','Last name','Phone','Email','External reference','Default pickup']) {
    assert(await customer.getByLabel(label,{exact:true}).evaluate(el => el.readOnly),label)
  }
  assert(await customer.getByRole('combobox',{name:'Status',exact:true}).isDisabled())
  assert.equal(await button(customer,'Archive').count(),0)
  await button(customer,'Accounts').click()
  assert(await customer.getByRole('combobox',{name:'Corporate account',exact:true}).isDisabled())
  await button(customer,'Billing').click()
  await button(customer,'Add card').waitFor()
  assert(await button(customer,'Add card').isDisabled())
  assert.equal(await button(customer,'Update default card').count(),0)
  assert.equal(await customer.getByText(/Private card/).count(),0)
  await customer.getByLabel(/The customer authorizes/).check()
  assert(await button(customer,'Add card').isEnabled())
  await button(customer,'Details').click()
  await customer.getByLabel('Internal notes').fill('Fictional dispatcher note')
  assert(await button(customer,'Save notes').isEnabled())
  await button(customer,'Cancel').click()
  await button(page,'Discard').click()
  await customer.waitFor({state:'detached'})
  await button(list,'New Booking').first().click()
  const booking = dialog(page,'New Booking')
  assert(await booking.getByLabel('First Name *',{exact:true}).evaluate(el => el.readOnly))
  assert(await booking.getByLabel('Customer\'s Notes').isEditable())
  await page.keyboard.press('Escape')
  await button(dialog(page, 'Discard booking draft?'), 'Discard draft').click()
  await booking.waitFor({state:'detached'})
  await page.close()
  assert.deepEqual(requests,[])
}

export async function checkDirectorySheets(page, goto, api) {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  for (const [route, label] of directories) {
    await goto(route)
    const add = createButton(page, label)
    const sheet = dialog(page, 'Add ' + label)
    await openDrawer(add, sheet, 'right')
    await assertSheet(sheet)
    await page.mouse.click(30, 140)
    await sheet.waitFor({ state: 'detached' })
    assert.ok(await add.evaluate((el) => document.activeElement === el), label + ' focus restored')
  }

  await goto('corporate')
  await page.setViewportSize({ width: 390, height: 520 })
  const sheet = dialog(page, 'Add Account')
  await openDrawer(createButton(page, 'Account'), sheet, 'right')
  await assertSheet(sheet)
  const notes = sheet.getByLabel('Internal notes')
  await notes.fill('Unsaved account note')
  await button(sheet, '+ Add concierge').click()
  const email = sheet.getByLabel('Work email')
  await email.fill('concierge@example.test')
  await email.scrollIntoViewIfNeeded()
  const field = await email.boundingBox()
  const header = await sheet.locator('header').boundingBox()
  const footer = await sheet.locator('.desk-actions').boundingBox()
  assert.ok(field.y >= header.y + header.height + 3, 'focus outline clears the header')
  assert.ok(field.y + field.height + 3 <= footer.y, 'focus outline clears the footer')
  await assertSheet(sheet)
  await button(sheet, 'Cancel').click()
  const prompt = dialog(page, 'Discard unsaved changes?')
  await button(prompt, 'Keep editing').click()
  assert.equal(await notes.inputValue(), 'Unsaved account note')
  assert.equal(await email.inputValue(), 'concierge@example.test')
  await page.setViewportSize({ width: 1280, height: 820 })
  await page.mouse.click(30, 140)
  await button(prompt, 'Discard').click()
  await sheet.waitFor({ state: 'detached' })
  await checkSheetSave(page, api)
  await checkRestrictedDirectory(page.context(), api)
  console.log('Chrome verified six right drawer entrances, backdrop, focus, mobile scrolling and save recovery.')
}

// Hold a save in the disposable fleet, then simulate a lost response.
async function checkSheetSave(page, api) {
  const path = api + 'directory'
  const release = Promise.withResolvers()
  const hold = async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    await release.promise
    return route.fulfill({ status: 503, json: {} })
  }
  await page.route(path, hold)
  const sheet = dialog(page, 'Add Account')
  try {
    await createButton(page, 'Account').click()
    await sheet.getByLabel('Name', { exact: true }).fill('Pending account')
    const pending = page.waitForRequest((r) => r.url() === path && r.method() === 'PUT')
    await button(sheet, 'Save').click()
    await pending
    await button(sheet, 'Saving…').waitFor()
    await page.keyboard.press('Escape')
    await page.mouse.click(30, 140)
    assert.ok(await button(sheet, 'Close').isDisabled())
    await assertSheet(sheet)
  } finally {
    release.resolve()
  }
  await button(sheet, 'Retry same request').waitFor()
  await page.unroute(path, hold)
  await page.setViewportSize({ width: 320, height: 480 })
  await assertSheet(sheet)
  await page.keyboard.press('Escape')
  const prompt = dialog(page, 'Close without confirming the result?')
  await button(prompt, 'Return to request').click()
  assert.equal(await sheet.getByLabel('Name', { exact: true }).inputValue(), 'Pending account')
  await button(sheet, 'Close anyway').click()
  await button(prompt, 'Close and check records').click()
  await sheet.waitFor({ state: 'detached' })
  await page.setViewportSize({ width: 1280, height: 820 })
}

async function checkAccountTabs(page, capture) {
  const account = dialog(page, 'Edit Account')
  await button(page, 'Northview Centre').click()
  await button(account, 'Members').click()
  await capture(page, 'account-members', 1316, 915)
  await button(account, 'Pricing & Billing').click()
  await capture(page, 'account-billing', 1316, 915)
  await button(account, 'Members').click()
  await button(account, 'Remove').first().click()
  const confirm = dialog(page, 'Remove member?')
  await assertCentered(confirm)
  await page.keyboard.press('Escape')
  await confirm.waitFor({ state: 'detached' })
  const email = account.getByLabel('Work email')
  await email.fill('incomplete')
  await button(account, 'Pricing & Billing').click()
  assert.equal(await account.getByLabel('Rate Group').inputValue(), 'regional')
  assert.ok(await account.getByRole('checkbox', { name: 'Invoice' }).isChecked())
  await button(account, 'Save').click()
  await account.locator('input:invalid:focus').waitFor()
  assert.equal(await email.inputValue(), 'incomplete')
  await email.fill('updated@example.test')
  await button(account, 'Company').click()
  await account.getByRole('textbox', { name: 'Name', exact: true }).fill('')
  await button(account, 'Members').click()
  assert.equal(await email.inputValue(), 'updated@example.test')
  await button(account, 'Save').click()
  await account.locator('input:invalid:focus').waitFor()
  await account.getByText('Company Details').waitFor()
  await button(account, 'Cancel').click()
  await button(dialog(page, 'Discard unsaved changes?'), 'Discard').click()
  await account.waitFor({ state: 'detached' })
}

export async function captureSheets(page, capture) {
  const go = (route) => page.goto(new URL('/#/' + route, page.url()).href)
  const compact = (sheet) => assertSheet(sheet, 540)
  async function show(name, file, check = assertSheet) {
    const sheet = dialog(page, name)
    await check(sheet)
    await capture(page, file, 1316, 915)
    await page.setViewportSize({ width: 390, height: 844 })
    await check(sheet)
    await capture(page, file + '-phone', 390, 844)
    await page.setViewportSize({ width: 320, height: 480 })
    await check(sheet)
    await page.keyboard.press('Escape')
    await sheet.waitFor({ state: 'detached' })
    await page.setViewportSize({ width: 1316, height: 915 })
  }

  await page.setViewportSize({ width: 1316, height: 915 })
  for (const [route, label, example] of directories) {
    await go(route)
    const stem = label.toLowerCase()
    await button(page, example).waitFor()
    if (!route.startsWith('settings/')) {
      await page.mouse.move(5, 5)
      await capture(page, stem + '-list', 1316, 915)
      await capture(page, stem + '-list-phone', 390, 844)
      await page.setViewportSize({width: 1316, height: 915})
    }
    await createButton(page, label).click()
    await show('Add ' + label, stem + '-create')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const heading=label==='Driver'?'Driver: '+example:'Edit '+label
    await openDrawer(button(page, example), dialog(page, heading), 'right')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const sheet = dialog(page, heading)
    if (label === 'Customer') {
      await button(sheet, 'Billing').click()
      await sheet.getByText(/Stripe is off/).waitFor()
      await capture(page, 'customer-billing', 1316, 915)
      await button(sheet, 'Accounts').click()
      await capture(page, 'customer-accounts', 1316, 915)
      await button(sheet, 'Details').click()
    }
    if (label === 'Driver') {
      await button(sheet, 'Details').click()
      assert.ok(await sheet.getByLabel('Keycloak username').evaluate(el => el.readOnly))
      await capture(page, 'driver-access', 1316, 915)
      await button(sheet,'Commissions').click()
      const useFleet = sheet.getByLabel('Use fleet commission rates')
      const subtotal = sheet.getByLabel('Subtotal (%)', {exact:true})
      assert(await useFleet.isChecked())
      assert(await subtotal.isDisabled())
      assert.equal(await subtotal.inputValue(), '42.00')
      await useFleet.uncheck()
      await subtotal.fill('35.50')
      await button(sheet,'Public Profile').click()
      await button(sheet,'Commissions').click()
      assert.equal(await subtotal.inputValue(), '35.50')
      await capture(page,'driver-commissions',1316,915)
      await capture(page,'driver-commissions-phone',390,844)
      await useFleet.check()
      assert.equal(await subtotal.inputValue(), '42.00')
      assert(await button(sheet,'Save').isDisabled())
      await button(sheet,'Ratings').click()
      await sheet.getByText(/4.5 out of 5/).waitFor()
      await capture(page,'driver-ratings',1316,915)
      await capture(page,'driver-ratings-phone',390,844)
      await button(sheet,'Reports').click()
      assert.equal(await button(sheet,'Download (CSV)').count(),2)
      await capture(page,'driver-reports',1316,915)
      await capture(page,'driver-reports-phone',390,844)
      await page.setViewportSize({width:1316,height:915})
      await button(sheet, 'Public Profile').click()
      await sheet.locator('.street-map[aria-busy="false"] [data-vehicle="available"]').waitFor()
      await sheet.getByText('TEST-1', { exact: true }).waitFor()
      const available = sheet.getByRole('combobox', { name: 'Add a vehicle', exact: true })
      assert(await available.isEnabled())
      assert(await sheet.getByRole('combobox', { name: 'Vehicle', exact: true }).isDisabled())
      await page.setViewportSize({ width: 1920, height: 968 })
      await assertSheet(sheet,780)
      await capture(page, 'driver-wide', 1920, 968)
      await page.setViewportSize({ width: 1316, height: 915 })
    }
    await show(heading, stem + '-details',label==='Driver'?s=>assertSheet(s,780):assertSheet)
    if (label === 'Account') await checkAccountTabs(page, capture)
    if (label === 'Driver' || label === 'Customer') {
      await button(page, example).click()
      const email = sheet.getByLabel('Email', { exact: true })
      await email.fill('incomplete')
      await button(sheet, label === 'Driver' ? 'Details' : 'Accounts').click()
      await email.waitFor({ state: 'hidden' })
      await button(sheet, 'Save').click()
      await sheet.locator('input:invalid:focus').waitFor()
      assert.equal(await email.inputValue(), 'incomplete')
      await button(sheet, 'Cancel').click()
      await button(dialog(page, 'Discard unsaved changes?'), 'Discard').click()
      await sheet.waitFor({ state: 'detached' })
    }
  }
  await go('pricing/serviceLevels')
  await button(page, 'New').click()
  await show('New Service Level', 'service-create', assertCentered)
  await go('pricing/serviceLevels/van')
  await button(page, 'Edit').click()
  await show('Edit Service Level', 'service-details', assertCentered)
  await go('pricing/rateGroups/regional/rates')
  await button(page, 'Upload CSV').click()
  await show('Upload CSV', 'rate-upload', assertCentered)
  await button(page, '+ New Rate').click()
  await page.locator('.price-rate-drawer .street-map[aria-busy="false"]').nth(1).waitFor()
  await show('New Custom Rate', 'rate-editor-create')
  await button(page, 'Edit').click()
  await show('Edit Rate Group', 'rate-group-details', assertCentered)
  await button(page, 'New').click()
  await show('New Rate Group', 'rate-group-create', assertCentered)
  await go('settings/banking')
  await button(page, 'Edit banking details').click()
  await show('Edit banking details', 'banking-details', compact)
  await go('billing/unsettled')
  await button(page, 'RES-OW1014').click()
  await show('Billing · RES-OW1014', 'charge-details')
  await page.getByLabel('Invoice RES-OW1014').check()
  await button(page, 'Create invoice (1)').click()
  await show('Create corporate invoice', 'invoice-create', compact)
  await go('billing/invoices')
  await button(page, 'INV-1001').click()
  await page.getByText('Line items').waitFor()
  await show('INV-1001', 'invoice-details')
  await button(page, 'INV-1001').click()
  await button(dialog(page, 'INV-1001'), 'Record payment').click()
  await show('Settle INV-1001', 'invoice-settle', compact)
  await button(dialog(page, 'INV-1001').locator('.desk-actions'), 'Close').click()
  await go('billing/settled')
  await button(page, 'RES-OW1008').click()
  await show('Billing · RES-OW1008', 'settled-details')
  await button(page, 'RES-OW1008').click()
  await button(page, 'Open dispute').click()
  await show('Open dispute · RES-OW1008', 'dispute-create', compact)
  await button(dialog(page, 'Billing · RES-OW1008').locator('.desk-actions'), 'Close').click()
  await go('billing/disputes')
  await button(page, 'RES-OW1009').click()
  await show('Billing · RES-OW1009', 'dispute-details')
}
