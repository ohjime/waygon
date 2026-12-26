import assert from 'node:assert/strict'
import test from 'node:test'
import { parseCSV, csv } from '../src/core/models/csv.ts'
import { serviceFor, withAccount, withCustomer, allowedPayments } from '../src/core/models/customer.ts'
import { pageFromHash } from '../src/core/models/navigation.ts'
import { newDraft, patchBooking } from '../src/features/rides/format.ts'
import { headings, readBookings } from '../src/features/uploads/parse.ts'

test('CSV export protects spreadsheet cells and preserves numeric credits, quotes and line breaks', () => {
  const source = ['=SUM(1,2)', ' \t@A2', '\u001f+1', '\ufeff-1', '"A, B"\nupstairs', -120, null]
  const text = csv([source])
  assert.deepEqual(parseCSV(text), [[...source.slice(0, 4).map((v) => "'" + v), source[4], '-120', '']])
  assert.equal(text.endsWith('\r\n'), true)
  assert.deepEqual(parseCSV('\ufeffa,b\r\n"one, two","a""b"\r\n'), [
    ['a', 'b'],
    ['one, two', 'a"b'],
  ])
})
test('an unclosed quote, shifted column or character after a quote stops import', () => {
  for (const text of ['a,b\n"A,B', 'a,b\nA,B,C', 'a,b\nA,"B"c', 'a,b\nA,B"'])
    assert.throws(() => parseCSV(text))
})
const flat = { id: 'flat', data: { name: 'Shuttle', capacity: 3, destinationRequired: true } }
const metered = {
  id: 'metered',
  data: { name: 'Metered', rates: { mode: 'custom', distance: 120, duration: 25 } },
}
const corporate = {
  id: 'corp',
  data: { name: 'Corporate', corporate: true, defaultPayment: 'Invoice' as const },
}
const row = [
  'Sample',
  'P1',
  '+17805550100',
  '',
  '2028-02-29',
  '00:00',
  'Centre',
  'Plaza',
  '2',
  'Shuttle',
  'Cash',
  'T1',
  'Door "C",\nNorth',
  '3.575',
  '13',
]
function read(changes: Record<number, string> = {}, number = 1) {
  const r = Object.assign([...row], changes)
  return readBookings(csv([headings, ...Array.from({ length: number }, () => r)]), [flat, metered, corporate])
}
test('import uses local wall time, supports the earlier header and preserves international phones', () => {
  const [b] = read({ 9: 'metered' })
  assert.equal(b.guest.phone, row[2])
  assert.equal(b.pickupLocal, '2028-02-29T00:00')
  assert.equal(b.distanceMeters, 3575)
  assert.equal(b.durationMinutes, 13)
  assert.equal(b.customerNotes, row[12])
  assert.equal(b.serviceId, metered.id)
  assert.equal(
    readBookings(csv([headings.slice(0, -2), row.slice(0, -2)]), [flat])[0].distanceMeters,
    undefined,
  )
})
test('invalid CSV rows never create a partial batch', () => {
  for (const [i, value] of [
    [2, '10'],
    [4, '2026-02-29'],
    [5, '24:00'],
    [7, ''],
    [8, '4'],
    [9, 'Corporate'],
    [10, 'Invoice'],
    [13, '4.0222'],
    [14, '1.5'],
  ] as const) {
    assert.throws(() => read({ [i]: value }), /Row 2/)
  }
  assert.throws(() => read({ 9: 'Metered', 14: '' }), /distance or duration/)
  assert.throws(() => read({}, 2), /Repeated external trip ID/)
  assert.equal(read({ 11: '' }, 50).length, 50)
  assert.throws(() => read({ 11: '' }, 51), /1 to 50/)
})
test('a different passenger loses corporate-only terms while the first available individual service remains valid', () => {
  const draft = newDraft('2026-12-26T11:10:00-07:00').booking
  const b = {
    ...draft,
    service: corporate.data.name,
    serviceId: corporate.id,
    accountId: 'account',
    payment: 'Invoice' as const,
  }
  assert.equal(serviceFor({ ...b, serviceId: undefined }, [corporate]), corporate)
  assert.equal(serviceFor({ ...b, serviceId: 'missing' }, [corporate]), undefined)
  const a = withAccount(b, undefined, [corporate, flat])
  assert.equal(a.accountId, undefined)
  assert.equal(a.payment, 'External')
  assert.equal(a.serviceId, flat.id)
  assert.equal(withAccount(b, undefined, [corporate]).serviceId, undefined)
  const account = { id: 'account', data: { settlementMethods: ['Invoice'] } }
  assert.deepEqual(allowedPayments(account, flat), [])
  const c = withCustomer(
    a,
    { id: 'p1', data: { name: 'P1', accountId: account.id } },
    [account],
    [flat, corporate],
  )
  assert.equal(c.serviceId, corporate.id)
  assert.equal(c.payment, 'Invoice')
  assert.equal(c.customerId, 'p1')
})
test('batched guest fields apply to the latest values without mutating an earlier booking', () => {
  const first = newDraft('2026-12-26T11:10:00-07:00').booking
  const named = patchBooking(first, (b) => ({ guest: { ...b.guest, firstName: 'P2' } }))
  const contact = patchBooking(named, (b) => ({ guest: { ...b.guest, phone: '555-0123' } }))
  assert.equal(contact.guest.firstName, 'P2')
  assert.equal(contact.guest.phone, '555-0123')
  assert.equal(named.guest.phone, first.guest.phone)
  assert.equal(patchBooking(contact, { guest: first.guest }).guest, first.guest)
})
test('pricing deep links restore the right editor and reject an unknown path', () => {
  assert.deepEqual(pageFromHash('#/pricing/serviceLevels/van-a'), {
    page: 'pricing/serviceLevels',
    id: 'van-a',
  })
  assert.deepEqual(pageFromHash('#/pricing/rateGroups/group-2/rates'), {
    page: 'pricing/rateGroups',
    id: 'group-2',
  })
  assert.deepEqual(pageFromHash('#/pricing/rateGroups/../rates'), { page: 'rides/all' })
})
