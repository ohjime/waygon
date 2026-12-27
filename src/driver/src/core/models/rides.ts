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
