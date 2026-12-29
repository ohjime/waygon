import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { driverFlow } from './driver-flow.mjs'
import { assertCentered, assertSheet, captureSheets, directoryFixtures, ledgerFixture, openDrawer } from './sheets.mjs'
import { fakeMaps } from './maps.mjs'

const stops = [
  'Northview Centre, 12 Cedar Avenue', 'Westlake Clinic, 80 Birch Street',
  'Linden House, 22 Primrose Road', 'Orchard Medical Plaza, 65 Grove Lane',
  'Oak Terrace, 117 Willow Boulevard', 'Riverpark Pavilion, 41 Spruce Court',
  'Pine Ridge, 8 Westbrook Place', 'Maple Gardens, 605 Meadow Road',
  'Hilltop Centre, 45 Old Mill Drive', 'Cloverfield Square, 36 Garden Way',
  'Springvale Hospital, 77 Sunrise Avenue', 'Kingswood Lodge, 92 Cypress Street',
  'Lakeshore Village, 208 Crescent Lane',
]
const previewStatuses = ['assigned', 'unassigned', 'en_route', 'arrived', 'in_progress', 'completed', 'canceled']

function sample(i) {
  const minutes = 10 * 60 + Math.floor(i / 3) * 10
  const time = Math.floor(minutes / 60) + ':' + String(minutes % 60).padStart(2, '0')
  return {
    guest: { firstName: 'Passenger', lastName: 'P' + (i + 1), phone: '555-0100' },
    pickupLocal: '2026-12-25T' + time,
    pickup: stops[i * 3 % stops.length] + ', North District',
    destination: stops[(i * 3 + 1 + i % 7) % stops.length] + ', West District',
    passengers: i % 7 === 5 ? 2 : 1,
    service: 'Accessible Van', payment: 'External',
    customerNotes: 'Please meet at the main entrance.',
  }
}

// The screenshot environment opts into the offline map so no credentials or
// Google requests are needed. Other checks supply the simulated Google SDK.
function previewSettings(useLocalMaps) {
  const widget = { enabled: false, height: 600, width: 480, theme: 'default' }
  return { useLocalMaps,
    version: 1, company: 'Waygon', permissions: {}, alerts: {}, billing: {
      invoiceDays: 30, cancellationFee: 0, cancellationMinutes: 0,
      reviewMethods: [], subtotal: {}, surcharges: {}, tolls: {}, distanceKm: {}, commission: { enabled: false },
    },
    customerWidget: widget, conciergeWidget: widget,
  }
}

// Preview never reads or writes local reservations. Only the browser receives
// these synthetic responses. The disposable integration run uses real endpoints.
export async function previewFixtures(context) {
  const samples = [
    [53.5446, -113.4905], [53.552, -113.509], [53.539, -113.511], [53.549, -113.478],
  ]
  const drivers = Array.from({ length: 11 }, (_, i) => {
    const [latitude, longitude] = samples[i] ?? []
    const position = samples[i] && { latitude, longitude, sampledAt: '2026-12-25T07:04:48Z' }
    return {
      name: 'Driver D' + (i + 1), id: 'D' + (i + 1), online: i < 3, busy: i === 2,
      vehicle: 'Van ' + String(i + 1).padStart(2, '0'), presenceVersion: 1,
      location: i < 3 ? position : undefined, lastLocation: i >= 3 ? position : undefined,
    }
  })
  const directory = directoryFixtures(drivers)
  const van = directory.find(v => v.kind === 'vehicle')
  directory.push({ ...van, id: 'V12', data: {
    ...van.data, name: 'Van 12', plate: 'TEST-12', reference: 'Unit 112', driverId: undefined,
  } })
  const settings = previewSettings(true)
  settings.billing.commission = { enabled: true, subtotal: 4200, waiting: 3000, tolls: 0, tips: 10000, adjustment: 0 }
  const members = [
    { id: 'D12', role: 'driver', version: 1, pending: true, username: 'sample-D12',
      profile: { name: 'Driver', lastName: 'D12', reference: 'D12', email: 'D12@example.test' } },
    ...drivers.map(({ id }, i) => ({
      id, role: 'driver', version: 1, username: 'sample-' + id,
      profile: { name: 'Driver', lastName: id, reference: id, email: id + '@example.test', phone: '780-555-0' + (130 + i) },
    })),
    { id: 'S1', role: 'admin', dispatchOnly: true, username: 'sample-s1', profile: { name: 'Dispatcher S1' } },
    { id: 'A1', role: 'admin', self: false, username: 'sample', profile: { name: 'Other Admin' } },
    { id: 'A2', role: 'admin', self: true, username: 'dispatch', profile: { name: 'Casey', lastName: 'Morgan' } },
  ]
  const rates={mode:'custom',base:1000,minimum:1500,distance:200,duration:50,waiting:50,grace:5,extraPassenger:0,tax:500,tip:0}
  const service={id:'van',kind:'service',archived:false,version:1,data:{name:'Accessible Van',capacity:8,rates,roundTrip:true,defaultPayment:'External'}}
  const group={id:'regional',kind:'group',archived:false,version:1,data:{name:'City rates',description:'Accessible transport',zoneRates:[{name:'Central pickup',pickupZone:'z1',rates:{...rates,mode:'flat',base:2250}},{name:'Central drop-off',destinationZone:'z1',rates:{...rates,mode:'flat',base:1750}}]}}
  const coupon={id:'winter',kind:'coupon',archived:false,version:1,redeemed:7,data:{name:'WINTER',percent:1000,description:'Winter rides',starts:'2026-12-01',ends:'2027-01-31',maxRedemptions:50,maxPerUser:2}}
  const zones=[{id:'z1',kind:'zone',archived:false,version:1,data:{name:'Central District',regions:[{points:[
    [53.559,-113.531],[53.562,-113.485],[53.551,-113.472],[53.538,-113.491],[53.537,-113.508],[53.551,-113.530]
  ].map(([latitude,longitude])=>({latitude,longitude}))}]}}]
  const records = Array.from({ length: 45 }, (_, i) => {
    const booking = {...sample(i),serviceId:'van', pickupPoint:{latitude:53.546,longitude:-113.496},destinationPoint:{latitude:53.537,longitude:-113.487}}
    const day = i < 24 ? '2026-12-29' : '2026-12-30'
    booking.pickupLocal = day + 'T' + (i === 0 ? '09:00' : booking.pickupLocal.slice(11))
    if (i === 1) Object.assign(booking, {
      guest: { firstName: 'Lena', lastName: 'Sample', phone: '+1 780-555-0145', email: 'lena@example.test' },
      pickupLocal: '2026-12-29T09:00', pickup: 'Northview Centre, Edmonton, AB, Canada',
      destination: 'Westlake Clinic, Edmonton, AB, Canada',
      pickupPoint: {latitude:53.5446,longitude:-113.4909},
      destinationPoint: {latitude:53.5230,longitude:-113.6244}, customerNotes: '',
    })
    const status = previewStatuses[i] ?? (i % 8 === 0 ? 'assigned' : 'unassigned')
    const driver = status === 'unassigned' ? undefined : drivers[i * 5 % drivers.length]
    const events = [{action:'booked', version:1, author:'Dispatcher', role:'Dispatch',
      fields:[], occurredAt:'2026-12-23T18:05:00Z', recordedAt:'2026-12-23T18:05:01Z'}]
    if (i === 1) events.push({
      action: 'updated', version: 2, author: 'Casey Morgan', role: 'Dispatch',
      fields: ['Pickup time', 'Driver notes'], occurredAt: '2026-12-24T19:22:30Z', recordedAt: '2026-12-24T19:22:31Z',
    })
    return {
      id: 'RES-OW' + (1001 + i), version: events.length, booking, driverId: driver?.id, driverName: driver?.name,
      pickupAt: booking.pickupLocal + ':00-07:00',
      progress: status === 'assigned' || status === 'unassigned' ? 'scheduled' : status,
      billing: status === 'canceled' ? 'void' : status === 'completed' ? 'closed' : 'open',
      bookedBy: 'Dispatcher', events, deliveries: [],
      fare: i === 1 ? { service: booking.service, source: booking.service, rates, charges: { total: 3990 } } : undefined,
    }
  })
  const rows = records.map((r, i) => ({
    ...r, ...r.booking, passenger: r.booking.guest.firstName + ' ' + r.booking.guest.lastName, pending: false,
  }))
  await context.route('**/api/dispatch/**', async route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (['events','streets','route'].some(p=>path==='/api/dispatch/'+p))return route.continue()
    if(path==='/api/dispatch/activity')return route.fulfill({json:{unconfirmed:0,unassigned:0,incoming:0,needsReply:0,latestMessage:0,threads:[]}})
    if(path==='/api/dispatch/maps')return route.fulfill({json:{browserKey:''}})
    if(path.endsWith('/deliveries'))return route.fulfill({json:{items:[]}})
    if(path.endsWith('/notification-preview'))return route.fulfill({json:{
      subject:'Trip confirmation',to:'lena@example.test',body:'Waygon · Your ride on December 29 at 9:00 AM is scheduled.',
    }})
    if(path==='/api/dispatch/quote'){
      const {distanceMeters,durationMinutes,passengers,service}=req.postDataJSON()
      const subtotal=rates.base+Math.round(distanceMeters*rates.distance/1000)+durationMinutes*rates.duration
      const tax=Math.round(subtotal*rates.tax/10000)
      return route.fulfill({json:{service,source:service,rates,distanceMeters,durationMinutes,passengers,surcharges:[],
        charges:{subtotal,tax,total:subtotal+tax,discount:0,waiting:0,tolls:0,surcharges:0,tip:0}}})
    }
    if (path.startsWith('/api/dispatch/drivers/')) {
      const [, , , , id, tab] = path.split('/')
      const member = members.find(m => m.role === 'driver' && m.id === id)
      if (!member) return route.fulfill({status:404,json:{}})
      if (tab === 'ratings') return route.fulfill({json:{count:2,average:4.5,items:[
        {rideId:'RES-OW1006',stars:5,comment:'On time and helpful.',at:'2026-12-23T21:35:00Z'},
        {rideId:'RES-OW1013',stars:4,comment:'',at:'2026-12-18T17:35:00Z'},
      ]}})
      if (tab==='history') return route.fulfill({json:{zone:'America/Edmonton',rides:[],online:[]}})
      const selected=directory.find(v=>v.kind==='vehicle'&&v.data.driverId===id)
      return route.fulfill({json:{...member,photo:'',vehicleId:selected?.id??'',details:{
        city:'Edmonton',state:'AB',number:'Unit '+id,employment:'Employee',fullTime:true,
        documents:[{type:'Commercial licence',number:'SAMPLE-'+id,expires:'2028-10-21'}],
      }}})
    }
    if(path==='/api/dispatch/members')return route.fulfill({json:{members}})
    if (path === '/api/dispatch/requests') return route.fulfill({ json: { requests: [] } })
    if (path === '/api/dispatch/uploads') return route.fulfill({ json: {
      batches: [{ at: '2026-12-23T18:05:00Z', author: 'Dispatcher', ids: records.slice(0, 4).map(r => r.id) }],
    } })
    if (path === '/api/dispatch/settings') return route.fulfill({ json: settings })
    if (path === '/api/dispatch/directory') return route.fulfill({ json: { records: directory } })
    if (path === '/api/dispatch/billing/processor') return route.fulfill({ json: { enabled: false } })
    if (path === '/api/dispatch/connections') {
      const off = { enabled: false, configured: false, credential: false, provider: 'Off' }
      return route.fulfill({ json: {
        payment: off, sms: off, email: off, push: off, maps: off,
        livePayments: false, devices: 0, pending: 0, attention: 0,
      } })
    }
    if (path === '/api/dispatch/billing/search') return route.fulfill({ json: ledgerFixture(req.postDataJSON()) })
    if(path==='/api/dispatch/pricing')return route.fulfill({json:{rules:[service,group,coupon,...zones]}})
    if(path==='/api/dispatch/reports/weekly'){
      const amounts=[
        [31525,68350,72140,42450,88400,93500,54600],
        [26750,51625,81200,68350,57500,79325,48000],
        [22000,52450,65000,47125,63500,75400,32000],
        [44125,78000,95300,65250,77600,63300,33200],
        [30000,74350,85500,66100,69250,81500,31700],
        [21400,70000,69300,45000,62300,87600,22000],
      ]
      const date=d=>new Date(Date.UTC(2026,11,20+d)).toISOString().slice(0,10)
      const weeks=amounts.map((daily,i)=>({
        from:date(-i*7),to:date(6-i*7),daily,billed:daily.reduce((a,b)=>a+b,0),
        ...(i === 0 ? { unpostedTrips: 3, unpostedFares: 7525 } : {}),
        completed:[94,83,79,96,88,81][i],canceled:8-i,riderCanceled:0,
        dispatchCanceled:7-i,driverCanceled:1,automaticCanceled:0,newCustomers:11+i,returningCustomers:42-i,
      }))
      return route.fulfill({json:{zone:'America/Edmonton',weeks}})
    }
    if (path.startsWith('/api/dispatch/reports')) {
      const run = {
        id: 'weekly-1', author: 'Dispatcher', at: '2026-12-23T18:05:00Z', kind: 'weekly',
        from: '2026-12-07', to: '2026-12-20', zone: 'America/Edmonton',
      }
      if (path === '/api/dispatch/reports') return route.fulfill({ json: { runs: [{...run,id:'driver-1',kind:'drivers'},{...run,id:'trips-1',kind:'trips'},run] } })
      return route.fulfill({ json: { ...run, lines: ['2026-12-07', '2026-12-14'].map((label, i) => ({
        label, rides: 10+i, completed: 9+i, canceled: 1, passengers: 13+i, billed: 21000+1500*i,
        settled: 21000+1500*i, tax: 1000+70*i, disputed: 0, lost: 0, commission: 0, paidOut: 0,
      })) } })
    }
    if (path === '/api/dispatch/rides/search') {
      const { offset, status = 'all', statuses } = req.postDataJSON()
      const selected = statuses ?? ({
        all: previewStatuses.slice(0, 5), active: previewStatuses.slice(2, 5), scheduled: previewStatuses.slice(0, 2),
      }[status] ?? [status])
      const matches = rows.filter(r => selected.includes(r.progress === 'scheduled'
        ? (r.driverId ? 'assigned' : 'unassigned') : r.progress))
      return route.fulfill({ json: { drivers, unconfirmed: 0, fleetNow: '2026-12-25T01:05:00-06:00',
        rows: matches.slice(offset, offset + 40), more: offset + 40 < matches.length } })
    }
    const record = records.find(r => path === '/api/dispatch/rides/' + r.id)
    if (record && req.method() === 'GET') return route.fulfill({ json: record })
    return route.abort()
  })
}

