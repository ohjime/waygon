import type { components } from '../generated/api'
import { edmontonTime } from '../models/pickup'
import { nextStage } from '../models/rides'
import { maxStops } from '../models/driver'

type Wire = components['schemas']

export const mockPolicy: Wire['Permissions'] = {
  viewJobs: true,
  acceptJobs: true,
  viewDestination: false,
  viewPricing: true,
  viewCommission: true,
  editPricing: true,
  addSurcharges: true,
  addTip: true,
  markEnRoute: true,
  updateDetails: true,
  cancel: true,
  reject: true,
  cash: true,
  external: true,
  invoice: true,
  anyVehicle: true,
  requireVehicle: false,
  radiusKm: 0,
  windowHours: 0,
}

// Give the board a current assignment, an open pickup today and a future job.
function sample(id: string, minutes: number, pickup: string): Wire['Job'] {
  const now = Date.now()
  const { hour, minute } = edmontonTime(now)
  const remaining = 1439 - hour * 60 - minute
  const when = now + (minutes >= 1440 ? minutes : Math.min(minutes, remaining)) * 60_000
  const local = edmontonTime(when)
  const offset = Math.round(
    (Date.parse(local.date + 'T00:00:00Z') + (local.hour * 60 + local.minute) * 60_000 - when) / 3600_000,
  )
  const pad = (n: number) => String(n).padStart(2, '0')
  return {
    id,
    version: 1,
    pickupAt:
      local.date + 'T' + pad(local.hour) + ':' + pad(local.minute) + ':00-' + pad(Math.abs(offset)) + ':00',
    service: 'Accessible Van',
    pickup,
    passengers: 1,
  }
}

// Mock previews are deliberately deterministic. Connected modes use the
// booked service terms and rounding rules on the server.
function quote(a: Wire['Adjustments'] = {}): Wire['Charges'] {
  const subtotal = a.fareCents ?? 2000,
    waiting = (a.waitingMinutes ?? 0) * 50,
    surcharges = a.extra?.amount ?? 0,
    tolls = a.tolls ?? 0,
    tip = a.tipCents ?? 0
  const tax = Math.round((subtotal + waiting + (a.extra?.taxable ? surcharges : 0)) * 0.05)
  return {
    subtotal,
    discount: 0,
    waiting,
    surcharges,
    tax,
    tolls,
    tip,
    total: subtotal + waiting + surcharges + tax + tolls + tip,
  }
}

function assigned(job: Wire['Job']): Wire['MyRide'] {
  const regional = job.id.endsWith('3')
  // Orchard Plaza shares the Mock driver's position to exercise arrival.
  const nearby = job.id.endsWith('2')
  return {
    ...job,
    destination: 'Westlake Clinic',
    pickupPoint: regional
      ? { latitude: 53.30975, longitude: -113.58192 }
      : nearby
        ? { latitude: 53.5376, longitude: -113.5042 }
        : { latitude: 53.5436, longitude: -113.4896 },
    destinationPoint: { latitude: 53.5211, longitude: -113.5291 },
    passenger: job.id.endsWith('1') ? 'Casey Ellis' : job.id.endsWith('2') ? 'Riley Park' : 'Sam Rivera',
    phone: '555-0100',
    extension: '',
    customerNotes: 'Please allow extra time for boarding.',
    driverNotes: 'Meet at the east entrance. The ramp is beside the blue doors.',
    progress: 'scheduled',
    billing: 'open',
    payment: nearby ? 'Cash' : 'External',
    messages: 0,
    reviewFare: false,
    stopsDone: 0,
    distanceMeters: regional ? 33800 : 7400,
    durationMinutes: regional ? 34 : 17,
    charges: quote(),
    commission: 1200,
    stops: regional ? [{ address: 'Meadow Centre', point: { latitude: 53.439, longitude: -113.498 } }] : [],
  }
}

