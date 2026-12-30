import assert from 'node:assert/strict'
import test from 'node:test'
import { routeLocations, frame, project, driverPin, tripDirections } from '../src/core/models/map.ts'
import { importedQuote, matchesCustomer, serviceFor } from '../src/core/models/customer.ts'
import { createRideClient } from '../src/core/clients/rides.ts'
import type { Board, RideRow } from '../src/core/models/rides.ts'
import { createRideProvider } from '../src/core/providers/rides.ts'
import { createRideRepository } from '../src/core/repositories/rides.ts'
import {
  allRides,
  rideStatuses,
  selectedStatuses,
  statusSelection,
  repeatBooking,
  reservationChange,
  sameFareInputs,
  sameItinerary,
  mergeSearch,
  newDraft,
  rideDay,
  rideTime,
  rowStatus,
  rowStatusKey,
  timeZone,
} from '../src/features/rides/format.ts'

test('trip pins rotate around their actual tips with upright labels', () => {
  const a = { x: 20, y: 80 }
  assert.deepEqual(tripDirections([a, a]), ['down', 'up'])
  assert.deepEqual(tripDirections([a, a, a]), ['down', 'up', 'left'])
  assert.deepEqual(tripDirections([a, { x: 12, y: 65 }]), ['up', 'down'])
  assert.deepEqual(tripDirections([a, { x: 110, y: 85 }]), ['down', 'down'])
})

const now = '2026-12-31T23:49:59-07:00'

test('reservation notes keep the plan, pricing edits need a quote, itinerary edits invalidate both measurements', () => {
  const saved = { ...newDraft(now).booking, pickup: 'A', destination: 'B', pickupPlaceId: 'place_a',
    destinationPlaceId: 'place_b', stops: [{ address: 'C', placeId: 'place_c' }], distanceMeters: 5420, durationMinutes: 16 }
  const notes = reservationChange(saved, { internalNotes: 'Sample', guest: { ...saved.guest, phone: '5550100' } }, saved)
  assert(sameFareInputs(notes, saved))
  assert.equal(notes.distanceMeters, 5420)
  assert.equal(notes.durationMinutes, 16)
  const rates = { ...notes, passengers: 2 }
  assert(!sameFareInputs(rates, saved))
  assert(sameItinerary(rates, saved))
  for (const patch of [{pickupPlaceId:'another'}, {destination:'Changed'}, {stops:[]}, {stops:[{address:'C', placeId:'other'}]}]) {
    const changed = reservationChange(notes, patch, saved)
    assert(!sameItinerary(saved, changed))
    assert(!sameFareInputs(saved, changed))
    assert.equal(changed.distanceMeters, undefined)
    assert.equal(changed.durationMinutes, undefined)
    const undo = reservationChange(changed, {pickupPlaceId:'place_a', destination:'B', stops:saved.stops}, saved)
    assert(sameFareInputs(undo, saved))
    assert.equal(undo.distanceMeters, 5420)
    assert.equal(undo.durationMinutes, 16)
  }
})

test('a driver reconnecting before GPS resumes is online at a clearly marked last known point', () => {
  const fix = { latitude: 53.5, longitude: -113.5, sampledAt: now }
  const driver = { id: 'd', name: 'Sample', vehicle: 'Van', online: true, busy: false, presenceVersion: 2 }
  assert.equal(driverPin(driver), undefined)
  assert.equal(driverPin({ ...driver, lastLocation: fix, online: false })?.vehicle, 'last')
  for (const busy of [true, false]) {
    const stale = driverPin({ ...driver, busy, lastLocation: fix })
    assert.equal(stale?.vehicle, busy ? 'busy' : 'available')
    assert.match(stale!.title, /Last known/)
    assert.equal(stale?.lastKnown, true)
    assert.equal(driverPin({ ...driver, busy, location: fix })?.lastKnown, false)
  }
})

