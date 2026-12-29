import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { RideError } from '../../core/models/rides.ts'
import { routeLocations } from '../../core/models/map.ts'
import type { Booking, DrivingEstimate, PlacePoint, Point, Stop } from '../../core/models/rides.ts'
import type { Directions } from '../../core/repositories/operations.ts'
import { useDesk } from '../../core/ui/desk.tsx'
import { useGoogleRoute } from '../../core/ui/GoogleTrip.tsx'

function waypoints(b: Booking): Stop[] {
  return [
    { address: b.pickup, point: b.pickupPoint, placeId: b.pickupPlaceId },
    ...(b.stops ?? []),
    { address: b.destination ?? '', point: b.destinationPoint, placeId: b.destinationPlaceId },
  ]
}

function useLocalRoute(stops: Stop[], enabled: boolean) {
  const { operations, describe } = useDesk()
  const key = JSON.stringify(stops.map((s) => s.point))
  const [attempt, retry] = useState(0)
  const [estimate, got] = useState<{ route?: Directions; error?: string; key: string; attempt: number }>()
  const ready = enabled && stops.every((s) => s.point)
  useEffect(() => {
    if (!ready) return
    let active = true
    const deadline = setTimeout(() => {
      active = false
      got({ error: 'Route unavailable', key, attempt })
    }, 10_000)
    const timer = setTimeout(async () => {
      try {
        const route = await operations.route(JSON.parse(key) as Point[])
        if (active) got({ route, key, attempt })
      } catch (e) {
        if (active) got({ error: describe(e), key, attempt })
      } finally {
        clearTimeout(deadline)
      }
    }, 200)
    return () => {
      clearTimeout(timer)
      clearTimeout(deadline)
      active = false
    }
  }, [ready, key, operations, describe, attempt])
  const current = ready && estimate?.key === key && estimate.attempt === attempt ? estimate : undefined
  return { key, ready, route: current?.route, error: current?.error, retry: () => retry((n) => n + 1) }
}

function measurement(
  source: DrivingEstimate['source'],
  distanceMeters: number,
  durationMinutes: number,
): DrivingEstimate | undefined {
  if (
    !Number.isInteger(distanceMeters) ||
    distanceMeters <= 0 ||
    distanceMeters > 9999999 ||
    !Number.isInteger(durationMinutes) ||
    durationMinutes <= 0 ||
    durationMinutes > 10080
  )
    return
  return { source, distanceMeters, durationMinutes }
}

// One request per linked itinerary serves the map, the quote and the save.
// Text, contact and pricing edits never go to directions. A saved trip may
// also display individual pins while its itinerary is incomplete.
export function useTripRoute(booking: Booking, cached?: PlacePoint[], saved = false) {
  const { routing, localMaps, retryMaps } = useDesk()
  const stops = waypoints(booking)
  const linked = routeLocations(stops)
  const { result, retry } = useGoogleRoute(
    routing && (saved || linked) ? routing : undefined,
    stops,
    saved ? 'map' : 'estimate',
    cached,
  )
  const local = useLocalRoute(stops, localMaps)
  const estimate = result?.route
    ? measurement('google', Math.round(result.route.kilometers * 1000), result.route.minutes)
    : local.route && measurement('local', local.route.meters, local.route.minutes)
  const pending =
    !!linked && (routing ? !result : localMaps ? local.ready && !local.route && !local.error : !retryMaps)
  const retryDirections =
    result?.failed || (result?.route && !estimate)
      ? retry
      : local.error || (local.route && !estimate)
        ? local.retry
        : undefined
  const key = JSON.stringify(linked)
  // A quick submit joins the active request. Never apply a result to a
  // different route, or re-run a save when the drawer has closed.
  const waiting = useRef<{
    key: string
    finish: (value?: DrivingEstimate) => void
    cancel: () => void
  } | null>(null)
  useLayoutEffect(() => {
    const w = waiting.current
    if (!w) return
    if (w.key !== key) w.cancel()
    else if (!pending) w.finish(estimate)
  }, [key, pending, estimate])
  useLayoutEffect(() => () => waiting.current?.cancel(), [])
  function forSave() {
    if (booking.distanceMeters && booking.durationMinutes) return Promise.resolve(undefined)
    if (!pending) return Promise.resolve(estimate)
    return new Promise<DrivingEstimate | undefined>((resolve, reject) => {
      const clear = () => {
        clearTimeout(timeout)
        waiting.current = null
      }
      const finish = (value?: DrivingEstimate) => {
        clear()
        resolve(value)
      }
      const timeout = setTimeout(finish, 11_000)
      waiting.current = {
        key,
        finish,
        cancel: () => {
          clear()
          reject(new RideError(422, 'The trip changed. Check the locations and save again.'))
        },
      }
    })
  }
  return { result, retryDirections, stops, local, estimate, pending, linked, forSave }
}
export type TripRouteData = ReturnType<typeof useTripRoute>