export function createMockRides(driverId = 'mock-driver') {
  const state: Wire['Work'] = {
    driverId,
    online: false,
    presenceVersion: 0,
    forcedOffline: false,
    permissions: { ...mockPolicy },
    mine: [assigned(sample('RES-OW1001', 40, 'Northview Centre'))],
    available: [sample('RES-OW1002', 90, 'Orchard Plaza'), sample('RES-OW1003', 1560, 'Hilltop Centre')],
    notices: [
      { id: 'mock-notice', rideId: 'RES-OW1001', kind: 'assigned', createdAt: '2026-12-25T08:00:00Z' },
    ],
  }
  const profile: Wire['DriverProfile'] = {
    id: driverId,
    version: 1,
    username: 'sample',
    company: 'Waygon',
    companyPhone: '',
    reminderMinutes: 15,
    contact: { name: 'Taylor', lastName: 'Reed', email: 'driver@example.test', phone: '780-555-0146' },
    preferences: { navigation: 'system', reminders: true },
    permissions: state.permissions,
    vehicles: [
      { id: 'van1', name: 'Van 01', capacity: 5 },
      { id: 'car1', name: 'Car 01', capacity: 3 },
    ],
  }
  const archive: Wire['PastRide'][] = [
    {
      id: 'RES-OW1000',
      pickupAt: '2026-12-24T17:15:00-07:00',
      progress: 'completed',
      service: 'Accessible Van',
      method: 'External',
      total: 2100,
      commission: 1200,
      rated: false,
      stars: 5,
      comment: 'Arrived on time.',
    },
  ]
  const threads = new Map<string, Wire['Thread']>()
  const saved = new Map<string, { path: string; body: string; result: object }>()
  const conflict = () => new Response(null, { status: 409 })
  const reply = (data: object) => new Response(JSON.stringify(data), { status: 200 })
  const invalid = (detail: string) => new Response(JSON.stringify({ detail }), { status: 422 })
  const denied = () => new Response(null, { status: 403 })
  return (path: string, options: RequestInit): Response => {
    const [, , , , id, action] = path.split('/')
    const thread: Wire['Thread'] = threads.get(id) ?? { messages: [], ratings: [] }
    const assignedRide = state.mine.find((r) => r.id === id)
    const push: Wire['Registration'] = { available: false, delivery: false, registered: false }
    if (options.method === 'GET') {
      if (path === '/api/driver/profile') return reply(profile)
      if (path === '/api/driver/push') return reply(push)
      if (path === '/api/driver/work')
        return reply(state.online ? state : { ...state, mine: [], available: [], notices: [] })
      if (/^\/api\/driver\/history(\?offset=\d+)?$/.test(path)) {
        const index = Number(path.split('=')[1] ?? 0)
        return reply({ rides: archive.slice(index, index + 25), more: index + 25 < archive.length })
      }
      if (action === 'thread' && assignedRide && state.online) return reply(thread)
      return new Response(null, { status: 404 })
    }
    const encoded = String(options.body)
    const body = JSON.parse(encoded)
    if (
      (body.expectedDriverId && body.expectedDriverId !== driverId) ||
      (body.driverId && body.driverId !== driverId)
    )
      return denied()
    const previous = saved.get(body.requestId)
    if (previous)
      return previous.body === encoded && previous.path === path ? reply(previous.result) : conflict()
    const accept = (result: object) => {
      if (body.requestId) saved.set(body.requestId, { path, body: encoded, result })
      return reply(result)
    }
    if (options.method === 'PUT') {
      if (path === '/api/driver/push')
        return body.token ? invalid('Push is unavailable in Mock.') : reply(push)
      if (path !== '/api/driver/profile') return new Response(null, { status: 404 })
      const change: Wire['UpdateProfile'] = body
      if (change.id !== driverId || change.version !== profile.version) return conflict()
      if (state.online && profile.preferences.vehicleId !== change.preferences.vehicleId)
        return invalid('Go offline before changing vehicles.')
      if (!change.firstName.trim()) return invalid('Enter a first name.')
      profile.preferences = change.preferences
      profile.contact = {
        ...profile.contact,
        name: change.firstName,
        phone: change.phone,
        lastName: change.lastName,
      }
      return accept({ id: driverId, version: ++profile.version })
    }
    if (options.method !== 'POST') return new Response(null, { status: 404 })
    if (path === '/api/driver/presence') {
      const entry: Wire['Presence'] = body
      if (
        entry.presenceVersion !== state.presenceVersion ||
        (state.forcedOffline && entry.online && !entry.start)
      )
        return conflict()
      state.online = entry.online
      if (entry.start) state.forcedOffline = false
      state.presenceVersion++
      state.notices = state.notices.filter((n) => !entry.receipts?.includes(n.id))
      return reply({ driverId: state.driverId, presenceVersion: state.presenceVersion })
    }
    if (action === 'rating') {
      const history = archive.find((r) => r.id === id)
      if (
        (assignedRide ?? history)?.progress !== 'completed' ||
        history?.rated ||
        thread.ratings.some((r) => r.byDriver)
      )
        return conflict()
      thread.ratings.push({
        stars: body.stars,
        comment: body.comment ?? '',
        byDriver: true,
        at: new Date().toISOString(),
      })
      threads.set(id, thread)
      if (history) history.rated = true
      return accept({ id, version: 1 })
    }
    if (!state.online)
      return new Response(JSON.stringify({ type: 'urn:waygon:driver-offline' }), { status: 403 })
    if (action === 'messages' && assignedRide) {
      if (!body.body.trim()) return invalid('Enter a message.')
      const message = {
        body: body.body,
        driverId,
        id: thread.messages.length + 1,
        at: new Date().toISOString(),
        fromDriver: true,
      }
      thread.messages.unshift(message)
      threads.set(id, thread)
      assignedRide.messages++
      return accept({ id: String(message.id), version: 1 })
    }
    if (action === 'claim') {
      const available = state.available.find((r) => r.id === id && r.version === body.version)
      if (!available) return conflict()
      state.available = state.available.filter((r) => r.id !== id)
      state.mine.push(assigned({ ...available, version: available.version + 1 }))
    } else {
      const ride = assignedRide
      if (!ride || ride.version !== body.version || ride.progress === 'canceled') return conflict()
      if (
        action === 'progress' &&
        nextStage(ride.progress, state.permissions.markEnRoute) === body.progress
      ) {
        ride.progress = body.progress
        if (body.progress === 'arrived') ride.arrivedAt = body.occurredAt
        if (body.progress === 'in_progress') ride.startedAt = body.occurredAt
        ride.version++
      } else if ((action === 'close' || action === 'bill-preview') && ride.progress === 'completed') {
        if (ride.reviewFare) return invalid('Dispatch must review and close this fare.')
        const charges = quote(body.adjustments)
        if (action === 'bill-preview') return reply(charges)
        if (ride.payment === 'Cash' && !body.confirm) return invalid('Confirm cash received.')
        archive.unshift({
          id,
          service: ride.service,
          method: ride.payment,
          progress: ride.progress,
          pickupAt: ride.pickupAt,
          total: charges.total,
          commission: Math.round(charges.subtotal * 0.6),
          rated: thread.ratings.some((r) => r.byDriver),
          comment: '',
        })
        state.mine = state.mine.filter((r) => r.id !== id)
      } else if (action === 'actions' && body.confirm && ride.progress !== 'completed') {
        const change: Wire['ChangeTrip'] = body
        if (change.action === 'reject' && ride.progress === 'scheduled') {
          state.available.push({
            id,
            version: ride.version + 1,
            pickupAt: ride.pickupAt,
            pickup: ride.pickup,
            service: ride.service,
            passengers: ride.passengers,
          })
          state.mine = state.mine.filter((r) => r.id !== id)
        } else if (change.action === 'cancel' && ride.progress !== 'in_progress') {
          archive.unshift({
            id,
            service: ride.service,
            method: ride.payment,
            progress: 'canceled',
            pickupAt: ride.pickupAt,
            rated: false,
            comment: '',
          })
          state.mine = state.mine.filter((r) => r.id !== id)
        } else if (
          change.action === 'stop' &&
          ride.progress === 'in_progress' &&
          ride.stopsDone < (ride.stops?.length ?? 0)
        ) {
          ride.stopsDone++
        } else if (change.action === 'update') {
          if (!change.destination?.trim() || (change.stops?.length ?? 0) > maxStops || change.stops?.some((s) => !s.address.trim()))
            return invalid('Check the addresses.')
          ride.reviewFare ||=
            ride.destination !== change.destination ||
            JSON.stringify(ride.stops ?? []) !== JSON.stringify(change.stops ?? [])
          if (ride.destination !== change.destination) ride.destinationPoint = undefined
          ride.destination = change.destination
          ride.stops = change.stops ?? []
          ride.driverNotes = change.notes ?? ''
        } else return conflict()
        ride.version++
      } else return conflict()
    }
    return accept({ id, version: body.version + 1 })
  }
}