const button = (target, name) => target.getByRole('button', { name, exact: true })
export const accountMenu = page => page.getByRole('button', { name: /^Account menu for / })
const table = page => page.getByRole('table', { name: 'Rides' })
const dialog = page => page.getByRole('dialog', { name: 'Reservation', exact: true })

export async function captureRides(page, capture) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await button(page, 'RES-OW1001').waitFor()
  await button(page, 'Account menu for Casey Morgan').waitFor()
  const menu = page.getByRole('group', { name: 'Ride statuses' })
  const choice = name => menu.getByRole('checkbox', { name, exact: true })
  assert.deepEqual(await table(page).locator('tbody tr').evaluateAll(rows => [...new Set(rows.map(r => r.dataset.status))]),
    previewStatuses.slice(0, 5))
  await button(page, 'Status').click()
  await page.mouse.move(310, 10)
  await capture(page, 'ride-status', 1440, 960)
  const swatches = await menu.locator('label').evaluateAll(labels => Object.fromEntries(
    labels.map(el => [el.dataset.status, getComputedStyle(el).backgroundColor])))
  await choice('Completed').check()
  await button(page, 'RES-OW1006').waitFor()
  assert.equal(await button(page, 'RES-OW1007').count(), 0)
  await choice('Canceled').check()
  await button(page, 'RES-OW1007').waitFor()
  await page.keyboard.press('Escape')
  const colors = await table(page).locator('tbody tr').evaluateAll(rows =>
    Object.fromEntries(rows.map(row => [row.dataset.status, getComputedStyle(row).backgroundColor])),
  )
  assert.deepEqual(Object.keys(colors).sort(), [...previewStatuses].sort())
  const statusColor = {
    assigned:'rgb(229, 251, 229)',unassigned:'rgb(255, 255, 255)',en_route:'rgb(255, 255, 226)',
    arrived:'rgb(255, 239, 209)',in_progress:'rgb(255, 231, 226)',completed:'rgb(223, 242, 251)',canceled:'rgb(237, 235, 230)',
  }
  assert.deepEqual(colors,statusColor)
  assert.deepEqual(swatches,statusColor)
  for(const status of previewStatuses){
    const row=table(page).locator('tbody tr[data-status="'+status+'"]').first()
    await row.click()
    const selector=dialog(page).getByLabel('Reservation status')
    assert.equal(await selector.evaluate(el=>getComputedStyle(el).backgroundColor),statusColor[status==='unassigned'?'assigned':status],status)
    assert.equal(await row.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(0, 83, 128)')
    await page.keyboard.press('Escape')
    await dialog(page).waitFor({state:'detached'})
  }
  await button(page, 'Status').click()
  await choice('Completed').uncheck()
  await button(page, 'RES-OW1007').waitFor()
  assert.equal(await button(page, 'RES-OW1006').count(), 0)
  await choice('Canceled').uncheck()
  await button(page, 'RES-OW1001').waitFor()
  await page.keyboard.press('Escape')
  await page.mouse.move(310,10)
  const nav = page.locator('.ow-sidebar')
  await page.evaluate(() => document.fonts.ready)
  assert.equal((await nav.boundingBox()).width, 200)
  for (const selector of ['.ow-new', '.ow-group', '.ow-filter', '.ow-collapse']) {
    assert.equal(await nav.locator(selector).first().evaluate(el => getComputedStyle(el).fontSize), '13px')
  }
  await page.setViewportSize({ width: 1280, height: 820 })
  assert.ok(await page.locator('.ow-table-window').evaluate(el =>
    el.scrollWidth > el.clientWidth && document.documentElement.scrollWidth <= innerWidth))
  await capture(page, 'dispatch', 1440, 960)
  await button(page, 'Customize').click()
  await capture(page, 'ride-columns', 1440, 960)
  await button(page, 'Done').click()
  await page.setViewportSize({ width: 574, height: 518 })
  await page.reload()
  await button(page, 'Expand').waitFor()
  await button(page, 'Account menu for Casey Morgan').waitFor()
  await button(page, 'RES-OW1001').waitFor()
  const sidebar = page.getByRole('navigation', { name: 'Dispatch', exact: true })
  await sidebar.locator('.ow-brand img').evaluate(img => img.decode())
  await page.waitForFunction(() => {
    const icons = [...document.querySelectorAll('.ow-sidebar use')]
    return icons.length > 1 && icons.every(icon => icon.getBBox().width > 0)
  })
  assert.ok(await sidebar.locator('.ow-nav-list').evaluate(el => el.scrollHeight <= el.clientHeight))
  await capture(page, 'compact', 574, 518)
  await capture(page, 'phone', 390, 844)
  await button(page, 'Status').tap()
  assert.ok(await menu.evaluate(el => el.getBoundingClientRect().right <= innerWidth))
  await capture(page, 'ride-status-phone', 390, 844)
  await page.locator('.ow-bar h1').tap()
  await menu.waitFor({state:'hidden'})
  await button(page, 'Customize').tap()
  await capture(page, 'ride-columns-phone', 390, 844)
  await button(page, 'Done').tap()
  await accountMenu(page).tap()
  await button(page, 'Log out').waitFor()
  await capture(page, 'account-phone', 390, 844)
  const business=page.getByRole('heading',{name:/Royal Wagon Accessible Inc\. \/ GST Number \(701684128\)/})
  await business.tap()
  await button(page, 'Log out').waitFor({ state: 'hidden' })
  await button(sidebar, 'Rides').tap()
  await button(sidebar, 'All').tap()
  await button(sidebar, 'Expand').waitFor()
  await button(sidebar,'Unassigned').waitFor()
  await button(page,'RES-OW1001').waitFor()
  await capture(page,'navigation-phone',390,844)
  await business.tap()
  await button(sidebar,'Unassigned').waitFor({state:'hidden'})
  await button(page,'Apps').tap()
  await button(page,'Data').waitFor()
  await capture(page,'apps-phone',390,844)
  await business.tap()
  for (const [width, height, suffix] of [[1316, 915, ''], [390, 844, '-phone']]) {
    await page.setViewportSize({ width, height })
    await button(page, 'New Booking').click()
    const draft = page.getByRole('dialog', { name: 'New Booking' })
    await draft.waitFor()
    await capture(page, 'booking' + suffix, width, height)
    const driver = draft.getByRole('combobox', { name: 'Driver', exact: true })
    await driver.click()
    const choices = draft.getByRole('listbox', { name: 'Choose a driver' })
    await choices.getByRole('option', { name: /No driver assigned/ }).waitFor()
    await capture(page, 'booking-drivers' + suffix, width, height)
    await driver.fill('Van 03')
    assert.equal(await choices.getByRole('option').count(), 1)
    await choices.getByRole('option', { name: /Driver D3.*busy/i }).tap()
    assert.equal(await driver.inputValue(), 'Driver D3')
    await driver.click()
    await driver.fill('D11')
    await driver.press('ArrowDown')
    await driver.press('Enter')
    assert.equal(await driver.inputValue(), 'Driver D11')
    await draft.getByText(/Driver offline/).waitFor()
    await driver.click()
    await choices.getByRole('option', { name: /No driver assigned/ }).tap()
    assert.equal(await driver.inputValue(), '')
    assert.equal(await draft.getByText(/Preview driving route|Manual estimate|Edit measurements/).count(), 0)
    assert.equal(await draft.locator('canvas,.street-map,.ow-route-pin').count(), 0)
    const external = draft.getByLabel('External Trip ID', { exact: true })
    const positions = await Promise.all([draft.getByLabel('Pickup Date/Time *'), external, draft.getByLabel('Pickup Location *')].map(async field => (await field.boundingBox()).y))
    assert(positions[0] < positions[1] && positions[1] < positions[2])
    await external.fill('SAMPLE-DRAFT')
    const discard = page.getByRole('dialog', { name: 'Discard booking draft?' })
    await button(draft, 'Close new booking').click()
    await discard.waitFor()
    await capture(page, 'booking-unsaved' + suffix, width, height)
    await button(discard, 'Keep editing').click()
    assert.equal(await external.inputValue(), 'SAMPLE-DRAFT')
    if (width > 1000) {
      await page.mouse.click(width - 20, 180)
      await button(discard, 'Close').click()
      assert.equal(await external.inputValue(), 'SAMPLE-DRAFT')
    }
    await page.keyboard.press('Escape')
    await discard.waitFor()
    await page.keyboard.press('Escape')
    await discard.waitFor({ state: 'detached' })
    assert.equal(await external.inputValue(), 'SAMPLE-DRAFT')
    await button(draft, 'Cancel').click()
    await button(discard, 'Discard draft').click()
    await draft.waitFor({ state: 'detached' })
    const assignedRoute = page.waitForResponse(r => r.url().endsWith('/api/dispatch/route') && r.ok())
    await button(page, 'RES-OW1001').click()
    const assigned = dialog(page)
    await assignedRoute
    await assigned.locator('.street-map[aria-busy="false"]').waitFor()
    await assigned.locator('.street-pin[data-vehicle="available"]').waitFor()
    assert.deepEqual(await assigned.locator('.street-pin[data-stop]').allTextContents(), ['A','B'])
    assert.equal(await assigned.locator('.street-pin').count(), 3)
    await assigned.locator('.ow-res-canvas').scrollIntoViewIfNeeded()
    assert.deepEqual(await assigned.locator('.ow-res-canvas [data-facing]').evaluateAll(items => items.map(el => {
      const pin = el.getBoundingClientRect()
      const area = el.closest('.ow-res-canvas').getBoundingClientRect()
      const credit = el.closest('.street-map').querySelector('.street-credit').getBoundingClientRect()
      const dir = el.dataset.facing
      if (dir === 'down' && pin.top - 26 < area.top || dir === 'up' && pin.bottom + 26 > credit.top) return 'clipped'
      return el.dataset.tag
    })), ['Pickup','Drop-off'])
    const vehicle = assigned.locator('.street-pin[data-vehicle]')
    assert.equal(await vehicle.getAttribute('data-tag'), null)
    assert.equal(await vehicle.getAttribute('data-progress'), 'scheduled')
    assert.equal(await assigned.locator('.ow-pin-dot').count(), 2)
    await capture(page, 'assigned-trip' + suffix, width, height)
    await button(assigned,'Close reservation').click()
    await assigned.waitFor({state:'detached'})
    const reading = page.waitForResponse(r => r.url().endsWith('/api/dispatch/route') && r.ok())
    await button(page, 'RES-OW1002').click()
    const sheet = dialog(page)
    await sheet.getByText('Lena Sample').waitFor()
    await reading
    await sheet.locator('.street-map[aria-busy="false"]').waitFor()
    await sheet.getByText('No ride notification logs found.').waitFor()
    await sheet.locator('.street-pin').nth(1).waitFor()
    await capture(page, 'reservation' + suffix, width, height)
    await button(sheet, 'Actions').click()
    await button(sheet, 'Get Quote').waitFor()
    await capture(page, 'reservation-actions' + suffix, width, height)
    await button(sheet, 'Get Quote').click()
    await sheet.getByText(/Estimated CAD/).waitFor()
    await capture(page, 'reservation-quote' + suffix, width, height)
    await button(sheet, 'Done').click()
    await button(sheet, 'Actions').click()
    await button(sheet, 'View Audit Log').click()
    await sheet.getByText('Ride history').waitFor()
    await capture(page, 'reservation-audit' + suffix, width, height)
    await button(sheet, 'Done').click()
    await button(sheet, 'Actions').click()
    await button(sheet, 'Notifications').click()
    await sheet.getByText(/preview only/).waitFor()
    await capture(page, 'reservation-notifications' + suffix, width, height)
    await page.keyboard.press('Escape')
    await sheet.getByLabel('Internal Notes').fill('Use the accessible entrance.')
    await capture(page, 'reservation-edited' + suffix, width, height)
    await button(sheet, 'Close reservation').click()
    const prompt = page.getByRole('dialog', {name:'Unsaved changes'})
    await prompt.waitFor()
    await capture(page, 'reservation-unsaved' + suffix, width, height)
    await button(prompt, 'Discard changes').click()
  }
  const places = await page.context().newPage()
  await places.addInitScript(fakeMaps)
  await places.route('**/api/dispatch/settings', (r) => r.fulfill({ json: previewSettings(false) }))
  await places.route('**/api/dispatch/maps', (route) =>
    route.fulfill({ json: { browserKey: 'fixture-local-only' } }),
  )
  await places.emulateMedia({ reducedMotion: 'reduce' })
  await places.setViewportSize({ width: 1316, height: 915 })
  await places.route('**/api/dispatch/connections', r => {
    const off = { enabled: false, configured: false, credential: false, provider: 'Off' }
    return r.fulfill({ json: {
      payment: off, sms: off, email: off, push: off,
      maps: { enabled: true, configured: true, credential: true, provider: 'Google Maps' },
      livePayments: false, devices: 0, pending: 0, attention: 0,
    } })
  })
  // Capture the normal provider choice separately from the offline street fixtures.
  await places.goto(new URL('/#/settings/integrations', page.url()).href)
  await button(places, 'Preview Google Maps').waitFor()
  await places.locator('.desk-connections').waitFor()
  assert.equal(await places.getByRole('combobox', { name: /Map and address search/ }).inputValue(), 'google')
  await capture(places, 'integrations', 1316, 915)
  await places.goto(page.url())
  await button(places, 'New Booking').click()
  await places.getByPlaceholder('Search Google Maps for pickup').waitFor()
  const pickup = places.getByLabel('Pickup Location *', { exact: true })
  await pickup.fill('North Ga')
  await places.getByRole('listbox').waitFor()
  await capture(places, 'typeahead', 1316, 915)
  await pickup.press('ArrowDown')
  await pickup.press('Enter')
  assert.equal(await pickup.inputValue(), 'Northgate Centre, 137 Avenue NorthWest, Edmonton, AB, Canada')
  await capture(places, 'typeahead-selected', 1316, 915)
  await places.setViewportSize({ width: 390, height: 740 })
  const destination = places.getByLabel('Destination', { exact: true })
  await destination.evaluate((el) => el.scrollIntoView({ block: 'end' }))
  await destination.fill('7027')
  await places.getByRole('listbox').waitFor()
  await capture(places, 'typeahead-phone', 390, 740)
  await places.getByRole('listbox').getByRole('option').nth(2).tap()
  assert.equal(await destination.inputValue(), 'Suite 7027, 137 Avenue NorthWest, Edmonton, AB, Canada')
  assert.equal(await pickup.inputValue(), 'Northgate Centre, 137 Avenue NorthWest, Edmonton, AB, Canada')
  await places.getByText('8.25 km · ~12 min · Excludes traffic').waitFor()
  await capture(places, 'typeahead-selected-phone', 390, 740)
  const quickQuote = places.getByRole('dialog', { name: 'Fare estimate' })
  for (const [width,height,suffix] of [[390,740,'-phone'],[1316,915,'']]) {
    await places.setViewportSize({width,height})
    if (width > 680) await places.locator('#booking').evaluate(el => { el.scrollTop = 0 })
    else await places.locator('.ow-drive-summary').scrollIntoViewIfNeeded()
    await capture(places, 'booking-route' + suffix, width, height)
    await button(places, 'Get Quote').click()
    await quickQuote.getByText('Estimated CAD $34.13').waitFor()
    await capture(places, 'booking-quote' + suffix, width, height)
    await button(quickQuote, 'Done').click()
  }
  assert.equal(await places.evaluate(() => window.calls.routes.length), 1)
  await places.close()
  const staff = await page.context().newPage()
  await staff.emulateMedia({ reducedMotion: 'reduce' })
  // Loading a fleet's saved image must not replace the white Dispatch mark.
  const companyLogo = await staff.evaluate(() => document.createElement('canvas').toDataURL())
  await staff.route('**/api/dispatch/branding', r => r.fulfill({ json: { logo: companyLogo } }))
  await staff.route('**/api/dispatch/settings', r =>
    r.fulfill({ json: { ...previewSettings(true), dispatchOnly: true, brandVersion: 1 } }),
  )
  await staff.setViewportSize({ width: 1316, height: 915 })
  await staff.goto(new URL('/#/drivers', page.url()).href)
  await button(staff, 'Driver D1').click()
  const driverSheet = staff.getByRole('dialog', { name: 'Driver: Driver D1' })
  await button(driverSheet, 'Commissions').click()
  await driverSheet.getByText('Commissions are disabled.').waitFor()
  assert.equal(await staff.locator('.ow-brand img').getAttribute('src'), await nav.locator('.ow-brand img').getAttribute('src'))
  await button(driverSheet, 'Cancel').click()
  await staff.goto(new URL('/#/customers', page.url()).href)
  await button(staff, 'Passenger P1').click()
  const customer = staff.getByRole('dialog', { name: 'Edit Customer' })
  await customer.getByLabel('Internal notes').fill('Meet at the accessible entrance.')
  await assertSheet(customer)
  assert(await button(customer, 'Save notes').isEnabled())
  await capture(staff, 'dispatcher-customer', 1316, 915)
  await capture(staff, 'dispatcher-customer-phone', 390, 844)
  await staff.close()
  await page.setViewportSize({width:832,height:760})
  const roads=()=>page.waitForResponse(r=>r.url().includes('/api/dispatch/streets')&&r.ok())
  const first=roads()
  await page.goto(new URL('/#/pricing/zones',page.url()).href)
  await button(page,'Central District').waitFor()
  await first
  await page.getByText('Loading roads…').waitFor({state:'hidden'})
  await capture(page,'zones',832,760)
  await button(page, 'Add Zone').click()
  await button(page, 'Draw New Shape').waitFor()
  await capture(page, 'zone-create', 832, 760)
  await button(page, 'Back').click()
  await button(page,'Hide Central District on map').click()
  await button(page,'Show Central District on map').click()
  const next=roads()
  await button(page,'Central District').click()
  await next
  await page.getByText('Loading roads…').waitFor({state:'hidden'})
  await capture(page,'zone-editor',832,760)
  await button(page,'Enter Postal Code').click()
  await page.getByLabel('Postal Code',{exact:true}).fill('T5J 0N3')
  await capture(page,'zone-postal',832,760)
  await button(page,'Cancel').click()
  await page.setViewportSize({width:390,height:844})
  await button(page,'Edit Shape 1').tap()
  await button(page,'Done Drawing').waitFor()
  await capture(page,'zone-drawing-phone',390,844)
  await button(page,'Cancel').tap()
  await capture(page,'zone-editor-phone',390,844)
  await button(page,'Back').tap()
  await button(page,'Central District').waitFor()
  const go=hash=>page.goto(new URL('/#/'+hash,page.url()).href)
  await page.setViewportSize({width:1280,height:820})
  await go('pricing/serviceLevels/van')
  await page.getByRole('form',{name:'Service level settings'}).waitFor()
  const editor=page.getByRole('form',{name:'Service level settings'})
  const zone=editor.getByRole('combobox',{name:'Zone',exact:true})
  await zone.selectOption('z1')
  await editor.locator('.street-map[aria-busy="false"]').waitFor()
  for(const width of [1580,1280,1024,992,991,900,768,390,320]){
    await page.setViewportSize({width,height:844})
    const price=await editor.getByText('Pricing (CAD)',{exact:true}).boundingBox()
    const coverage=await editor.getByText('Coverage Zone',{exact:true}).boundingBox()
    const map=await editor.locator('.pricing-map').boundingBox()
    assert.equal(map.height,300)
    assert.equal(Math.abs(price.y-coverage.y)<2,width>=992,'pricing columns at '+width)
    assert.equal(coverage.x>price.x,width>=992,'coverage beside rates at '+width)
    assert.ok(await editor.locator('.price-body').evaluate(n=>n.scrollWidth<=n.clientWidth),'service overflow '+width)
  }
  await page.mouse.move(1, 1)
  for (const [name, width, height] of [['service-wide', 1920, 968], ['service-level', 1280, 820], ['service-level-phone', 390, 844]]) {
    // Resizing changes the map bounds. Wait for the new roads before capture.
    await Promise.all([roads(), page.setViewportSize({ width, height })])
    await editor.locator('.street-map[aria-busy="false"]').waitFor()
    await capture(page, name, width, height)
  }
  await zone.scrollIntoViewIfNeeded()
  await capture(page,'service-zone-phone',390,844)
  await button(page,'Rates').last().click()
  await editor.getByRole('combobox',{name:'Rate Group',exact:true}).selectOption('regional')
  for(const width of [320,390,760,991,992,1280]){
    await page.setViewportSize({width,height:844})
    const rates=editor.locator('.service-rates .desk-table-scroll')
    assert(await rates.evaluate(el=>el.scrollWidth<=el.clientWidth),'service rates table at '+width)
  }
  await capture(page,'service-rates-phone',390,844)
  await capture(page,'service-rates',1280,820)
  await button(page,'Vehicles').last().click()
  await page.getByText('Vehicle Requirements',{exact:true}).waitFor()
  for(const width of [320,390,760,991,992,1280]){
    await page.setViewportSize({width,height:844})
    const [types,requirements]=await editor.locator('.service-vehicles section').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect()))
    assert.equal(requirements.x>types.x,width>=992,'vehicle columns at '+width)
    assert(await editor.locator('.price-body').evaluate(el=>el.scrollWidth<=el.clientWidth),'vehicle requirements at '+width)
  }
  await capture(page,'service-vehicles',1280,820)
  await capture(page,'service-vehicles-phone',390,844)
  await button(page,'Basic').click()
  assert.equal(await zone.inputValue(),'z1')
  await zone.selectOption('')
  // Discard local fixture changes before leaving the pricing page.
  page.once('dialog', d=>d.accept())
  await button(page,'‹ Back').click()
  await editor.waitFor({state:'detached'})
  await page.setViewportSize({width:1280,height:820})
  await go('pricing/rateGroups/regional/rates')
  await button(page,'Central pickup').waitFor()
  await capture(page,'rate-group',1280,820)
  await button(page,'Central pickup').click()
  await page.getByRole('dialog',{name:'Edit Custom Rate'}).waitFor()
  const activeMaps=page.locator('.price-rate-drawer .street-map[aria-busy="false"]')
  await activeMaps.nth(1).waitFor()
  assert.equal(await activeMaps.getByText(/Map unavailable|Street data unavailable/).count(),0)
  await assertSheet(page.getByRole('dialog', { name: 'Edit Custom Rate' }))
  await capture(page,'rate-editor',1280,820)
  await capture(page,'rate-editor-phone',390,844)
  await assertSheet(page.getByRole('dialog', { name: 'Edit Custom Rate' }))
  await page.setViewportSize({width:1280,height:820})
  await button(page,'Cancel').click()
  await go('pricing/coupons')
  await button(page, 'New Coupon').click()
  await page.getByLabel('Expiration Date').waitFor()
  await capture(page, 'coupon-create', 1000, 820)
  await page.getByRole('button',{name:/WINTER/}).click()
  await page.getByLabel('Expiration Date').waitFor()
  await capture(page,'coupon',1000,820)
  await go('reports')
  await button(page,'View Report History').waitFor()
  await page.getByRole('article').nth(5).waitFor()
  assert.equal(await page.locator('.report-chart svg').count(),6)
  assert.equal(await page.locator('.report-chart circle').count(),42)
  await page.getByText(/75\.25 in 3 imported fares excluded/).waitFor()
  assert.deepEqual(await page.getByLabel('Report type').locator('option').allTextContents(),['Ride Summary','Driver Summary'])
  await capture(page,'reports',1180,815)
  const chart = page.locator('.report-chart').first()
  const pointer = chart.locator('rect')
  const caption = chart.locator('figcaption')
  await pointer.nth(3).click()
  assert.equal(await caption.innerText(),'December 23, 2026 · $424.50')
  await pointer.nth(4).hover()
  assert.equal(await caption.innerText(),'December 24, 2026 · $884.00')
  await page.keyboard.press('ArrowRight')
  assert.equal(await caption.innerText(),'December 25, 2026 · $935.00')
  await page.keyboard.press('Escape')
  assert.equal(await caption.innerText(),'Daily Revenue')
  await page.mouse.move(24,10)
  await capture(page,'reports-phone',390,844)
  await pointer.nth(1).tap()
  assert.equal(await caption.innerText(),'December 21, 2026 · $683.50')
  await page.setViewportSize({width:1316,height:915})
  await button(page, 'View Report History').click()
  const history = page.getByRole('dialog',{name:'Report History'})
  await history.getByRole('button',{name:/View Weekly/}).waitFor()
  await capture(page,'report-history',1316,915)
  for (const width of [1280,768,751,675,641,390,320]) {
    await page.setViewportSize({width,height:844})
    assert(await history.locator('.desk-table-scroll').evaluate(n=>n.scrollWidth<=n.clientWidth),'history download visible at '+width)
  }
  await capture(page,'report-history-phone',390,844)
  await history.getByRole('button',{name:/View Weekly/}).click()
  await page.getByText('Completed / booked').waitFor()
  await capture(page, 'report-details', 1316, 915)
  await capture(page, 'report-details-phone', 390, 844)
  await page.setViewportSize({width:1316,height:915})
  await go('map')
  await page.locator('.map-desk .street-map[aria-busy="false"]').waitFor()
  assert.equal(await page.locator('[data-vehicle="available"]').count(), 2)
  await capture(page, 'map', 1316, 915)
  await capture(page, 'map-phone', 390, 844)
  for (const [width, height, suffix] of [[1316, 915, ''], [390, 844, '-phone']]) {
    await page.setViewportSize({width,height})
    const marker = page.locator('.map-desk [data-vehicle="available"]').first()
    await marker.click()
    const profile = page.getByRole('dialog', { name: /^Driver: / })
    await assertSheet(profile,780)
    await profile.locator('.street-map[aria-busy="false"]').waitFor()
    await capture(page, 'map-driver' + suffix, width, height)
    await button(profile,'Details').click()
    await profile.getByLabel('Keycloak username').waitFor()
    await capture(page, 'map-driver-details' + suffix, width, height)
    await button(profile,'Cancel').click()
    await profile.waitFor({state:'detached'})
  }
  await page.setViewportSize({width:1316,height:915})
  await go('rides/uploads')
  await button(page, 'Import CSV').click()
  const manifest = page.getByRole('dialog', { name: 'Upload Ride Manifest' })
  await manifest.waitFor()
  await assertCentered(manifest)
  await capture(page, 'upload-create', 1316, 915)
  await capture(page, 'upload-create-phone', 390, 844)
  await assertCentered(manifest)
  await manifest.getByLabel('Choose CSV file').setInputFiles({
    name: 'wrong.csv', mimeType: 'text/csv', buffer: Buffer.from('wrong headings'),
  })
  await manifest.getByRole('alert').waitFor()
  await button(manifest, 'Cancel').click()
  await manifest.waitFor({ state: 'detached' })
  await page.setViewportSize({width:1316,height:915})
  await button(page, 'Choose CSV').click()
  await manifest.waitFor()
  assert.equal(await manifest.getByRole('alert').count(), 0)
  await page.keyboard.press('Escape')
  await manifest.waitFor({ state: 'detached' })
  await button(page, 'Upload history').click()
  await button(page, 'RES-OW1001').waitFor()
  await capture(page, 'upload-details', 1316, 915)
  await go('settings/billing/cards')
  await page.getByText('Invoice terms').waitFor()
  await capture(page, 'billing-settings', 1316, 915)
  await capture(page, 'billing-settings-phone', 390, 844)
  await page.setViewportSize({ width: 1316, height: 915 })
  for (const section of ['company', 'permissions', 'notifications']) {
    await go('settings/' + section)
    await page.locator('#fleet-policy').waitFor()
    await capture(page, section, 1316, 915)
  }
  await captureSheets(page, capture)
}

