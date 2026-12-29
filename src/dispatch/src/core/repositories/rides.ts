import type { Board, RideWrite, Guest, Reservation, Revision, Search } from '../models/rides.ts'
import { withLegacyLandmarks } from '../models/places.ts'
import type { createRideProvider } from '../providers/rides.ts'

export function createRideRepository(provider: ReturnType<typeof createRideProvider>) {
  return {
    watch: provider.watch,
    async list(filters: Search, pages: number): Promise<Board> {
      // Replay the loaded range on invalidation. A moved pickup may have
      // crossed a page boundary. Never show a reservation twice.
      const first = await provider.board(filters, 0)
      const rows = new Map(first.rows.map((ride) => [ride.id, ride]))
      let more = first.more
      for (let page = 1; page < pages && more; page++) {
        const next = await provider.board(filters, page * 40)
        for (const ride of next.rows) rows.set(ride.id, ride)
        more = next.more
      }
      return { ...first, rows: [...rows.values()], more }
    },
    async reservation(id: string): Promise<Reservation> {
      const item = await provider.reservation(id)
      return { ...item, booking: withLegacyLandmarks(item.booking), events: [...item.events].reverse() }
    },
    async guests(query: string): Promise<Guest[]> {
      return query.trim().length < 3 ? [] : provider.guests(query.trim())
    },
    save(requestId: string, draft: RideWrite, current?: Revision): Promise<Revision> {
      return provider.save(
        requestId,
        {
          booking: draft.booking,
          driverId: draft.driverId,
          ...(draft.routeEstimate ? { routeEstimate: draft.routeEstimate } : {}),
          ...(draft.allowPendingFare ? { allowPendingFare: true } : {}),
          ...(draft.placePoints?.length ? { placePoints: draft.placePoints } : {}),
          ...(current ? {} : { intakeId: draft.intakeId }),
        },
        current,
      )
    },
    cancel: provider.cancel,
  }
}

export type RideRepository = ReturnType<typeof createRideRepository>
