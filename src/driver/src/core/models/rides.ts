import type { Charges, Permissions, Point, Stop } from './driver'

export const stages = ['scheduled', 'en_route', 'arrived', 'in_progress', 'completed'] as const
export type Stage = (typeof stages)[number]
export type Job = {
  id: string
  version: number
  pickupAt: string
  service: string
  pickup: string
  passengers: number
  destination?: string
}
export type Ride = Job & {
  driverMeter?: boolean
  confirmPassengers?: boolean
  editableFees?: { index: number; label: string; amount: number }[]
  destination: string
  passenger: string
  phone: string
  extension: string
  customerNotes: string
  driverNotes: string
  progress: Stage
  payment: string
  localPins?: { index: number; point: Point }[]
  pickupPoint?: Point
  destinationPoint?: Point
  pickupPlaceId?: string
  destinationPlaceId?: string
  stops?: Stop[]
  stopsDone: number
  messages: number
  reviewFare: boolean
  charges?: Charges
  commission?: number
  arrivedAt?: string
  startedAt?: string
  distanceMeters: number
  durationMinutes: number
}
export type Notice = { id: string; rideId: string; kind: 'assigned' | 'updated' | 'removed' | 'canceled' }
export type Presence = { driverId: string; presenceVersion: number }
export type Work = Presence & {
  online: boolean
  forcedOffline: boolean
  permissions: Permissions
  mine: Ride[]
  available: Job[]
  notices: Notice[]
}
export type Fix = { latitude: number; longitude: number; sampledAt: string }

// Persist the command only. No names, phone numbers, routes or locations.
export type Progress = {
  id: string
  version: number
  requestId: string
  occurredAt: string
  progress: Exclude<Stage, 'scheduled'>
}

export class RideFailure extends Error {
  constructor(
    readonly reason:
      | 'offline'
      | 'expired'
      | 'conflict'
      | 'clock'
      | 'storage'
      | 'corrupt'
      | 'shift'
      | 'invalid'
      | 'unsupported'
      | 'rejected'
      | 'server'
      | 'forced'
      | 'busy',
    readonly detail = '',
  ) {
    super(reason)
  }
}
// Older Android clients can still receive a linked point without a name.
export function locationLabel(address: string, target: string) {
  return address === 'Saved map pin' ? target + ' name unavailable' : address
}

// A public parcel is a preview, never a substitute for a selected pin
// or a destination_place_id when handing the trip to Google Maps.
export function nextStop(ride: Ride): { target: string; station?: Stop; localPoint?: Point } {
  if (ride.progress === 'completed') return { target: 'Completed' }
  // Arrived still means waiting at pickup. The confirmed start swipe
  // advances both the map and the external directions destination.
  const pickup = ride.progress !== 'in_progress'
  const next = ride.stops?.[ride.stopsDone]
  const index = pickup ? 0 : next ? ride.stopsDone + 1 : (ride.stops?.length ?? 0) + 1
  const station = pickup
    ? { address: ride.pickup, point: ride.pickupPoint, placeId: ride.pickupPlaceId }
    : next ?? (ride.destination
      ? { address: ride.destination, point: ride.destinationPoint, placeId: ride.destinationPlaceId }
      : undefined)
  return {
    target: pickup ? 'Pickup' : next ? 'Stop ' + index : 'Drop-off',
    station,
    localPoint: station && !station.point ? ride.localPins?.find(p => p.index === index)?.point : undefined,
  }
}

export function nextStage(stage: Stage, markEnRoute = true): Progress['progress'] | undefined {
  switch (stage) {
    case 'scheduled':
      return markEnRoute ? 'en_route' : 'arrived'
    case 'en_route':
      return 'arrived'
    case 'arrived':
      return 'in_progress'
    case 'in_progress':
      return 'completed'
  }
}
