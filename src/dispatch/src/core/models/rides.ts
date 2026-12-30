export type Progress = 'scheduled' | 'en_route' | 'arrived' | 'in_progress' | 'completed' | 'canceled'
export type Billing = 'open' | 'closed' | 'void'
export type RideStatus = 'assigned' | 'unassigned' | Exclude<Progress, 'scheduled'>
export type Filter = 'all' | 'unassigned' | 'assigned' | 'active' | 'pending' | 'deleted' | Progress
export type Search = {
  status: Filter | RideStatus[]
  billing: 'all' | Billing
  query: string
  date: string
  driverId: string
}

export type Guest = {
  firstName: string
  lastName: string
  phone: string
  extension?: string
  externalId?: string
  email?: string
}

export type Rates = {
  unit?: 'km' | 'mile'
  interval?: number
  mode: 'flat' | 'custom'
  base: number
  minimum: number
  distance: number
  duration: number
  waiting: number
  grace: number
  extraPassenger: number
  tax: number
  tip: number
}

export type Point = { latitude: number; longitude: number }
export type PlacePoint = Point & { placeId: string; fetchedAt: string }
export type Stop = { address: string; point?: Point; placeId?: string }
export type Surcharge = { label: string; amount: number; taxable: boolean }
export type Charges = {
  subtotal: number
  discount: number
  waiting: number
  tolls: number
  surcharges: number
  tax: number
  tip: number
  total: number
}
export type Fare = {
  pendingEstimate?: boolean
  routePriced?: boolean
  charges: Charges
  service: string
  serviceId: string
  source: string
  account: string
  rates: Rates
  distanceMeters: number
  durationMinutes: number
  passengers: number
  surcharges: Surcharge[]
  discountCents: number
  discountPercent: number
}
export type Booking = {
  bookingAgent?: string
  emailConsent?: boolean
  answers?: { name: string; value: string }[]
  hourly?: boolean
  customerId?: string
  accountId?: string
  serviceId?: string
  landmarkIds?: string[]
  pickupPlaceId?: string
  destinationPlaceId?: string
  pickupPoint?: Point
  destinationPoint?: Point
  stops?: Stop[]
  distanceMeters?: number
  durationMinutes?: number
  surcharges?: Surcharge[]
  guest: Guest
  pickupLocal: string
  pickup: string
  destination?: string
  passengers: number
  externalTripId?: string
  service: string
  payment: 'External' | 'Cash' | 'Invoice' | 'Credit'
  cardAuthorization?: string
  internalNotes?: string
  driverNotes?: string
  customerNotes?: string
  coupon?: string
  rates?: Rates
}
export type DrivingEstimate = { distanceMeters: number; durationMinutes: number; source: 'google' | 'local' }
export type Draft = {
  placePoints?: PlacePoint[]
  intakeId?: string
  booking: Booking
  driverId: string
}
export type RideWrite = Draft & { routeEstimate?: DrivingEstimate; allowPendingFare?: boolean }
export type Revision = { id: string; version: number }
type Ride = Revision & { pickupAt: string; progress: Progress; billing: Billing; driverId: string }
export type RideRow = Ride & {
  pickupLandmarkId?: string
  destinationLandmarkId?: string
  pendingEstimate?: boolean
  driverName: string
  pickup: string
  destination: string
  passenger: string
  passengers: number
  service: string
  payment: string
  pending: boolean
  source: string
  account: string
  total: number
}
export type Driver = {
  presenceVersion: number
  vehicle: string
  busy: boolean
  id: string
  name: string
  online: boolean
  location?: Point & { sampledAt: string }
  lastLocation?: Point & { sampledAt: string }
}
export type Board = {
  rows: RideRow[]
  drivers: Driver[]
  more: boolean
  fleetNow: string
  unconfirmed: number
}
export type Reservation = Ride &
  Draft & {
    plannedDrive?: DrivingEstimate
    localPins?: { index: number; point: Point }[]
    fare?: Fare
    archived: boolean
    reviewFare: boolean
    stopsDone: number
    source: string
    bookedBy: string
    deliveries: {
      id: string
      driver: string
      kind: 'assigned' | 'updated' | 'removed' | 'canceled'
      createdAt: string
      receivedAt?: string
    }[]
    events: {
      version: number
      author?: string
      role?: string
      action: string
      occurredAt: string
      recordedAt: string
      fields: string[]
    }[]
  }

export class RideError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

// A throttle or expired session cannot resolve the outcome of an earlier
// timeout. Retry only the same operation until a definitive response.
export function unconfirmed(error: unknown) {
  return (
    !(error instanceof RideError) ||
    error.status === 0 ||
    error.status >= 500 ||
    [401, 403, 408, 425, 429].includes(error.status)
  )
}
