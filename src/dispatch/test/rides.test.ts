import assert from 'node:assert/strict'
import test from 'node:test'
import { routeLocations, frame, project } from '../src/core/models/map.ts'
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
  mergeSearch,
  newDraft,
  rideDay,
  rideTime,
  rowStatus,
  rowStatusKey,
  timeZone,
} from '../src/features/rides/format.ts'

const now = '2026-12-31T23:49:59-07:00'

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
