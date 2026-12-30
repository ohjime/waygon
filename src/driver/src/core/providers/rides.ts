import { driverRequest, workPath, presencePath, validID, validPermissions } from './request'
import type { Adjustment, ChangeTrip } from '../models/driver'
import type { createDeviceClient } from '../clients/device'
import type { Send } from '../clients/http'
import type { components, paths } from '../generated/api'
import { currentPlaces, RideFailure, stages, type Job, type Progress, type Work } from '../models/rides'

type Wire = components['schemas']
const actions = {
  claim: '/api/driver/rides/{id}/claim',
  progress: '/api/driver/rides/{id}/progress',
  close: '/api/driver/rides/{id}/close',
  change: '/api/driver/rides/{id}/actions',
  preview: '/api/driver/rides/{id}/bill-preview',
} as const satisfies Record<string, keyof paths>

function validJob(job: Job) {
  return (
    job &&
    validID(job.id) &&
    Number.isSafeInteger(job.version) &&
    job.version > 0 &&
    typeof job.pickupAt === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?[+-]\d\d:\d\d$/.test(job.pickupAt) &&
    Number.isFinite(Date.parse(job.pickupAt)) &&
    typeof job.pickup === 'string' &&
    typeof job.service === 'string' &&
    Number.isSafeInteger(job.passengers) &&
    job.passengers > 0
  )
}

function validCharges(bill: Wire['Charges']) {
  return (
    bill &&
    [
      bill.subtotal,
      bill.discount,
      bill.waiting,
      bill.tax,
      bill.surcharges,
      bill.tip,
      bill.tolls,
      bill.total,
    ].every(Number.isSafeInteger) &&
    bill.total >= 0
  )
}

function validPoint(p: { latitude: number; longitude: number } | undefined | null) {
  return (
    p == null ||
    (Number.isFinite(p.latitude) &&
      Math.abs(p.latitude) <= 90 &&
      Number.isFinite(p.longitude) &&
      Math.abs(p.longitude) <= 180)
  )
}

// Optional map data must not prevent a driver from working a trip. Ignore
// ambiguous IDs and invalid coordinates, keeping the address and link usable.
function googlePoints(points: Wire['MyRide']['googlePlacePoints']) {
  if (!Array.isArray(points) || points.length > 10) return undefined
  const valid = points.filter(
    (p) =>
      p &&
      typeof p.placeId === 'string' &&
      /^[\w-]{1,255}$/.test(p.placeId) &&
      points.filter((other) => other?.placeId === p.placeId).length === 1 &&
      validPoint(p) &&
      typeof p.fetchedAt === 'string' &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(p.fetchedAt),
  )
  return valid.length ? valid : undefined
}

function decodeWork(data: Wire['Work']): Work {
  if (
    !data ||
    !validPermissions(data.permissions) ||
    typeof data.forcedOffline !== 'boolean' ||
    (data.online && data.forcedOffline) ||
    typeof data.driverId !== 'string' ||
    !Number.isSafeInteger(data.presenceVersion) ||
    data.presenceVersion < 0 ||
    (!data.driverId && (data.online || data.presenceVersion !== 0)) ||
    typeof data.online !== 'boolean' ||
    !Array.isArray(data.mine) ||
    !Array.isArray(data.available) ||
    !Array.isArray(data.notices) ||
    !data.available.every(validJob) ||
    !data.notices.every(
      (n) =>
        n &&
        typeof n.id === 'string' &&
        validID(n.rideId) &&
        ['assigned', 'updated', 'removed', 'canceled'].includes(n.kind),
    )
  )
    throw new RideFailure('invalid')

  const now = Date.now()
  const mine = data.mine.flatMap((r) => {
    // The current API removes canceled assignments. If a compatible server
    // sends the terminal row, discard it instead of keeping a stale map.
    if (r?.progress === 'canceled') return []
    if (
      !validJob(r) ||
      !Number.isSafeInteger(r.stopsDone) ||
      r.stopsDone < 0 ||
      r.stopsDone > (r.stops?.length ?? 0) ||
      (r.stops != null &&
        (!Array.isArray(r.stops) ||
          r.stops.some((s) => !s || typeof s.address !== 'string' || !validPoint(s.point)))) ||
      !validPoint(r.importedDestinationHint) ||
      (r.driverMeter !== undefined && typeof r.driverMeter !== 'boolean') ||
      (r.confirmPassengers !== undefined && typeof r.confirmPassengers !== 'boolean') ||
      (r.editableFees !== undefined &&
        (!Array.isArray(r.editableFees) ||
          r.editableFees.some(
            (f) =>
              !f ||
              !Number.isSafeInteger(f.index) ||
              f.index < 0 ||
              typeof f.label !== 'string' ||
              !Number.isSafeInteger(f.amount) ||
              f.amount < 0,
          ))) ||
      typeof r.reviewFare !== 'boolean' ||
      !Number.isSafeInteger(r.messages) ||
      r.messages < 0 ||
      !validPoint(r.pickupPoint) ||
      !validPoint(r.destinationPoint) ||
      (r.charges != null && !validCharges(r.charges)) ||
      (r.commission != null && !Number.isSafeInteger(r.commission)) ||
      ![r.distanceMeters, r.durationMinutes].every((n) => Number.isFinite(n) && n >= 0) ||
      r.billing !== 'open' ||
      !stages.some((stage) => r.progress === stage) ||
      ![r.passenger, r.phone, r.extension, r.destination, r.customerNotes, r.driverNotes, r.payment].every(
        (v) => typeof v === 'string',
      )
    )
      throw new RideFailure('invalid')
    return [
      currentPlaces(
        {
          ...r,
          progress: r.progress,
          googlePlacePoints: googlePoints(r.googlePlacePoints),
          editableFees:
            data.permissions.viewPricing && data.permissions.addSurcharges ? r.editableFees : undefined,
          charges: data.permissions.viewPricing ? r.charges : undefined,
          commission:
            data.permissions.viewPricing && data.permissions.viewCommission ? r.commission : undefined,
        },
        now,
      ),
    ]
  })
  // Keep each projection narrow even if the server adds fields in a later version.
  const available = data.permissions.viewJobs
    ? data.available.map(({ id, version, pickupAt, pickup, passengers, service, destination }) => ({
        id,
        version,
        pickupAt,
        pickup,
        passengers,
        service,
        ...(data.permissions.viewDestination && typeof destination === 'string' ? { destination } : {}),
      }))
    : []
  return { ...data, mine, available }
}