export async function seedRides(context, base) {
  assert.equal(base, 'http://127.0.0.1:18190')
  assert.match(process.env.DEMO_NAME, /^waygon-check-[0-9]+$/)
  for (let i = 0; i < 45; i++) {
    const result = await context.request.post(base + '/api/dispatch/rides', {
      data: { requestId: randomUUID(), booking: sample(i) },
    })
    assert.equal(result.status(), 200)
  }
}

async function checkMobileNavigation(page) {
  const sidebar = page.getByRole('navigation', { name: 'Dispatch', exact: true })
  const expand = button(sidebar, 'Expand')
  const collapse = button(sidebar, 'Collapse')
  const booking = button(sidebar, 'New Booking')
  const logo = sidebar.getByRole('img', { name: 'Royal Wagon', exact: true })
  const background = async (item, green = false) => {
    const [foreground, color] = await item.evaluate(el => {
      const style = getComputedStyle(el)
      return [style.color, style.backgroundColor]
    })
    assert.equal(foreground, 'rgb(255, 255, 255)')
    const rgb = color.match(/\d+/g).map(Number)
    const [r, g, b] = rgb
    assert.ok(green ? g > Math.max(r, b) : r > 2 * Math.max(g, b), color)
    const [red, greenChannel, blue] = rgb.map(v => v / 255).map(v =>
      v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
    )
    const luminance = 0.2126 * red + 0.7152 * greenChannel + 0.0722 * blue
    assert.ok(1.05 / (luminance + 0.05) >= 4.5, 'White navigation text needs sufficient contrast on ' + color)
    return color
  }
  const checkPalette = async toggle => {
    await background(sidebar)
    await background(toggle)
    await background(booking, true)
    assert.equal(await logo.evaluate(img => getComputedStyle(img).filter), 'brightness(0) invert(1)')
  }
  const checkExpandedBrand = async bookingTop => {
    const ratio = await logo.evaluate(async img => {
      await img.decode()
      return img.naturalWidth / img.naturalHeight
    })
    const mark = await logo.boundingBox()
    const nav = await sidebar.boundingBox()
    assert.equal(await sidebar.locator('.ow-brand').textContent(), '')
    await checkPalette(collapse)
    const action = await booking.boundingBox()
    const rides = await button(sidebar, 'Rides').boundingBox()
    assert.equal(action.y, bookingTop)
    assert.ok(Math.abs(mark.x + mark.width / 2 - nav.width / 2) < 1)
    assert.equal(Math.round(mark.y), 10)
    assert.ok(Math.abs((action.y - mark.y - mark.height) - (rides.y - action.y - action.height)) < 0.1)
    assert.ok(Math.abs(mark.width - mark.height * ratio) < 1)
  }
  await collapse.waitFor()
  await checkExpandedBrand(75.5)
  const checkBillingHover = async () => {
    const current = button(sidebar, 'Unsettled')
    const other = button(sidebar, 'Settled')
    await page.mouse.move(310, 12)
    const colors = [await background(current), await background(other)]
    await other.hover()
    colors.push(await background(other))
    await current.hover()
    colors.push(await background(current))
    assert.equal(new Set(colors).size, 4, 'Both selected and unselected billing pages have distinct hover colors')
  }
  await button(sidebar, 'Billing').click()
  await button(sidebar, 'Unsettled').click()
  await checkBillingHover()
  await button(sidebar, 'Rides').click()
  await button(sidebar, 'All').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await expand.waitFor()
  await checkPalette(expand)
  const rail = await sidebar.boundingBox()
  assert.equal((await logo.boundingBox()).width, 42)
  assert.equal((await booking.boundingBox()).y, 62)
  assert.ok(Math.abs((await booking.boundingBox()).width - rail.width) <= 1)
  const icons = await sidebar.locator('.ow-nav-list svg, .ow-new svg').evaluateAll(nodes =>
    nodes.map(svg => Math.min(svg.getBoundingClientRect().width, svg.getBoundingClientRect().height)),
  )
  assert.ok(icons.length > 1 && icons.every(size => size >= 20))
  await expand.click()
  await collapse.waitFor()
  await checkExpandedBrand(97.5)
  assert.ok((await sidebar.boundingBox()).width > rail.width)
  await collapse.click()
  await expand.waitFor()
  assert.equal((await sidebar.boundingBox()).width, rail.width)

  const account = accountMenu(page)
  const logout = button(page, 'Log out')
  assert.equal(await account.getAttribute('aria-expanded'), 'false')
  assert.equal(await logout.isVisible(), false)
  await account.click()
  await logout.waitFor()
  assert.equal(await account.getAttribute('aria-expanded'), 'true')
  const profile=button(page,'Profile')
  for(const label of ['Profile','Subscription','Banking','Helpdesk'])assert.ok(await button(page,label).isDisabled())
  for (const control of [account, profile, logout]) {
    assert.ok(await control.evaluate(el => {
      const rect = el.getBoundingClientRect()
      return rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth &&
        rect.top >= 0 && rect.bottom <= innerHeight
    }))
  }
  await logout.focus()
  await page.keyboard.press('Escape')
  await logout.waitFor({ state: 'hidden' })
  assert.equal(await account.getAttribute('aria-expanded'), 'false')
  assert.ok(await account.evaluate(el => document.activeElement === el))
  await button(page,'Apps').click()
  for(const label of ['Data','Dispatch','Messages','Next','GNet'])assert.equal(await button(page.locator('.ow-apps-panel'),label).isDisabled(),true)
  const title=page.getByRole('heading',{name:/Royal Wagon Accessible/})
  await title.click()
  await button(page,'Data').waitFor({state:'hidden'})
  for(const group of ['Rides','Billing','Pricing','Settings']) {
    await button(sidebar,group).click()
    const flyout=sidebar.getByRole('group',{name:group+' pages'})
    await flyout.waitFor()
    const box=await flyout.boundingBox()
    assert.equal(box.x,rail.width)
    assert.ok(box.y>=0&&box.y+box.height<=844)
    await flyout.getByRole('button').first().click()
    await flyout.waitFor()
    if (group === 'Billing') await checkBillingHover()
    assert.equal((await sidebar.boundingBox()).width,rail.width)
    await title.click()
    await flyout.waitFor({state:'hidden'})
  }
  await button(sidebar,'Rides').click()
  await title.click()
}

