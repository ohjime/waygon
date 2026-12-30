import assert from 'node:assert/strict'
import test from 'node:test'
import { allowedPayments, matchingCustomers, withCustomer } from '../src/core/models/customer.ts'
import { newDraft, patchBooking, repeatBooking } from '../src/features/rides/format.ts'
import { actions, cardBlocked, paymentLabel, state } from '../src/features/billing/entries.ts'
import type { Charge } from '../src/core/repositories/operations.ts'

const demo = { id: 'passenger', data: { name: 'Sample', lastName: 'Rider', phone: '+1 (780) 555-0196', email: 'sample@example.test' } }
const booking = {
  ...newDraft('2026-12-29T11:10:00-07:00').booking,
  guest: { firstName: 'Sample', lastName: 'Rider', phone: '7805550196', email: 'SAMPLE@example.test' },
  customerId: demo.id, payment: 'Credit' as const, cardAuthorization: 'test-selection',
}

test('passenger matching respects name, normalized phone, email and ambiguous matches', () => {
  assert.deepEqual(matchingCustomers(booking.guest, [demo]), [demo])
  assert.deepEqual(matchingCustomers({ ...booking.guest, email: 'other@example.test' }, [demo]), [])
  assert.deepEqual(matchingCustomers({ ...booking.guest, firstName: 'Other' }, [demo]), [])
  assert.deepEqual(matchingCustomers({ ...booking.guest, phone: '', email: '' }, [demo]), [])
  assert.equal(matchingCustomers(booking.guest, [demo, { ...demo, id: 'different' }]).length, 2)
})

test('Credit respects account restrictions and never moves a card between drafts or passengers', () => {
  assert.deepEqual(allowedPayments(), ['External', 'Cash', 'Credit'])
  assert.deepEqual(allowedPayments({ id: 'company', data: { settlementMethods: ['Cash'] } }), ['Cash'])
  for (const patch of [
    { customerId: undefined }, { customerId: 'other' }, { payment: 'Cash' as const },
    { accountId: 'company' }, { guest: { ...booking.guest, phone: '7805550100' } },
  ]) assert.equal(patchBooking(booking, patch).cardAuthorization, undefined)
  assert.equal(withCustomer(booking, { ...demo, id: 'other' }, [], []).cardAuthorization, undefined)
  assert.equal(patchBooking(booking, { pickup: 'Test location' }).cardAuthorization, 'test-selection')
  for (const roundTrip of [false, true]) {
    assert.equal(repeatBooking({ booking, driverId: '' }, roundTrip).booking.cardAuthorization, undefined)
  }
})

test('simulated charges never expose real settlement and block duplicate payment choices', () => {
  const entry = { credit: true, method: 'External', flags: [] } as unknown as Charge
  assert.equal(paymentLabel(entry), 'Credit')
  assert.deepEqual(actions(entry), [])
  for (const cardState of ['preparing', 'pending', 'paid']) assert.ok(cardBlocked({ ...entry, cardState }))
  assert.equal(state({ ...entry, cardState: 'paid' }), 'sandbox paid')
  assert.equal(state({ ...entry, creditLink: 'paid' }), 'sandbox paid')
  assert.ok(!cardBlocked({ ...entry, cardState: 'declined' }))
  assert.deepEqual(actions({ ...entry, credit: false }), ['settle'])
})