test('customer search finds shared and formatted phone numbers without choosing a rider', () => {
  const profiles = ['+1 (780) 555-0111', '7805550111', '780-555-0112'].map((phone, i) => ({
    id: String(i), data: { name: 'Person ' + i, phone },
  }))
  for (const query of ['7805550111', '+1 780-555-0111', '(780) 555 0111', '5550111']) {
    assert.deepEqual(profiles.filter(c => matchesCustomer(query, c)), profiles.slice(0, 2))
  }
  assert.deepEqual(profiles.filter(c => matchesCustomer('Person 2', c)), profiles.slice(2))
  assert.equal(matchesCustomer('A780', profiles[1]), false)
})

test('imported trips use current pricing for quotes and copies while keeping their original fixed snapshots', () => {
  const service = { id: 'wheelchair', data: { name: 'Edmonton wheelchair', accountInvoices: true } }
  const payer = { id: 'payer', data: { settlementMethods: ['Invoice'] } }
  const booking = {
    ...newDraft(now).booking, accountId: payer.id, service: ' Edmonton Wheelchair ',
    rates: { mode: 'flat' as const, base: 3119, minimum: 0, distance: 0, duration: 0, unit: 'km' as const,
      interval: 1, waiting: 0, grace: 0, extraPassenger: 0, tax: 0, tip: 0 },
  }
  const match = serviceFor(booking, [service])
  assert.equal(match, service)
  assert.equal(serviceFor({ ...booking, serviceId: 'archived' }, [service]), undefined)
  const next = importedQuote(booking, payer, match)
  assert.equal(next.serviceId, 'wheelchair')
  const long = { ...booking, durationMinutes: 10081 }
  assert.equal(importedQuote(long, payer, match).durationMinutes, undefined)
  assert.equal(long.durationMinutes, 10081)
  assert.equal(importedQuote({ ...long, durationMinutes: 10080 }, payer, match).durationMinutes, 10080)
  assert.equal(next.payment, 'Invoice')
  assert.equal(next.accountId, payer.id)
  assert.equal(next.rates, undefined)
  assert.equal(booking.rates.base, 3119)
  assert.equal(booking.payment, 'External')
  const personal = importedQuote({ ...booking, accountId: undefined }, undefined, match)
  assert.equal(personal.payment, 'External')
  assert.equal(personal.accountId, undefined)
  assert.equal(personal.rates, undefined)
})

test('pickup times use the supplied fleet offset, including midnight, noon and a year rollover', () => {
  assert.equal(rideDay(now), 'Thu, December 31')
  assert.equal(rideTime(now), '11:49 PM')
  assert.equal(timeZone(now), 'Edmonton (UTC-07:00)')
  assert.equal(rideTime('2026-12-31T00:03:00-06:00'), '12:03 AM')
  assert.equal(rideTime('2026-12-31T12:03:00-06:00'), '12:03 PM')
  assert.equal(newDraft(now).booking.pickupLocal, '2027-01-01T00:05')
})

test('row colors and labels reflect assignment until the ride leaves the scheduled state', () => {
  for (const [progress, driverId, status, label] of [
    ['scheduled', '', 'unassigned', 'Unassigned'],
    ['scheduled', 'd', 'assigned', 'Assigned'],
    ['en_route', 'd', 'en_route', 'En Route'],
    ['arrived', 'd', 'arrived', 'Arrived'],
    ['in_progress', 'd', 'in_progress', 'In Progress'],
    ['completed', 'd', 'completed', 'Completed'],
    ['canceled', 'd', 'canceled', 'Canceled'],
    ['canceled', '', 'canceled', 'Canceled'],
  ] as const) {
    assert.equal(rowStatusKey({ progress, driverId }), status)
    assert.equal(rowStatus({ progress, driverId }), label)
  }
})

