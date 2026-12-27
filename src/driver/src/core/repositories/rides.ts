import { RideFailure, type Fix, type Presence } from '../models/rides'
import type { RideProvider } from '../providers/rides'
import { createProgressQueue } from './progress'

export type { Blocked } from './progress'

export function createRideRepository(provider: RideProvider) {
  const queue = createProgressQueue(provider)

  // The driver ID comes from a signed-in response. Validate stored commands
  // before announcing a shift, even after switching accounts on one phone.
  async function presence(
    previous: Presence | null,
    online: boolean,
    receipts: string[],
    fix?: Fix,
    owner = '',
    explicitStart = false,
  ) {
    const current = previous ?? (await provider.work())
    if (owner && current.driverId !== owner) throw new RideFailure('expired')
    const forced = 'forcedOffline' in current && current.forcedOffline
    if (forced && online && !explicitStart) throw new RideFailure('forced')
    if (!previous && online && current.driverId) await queue.loadQueue(current.driverId)
    const confirmed = await provider
      .presence({
        start: forced && explicitStart && online ? true : undefined,
        expectedDriverId: current.driverId || undefined,
        presenceVersion: current.presenceVersion,
        online,
        receipts,
        location: online ? fix : undefined,
        rememberLocation: online && fix ? true : undefined,
        clearLocation: !online || !fix,
      })
      .catch(async (error) => {
        if (error instanceof RideFailure && error.reason === 'shift' && online) {
          const latest = await provider.work()
          if (current.driverId && latest.driverId !== current.driverId) throw new RideFailure('expired')
          if (latest.forcedOffline) throw new RideFailure('forced')
        }
        throw error
      })
    if (current.driverId && current.driverId !== confirmed.driverId) throw new RideFailure('expired')
    return confirmed
  }

  return {
    ...queue,
    async quarantine() {
      const { driverId } = await provider.work()
      await queue.quarantine(driverId)
    },
    async checkSession(driverId: string) {
      const latest = await provider.work()
      if (latest.driverId !== driverId) throw new RideFailure('expired')
      if (latest.forcedOffline) throw new RideFailure('forced')
    },
    presence,
    async work(driverId: string) {
      const work = await provider.work()
      if (work.driverId !== driverId) throw new RideFailure('expired')
      if (work.forcedOffline) throw new RideFailure('forced')
      if (!work.online) throw new RideFailure('shift')
      return work
    },
    claim: provider.claim,
    close: provider.close,
    change: provider.change,
    preview: provider.preview,
    requestId: provider.requestId,
    watch: provider.watch,
    allowLocation: provider.allowLocation,
  }
}

export type RideRepository = ReturnType<typeof createRideRepository>