async function checkBoardControls(page) {
  const trigger = button(page, 'Status')
  const list = page.getByRole('group', { name: 'Ride statuses' })
  await trigger.press('ArrowDown')
  assert.deepEqual(await list.locator('label').allTextContents(),
    ['Unassigned', 'Assigned', 'En Route', 'Arrived', 'In Progress', 'Completed', 'Canceled'])
  assert.deepEqual(await list.locator('input').evaluateAll(inputs => inputs.map(i => i.checked)),
    [true, true, true, true, true, false, false])
  assert.ok(await list.getByLabel('Unassigned').evaluate(el => el === document.activeElement))
  await page.keyboard.press('Escape')
  assert.ok(await trigger.evaluate(el => el === document.activeElement))
  await button(page, 'Clear status selection').click()
  await page.getByText('No matching rides.', { exact: false }).waitFor()
  assert.equal(await list.locator('input:checked').count(), 0)
  await page.getByLabel('Search rides').click()
  await list.waitFor({ state: 'hidden' })
  await button(page, 'Clear filters').click()
  await button(page,'RES-OW1001').waitFor()

  const headers = table(page).getByRole('columnheader')
  const defaults = ['Reservation', 'Date', 'Time', 'Pick-Up', 'Drop-Off', 'Passengers', 'Driver',
    'Service', 'Account', 'Payment', 'Status']
  assert.deepEqual(await headers.allTextContents(), defaults)
  assert.deepEqual(await headers.evaluateAll(items => items.slice(0,5).map(el => el.offsetWidth)),
    [200, 140, 100, 260, 260])
  assert.equal(await table(page).locator('tbody td').nth(1).textContent(), 'Fri, December 25')
  const handle = table(page).getByRole('separator', { name: 'Resize Pick-Up' })
  const width = () => table(page).getByRole('columnheader', {name:'Pick-Up'}).evaluate(e => e.offsetWidth)
  const box = await handle.boundingBox()
  await page.mouse.move(box.x + 5, box.y + 10)
  await page.mouse.down()
  await page.mouse.move(box.x + 55, box.y + 35, { steps: 5 })
  await page.mouse.up()
  assert.equal(await width(), 310)
  await handle.press('ArrowLeft')
  assert.equal(await width(), 305)
  await button(page, 'Customize').click()
  await button(page, 'Move Time earlier').click()
  await page.getByRole('spinbutton', {name:'Date width in pixels'}).fill('155')
  await button(page, 'Done').click()
  await page.reload()
  await button(page, 'RES-OW1001').waitFor()
  assert.equal(await width(), 305)
  assert.deepEqual((await headers.allTextContents()).slice(0,3), ['Reservation', 'Time', 'Date'])
  assert.equal(await headers.nth(2).evaluate(e => e.offsetWidth),155)
  await handle.dblclick()
  assert.equal(await width(), 260)
  await button(page, 'Customize').click()
  await button(page, 'Reset columns').click()
  await button(page, 'Done').click()
  assert.deepEqual(await headers.allTextContents(), defaults)
  assert.equal(await headers.nth(1).evaluate(e => e.offsetWidth), 140)
}

