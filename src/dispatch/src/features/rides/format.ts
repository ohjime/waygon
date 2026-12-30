import { placeIds } from '../../core/models/places.ts'
import type {
  Booking,
  Draft,
  Filter,
  Progress,
  RideRow,
  RideStatus,
  RideWrite,
  Reservation,
  Search,
} from '../../core/models/rides.ts'

export const allRides: Search = { status: 'all', date: '', driverId: '', query: '', billing: 'all' }
export const workingStatuses: RideStatus[] = ['unassigned', 'assigned', 'en_route', 'arrived', 'in_progress']
export const rideStatuses: RideStatus[] = [...workingStatuses, 'completed', 'canceled']
const presets = {
  all: workingStatuses,
  scheduled: workingStatuses.slice(0, 2),
  active: workingStatuses.slice(2),
}

export function selectedStatuses(status: Search['status']): RideStatus[] {
  if (Array.isArray(status)) return status
  if (status === 'all' || status === 'scheduled' || status === 'active') return presets[status]
  if (status === 'pending' || status === 'deleted') return []
  return [status]
}

// Use the sidebar preset when a set of checkboxes describes the same view.
export function statusSelection(selection: RideStatus[]): Search['status'] {
  const checked = rideStatuses.filter((key) => selection.includes(key))
  if (checked.length === 1) return checked[0]
  for (const key of ['all', 'active', 'scheduled'] as const) {
    if (checked.length === presets[key].length && checked.every((item) => presets[key].includes(item)))
      return key
  }
  return checked
}

// When two filters cannot match a ride, the last explicit choice wins.
export function mergeSearch(current: Search, patch: Partial<Search>): Search {
  const next = { ...current, ...patch }
  const selected = selectedStatuses(next.status)
  if (next.billing === 'void' && next.status !== 'deleted' && !selected.includes('canceled')) {
    if (patch.billing) next.status = 'canceled'
    else next.billing = 'all'
  }
  if (next.billing === 'closed' && !selected.includes('completed')) {
    if (patch.billing) next.status = 'completed'
    else next.billing = 'all'
  }
  if (next.billing === 'open' && (next.status === 'canceled' || next.status === 'deleted')) {
    if (patch.billing) next.status = 'all'
    else next.billing = 'all'
  }
  if (next.status === 'unassigned' && next.driverId) {
    if (patch.driverId) next.status = 'all'
    else next.driverId = ''
  }
  return next
}

export const filters: Record<Filter, string> = {
  all: 'All',
  deleted: 'Archived',
  pending: 'Awaiting receipt',
  unassigned: 'Unassigned',
  assigned: 'Assigned',
  active: 'In Progress',
  canceled: 'Canceled',
  scheduled: 'Scheduled',
  en_route: 'En Route',
  arrived: 'Arrived',
  in_progress: 'In Progress',
  completed: 'Completed',
}
export const progressLabel = (progress: Progress | 'assigned' | 'unassigned') => filters[progress]

type StatusRow = Pick<RideRow, 'progress' | 'driverId'>
export const rowStatusKey = (row: StatusRow) =>
  row.progress === 'scheduled' ? (row.driverId ? 'assigned' : 'unassigned') : row.progress
export const rowStatus = (row: StatusRow) => progressLabel(rowStatusKey(row))

// The API supplies the pickup with its fleet offset. Use the wall-clock
// components verbatim so a phone in another zone sees the dispatch time.
const dayFormat = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'long',
  day: 'numeric',
  timeZone: 'UTC',
})
export const rideDay = (at: string) => dayFormat.format(new Date(at.slice(0, 10) + 'T00:00:00Z'))
export const rideTime = (at: string) => {
  const h = Number(at.slice(11, 13))
  return (h % 12 || 12) + ':' + at.slice(14, 16) + (h < 12 ? ' AM' : ' PM')
}
export const pad = (n: number) => String(n).padStart(2, '0')
export const timeZone = (at: string) => 'Edmonton (UTC' + at.slice(-6) + ')'
const historyClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Edmonton',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
})
export const historyTime = (at: string) => historyClock.format(new Date(at))
export const logTime = (value: string) =>
  new Date(value).toLocaleString('en-CA', {
    timeZone: 'America/Edmonton',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  })

