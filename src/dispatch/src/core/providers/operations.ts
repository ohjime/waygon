import type { googleClient } from '../clients/google.ts'
import type { createRideClient } from '../clients/rides.ts'
import type { components } from '../generated/examples.d.ts'
import type { Point } from '../models/rides.ts'
import { decode } from './rides.ts'

type Schema = components['schemas']
const path = (id: string) => ({ path: { id } })

export function createOperationsProvider(
  { api }: ReturnType<typeof createRideClient>,
  routing: typeof googleClient,
) {
  return {
    activity: () => decode(api.GET('/api/dispatch/activity')),
    previewMessage: (id: string, body: Schema['PreviewRequest']) =>
      decode(api.POST('/api/dispatch/rides/{id}/notification-preview', { body, params: path(id) })),
    verifyCheckout: (body: Schema['VerifyCheckout']) =>
      decode(api.POST('/api/dispatch/billing/checkout/status', { body })),
    connections: () => decode(api.GET('/api/dispatch/connections')),
    maps: async () => {
      const { browserKey } = await decode(api.GET('/api/dispatch/maps'))
      return browserKey ? routing(browserKey) : null
    },
    deliveries: (id: string) => decode(api.GET('/api/dispatch/rides/{id}/deliveries', { params: path(id) })),
    notifyGuest: (id: string, body: Schema['NotifyGuest']) =>
      decode(api.POST('/api/dispatch/rides/{id}/notify', { body, params: path(id) })),
    checkout: (body: Schema['CheckoutRequest']) =>
      decode(api.POST('/api/dispatch/billing/checkout', { body })),
    postal: (country: 'CA' | 'US', code: string) =>
      decode(api.GET('/api/dispatch/pricing/postal', { params: { query: { country, code } } })),
    settings: () => decode(api.GET('/api/dispatch/settings')),
    branding: () => decode(api.GET('/api/dispatch/branding')),
    saveSettings: (body: Schema['UpdateSettings']) => decode(api.PUT('/api/dispatch/settings', { body })),
    directory: () => decode(api.GET('/api/dispatch/directory')),
    saveEntry: (body: Schema['DirectoryChange']) => decode(api.PUT('/api/dispatch/directory', { body })),
    membership: (body: Schema['MembershipChange']) =>
      decode(api.PUT('/api/dispatch/directory/membership', { body })),
    driverRecord: (id: string) => decode(api.GET('/api/dispatch/drivers/{id}', { params: path(id) })),
    driverRatings: (id: string, offset: number) =>
      decode(api.GET('/api/dispatch/drivers/{id}/ratings', { params: { ...path(id), query: { offset } } })),
    driverHistory: (id: string, kind: 'rides' | 'online', from: string, to: string) =>
      decode(
        api.GET('/api/dispatch/drivers/{id}/history', { params: { ...path(id), query: { kind, from, to } } }),
      ),
    team: () => decode(api.GET('/api/dispatch/members')),
    saveMember: (body: Schema['MemberChange']) => decode(api.PUT('/api/dispatch/members', { body })),
    offline: (body: Schema['StopShift']) => decode(api.POST('/api/dispatch/members/offline', { body })),
    catalog: () => decode(api.GET('/api/dispatch/pricing')),
    order: (body: Schema['ServiceOrder']) => decode(api.PUT('/api/dispatch/pricing/order', { body })),
    saveRule: (body: Schema['PriceChange']) => decode(api.PUT('/api/dispatch/pricing', { body })),
    places: (query: string) => decode(api.POST('/api/dispatch/places', { body: { query } })),
    streets: (body: Schema['Viewport']) => decode(api.POST('/api/dispatch/streets', { body })),
    route: (points: Point[]) => decode(api.POST('/api/dispatch/route', { body: { points } })),
    quote: (body: Schema['QuoteRequest'], rideId?: string) =>
      decode(api.POST('/api/dispatch/quote', { body, params: { query: { rideId } } })),
    processor: (view: 'cards' | 'banking' | 'disputes', customer?: string, cursor?: string) =>
      decode(api.GET('/api/dispatch/billing/processor', { params: { query: { view, customer, cursor } } })),
    cardSession: (body: Schema['CardRequest']) => decode(api.POST('/api/dispatch/billing/cards', { body })),
    cardPermission: (body: Schema['CardPermission']) =>
      decode(api.POST('/api/dispatch/billing/cards/permission', { body })),
    chargeCard: (body: Schema['ChargeCard']) =>
      decode(api.POST('/api/dispatch/billing/cards/charge', { body })),
    cardStatus: (body: Schema['VerifyCheckout']) =>
      decode(api.POST('/api/dispatch/billing/cards/status', { body })),
    billing: (body: Schema['LedgerFilter'] = {}) =>
      decode(api.POST('/api/dispatch/billing/search', { body })),
    reconcile: (body: Schema['AccountingAction']) => decode(api.POST('/api/dispatch/billing', { body })),
    invoice: (body: Schema['InvoiceRequest']) => decode(api.POST('/api/dispatch/invoices', { body })),
    payInvoice: (body: Schema['InvoicePayment']) =>
      decode(api.POST('/api/dispatch/invoices/settle', { body })),
    weeklyReports: () => decode(api.GET('/api/dispatch/reports/weekly')),
    reports: () => decode(api.GET('/api/dispatch/reports')),
    report: (id: string) => decode(api.GET('/api/dispatch/reports/{id}', { params: path(id) })),
    generate: (body: Schema['ReportRequest']) => decode(api.POST('/api/dispatch/reports', { body })),
    archive: (id: string, body: Schema['ArchiveRide']) =>
      decode(api.POST('/api/dispatch/rides/{id}/archive', { params: path(id), body })),
    progress: (id: string, body: Schema['DispatchProgress']) =>
      decode(api.POST('/api/dispatch/rides/{id}/progress', { params: path(id), body })),
    billPreview: (id: string, body: Schema['BillingRequest']) =>
      decode(api.POST('/api/dispatch/rides/{id}/bill-preview', { params: path(id), body })),
    close: (id: string, body: Schema['BillingRequest']) =>
      decode(api.POST('/api/dispatch/rides/{id}/close', { params: path(id), body })),
    thread: (id: string) => decode(api.GET('/api/dispatch/rides/{id}/thread', { params: path(id) })),
    message: (id: string, body: Schema['PostMessage']) =>
      decode(api.POST('/api/dispatch/rides/{id}/messages', { params: path(id), body })),
    rate: (id: string, body: Schema['PostRating']) =>
      decode(api.POST('/api/dispatch/rides/{id}/rating', { params: path(id), body })),
    uploads: () => decode(api.GET('/api/dispatch/uploads')),
    importRides: (body: Schema['Upload']) => decode(api.POST('/api/dispatch/uploads', { body })),
    inbox: () => decode(api.GET('/api/dispatch/requests')),
    decline: (body: Schema['DeclineRequest']) => decode(api.POST('/api/dispatch/requests/decline', { body })),
    schedule: (channel: 'customer' | 'concierge') =>
      decode(api.GET('/api/schedule/{channel}', { params: { path: { channel } }, credentials: 'omit' })),
    request: (channel: 'customer' | 'concierge', body: Schema['BookingRequest']) =>
      decode(
        api.POST('/api/schedule/{channel}', { params: { path: { channel } }, body, credentials: 'omit' }),
      ),
  }
}
