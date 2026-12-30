import { nameOf } from '../models/display.ts'
import type { createOperationsProvider } from '../providers/operations.ts'
import type { Booking, Draft, Driver, Revision } from '../models/rides.ts'
import { RideError } from '../models/rides.ts'

type Provider = ReturnType<typeof createOperationsProvider>
type Data<K extends keyof Provider> = Awaited<ReturnType<Provider[K]>>
export type Routing = NonNullable<Data<'maps'>>
export type Delivery = Data<'deliveries'>['items'][number]
export type Activity = Data<'activity'>
export type MessagePreview = Parameters<Provider['previewMessage']>[1]
export type Connections = Data<'connections'>
export type ProcessorPage = Data<'processor'>
export type SavedCard = NonNullable<ProcessorPage['cards']>[number]
export type CardResult = Data<'chargeCard'>
export type PaymentLink = Data<'checkout'>
export type MessageOptions = Omit<Parameters<Provider['notifyGuest']>[1], 'requestId'>
export type Settings = Data<'settings'> & { branding?: Data<'branding'> }
export type Entry = Data<'directory'>['records'][number]
export type DriverRecord = Data<'driverRecord'>
export type DriverDetails = DriverRecord['details']
type DriverEdits = Pick<Parameters<Provider['saveMember']>[0], 'details' | 'photo' | 'vehicles'>
export type WeeklyReports = Data<'weeklyReports'>
export type Member = Data<'team'>['members'][number]
export type PostalArea = Data<'postal'>
export type Rule = Data<'catalog'>['rules'][number]
export type LedgerFilter = NonNullable<Parameters<Provider['billing']>[0]>
export type Ledger = Data<'billing'>
export type Charge = Ledger['entries'][number]
export type Invoice = Ledger['invoices'][number]
export type AccountingAction = Parameters<Provider['reconcile']>[0]['action']
export type Adjustment = NonNullable<Parameters<Provider['close']>[1]['adjustments']>
export type ReportType = Parameters<Provider['generate']>[0]['kind']
export type Report = Data<'report'>
export type Place = Data<'places'>['places'][number]
export type StreetMap = Data<'streets'>
export type Directions = Data<'route'>
export type Conversation = Data<'thread'>
export type Schedule = Data<'schedule'>
export type RequestForm = Omit<Parameters<Provider['request']>[1], 'requestId'>
export type Incoming = Data<'inbox'>['requests'][number]