export async function checkRides(context, base) {
  const page = await context.newPage()
  page.on('pageerror', e => { throw e })
  await page.setViewportSize({ width: 1316, height: 915 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto(base)
  const rows = table(page).locator('tbody tr')
  await rows.first().waitFor()
  assert.equal(await rows.count(), 40)
  assert.equal(await table(page).getByRole('columnheader').count(), 11)
  assert.equal(await page.locator('.ow-rides').evaluate(el=>getComputedStyle(el).colorScheme),'light')
  assert.equal(await page.getByText('Live',{exact:true}).count(),0)
  assert.equal((await page.locator('.ow-bar').boundingBox()).y,0)
  assert.equal((await rows.first().boundingBox()).height, 30)
  await checkBoardControls(page)
  const newBooking = button(page, 'New Booking')
  const booking = page.getByRole('dialog', { name: 'New Booking' })
  const requestPath = base + '/api/dispatch/rides'
  await openDrawer(newBooking, booking, 'left')
  assert.deepEqual(await booking.boundingBox(), { x: 0, y: 0, width: 855, height: 915 })
  assert.equal(await booking.getByText('Booking Agent').count(), 0)
  assert.equal((await booking.locator('footer').boundingBox()).height, 42)
  await page.keyboard.press('Escape')
  await booking.waitFor({ state: 'detached' })
  // Hash navigation and native reload use the browser's leave-page dialogs.
  // Cancel both and verify that only an explicit discard releases the guard.
  await newBooking.click()
  const pickupDraft = booking.getByLabel('Pickup Location *', { exact: true })
  await pickupDraft.fill('Test Plaza')
  const current = page.url()
  for (const target of ['confirm', 'beforeunload']) {
    const prompt = page.waitForEvent('dialog')
    await page.evaluate((type) => {
      setTimeout(() => {
        if (type === 'confirm') location.hash = '#/reports'
        else location.reload()
      }, 0)
    }, target)
    const native = await prompt
    await native.dismiss()
    assert.equal(native.type(), target)
    await page.waitForURL(current)
    assert.equal(await pickupDraft.inputValue(), 'Test Plaza')
  }
  await button(booking, 'Close new booking').click()
  await button(page.getByRole('dialog', { name: 'Discard booking draft?' }), 'Discard draft').click()
  await booking.waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))), true)
  // An incomplete search or time edit lives in its control until selection.
  for (const [field, text] of [['Search existing passengers', 'Sam'], ['Pickup minute', '71']]) {
    await newBooking.click()
    assert.equal(await pickupDraft.inputValue(), '')
    const entry = booking.getByLabel(field, { exact: true })
    await entry.fill(text)
    await page.mouse.click(1200, 200)
    const prompt = page.getByRole('dialog', { name: 'Discard booking draft?' })
    await button(prompt, 'Keep editing').click()
    assert.equal(await entry.inputValue(), text)
    await button(booking, 'Close new booking').click()
    await button(prompt, 'Discard draft').click()
    await booking.waitFor({ state: 'detached' })
  }
  const details = dialog(page)
  await openDrawer(rows.nth(1), details, 'right')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await details.locator('.ow-customer summary').waitFor()
  assert.deepEqual(await details.boundingBox(), { x: 461, y: 0, width: 855, height: 915 })
  assert.equal(await details.locator('.ow-customer summary strong').innerText(), 'Passenger P2')
  await details.getByRole('region', {name: 'Reservation map'}).waitFor()
  await button(details, 'Map unavailable · Retry').waitFor()
  assert.equal(await details.locator('.street-map canvas').count(), 0)
  assert.equal(await details.getByText(/Use local map|Preview driving route|Farm Out|Linked/).count(), 0)
  await button(details, 'Actions').click()
  await button(details, 'View Audit Log').click()
  const log = page.getByRole('dialog',{name:/Audit Log · /})
  await log.getByText(/Version 1/).waitFor()
  await button(log, 'Done').click()
  assert.equal(await details.getByLabel('Pickup Location *').inputValue(), sample(1).pickup)
  await page.mouse.click(30, 200)
  await details.waitFor({ state: 'hidden' })
  await page.locator('.ow-table-window').evaluate(el => { el.scrollTop = el.scrollHeight })
  await rows.nth(40).waitFor()
  await button(page, 'Customize').click()
  await page.getByRole('checkbox', { name: 'Timezone' }).check()
  await button(page, 'Done').click()
  assert.equal(await table(page).getByRole('columnheader').count(), 12)
  // A pending debounce must not override a sidebar choice.
  await page.getByLabel('Search rides').fill('no such pickup')
  await button(page, 'Assigned').click()
  await page.getByText('No matching rides.', { exact: false }).waitFor()
  assert.equal(await page.getByLabel('Search rides').inputValue(), '')
  await button(page, 'Clear filters').click()
  await rows.first().waitFor()
  // Changing a toolbar filter should keep the current search, even while typing.
  const filtered = page.waitForResponse(r => r.url() === requestPath + '/search' &&
    r.request().postDataJSON().status === 'scheduled' &&
    r.request().postDataJSON().query === 'P42' && r.ok())
  await page.getByLabel('Search rides').fill('P42')
  await button(page, 'Status').click()
  const statuses = page.getByRole('group', { name: 'Ride statuses' })
  for (const name of ['En Route', 'Arrived', 'In Progress']) {
    await statuses.getByRole('checkbox', {name, exact:true}).uncheck()
  }
  await page.keyboard.press('Escape')
  await filtered
  assert.equal(await page.getByLabel('Search rides').inputValue(), 'P42')
  await button(page, 'Filters').click()
  await button(page.getByRole('dialog', { name: 'Filters' }), 'Clear filters').click()
  assert.equal(await page.getByLabel('Search rides').inputValue(), '')
  await rows.first().waitFor()
  await button(page, 'Any Date').click()
  await page.getByLabel('Pickup date in Edmonton').fill('2026-12-27')
  await button(page, 'Apply').click()
  await page.getByText('No matching rides.', { exact: false }).waitFor()
  await button(page, 'Clear filters').click()
  await rows.first().waitFor()
  await newBooking.click()
  await button(booking, 'Book Ride').click()
  assert.equal(await booking.locator('input:invalid').count() > 0, true)
  await booking.getByLabel('Search existing passengers').fill('Passenger P42')
  await booking.getByRole('button', { name: 'Passenger P42 · 555-0100', exact: true }).click()
  assert.equal(await booking.getByLabel('First Name *').inputValue(), 'Passenger')
  await booking.getByLabel('Phone *', { exact: true }).fill('555-0123')
  await booking.getByLabel('First Name *').fill('Guest')
  await booking.getByLabel('Last Name *').fill('Example')
  await booking.getByLabel('Pickup Date/Time *').fill('2026-12-28')
  await booking.getByLabel('Pickup hour', { exact: true }).fill('10')
  const minute = booking.getByLabel('Pickup minute', { exact: true })
  await minute.fill('66')
  await minute.blur()
  assert.equal(await minute.evaluate(el => el.validity.valid), false)
  await minute.fill('25')
  await booking.getByLabel('Pickup Location *').fill('Cedar Station')
  await booking.getByLabel('Destination').fill('Park entrance')
  await booking.getByLabel('Internal Notes').fill('Office only')
  // The signed-in UI must survive an inconclusive return-to-tab check.
  // Explicit 401/403 and multi-tab sign-out still remove all private data.
  const check = base + '/api/auth/session'
  await page.route(check, route => route.fulfill({ status: 503 }), { times: 1 })
  const result = page.waitForResponse(check)
  await page.evaluate(() => window.dispatchEvent(new Event('pageshow')))
  assert.equal((await result).status(), 503)
  assert.equal(await booking.getByLabel('Internal Notes').inputValue(), 'Office only')
  await booking.getByLabel('Override pricing').check()
  await booking.getByLabel('Flat Fare').fill('-1')
  await button(booking, 'Get Quote').click()
  assert.equal(await page.getByRole('dialog', { name: 'Fare estimate' }).count(), 0)
  await booking.getByLabel('Flat Fare').fill('25.35')
  await booking.getByLabel('Tax (%)').fill('5')
  await button(booking, 'Get Quote').click()
  await page.getByText('Estimated CAD $26.62').waitFor()
  await page.keyboard.press('Escape')
  await booking.waitFor()
  assert.equal(await booking.getByLabel('Pickup Location *').inputValue(), 'Cedar Station')
  await page.keyboard.press('Escape')
  await button(page, 'Keep editing').click()
  // Drop a response after the server committed. Retrying must reuse the key.
  let original
  await page.route(requestPath, async route => {
    const reply = await route.fetch()
    assert.equal(reply.status(), 200)
    original = await reply.json()
    await route.abort()
  }, { times: 1 })
  await button(booking, 'Book Ride').click()
  await button(booking, 'Retry save').waitFor()
  await page.keyboard.press('Escape')
  await button(page, 'Go back').click()
  await page.route(requestPath,route=>route.fulfill({status:429}),{times:1})
  await button(booking, 'Retry save').click()
  await booking.getByText(/Please wait a few seconds/).waitFor()
  await button(booking, 'Retry save').click()
  await booking.waitFor({ state: 'hidden' })
  const search = page.getByLabel('Search rides')
  await search.fill('Cedar Station')
  await button(page, original.id).waitFor()
  await rows.nth(1).waitFor({ state: 'detached' })
  assert.equal(await rows.count(), 1)
  await button(page, original.id).click()
  await details.locator('.ow-customer summary').waitFor()
  assert.equal(await details.getByLabel('Flat Fare').isVisible(),false)
  const update = button(details, 'Update')
  const unsaved = page.getByRole('dialog', {name:'Unsaved changes'})
  const color = () => update.evaluate(el => getComputedStyle(el).backgroundImage)
  assert(await update.isDisabled())
  assert.match(await color(), /rgb\(242, 242, 242\)/)
  const notes = details.getByLabel('Internal Notes')
  await notes.fill('Short-lived edit')
  assert(await update.isEnabled())
  assert.match(await color(), /rgb\(92, 184, 92\)/)
  await page.mouse.click(30, 140)
  await button(unsaved, 'Go back').click()
  assert.equal(await notes.inputValue(), 'Short-lived edit')
  await button(details, 'Close reservation').click()
  await button(unsaved, 'Close').click()
  assert.equal(await notes.inputValue(), 'Short-lived edit')
  await notes.fill('Office only')
  assert(await update.isDisabled(), 'Restoring the saved value clears the draft')
  await details.getByLabel('Pickup minute', {exact:true}).fill('90')
  assert(await update.isEnabled(), 'An unfinished numeric change must be guarded')
  await page.keyboard.press('Escape')
  await button(unsaved, 'Update').click()
  await details.locator('input:invalid:focus').waitFor()
  await details.getByLabel('Pickup minute', {exact:true}).fill('25')
  assert(await update.isDisabled())
  await details.getByLabel('External Trip Id').fill('Discard this edit')
  await button(details, 'Close').click()
  await button(unsaved, 'Discard changes').click()
  await details.waitFor({state:'detached'})
  await button(page, original.id).click()
  await details.locator('.ow-customer summary').waitFor()
  assert.equal(await details.getByLabel('External Trip Id').inputValue(), '')
  await button(details, 'Actions').click()
  await button(details, 'Get Quote').click()
  await page.getByText('Estimated CAD $26.62').waitFor()
  await button(page.getByRole('dialog',{name:'Fare estimate'}),'Pricing & stops').click()
  await details.getByLabel('Flat Fare').waitFor()
  assert.equal(await details.getByLabel('Flat Fare').inputValue(), '25.35')
  await details.getByLabel('Rate type').selectOption('custom')
  await details.getByLabel('Base Fare').fill('-1')
  await button(details, 'Actions').click()
  await button(details, 'Discard edits').click()
  assert.equal(await details.getByLabel('Flat Fare').inputValue(), '25.35')
  const contact = details.locator('details.ow-customer')
  await contact.locator('summary').click()
  await contact.getByLabel('Email').fill('invalid')
  await contact.locator('summary').click()
  await button(details, 'Actions').click()
  await button(details, 'Get Quote').click()
  // Contact validity is enforced on save, independently of quote reads.
  const estimate = page.getByRole('dialog',{name:'Fare estimate'})
  await estimate.getByText('Estimated CAD $26.62').waitFor()
  await button(estimate,'Done').click()
  assert.equal(await contact.getByLabel('Email').isVisible(), false)
  await button(details, 'Update').click()
  await contact.getByLabel('Email').waitFor()
  await contact.getByLabel('Email').fill('')
  await details.getByText('Add Agent').click()
  await details.getByLabel('Agent name').fill('Sample Agent')
  await details.getByLabel('Passengers', { exact: true }).fill('3')
  await button(details, 'Close reservation').click()
  await button(unsaved, 'Update').click()
  await details.waitFor({ state: 'hidden' })
  await table(page).getByText('(3) Guest Example').waitFor()
  await button(page, original.id).click()
  await details.getByLabel('Pickup Location *').fill('Stale edit')
  const path = requestPath + '/' + original.id
  const ride = await (await context.request.get(path)).json()
  assert.equal(ride.booking.pickupLocal.slice(14), '25')
  assert.equal(ride.booking.internalNotes, 'Office only')
  assert.equal(ride.booking.bookingAgent, 'Sample Agent')
  assert.equal(ride.bookedBy, 'dispatch')
  assert.equal(ride.events.length, 2, 'A retried booking and quote preview must not add ride events')
  assert.equal(ride.events[1].author,'dispatch')
  assert.equal(ride.events[1].role,'Dispatch')
  assert.deepEqual(ride.events[1].fields,['Booking agent','Passengers'])
  assert(!JSON.stringify(ride.events).includes('Office only'))
  const changed = await context.request.put(path, { data: {
    requestId: randomUUID(), version: ride.version, booking: { ...ride.booking, driverNotes: 'Latest change' },
  } })
  assert.equal(changed.status(), 200)
  await button(details, 'Reload reservation').waitFor()
  assert.equal(await details.getByLabel('Pickup Location *').inputValue(), 'Stale edit')
  await button(details, 'Close reservation').click()
  await unsaved.waitFor()
  assert.equal(await button(unsaved, 'Update').count(), 0)
  await button(unsaved, 'Go back').click()
  await button(details, 'Reload reservation').click()
  assert.equal(await details.getByLabel("Driver's Notes").inputValue(), 'Latest change')
  await details.getByLabel('Reservation status').selectOption('canceled')
  await button(page, 'Keep ride').click()
  assert.equal((await (await context.request.get(path)).json()).progress, 'scheduled')
  await button(details, 'Actions').click()
  await button(details, 'Delete Ride').click()
  await page.getByText(/moves it to Archived/).waitFor()
  await button(page, 'Keep ride').click()
  assert.equal((await (await context.request.get(path)).json()).progress, 'scheduled')
  await details.getByLabel('Reservation status').selectOption('canceled')
  await page.route(path + '/cancel', async route => {
    const result = await route.fetch()
    assert.equal(result.status(), 200)
    await route.abort()
  }, { times: 1 })
  await button(page, 'Confirm cancellation').click()
  await button(page, 'Retry cancellation').waitFor()
  assert.equal(await button(page, 'Keep ride').count(), 0)
  await button(page, 'Retry cancellation').click()
  await details.waitFor({ state: 'hidden' })
  await table(page).getByText(original.id).waitFor({ state: 'hidden' })
  await button(page, 'Canceled').click()
  await table(page).getByText(original.id).waitFor()
  await button(page, 'Filters').click()
  await page.getByRole('dialog', { name: 'Filters' }).getByLabel('Billing').selectOption('void')
  await button(page, 'Apply').click()
  await table(page).getByText(original.id).waitFor()
  await button(page, 'Clear status selection').click()
  await statuses.getByRole('checkbox', {name:'Unassigned'}).check()
  await statuses.getByRole('checkbox', {name:'Assigned',exact:true}).check()
  await page.keyboard.press('Escape')
  await table(page).getByText('RES-OW1001').waitFor()
  await page.reload()
  await table(page).getByText('RES-OW1001').waitFor()
  await checkMobileNavigation(page)
  for (const control of [button(page, 'Status'), table(page).getByRole('columnheader', { name: 'Date', exact: true })]) {
    assert.ok(await control.evaluate(el => el.getBoundingClientRect().right <= innerWidth))
  }
  await newBooking.click()
  assert.equal((await booking.boundingBox()).width, 390)
  await button(booking, 'Cancel').click()
  await button(page, 'RES-OW1001').click()
  await details.locator('.ow-customer summary').waitFor()
  assert.equal((await details.boundingBox()).width, 390)
  await button(details, 'Close').click()
  await page.setViewportSize({ width: 1316, height: 915 })
  await button(page, 'Collapse').waitFor()
  await page.close()
  console.log('Rides passed paging, filtering, both drawers, guest booking, lost reply, live conflicts, cancellation and narrow layout.')
}

