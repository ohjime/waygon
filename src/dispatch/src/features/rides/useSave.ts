import { currentPlacePoint, placeIds } from '../../core/models/places.ts'
import { useDesk } from '../../core/ui/desk.tsx'
import { useLayoutEffect, useRef, useState } from 'react'
import {
  unconfirmed,
  RideError,
  type Draft,
  type Driver,
  type Revision,
  type RideWrite,
} from '../../core/models/rides.ts'
import type { TripRouteData } from './useTripRoute.ts'
import type { RideRepository } from '../../core/repositories/rides.ts'

export type NextStep = 'copy' | 'return' | 'edit'
export type Guard = 'dirty' | 'stale' | 'uncertain' | null
export type SavedAction = 'booked' | 'updated' | 'canceled' | 'archived'
export type DrawerProps = {
  repository: RideRepository
  drivers: Driver[]
  saved: (ride: Revision, action: SavedAction, next?: NextStep, draft?: Draft) => void
  saving: boolean
  setSaving: (saving: boolean) => void
  setGuard: (guard: Guard) => void
  close: () => void
  handleError: (e: unknown) => string
}

type Operation =
  | { kind: 'save'; id: string; draft: RideWrite; current?: Revision; next?: NextStep }
  | { kind: 'cancel'; id: string; current: Revision; archive: boolean }

export function useSave(
  props: DrawerProps,
  dirty: boolean,
  route: TripRouteData,
  refresh?: () => void,
  stale = false,
) {
  const { repository, saved, setSaving, handleError, setGuard } = props
  const { routing } = useDesk()
  const busy = useRef(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState<Operation | null>(null)
  useLayoutEffect(() => {
    setGuard(retry ? 'uncertain' : stale ? 'stale' : dirty ? 'dirty' : null)
  }, [dirty, stale, retry, setGuard])

  async function submit(operation: Operation) {
    if (busy.current || (retry && retry !== operation)) return
    busy.current = true
    setSaving(true)
    setError('')
    try {
      if (operation.kind === 'cancel') {
        const response = await repository.cancel(operation.id, operation.current, operation.archive)
        saved(response, operation.archive ? 'archived' : 'canceled')
      } else {
        // Bind the location snapshot to this exact request. Retries reuse
        // the body even if late Place Details arrive or the provider changes.
        if (!retry) {
          const ids = placeIds(operation.draft.booking)
          const [estimate, linked] = await Promise.all([route.forSave(), routing?.points(ids)])
          const booking = operation.draft.booking
          const points = new Map(
            operation.draft.placePoints
              ?.filter((p) => ids.includes(p.placeId) && currentPlacePoint(p))
              .map((p) => [p.placeId, p]),
          )
          for (const point of linked ?? []) {
            const saved = points.get(point.placeId)
            if (!saved || Date.parse(point.fetchedAt) > Date.parse(saved.fetchedAt)) points.set(point.placeId, point)
          }
          operation.draft = {
            ...operation.draft,
            // [] distinguishes selected text without a comma from legacy
            // search fragments. Keep any still-linked legacy IDs intact.
            booking: ids.length && !booking.landmarkIds ? { ...booking, landmarkIds: [] } : booking,
            placePoints: Array.from(points.values()),
            routeEstimate: estimate,
            allowPendingFare: !estimate,
          }
        }
        const response = await repository.save(operation.id, operation.draft, operation.current)
        saved(response, operation.current ? 'updated' : 'booked', operation.next, operation.draft)
      }
    } catch (e) {
      const uncertain = unconfirmed(e)
      setRetry(uncertain ? operation : null)
      setError(handleError(e))
      if (e instanceof RideError && e.status === 409) refresh?.()
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  return {
    save(draft: Draft, current?: Revision, next?: NextStep) {
      if (retry?.kind === 'cancel') return
      return submit(retry ?? { kind: 'save', id: crypto.randomUUID(), draft, current, next })
    },
    cancel(current: Revision, archive = false) {
      if (retry?.kind === 'save') return
      return submit(retry ?? { kind: 'cancel', id: crypto.randomUUID(), current, archive })
    },
    error,
    uncertain: retry?.kind,
    clearError: () => {
      if (!retry) setError('')
    },
  }
}
