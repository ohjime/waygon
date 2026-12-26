import { nextStage, RideFailure, type Progress, type Ride } from '../models/rides'
import type { RideProvider } from '../providers/rides'

export type Blocked = { id: string; reason: 'clock' | 'conflict' | 'rejected' | 'retry' }

export function createProgressQueue(provider: RideProvider) {
  // Only disk operations take this lock. A stalled network request must never
  // prevent the driver from recording the next timestamp on the phone.
  let last = Promise.resolve()
  function serialize<T>(operation: () => Promise<T>) {
    const result = last.then(operation)
    last = result.then(
      () => {},
      () => {},
    )
    return result
  }
  const loadQueue = (driverId: string) => serialize(() => provider.loadQueue(driverId))

  function update(driverId: string, apply: (queue: Progress[]) => Progress[]) {
    return serialize(async () => {
      const next = apply(await provider.loadQueue(driverId))
      await provider.storeQueue(driverId, next)
      return next
    })
  }

  function stage(driverId: string, ride: Ride, markEnRoute = true) {
    const progress = nextStage(ride.progress, markEnRoute)
    if (!driverId || !progress) throw new RideFailure('invalid')
    const item: Progress = {
      id: ride.id,
      version: ride.version,
      requestId: provider.requestId(),
      progress,
      occurredAt: new Date().toISOString(),
    }
    return update(driverId, (queue) => [...queue, item])
  }

  async function flush(
    driverId: string,
    active: () => boolean,
    report: (queue: Progress[], blocked: Blocked[], confirmed?: Progress) => void,
  ) {
    const snapshot = await loadQueue(driverId)
    const blocked: Blocked[] = []
    let pending = snapshot
    for (const event of snapshot) {
      if (!active()) break
      if (blocked.some((b) => b.id === event.id)) continue
      let confirmed: Progress | undefined
      try {
        await provider.advance(event, driverId)
        confirmed = event
        // An arrival may have been recorded while sending "en route".
        // Remove only the confirmed key from the current, not the initial, queue.
        pending = await update(driverId, (queue) => queue.filter((item) => item.requestId !== event.requestId))
      } catch (error) {
        if (!(error instanceof RideFailure)) throw error
        switch (error.reason) {
          case 'conflict':
          case 'clock':
          case 'rejected':
            blocked.push({ id: event.id, reason: error.reason })
            break
          case 'server':
          case 'invalid':
            blocked.push({ id: event.id, reason: 'retry' })
            break
          default:
            throw error
        }
        pending = await loadQueue(driverId)
      }
      if (active()) report(pending, [...blocked], confirmed)
    }
    return blocked
  }

  return {
    stage,
    flush,
    loadQueue,
    quarantine: (driverId: string) => serialize(() => provider.quarantine(driverId)),
    discard: (driverId: string, id: string) =>
      update(driverId, (queue) => queue.filter((item) => item.id !== id)),
  }
}