// The Driver harness sends no scheduled heartbeats. Let a real presence
// lease lapse without another write, browser refresh or artificial clock.
async function checkMissedDelivery(page, id, shift) {
  await page.bringToFront()
  const started = Date.now()
  const row = table(page).getByRole('row').filter({ has: button(page, id) })
  const pending = row.getByRole('img', { name: 'Awaiting driver app receipt' })
  const offline = row.getByRole('img', { name: 'Driver offline' })
  const overdue = button(page, '1 awaiting driver receipt')
  await pending.waitFor()
  await button(page, '1 driver online').waitFor()
  assert.equal(await overdue.count(), 0)
  assert.equal(await offline.count(), 0)
  await overdue.waitFor({ timeout: 55_000 })
  const warning = Math.round((Date.now() - started) / 1000)
  await offline.waitFor({ timeout: 45_000 })
  await button(page, '0 drivers online').waitFor()
  console.log('Dispatch showed an overdue app receipt after ' + warning + 's and offline status after ' +
    Math.round((Date.now() - started) / 1000) + 's with no new writes.')
  // The Assigned table already contains this row. Wait for the filtered
  // request and its rendered result before counting the visible rows.
  const filtered = page.waitForResponse(response =>
    response.url().endsWith('/api/dispatch/rides/search') &&
    response.request().method() === 'POST' &&
    response.request().postDataJSON().status === 'pending' && response.ok())
  await overdue.click()
  const { rows } = await (await filtered).json()
  assert.deepEqual(rows.map(ride => ride.id), [id])
  await table(page).locator('tbody tr').nth(1).waitFor({ state: 'detached' })
  await pending.waitFor()
  assert.equal(await table(page).locator('tbody tr').count(), 1)
  await shift.refresh()
  assert.equal(shift.snapshot().connected, true)
  assert.equal(shift.snapshot().notices.length, 1)
  await button(page, '1 driver online').waitFor()
  await offline.waitFor({ state: 'detached' })
  // Receiving the work and confirming app delivery are separate steps.
  assert.equal(await overdue.count(), 1)
  await shift.refresh()
  await overdue.waitFor({ state: 'detached' })
  await page.getByText('No matching rides.', { exact: false }).waitFor()
  await button(page, 'Assigned').click()
  await button(page, id).waitFor()
  assert.equal(await pending.count(), 0)
  console.log('Driver reconnect cleared offline status. The subsequent app receipt cleared the delivery warning.')
}

