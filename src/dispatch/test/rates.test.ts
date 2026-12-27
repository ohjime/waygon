import assert from 'node:assert/strict'
import test from 'node:test'
import { csv } from '../src/core/models/csv.ts'
import { monthRange } from '../src/core/models/display.ts'
import { importRates, exportRates } from '../src/core/models/rateCSV.ts'
import { emptyRates } from '../src/core/models/rates.ts'
import { withService } from '../src/core/models/customer.ts'
import { newDraft, patchBooking, repeatBooking } from '../src/features/rides/format.ts'

const zones = [
  { id: 'one', data: { name: 'Centre, East' } },
  { id: 'two', data: { name: 'North' } },
]
test('rate-group CSV keeps zone direction, hours, units and cent precision', () => {
  const rows = [
    {
      name: 'Trip "A"',
      pickupZone: 'one',
      destinationZone: 'two',
      rates: {
        ...emptyRates,
        mode: 'custom' as const,
        base: 1257,
        distance: 199,
        duration: 317,
        minimum: 2350,
        interval: 15 as const,
        unit: 'mile' as const,
        tax: 525,
        tip: 1250,
        grace: 4,
      },
    },
    { name: 'Return', pickupZone: 'two', destinationZone: 'one', rates: { ...emptyRates, base: 5000 } },
    {
      name: 'From anywhere',
      pickupZone: undefined,
      destinationZone: 'one',
      rates: { ...emptyRates, base: 1500 },
    },
  ]
  const output = csv(exportRates(rows, zones))
  assert.deepEqual(importRates('\ufeff' + output, zones), rows)
})
test('invalid amounts, unknown zones and conflicting directions do not replace a group', () => {
  const file = 'Name,Start Zone,End Zone,Base Fare\n'
  for (const row of [
    'Example,North,,2.345',
    'Example,North,,100000',
    'Trip,,,2.34',
    'Name,Unknown,,3',
    'Trip,North,,5\nOther,north,,2.05',
    'Name,North,,',
    'Name,North,,-1',
    'Trip,North,,2e2',
  ]) {
    assert.throws(() => importRates(file + row, zones))
  }
  assert.equal(importRates(file + 'Free pickup,North,,0', zones)[0].rates.base, 0)
  assert.equal(importRates(file + 'Cent,North,,0.01', zones)[0].rates.base, 1)
})
test('monthly invoice and report filters cover the full local month', () => {
  assert.deepEqual(monthRange('2028-03-31', -1), { from: '2028-02-01', to: '2028-02-29' })
  assert.deepEqual(monthRange('2027-01-01', -1), { from: '2026-12-01', to: '2026-12-31' })
})
test('consent is scoped to this passenger and reservation, service inputs reset on a change', () => {
  const draft = newDraft('2026-12-25T12:00:00-07:00')
  const b = draft.booking
  b.guest.email = 'demo@example.test'
  b.emailConsent = true
  b.hourly = true
  b.answers = [{ name: 'Desk', value: 'South' }]
  const changed = withService(b, { id: 'new', data: { name: 'Van' } })
  assert.equal(changed.hourly, undefined)
  assert.equal(changed.answers, undefined)
  assert.equal(changed.emailConsent, true)
  assert.equal(
    patchBooking(b, { guest: { ...b.guest, email: 'other@example.test' } }).emailConsent,
    undefined,
  )
  assert.equal(patchBooking(b, { customerId: 'other' }).emailConsent, undefined)
  assert.equal(repeatBooking(draft, false).booking.emailConsent, undefined)
  assert.equal(repeatBooking(draft, true).booking.emailConsent, undefined)
})