export function createOperationsRepository(provider: Provider) {
  const outlines = new Map<string, PostalArea>()
  let brand: Settings['branding']
  let brandVersion = 0
  async function readSettings(): Promise<Settings> {
    const config = await provider.settings()
    if (!config.brandVersion) return config
    if (brandVersion !== config.brandVersion) {
      // A missing logo must never block dispatch or address search.
      try {
        brand = await provider.branding()
        brandVersion = config.brandVersion
      } catch {
        return config
      }
    }
    return { ...config, branding: brand }
  }
  return {
    async references() {
      const [settings, { records }, { rules }] = await Promise.all([
        readSettings(),
        provider.directory(),
        provider.catalog(),
      ])
      if (!Array.isArray(records) || !Array.isArray(rules) || !settings.permissions)
        throw new RideError(0, 'Could not load fleet data.')
      return {
        settings,
        records,
        rules,
        services: rules.filter((r) => r.kind === 'service' && !r.archived),
        customers: records.filter((r) => r.kind === 'customer' && !r.archived && r.data.status === 'active'),
        accounts: records.filter((r) => r.kind === 'account' && !r.archived && r.data.status === 'active'),
      }
    },
    activity: provider.activity,
    previewMessage: provider.previewMessage,
    verifyCheckout: (r: Charge, live: boolean) =>
      provider.verifyCheckout({ id: r.id, version: r.version, live }),
    connections: provider.connections,
    processor: provider.processor,
    cardSession: (
      requestId: string,
      entry: Entry,
      action: 'add' | 'manage',
      live: boolean,
      consent: boolean,
    ) => provider.cardSession({ requestId, id: entry.id, version: entry.version, action, live, consent }),
    cardPermission: (requestId: string, entry: Entry, card: SavedCard, confirm: boolean) =>
      provider.cardPermission({
        requestId, id: entry.id, version: entry.version, live: false, confirm,
        action: card.authorization ? 'revoke' : 'authorize',
        choice: card.choice ?? '', previous: card.revision,
      }),
    chargeCard: (requestId: string, entry: Charge, confirm: boolean) =>
      provider.chargeCard({
        requestId, id: entry.id, version: entry.version, amount: entry.charges.total,
        authorization: entry.cardAuthorization ?? '', live: false, confirm,
      }),
    cardStatus: (entry: Charge) =>
      provider.cardStatus({ id: entry.id, version: entry.version, live: false }),
    maps: provider.maps,
    deliveries: async (id: string) => (await provider.deliveries(id)).items,
    notifyGuest: (requestId: string, id: string, options: MessageOptions) =>
      provider.notifyGuest(id, { requestId, ...options }),
    checkout: (requestId: string, r: Charge, live: boolean) =>
      provider.checkout({
        requestId,
        id: r.id,
        version: r.version,
        amount: r.charges.total,
        live,
        confirm: true,
      }),
    settings: readSettings,
    createPassenger: (requestId: string, guest: Booking['guest']) =>
      provider.saveEntry({
        requestId, kind: 'customer', version: 0, archived: false,
        data: {
          status: 'active', name: guest.firstName.trim(), lastName: guest.lastName.trim(),
          phone: guest.phone.trim(), email: guest.email?.trim(), reference: guest.externalId?.trim(),
        },
      }),
    saveSettings: (requestId: string, { branding, ...settings }: Settings) =>
      provider.saveSettings({ settings, requestId, branding: branding === brand ? undefined : branding }),
    saveEntry: (requestId: string, r: Entry) =>
      provider.saveEntry({
        requestId,
        kind: r.kind,
        data: r.data,
        archived: r.archived,
        version: r.version,
        id: r.id || undefined,
      }),
    async dispatcherName() {
      const self = (await provider.team()).members.find((member) => member.self && member.role === 'admin')
      if (!self || (self.profile.name === self.username && !self.profile.lastName)) return null
      return nameOf(self.profile).trim() || null
    },
    membership: (requestId: string, account: Entry, customer: Entry, remove: boolean) =>
      provider.membership({
        requestId,
        accountId: account.id,
        accountVersion: account.version,
        customerId: customer.id,
        customerVersion: customer.version,
        remove,
      }),
    driverRecord: provider.driverRecord,
    driverRatings: provider.driverRatings,
    driverHistory: provider.driverHistory,
    members: async () => (await provider.team()).members,
    saveMember: (requestId: string, m: Member, edits?: DriverEdits) =>
      provider.saveMember({
        requestId,
        ...edits,
        role: m.role,
        dispatchOnly: m.role === 'admin' ? !!m.dispatchOnly : undefined,
        profile: m.profile,
        username: m.username,
        version: m.version,
        id: m.id || undefined,
        disabled: m.disabled,
      }),
    offline: (requestId: string, d: Driver) =>
      provider.offline({ requestId, id: d.id, presenceVersion: d.presenceVersion, confirm: true }),
    async postal(country: 'CA' | 'US', code: string) {
      const key =
        country +
        '/' +
        code
          .toUpperCase()
          .replaceAll(' ', '')
          .slice(0, country === 'CA' ? 3 : 5)
      const cached = outlines.get(key)
      if (cached && key === country + '/' + code) return cached
      const data = await provider.postal(country, code)
      if (outlines.size >= 64) outlines.delete(outlines.keys().next().value!)
      outlines.set(data.country + '/' + data.code, data)
      return data
    },
    order: (requestId: string, services: Rule[]) =>
      provider.order({ requestId, levels: services.map(({ id, version }) => ({ id, version })) }),
    saveRule: (requestId: string, r: Rule) =>
      provider.saveRule({
        requestId,
        kind: r.kind,
        data: r.data,
        archived: r.archived,
        version: r.version,
        id: r.id || undefined,
      }),
    places: async (query: string) =>
      query.trim().length < 3 ? [] : (await provider.places(query.trim())).places,
    driverAddresses: async (name: string) => {
      const { places, labels } = await provider.places(name)
      return [...places, ...(labels ?? [])]
    },
    streets: provider.streets,
    route: provider.route,
    // Quote just the itinerary and tariff. Passenger limits are the only
    // reason to send an existing customer reference or a guest phone.
    quote: (b: Booking, rideId?: string) =>
      provider.quote(
        {
          pickupLocal: b.pickupLocal,
          pickup: b.pickup,
          destination: b.destination,
          pickupPoint: b.pickupPoint,
          destinationPoint: b.destinationPoint,
          stops: b.stops,
          serviceId: b.serviceId,
          service: b.service,
          passengers: b.passengers,
          payment: b.payment,
          accountId: b.accountId,
          hourly: b.hourly,
          rates: b.rates,
          surcharges: b.surcharges,
          distanceMeters: b.distanceMeters,
          durationMinutes: b.durationMinutes,
          coupon: b.coupon,
          customerId: b.coupon ? b.customerId : undefined,
          guest: b.coupon && !b.customerId && b.guest.phone ? { phone: b.guest.phone } : undefined,
        },
        rideId,
      ),
    billing: provider.billing,
    reconcile: (requestId: string, r: Charge, action: AccountingAction, reference: string, amount?: number) =>
      provider.reconcile({ id: r.id, version: r.version, requestId, action, reference, amount }),
    invoice: (requestId: string, charges: Charge[]) =>
      provider.invoice({ requestId, charges: charges.map(({ id, version }) => ({ id, version })) }),
    payInvoice: (requestId: string, i: Invoice, reference: string) =>
      provider.payInvoice({ requestId, id: i.id, version: i.version, reference }),
    weeklyReports: provider.weeklyReports,
    reports: async () => (await provider.reports()).runs,
    report: provider.report,
    generate: (requestId: string, kind: ReportType, from: string, to: string) =>
      provider.generate({ requestId, kind, from, to }),
    archive: (requestId: string, r: Revision, archived: boolean) =>
      provider.archive(r.id, { requestId, version: r.version, archived, confirm: true }),
    progress: (requestId: string, r: Revision, progress: Parameters<Provider['progress']>[1]['progress']) =>
      provider.progress(r.id, { requestId, version: r.version, progress, confirm: true }),
    billPreview: (r: Revision, adjustments: Adjustment) =>
      provider.billPreview(r.id, { requestId: crypto.randomUUID(), version: r.version, adjustments }),
    close: (requestId: string, r: Revision, adjustments: Adjustment) =>
      provider.close(r.id, { requestId, version: r.version, adjustments, confirm: true }),
    thread: async (id: string) => {
      const t = await provider.thread(id)
      return { ...t, messages: [...t.messages].reverse() }
    },
    message: (requestId: string, id: string, driverId: string, body: string) =>
      provider.message(id, { requestId, driverId, body }),
    rate: (requestId: string, id: string, driverId: string, stars: number, comment: string) =>
      provider.rate(id, { requestId, driverId, stars, comment }),
    uploads: async () => (await provider.uploads()).batches,
    importRides: (requestId: string, bookings: Booking[]) =>
      provider.importRides({ requestId, bookings, confirm: true }),
    inbox: async () => (await provider.inbox()).requests,
    decline: (requestId: string, id: string) => provider.decline({ requestId, id, confirm: true }),
    schedule: provider.schedule,
    request: (requestId: string, channel: 'customer' | 'concierge', form: RequestForm) =>
      provider.request(channel, { ...form, requestId }),
  }
}

export type Operations = ReturnType<typeof createOperationsRepository>
export type References = Awaited<ReturnType<Operations['references']>>

export function serviceDefaults(draft: Draft, service: Rule | undefined): Draft {
  if (!service) return draft
  return {
    ...draft,
    booking: {
      ...draft.booking,
      serviceId: service.id,
      service: service.data.name,
      payment: service.data.defaultPayment ?? 'External',
    },
  }
}