export async function mobileRides(context, page, base, get, post, put) {
  assert.equal(base, 'http://127.0.0.1:18190')
  const { driver, shift, dropNextReply } = driverFlow(get, post, put)
  const profile = await driver.profile()
  await driver.update({...profile, preferences: { navigation:'waze',reminders:false }},driver.requestId())
  assert.equal((await driver.profile()).preferences.navigation,'waze')
  assert.equal((await driver.push()).delivery,false)
  assert.equal((await driver.register(profile.id,'ios','')).registered,false)
  await shift.start()
  assert.equal(shift.snapshot().connected, true, shift.snapshot().error)
  const { driverId } = await (await get('/api/driver/work')).json()
  assert.equal(driverId,profile.id)
  const jobs = shift.snapshot()
  assert.equal(jobs.available.length, 45)
  assert.equal('passenger' in jobs.available[0], false)
  const job = jobs.available[0]
  await shift.claim(job)
  assert.equal(shift.snapshot().mine[0].id, job.id)
  await button(page, 'Assigned').click()
  await button(page, job.id).waitFor()
  // Use the real booking fields, with a driver selected before the initial save.
  await button(page, 'New Booking').click()
  const booking = page.getByRole('dialog', { name: 'New Booking', exact: true })
  await booking.getByLabel('First Name *').fill('Mobile')
  await booking.getByLabel('Last Name *').fill('Guest')
  await booking.getByLabel('Phone *', { exact: true }).fill('555-0110')
  await booking.getByLabel('Pickup Location *').fill('Mobile pickup')
  await booking.getByLabel('Internal Notes').fill('Private')
  await booking.getByRole('combobox', { name: 'Driver', exact: true }).click()
  await booking.getByRole('option', { name: /online/i }).first().click()
  const response = page.waitForResponse(base + '/api/dispatch/rides')
  await button(booking, 'Book Ride').click()
  const created = await response
  assert.equal(created.status(), 200)
  assert.equal(created.request().postDataJSON().driverId, driverId)
  const { id } = await created.json()
  if (process.env.WAYGON_CHECK_DELIVERY === '1') await checkMissedDelivery(page, id, shift)
  await button(page, id).click()
  const details = dialog(page)
  await details.locator('.ow-customer summary').waitFor()
  assert.equal(await details.getByLabel('Reservation status').inputValue(), 'scheduled')
  await shift.refresh()
  const work = shift.snapshot()
  assert.equal(work.mine.length, 2)
  assert.equal('internalNotes' in work.mine.find(r => r.id === id), false)
  assert.equal(work.notices.length, 1)
  await shift.locate({ latitude: 1.25, longitude: 2.5, sampledAt: new Date().toISOString() })
  await button(details,'Actions').click()
  await button(details,'View Audit Log').click()
  await details.getByText(/App received/).waitFor()
  await button(page.getByRole('dialog',{name:/Audit Log · /}), 'Done').click()
  const assigned = () => shift.snapshot().mine.find(r => r.id === id)
  for (const progress of ['en_route', 'arrived', 'in_progress', 'completed']) {
    if (progress === 'arrived') dropNextReply()
    await shift.advance(assigned())
    if (progress === 'arrived') {
      assert.equal(shift.snapshot().connected, false)
      assert.equal(shift.snapshot().queue.length, 1)
      await shift.refresh()
    }
    assert.equal(shift.snapshot().error, '')
    assert.equal(assigned().progress, progress)
    assert.equal(shift.snapshot().queue.length, 0)
    await details.locator('option[value="' + progress + '"]').waitFor({ state: 'attached' })
  }
  await driver.message(id,driverId,'Sample message from D1',driver.requestId())
  assert.equal((await driver.messages(id,driverId)).messages.at(-1).body,'Sample message from D1')
  const bill=await shift.preview(assigned(),{})
  assert.equal(bill.total,assigned().charges.total)
  await shift.close(assigned())
  assert.equal(assigned(), undefined)
  await button(details,'Actions').click()
  await button(details,'Pricing & stops').click()
  await details.getByText(/ · closed/).waitFor()
  await button(details, 'Close').click()
  const final = await (await context.request.get(base + '/api/dispatch/rides/' + id)).json()
  assert.equal(final.version, 6)
  assert.deepEqual(final.events.map(e => e.version),[1,2,3,4,5,6])
  assert.equal(final.events[1].role,'Driver')
  assert.equal(final.events[1].author,'driver')
  assert.deepEqual(final.events.map(e => e.action), ['booked', 'en_route', 'arrived', 'in_progress', 'completed', 'external_closed'])
  await page.getByRole('button',{name:/drivers? online/}).click()
  const roster = page.getByRole('dialog', { name: 'Drivers' })
  await roster.getByText(/Last fix · 1.25000, 2.50000/).waitFor()
  await shift.locate()
  await roster.getByText(/Last fix/).waitFor({ state: 'hidden' })
  assert.equal((await driver.history(0)).rides.some(r=>r.id===id&&r.progress==='completed'),true)
  await driver.rate(id,driverId,4,'Synthetic rating',driver.requestId())
  assert.equal((await driver.history(0)).rides.find(r=>r.id===id).rated,true)
  const other=shift.snapshot().mine.find(r=>r.id===job.id)
  assert.equal(await shift.change(other,{action:'update',destination:other.destination,stops:other.stops??[],notes:'Updated by D1'},shift.requestId()),true)
  assert.equal(shift.snapshot().mine.find(r=>r.id===job.id).driverNotes,'Updated by D1')
  const {presenceVersion}=await (await get('/api/driver/work')).json()
  const forced=await context.request.post(base+'/api/dispatch/members/offline',{data:{id:driverId,requestId:randomUUID(),presenceVersion,confirm:true}})
  assert.equal(forced.status(),200)
  await shift.refresh()
  assert.equal(shift.snapshot().active,false)
  assert.equal(shift.snapshot().mine.length,0)
  await shift.refresh()
  assert.equal((await (await get('/api/driver/work')).json()).forcedOffline,true)
  await shift.start()
  assert.equal(shift.snapshot().connected,true)
  await shift.stop()
  console.log('Driver profile, push status, message, fare preview, rating, history, edits and Dispatch offline control passed through Metro.')
  await roster.getByText('Offline', { exact: true }).waitFor()
  await button(roster, 'Close').click()
  await button(page, 'All').click()
  console.log('Driver core and Dispatch passed direct booking, claim, receipt, lost reply, live progress, External close and GPS clearing.')
}
