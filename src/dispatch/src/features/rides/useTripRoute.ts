import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { RideError } from '../../core/models/rides.ts'
import { routableCount, routeLocations } from '../../core/models/map.ts'
import type { Booking, DrivingEstimate, PlacePoint, Point, Reservation, Stop } from '../../core/models/rides.ts'
import type { Directions } from '../../core/repositories/operations.ts'
import { useDesk } from '../../core/ui/desk.tsx'
import { useGoogleRoute } from '../../core/ui/GoogleTrip.tsx'
import { sameFareInputs, sameItinerary } from './format.ts'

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
  const ready = enabled && routableCount(stops.length) && stops.every((s) => s.point)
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

export function useTripRoute(booking: Booking, cached?: PlacePoint[], saved?: Reservation, quoteRequested = false) {
  const { routing, localMaps, retryMaps } = useDesk()
  useLayoutEffect(() => {
    if (cached) routing?.reusePoints(cached)
  }, [routing, cached])
  const selected = waypoints(booking)
  const linked = routeLocations(selected)
  const original = saved?.localPins && waypoints(saved.booking)
  const stops = selected.map((stop, i) => {
    if (!original || stop.point || stop.placeId || original[i]?.address !== stop.address) return stop
    const pin = saved?.localPins?.find(p => p.index === i)
    return pin ? { ...stop, point: pin.point } : stop
  })
  const approximate = stops.some((stop, i) => stop !== selected[i])
  const mapped = !!linked || (approximate && !!routeLocations(stops))
  const calculate = mapped && (!booking.distanceMeters || !booking.durationMinutes) &&
    (!saved || quoteRequested || !sameFareInputs(booking, saved.booking))
  // Display the plan without ever sending these figures as pricing inputs.
  const planned = saved && sameItinerary(booking, saved.booking) ? saved.plannedDrive : undefined
  const { result, retry } = useGoogleRoute(calculate && routing ? routing : undefined, stops, 'estimate', cached)
  const local = useLocalRoute(stops, calculate && localMaps)
  const previewEstimate = result?.route
    ? measurement('google', Math.round(result.route.kilometers * 1000), result.route.minutes)
    : local.route && measurement('local', local.route.meters, local.route.minutes)
  // Address matches can inform a read-only quote. A save, a trip copy or
  // zone pricing must never silently adopt those approximate pins.
  const estimate = approximate ? undefined : previewEstimate
  const pending =
    calculate && (routing ? !result : localMaps ? local.ready && !local.route && !local.error : !retryMaps)
  const retryDirections =
    result?.failed || (result?.route && !previewEstimate)
      ? retry
      : local.error || (local.route && !previewEstimate)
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
    if (approximate || (booking.distanceMeters && booking.durationMinutes)) return Promise.resolve(undefined)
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
  return { result, retryDirections, stops, cached, local, estimate, previewEstimate, planned, approximate, mapped, pending, linked, forSave }
}
export type TripRouteData = ReturnType<typeof useTripRoute>
