import type { Booking, Draft, Filter, Progress, RideRow, Search } from '../../core/models/rides.ts'

export const allRides: Search = { status: 'all', date: '', driverId: '', query: '', billing: 'all' }
// When two filters cannot match a ride, the last explicit choice wins.
export function mergeSearch(current: Search, patch: Partial<Search>): Search {
  const next = { ...current, ...patch }
  if (patch.billing === 'void') next.status = 'canceled'
  if (next.billing === 'void' && next.status !== 'canceled') next.billing = 'all'
  if (next.billing !== 'all' && next.billing !== 'void' && next.status === 'canceled') {
    if (patch.billing) next.status = 'all'
    else next.billing = 'all'
  }
  if (next.billing === 'closed' && next.status !== 'completed' && next.status !== 'all') {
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
  in_progress: 'On Trip',
  completed: 'Completed',
}
export const progressLabel = (progress: Progress | 'assigned' | 'unassigned') =>
  progress === 'in_progress' ? 'In Progress' : filters[progress]

type StatusRow = Pick<RideRow, 'progress' | 'driverId'>
export const rowStatusKey = (row: StatusRow) =>
  row.progress === 'scheduled' ? (row.driverId ? 'assigned' : 'unassigned') : row.progress
export const rowStatus = (row: StatusRow) => progressLabel(rowStatusKey(row))

// The API supplies the pickup with its fleet offset. Use the wall-clock
// components verbatim so a phone in another zone sees the dispatch time.
const dayFormat = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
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

export function repeatBooking(draft: Draft, roundTrip: boolean): Draft {
  const b = draft.booking
  const booking = { ...b, externalTripId: undefined, bookingAgent: undefined, emailConsent: undefined }
  if (!roundTrip) return { driverId: draft.driverId, booking }
  const at = new Date(b.pickupLocal + ':00Z')
  at.setUTCMinutes(at.getUTCMinutes() + (b.durationMinutes ?? 0) + 60)
  return {
    driverId: '',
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
      distanceMeters: undefined,
      durationMinutes: undefined,
      coupon: undefined,
      surcharges: undefined,
      rates: undefined,
    },
  }
}
