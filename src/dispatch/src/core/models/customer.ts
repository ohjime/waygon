import type { Booking } from './rides.ts'
import { match, nameOf } from './display.ts'

type Customer = {
  id: string
  data: {
    name: string
    lastName?: string
    email?: string
    phone?: string
    reference?: string
    accountId?: string
    address?: string
  }
}
type Account = { id: string; data: { settlementMethods?: string[] } }

// A phone number may be shared. Only an explicit selection links a profile.
export function matchesCustomer(query: string, { data }: Customer) {
  if (match(query, nameOf(data), data.phone, data.email, data.reference)) return true
  const digits = query.trim().replace(/[+().\s-]/g, '').replace(/^1(?=\d{10}$)/, '')
  return /^\d{3,}$/.test(digits) && !!data.phone?.replace(/\D/g, '').includes(digits)
}

const normalized = (text?: string) => text?.trim().replace(/\s+/g, ' ').toLowerCase() ?? ''
const normalizedPhone = (text?: string) => (text ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '')

// Name or phone alone can describe more than one passenger. Suggest a
// strong match, and let the operator explicitly choose the linked profile.
export function matchingCustomers<T extends Customer>(guest: Booking['guest'], customers: T[]) {
  const phone = normalizedPhone(guest.phone)
  const email = normalized(guest.email)
  if (!normalized(guest.firstName) || !normalized(guest.lastName) || (phone.length < 7 && !email)) return []
  return customers.filter(({ data }) =>
    normalized(data.name) === normalized(guest.firstName) &&
    normalized(data.lastName) === normalized(guest.lastName) &&
    (!phone || normalizedPhone(data.phone) === phone) &&
    (!email || normalized(data.email) === email) &&
    (!guest.externalId || normalized(data.reference) === normalized(guest.externalId)),
  )
}
type Service = {
  id: string
  data: { name: string; corporate?: boolean; accountInvoices?: boolean; defaultPayment?: Booking['payment'] }
}
// Historical reservations can predate service IDs. Never silently replace
// a missing or archived ID with another service that reused its name.
export function serviceFor<T extends Service>(booking: Booking, services?: readonly T[]) {
  return services?.find((s) =>
    booking.serviceId ? s.id === booking.serviceId : s.data.name.trim().toLowerCase() === booking.service.trim().toLowerCase(),
  )
}
export function allowedPayments(account?: Account, service?: Service) {
  const methods = (account?.data.settlementMethods ?? ['External', 'Cash']).filter(
    (m) => m !== 'Invoice' || service?.data.corporate || service?.data.accountInvoices,
  )
  return methods.includes('External') ? [...methods, 'Credit'] : methods
}
function paymentFor(b: Booking, account?: Account, service?: Service): Booking['payment'] {
  const methods = allowedPayments(account, service)
  if (methods.includes(b.payment)) return b.payment
  return methods.includes('Invoice') ? 'Invoice' : methods.includes('Cash') ? 'Cash' : 'External'
}
// Requote a fixed CSV snapshot with current catalog terms. This never
// changes the saved payment, fare, customer, account or service.
export function importedQuote(b: Booking, account?: Account, service?: Service): Booking {
  if (!service) return b
  return {
    ...b,
    serviceId: service.id,
    service: service.data.name,
    rates: undefined,
    // Historic durations can exceed a week. A new quote or copy must
    // use a current estimate for those trips, never truncate the record.
    durationMinutes: (b.durationMinutes ?? 0) > 10080 ? undefined : b.durationMinutes,
    payment: paymentFor(b, account, service),
  }
}
export function withService(b: Booking, service: Service, account?: Account): Booking {
  const next = {
    ...b,
    serviceId: service.id,
    answers: undefined,
    hourly: undefined,
    service: service.data.name,
    rates: undefined,
    payment: b.payment === 'Credit' ? b.payment : service.data.defaultPayment ?? 'External',
  }
  return { ...next, payment: paymentFor(next, account, service) }
}
export function withAccount(b: Booking, account: Account | undefined, services: Service[]): Booking {
  const next = { ...b, accountId: account?.id }
  const current = serviceFor(b, services)
  if (!current || (!account && current.data.corporate) || !allowedPayments(account, current).length) {
    const other = services.find((s) => (account || !s.data.corporate) && allowedPayments(account, s).length)
    if (other) return withService(next, other, account)
    if (!account && current?.data.corporate)
      return { ...next, serviceId: undefined, service: '', rates: undefined, payment: 'External' }
  }
  return { ...next, payment: paymentFor(next, account, current) }
}
export function withCustomer(b: Booking, c: Customer, accounts: Account[], services: Service[]): Booking {
  const { data } = c
  const next = withAccount(
    b,
    accounts.find((a) => a.id === data.accountId),
    services,
  )
  return {
    ...next,
    customerId: c.id,
    cardAuthorization: undefined,
    guest: {
      firstName: data.name,
      lastName: data.lastName ?? '',
      phone: data.phone ?? '',
      email: data.email,
      externalId: data.reference,
    },
    pickup: b.pickup || data.address || '',
  }
}