test('the board defaults to live rides and all 128 status combinations round-trip', () => {
  assert.deepEqual(selectedStatuses(allRides.status), [
    'unassigned',
    'assigned',
    'en_route',
    'arrived',
    'in_progress',
  ])
  assert.equal(statusSelection(['arrived', 'in_progress', 'en_route']), 'active')
  assert.equal(statusSelection(['assigned', 'unassigned']), 'scheduled')
  for (let bits = 0; bits < 128; bits++) {
    const selected = rideStatuses.filter((_, i) => bits & (1 << i))
    const filter = statusSelection([...selected].reverse())
    assert.deepEqual(selectedStatuses(filter), selected)
    assert.equal(filter === 'all', bits === 31)
  }
  const history = statusSelection(['completed', 'canceled'])
  assert.deepEqual(mergeSearch({ ...allRides, status: history }, { billing: 'closed' }), {
    ...allRides,
    status: history,
    billing: 'closed',
  })
  assert.deepEqual(mergeSearch({ ...allRides, status: history }, { billing: 'void' }), {
    ...allRides,
    status: history,
    billing: 'void',
  })
})

test('the last status, driver or billing choice clears only incompatible filters', () => {
  const query = { ...allRides, date: '2026-12-27', query: 'Station', driverId: 'd1' }
  const canceled = mergeSearch(query, { billing: 'void' })
  assert.deepEqual(canceled, { ...query, billing: 'void', status: 'canceled' })
  assert.deepEqual(mergeSearch(canceled, { status: 'unassigned' }), {
    ...query,
    driverId: '',
    status: 'unassigned',
  })
  assert.deepEqual(mergeSearch(canceled, { billing: 'closed' }), {
    ...query,
    billing: 'closed',
    status: 'completed',
  })
  assert.deepEqual(mergeSearch({ ...query, billing: 'closed' }, { status: 'active' }), {
    ...query,
    status: 'active',
  })
  assert.deepEqual(mergeSearch({ ...allRides, status: 'unassigned' }, { driverId: 'd2' }), {
    ...allRides,
    driverId: 'd2',
  })
})

test('a return draft reverses locations and drops external IDs, assignment, fare overrides and intake keys', () => {
  const original = newDraft(now)
  const draft = {
    ...original,
    driverId: 'd1',
    intakeId: 'request',
    booking: {
      ...original.booking,
      pickup: 'A',
      destination: 'B',
      pickupPlaceId: 'place_a',
      destinationPlaceId: 'place_b',
      stops: [{ address: 'via 1' }, { address: 'via 2' }],
      externalTripId: 'X',
      coupon: 'PROMO',
      durationMinutes: 30,
    },
  }
  const copy = repeatBooking(draft, false)
  assert.equal(copy.intakeId, undefined)
  assert.equal(copy.booking.externalTripId, undefined)
  assert.equal(copy.booking.pickup, 'A')
  assert.equal(copy.booking.pickupPlaceId, 'place_a')
  assert.equal(repeatBooking(draft, true).booking.pickupPlaceId, 'place_b')
  assert.equal(repeatBooking(draft, true).booking.destinationPlaceId, 'place_a')
  const back = repeatBooking(draft, true)
  assert.equal(back.booking.pickup, 'B')
  assert.equal(back.booking.destination, 'A')
  assert.equal(back.booking.stops?.[0].address, 'via 2')
  assert.equal(back.booking.pickupLocal, '2027-01-01T01:35')
  const estimated = repeatBooking(
    {
      ...draft,
      booking: { ...draft.booking, durationMinutes: undefined },
      routeEstimate: { source: 'google', durationMinutes: 12, distanceMeters: 8250 },
    },
    true,
  )
  assert.equal(estimated.booking.pickupLocal, '2027-01-01T01:17')
  assert.equal(estimated.booking.durationMinutes, undefined)
  assert.equal('routeEstimate' in estimated, false)
  assert.equal(back.booking.coupon, undefined)
  assert.equal(back.driverId, '')
  assert.equal(draft.booking.stops[0].address, 'via 1')
})