// Autofill can deliver several contact edits in one render. Merge each
// nested change against the latest draft, including the previous edit.
export type BookingPatch = Partial<Booking> | ((current: Booking) => Partial<Booking>)
export function patchBooking(current: Booking, patch: BookingPatch): Booking {
  const next = { ...current, ...(typeof patch === 'function' ? patch(current) : patch) }
  if (
    next.payment !== 'Credit' || next.customerId !== current.customerId ||
    next.accountId !== current.accountId || next.guest !== current.guest
  ) delete next.cardAuthorization
  if (next.landmarkIds) {
    const linked = new Set(next.landmarkIds)
    next.landmarkIds = placeIds(next)
      .filter((id) => linked.has(id))
      .sort()
    if (!next.landmarkIds.length) delete next.landmarkIds
  }
  if (
    next.customerId !== current.customerId ||
    next.guest.email !== current.guest.email ||
    next.guest.firstName !== current.guest.firstName ||
    next.guest.lastName !== current.guest.lastName
  )
    delete next.emailConsent
  return next
}

export function newDraft(now: string): Draft {
  const when = new Date(now.slice(0, 16) + ':00Z')
  when.setUTCMinutes(Math.ceil((when.getUTCMinutes() + 15) / 5) * 5)
  return {
    driverId: '',
    booking: {
      guest: { firstName: '', lastName: '', phone: '' },
      pickup: '',
      pickupLocal: when.toISOString().slice(0, 16),
      service: 'Accessible Van',
      passengers: 1,
      payment: 'External',
    },
  }
}

export function repeatBooking(draft: Draft & { routeEstimate?: RideWrite['routeEstimate'] }, roundTrip: boolean): Draft {
  const b = draft.booking
  // A copy starts a new trip. Keep explicit measurements on the original only.
  const booking = { ...b, distanceMeters: undefined, durationMinutes: undefined, externalTripId: undefined, bookingAgent: undefined, emailConsent: undefined, cardAuthorization: undefined }
  const coords = draft.placePoints?.length ? { placePoints: draft.placePoints } : {}
  if (!roundTrip) return { driverId: draft.driverId, booking, ...coords }
  const at = new Date(b.pickupLocal + ':00Z')
  at.setUTCMinutes(at.getUTCMinutes() + (b.durationMinutes || draft.routeEstimate?.durationMinutes || 0) + 60)
  return {
    driverId: '',
    ...coords,
    booking: {
      ...booking,
      pickupLocal: at.toISOString().slice(0, 16),
      pickup: b.destination ?? '',
      pickupPoint: b.destinationPoint,
      pickupPlaceId: b.destinationPlaceId,
      destinationPlaceId: b.pickupPlaceId,
      destination: b.pickup,
      destinationPoint: b.pickupPoint,
      stops: b.stops?.slice().reverse(),
      coupon: undefined,
      surcharges: undefined,
      rates: undefined,
    },
  }
}

// The API omits blank optional values. Boolean flags default to false and
// removing the last stop or surcharge is equivalent to an absent array.
function equivalent(a: unknown, b: unknown): boolean {
  const blank = (v: unknown) => v == null || v === '' || v === false || (Array.isArray(v) && !v.length)
  if (a === b || (blank(a) && blank(b))) return true
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((value, i) => equivalent(value, b[i]))
    )
  }
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const key of keys) {
    if (!equivalent(Reflect.get(a, key), Reflect.get(b, key))) return false
  }
  return true
}

export function sameDraft(draft: Draft, saved: Draft) {
  return draft.driverId === saved.driverId && equivalent(draft.booking, saved.booking)
}

function itinerary(b: Booking) {
  return [
    b.pickup, b.pickupPlaceId, b.pickupPoint, b.stops,
    b.destination, b.destinationPlaceId, b.destinationPoint,
  ]
}

export function sameItinerary(a: Booking, b: Booking) {
  return a === b || equivalent(itinerary(a), itinerary(b))
}

// Match the fare inputs in rides.Booking.fareRequest. Reading a reservation,
// moving a driver and editing notes should never trigger a price calculation.
export function sameFareInputs(a: Booking, b: Booking) {
  const terms = (r: Booking) => [
    r.pickupLocal, r.distanceMeters, r.durationMinutes, r.answers, r.hourly, r.customerId, r.accountId,
    r.serviceId, r.surcharges, r.passengers, r.payment, r.service, r.coupon, r.coupon && r.guest.phone, r.rates,
  ]
  return a === b || (sameItinerary(a, b) && equivalent(terms(a), terms(b)))
}

export function reservationChange(current: Booking, patch: BookingPatch, saved: Booking) {
  const next = patchBooking(current, patch)
  // Restore the saved measurements only when undoing an itinerary edit.
  if (!sameItinerary(current, saved) && sameItinerary(next, saved)) {
    next.distanceMeters = saved.distanceMeters
    next.durationMinutes = saved.durationMinutes
  } else if (!sameItinerary(current, next)) {
    delete next.distanceMeters
    delete next.durationMinutes
  }
  return next
}
