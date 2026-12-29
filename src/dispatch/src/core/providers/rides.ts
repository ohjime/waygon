import type { createRideClient } from '../clients/rides.ts'
import type { components } from '../generated/examples.d.ts'
import { RideError, type RideWrite, type Revision, type Search } from '../models/rides.ts'

type Schema = components['schemas']
type Reply<T> = Promise<{ response: Response; data?: T; error?: unknown }>

export async function decode<T>(request: Reply<T>): Promise<T> {
  let reply
  try {
    reply = await request
  } catch {
    throw new RideError(0, 'No response. Check your connection and retry.')
  }
  const { response, data, error } = reply
  if (!response.ok) {
    const { status } = response
    if (status === 403 && (error as Schema['ErrorModel'] | undefined)?.type === 'urn:waygon:admin-required')
      throw new RideError(422, 'Only an administrator can do that. Refresh to check your access.')
    if (status === 401 || status === 403) throw new RideError(status, 'Sign in again to continue.')
    if (status === 409) {
      const detail = (error as Schema['ErrorModel'] | undefined)?.detail
      throw new RideError(status, detail || 'The record has changed. Refresh before trying again.')
    }
    if (status === 422) {
      const detail = (error as Schema['ErrorModel'] | undefined)?.detail
      throw new RideError(
        status,
        typeof detail === 'string' && detail !== 'validation failed'
          ? detail
          : 'Check the fields and try again.',
      )
    }
    if (status === 404)
      throw new RideError(
        status,
        (error as Schema['ErrorModel'] | undefined)?.detail || 'Record unavailable.',
      )
    if (status === 429) throw new RideError(status, 'Please wait a few seconds before trying again.')
    if (status === 413) throw new RideError(status, 'The file is too large. Try a smaller batch.')
    throw new RideError(status, 'Could not confirm the request. Please retry.')
  }
  if (!data || typeof data !== 'object') throw new RideError(0, 'Unexpected response. Please retry.')
  return data
}

function validTime(at: string) {
  return typeof at === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:/.test(at) && Number.isFinite(Date.parse(at))
}

async function changed(response: Reply<Schema['Changed']>, current?: Revision) {
  const result = await decode(response)
  if (
    !/^RES-OW\d+$/.test(result.id) ||
    result.version !== (current?.version ?? 0) + 1 ||
    (current && current.id !== result.id)
  ) {
    throw new RideError(0, 'Could not verify the saved reservation. Retry to confirm.')
  }
  return result
}

export function createRideProvider(client: ReturnType<typeof createRideClient>) {
  const { api } = client
  const one = '/api/dispatch/rides/{id}'
  return {
    watch: (refresh: () => void, connected: (live: boolean) => void) =>
      client.watch('/api/dispatch/events', refresh, connected),
    async board(filters: Search, offset: number) {
      const { status, ...criteria } = filters
      const selection = Array.isArray(status) ? { statuses: status } : { status }
      const board = await decode(
        api.POST('/api/dispatch/rides/search', { body: { ...criteria, ...selection, offset } }),
      )
      if (
        !Array.isArray(board.rows) ||
        !Array.isArray(board.drivers) ||
        !validTime(board.fleetNow) ||
        !board.rows.every((r) => r.id && validTime(r.pickupAt) && r.version > 0)
      ) {
        throw new RideError(0, 'Could not read the rides list.')
      }
      return board
    },
    async reservation(id: string) {
      const ride = await decode(api.GET(one, { params: { path: { id } } }))
      if (
        ride.id !== id ||
        !ride.booking?.guest ||
        !Array.isArray(ride.events) ||
        !Array.isArray(ride.deliveries)
      ) {
        throw new RideError(0, 'Could not read this reservation.')
      }
      return ride
    },
    async guests(query: string) {
      const { guests } = await decode(api.POST('/api/dispatch/guests/search', { body: { query } }))
      if (!Array.isArray(guests)) throw new RideError(0, 'Could not read passenger details.')
      return guests
    },
    save(requestId: string, draft: RideWrite, current?: Revision) {
      const body = { requestId, ...draft }
      return current
        ? changed(
            api.PUT(one, {
              params: { path: { id: current.id } },
              body: { ...body, version: current.version },
            }),
            current,
          )
        : changed(api.POST('/api/dispatch/rides', { body }))
    },
    cancel(requestId: string, { id, version }: Revision, archive = false) {
      return changed(
        api.POST('/api/dispatch/rides/{id}/cancel', {
          params: { path: { id } },
          body: { version, requestId, confirm: true, archive: archive || undefined },
        }),
        { id, version },
      )
    },
  }
}