test('the read repository deduplicates moved rides and avoids short passenger searches', async () => {
  const offsets: number[] = []
  const row: RideRow = {
    id: 'RES-OW1001',
    version: 1,
    pickupAt: now,
    progress: 'scheduled',
    billing: 'open',
    driverId: '',
    source: 'Dispatch',
    account: '',
    total: 0,
    driverName: '',
    pickup: 'Station',
    destination: '',
    passenger: 'P1',
    passengers: 1,
    service: 'Accessible Van',
    payment: 'External',
    pending: false,
  }
  const first: Board = { fleetNow: now, rows: [row], drivers: [], more: true, unconfirmed: 0 }
  const repository = createRideRepository({
    ...createRideProvider(createRideClient()),
    async board(_filters, offset) {
      offsets.push(offset)
      if (!offset) return first
      return {
        ...first,
        more: false,
        rows: [
          { ...row, version: 2 },
          { ...row, id: 'RES-OW1002' },
        ],
      }
    },
    async guests(query) {
      assert.equal(query, 'Station')
      return [{ firstName: 'Sample', lastName: 'Guest', phone: '555-0100' }]
    },
  })
  const board = await repository.list(allRides, 4)
  assert.deepEqual(offsets, [0, 40])
  assert.deepEqual(
    board.rows.map((r) => r.version),
    [2, 1],
  )
  assert.equal(board.more, false)
  assert.deepEqual(await repository.guests('  Sa '), [])
  assert.equal((await repository.guests('  Station ')).length, 1)
})

test('a dropped stream refreshes on reconnect, backs off on permanent closure and ignores late events', (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'EventSource')
  const streams: FakeStream[] = []
  class FakeStream {
    static CLOSED = 2
    readyState = 0
    onopen = () => {}
    onmessage = () => {}
    onerror = () => {}
    constructor(readonlyPath: string) {
      assert.equal(readonlyPath, '/api/dispatch/events')
      streams.push(this)
    }
    close() {
      this.readyState = 2
    }
  }
  Object.defineProperty(globalThis, 'EventSource', { configurable: true, value: FakeStream })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'EventSource', previous)
    else Reflect.deleteProperty(globalThis, 'EventSource')
  })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const states: boolean[] = []
  let refreshes = 0
  const stop = createRideClient().watch(
    '/api/dispatch/events',
    () => refreshes++,
    (live) => states.push(live),
  )
  const stream = streams[0]
  stream.onopen()
  stream.onmessage()
  stream.onerror()
  t.mock.timers.tick(2000)
  assert.equal(streams.length, 1)
  stream.onopen()
  stream.close()
  stream.onerror()
  stream.onerror()
  t.mock.timers.tick(999)
  assert.equal(streams.length, 1)
  t.mock.timers.tick(1)
  assert.equal(streams.length, 2)
  streams[1].close()
  streams[1].onerror()
  t.mock.timers.tick(1999)
  assert.equal(streams.length, 2)
  t.mock.timers.tick(1)
  streams[2].onopen()
  stop()
  streams[2].onmessage()
  stream.onopen()
  assert.equal(streams[2].readyState, 2)
  assert.equal(refreshes, 4)
  assert.deepEqual(states, [true, false, true, false, false, true])
})

test('Google route requests preserve stop order and omit free-form passenger data', () => {
  const pin = { latitude: 53.54, longitude: -113.49 }
  const stops = [
    { address: 'One', placeId: 'place_one' },
    { address: 'Two', point: pin },
    { address: 'Three', placeId: 'place_three' },
  ]
  assert.deepEqual(routeLocations(stops), [{ placeId: 'place_one' }, pin, { placeId: 'place_three' }])
  assert.equal(routeLocations([stops[0], { address: 'manual' }, stops[2]]), null)
  assert.equal(routeLocations([stops[0]]), null)
  assert.equal(routeLocations(Array(10).fill(stops[0]))?.length, 10)
  assert.equal(routeLocations(Array(11).fill(stops[0])), null)
})

test('a local road detour fits the compact reservation map', () => {
  const route = [
    { latitude: 53.5, longitude: -113.48 },
    { latitude: 53.51, longitude: -113.53 },
    { latitude: 53.51, longitude: -113.47 },
  ]
  const size = { width: 270, height: 230 }
  const view = frame(route, size)
  for (const point of route) {
    const { x, y } = project(view, size, point)
    assert.ok(x >= 0 && x <= size.width && y >= 0 && y <= size.height)
  }
})