export function createRideProvider(send: Send, device: ReturnType<typeof createDeviceClient>) {
  const request = driverRequest(send)
  let unreadable: { driverId: string; raw: string } | undefined

  async function command(
    action: Exclude<keyof typeof actions, 'preview'>,
    id: string,
    body: Wire['DriverRevision'] | Wire['AdvanceRide'] | Wire['ChangeTrip'] | Wire['BillingRequest'],
  ) {
    if (!validID(id)) throw new RideFailure('invalid')
    const changed: Wire['Changed'] = await request(actions[action].replace('{id}', id), body)
    if (changed?.id !== id || changed.version !== body.version + 1) throw new RideFailure('invalid')
  }
  return {
    requestId: device.requestId,
    watch: device.watch,
    allowLocation: device.allowLocation,
    async work() {
      return decodeWork(await request(workPath))
    },
    async presence(body: Wire['Presence']) {
      const result: Wire['DriverSession'] = await request(presencePath, body)
      if (
        typeof result?.driverId !== 'string' ||
        !result.driverId ||
        result.presenceVersion !== body.presenceVersion + 1
      )
        throw new RideFailure('invalid')
      return result
    },
    claim: (job: Job, expectedDriverId: string, requestId = device.requestId()) =>
      command('claim', job.id, { requestId, version: job.version, expectedDriverId }),
    close: (job: Job, expectedDriverId: string, adjustments?: Adjustment, requestId = device.requestId()) =>
      command('close', job.id, {
        requestId,
        version: job.version,
        expectedDriverId,
        confirm: true,
        adjustments,
      } satisfies Wire['BillingRequest']),
    change: (job: Job, expectedDriverId: string, change: ChangeTrip, requestId: string) =>
      command('change', job.id, {
        ...change,
        requestId,
        version: job.version,
        expectedDriverId,
        confirm: true,
      } satisfies Wire['ChangeTrip']),
    async preview(job: Job, expectedDriverId: string, adjustments: Adjustment) {
      if (!validID(job.id)) throw new RideFailure('invalid')
      const body: Wire['BillingRequest'] = {
        requestId: device.requestId(),
        version: job.version,
        expectedDriverId,
        adjustments,
      }
      const bill: Wire['Charges'] = await request(actions.preview.replace('{id}', job.id), body)
      if (!validCharges(bill)) throw new RideFailure('invalid')
      return bill
    },
    advance: ({ id, version, requestId, progress, occurredAt }: Progress, expectedDriverId: string) =>
      command('progress', id, { requestId, version, progress, occurredAt, expectedDriverId }),
    async loadQueue(driverId: string): Promise<Progress[]> {
      let raw: string
      try {
        raw = (await device.read(driverId)) ?? '[]'
      } catch {
        throw new RideFailure('storage')
      }
      try {
        const queue: Progress[] = JSON.parse(raw)
        if (
          !Array.isArray(queue) ||
          new Set(queue.map((event) => event.requestId)).size !== queue.length ||
          !queue.every(
            (item) =>
              validID(item.id) &&
              Object.keys(item).length === 5 &&
              Number.isSafeInteger(item.version) &&
              item.version >= 1 &&
              typeof item.requestId === 'string' &&
              /^[\w-]{16,80}$/.test(item.requestId) &&
              typeof item.occurredAt === 'string' &&
              new Date(item.occurredAt).toISOString() === item.occurredAt &&
              stages.slice(1).includes(item.progress),
          )
        ) {
          throw new RideFailure('corrupt')
        }
        if (unreadable?.driverId === driverId) unreadable = undefined
        return queue
      } catch {
        unreadable = { driverId, raw }
        throw new RideFailure('corrupt')
      }
    },
    async quarantine(driverId: string) {
      if (!driverId || !unreadable || unreadable.driverId !== driverId) throw new RideFailure('expired')
      try {
        await device.quarantine(driverId, unreadable.raw)
        unreadable = undefined
      } catch {
        throw new RideFailure('storage')
      }
    },
    async storeQueue(driverId: string, queue: Progress[]) {
      try {
        await device.write(driverId, JSON.stringify(queue))
      } catch {
        throw new RideFailure('storage')
      }
    },
  }
}

export type RideProvider = ReturnType<typeof createRideProvider>
