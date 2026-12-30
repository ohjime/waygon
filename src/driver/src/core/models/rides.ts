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
export type GooglePlacePoint = Point & { placeId: string; fetchedAt: string }
export const placeLifetime = 672 * 60 * 60 * 1000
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
  googlePlacePoints?: GooglePlacePoint[]
  importedDestinationHint?: Point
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

// Drop stale and detached positions on refresh, confirmed edits and expiry.
// Each assignment owns its own temporary points, even for identical place IDs.
export function currentPlaces(ride: Ride, now: number): Ride {
  const points = ride.googlePlacePoints
  if (!points) return ride
  const keep = points.filter(({ placeId, fetchedAt }) => {
    const age = now - Date.parse(fetchedAt)
    return (
      ride.progress !== 'completed' &&
      age >= 0 &&
      age < placeLifetime &&
      (placeId === ride.pickupPlaceId ||
        (ride.destination && placeId === ride.destinationPlaceId) ||
        ride.stops?.some((s) => s.placeId === placeId))
    )
  })
  return keep.length === points.length ? ride : { ...ride, googlePlacePoints: keep.length ? keep : undefined }
}

export type RideTarget = { target: string; station?: Stop; previewPoint?: Point; googlePoint?: Point }

// The offline preview accepts independent coordinates only. A temporary
// Google coordinate must never replace the station sent to navigation.
export function nextStop(ride: Ride): RideTarget {
  if (ride.progress === 'completed') return { target: 'Completed' }
  // Arrived still means waiting at pickup. The confirmed start swipe
  // advances both the map and the external directions destination.
  const pickup = ride.progress !== 'in_progress'
  const next = ride.stops?.[ride.stopsDone]
  const station = pickup
    ? { address: ride.pickup, point: ride.pickupPoint, placeId: ride.pickupPlaceId }
    : (next ??
      (ride.destination
        ? { address: ride.destination, point: ride.destinationPoint, placeId: ride.destinationPlaceId }
        : undefined))
  const pin = station?.placeId && ride.googlePlacePoints?.find((p) => p.placeId === station.placeId)
  return {
    target: pickup ? 'Pickup' : next ? 'Stop ' + (ride.stopsDone + 1) : 'Drop-off',
    station,
    googlePoint: pin ? { latitude: pin.latitude, longitude: pin.longitude } : undefined,
    previewPoint:
      station && !station.placeId
        ? (station.point ?? (!pickup && !next ? ride.importedDestinationHint : undefined))
        : undefined,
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
