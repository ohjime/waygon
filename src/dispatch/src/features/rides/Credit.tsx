import type { Booking } from '../../core/models/rides.ts'
import { matchingCustomers, withCustomer } from '../../core/models/customer.ts'
import { CustomerCards } from '../../core/ui/CustomerCards.tsx'
import { useCommand, useDesk, Problem } from '../../core/ui/desk.tsx'
import { nameOf } from '../../core/models/display.ts'
import type { BookingPatch } from './format.ts'

type Fields = { booking: Booking; change: (patch: BookingPatch) => void }

export function ProfileMatch({ booking, change }: Fields) {
  const { references } = useDesk()
  if (booking.customerId || !references) return null
  const matches = matchingCustomers(booking.guest, references.customers)
  if (!matches.length) return null
  return (
    <div className="ow-credit-match">
      <strong>{matches.length === 1 ? 'Matching customer' : 'Choose the correct customer'}</strong>
      {matches.slice(0, 5).map((customer) => (
        <button key={customer.id} type="button" className="desk-link"
          onClick={() => change(withCustomer(booking, customer, references.accounts, references.services))}>
          Use {nameOf(customer.data)} · {customer.data.phone || customer.data.email}
        </button>
      ))}
    </div>
  )
}

export function Credit({ booking, change, creating }: Fields & { creating: boolean }) {
  const { references, operations, reload, describe } = useDesk()
  const task = useCommand(describe, reload)
  const guest = booking.guest
  const preview = booking.payment !== 'Credit'
  if (preview && (!booking.customerId || !references || references.settings.dispatchOnly)) return null
  if (!references) return <p>Loading customer profiles…</p>
  if (references.settings.dispatchOnly) return <p>An administrator must select a saved card.</p>
  const customer = references.customers.find((c) => c.id === booking.customerId)
  if (customer) return (
    <CustomerCards key={customer.id} entry={customer} selected={booking.cardAuthorization} preview={preview}
      choose={(cardAuthorization) => change({ cardAuthorization })} />
  )
  if (preview) return null
  if (!creating || booking.customerId) return <p>Credit needs an active customer profile. Choose another payment method.</p>
  const matches = matchingCustomers(guest, references.customers)
  const ready = guest.firstName.trim() && guest.lastName.trim() && (guest.phone.trim() || references.settings.phoneOptional)
  function create() {
    if (!ready || task.locked || matches.length) return
    void task.submit(async (key) => {
      const saved = await operations.createPassenger(key, guest)
      const fresh = await operations.references()
      const profile = fresh.customers.find((c) => c.id === saved.id)
      if (!profile) throw new Error('Refresh the passenger list and select the customer.')
      return { fresh, profile }
    }, ({ fresh, profile }) => {
      reload()
      // A response to an earlier draft cannot replace a new passenger.
      change((current) => current.guest === guest && !current.customerId && current.payment === 'Credit'
        ? withCustomer(current, profile, fresh.accounts, fresh.services) : {})
    })
  }
  return (
    <section className="customer-cards" aria-label="Credit card">
      <p>{matches.length ? 'Select the matching profile under Passenger.' : 'Choose an existing passenger or save a customer profile to add a credit card.'}</p>
      <button type="button" className="desk-link" disabled={task.locked}
        onClick={(e) => e.currentTarget.form?.querySelector<HTMLInputElement>('input[type="search"]')?.focus()}>
        Search passengers
      </button>
      {!matches.length && (
        <button type="button" className="desk-button" disabled={!ready || task.locked} onClick={create}>
          Save customer &amp; add card
        </button>
      )}
      {guest.extension && <p>A customer profile saves the main phone number without its extension.</p>}
      <Problem task={task} review={reload} />
    </section>
  )
}
