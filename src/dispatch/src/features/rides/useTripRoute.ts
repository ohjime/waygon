import { useLayoutEffect, useRef } from 'react'
import { RideError } from '../../core/models/rides.ts'
import { routeLocations } from '../../core/models/map.ts'
import type { Booking, DrivingEstimate, PlacePoint, Reservation, Stop } from '../../core/models/rides.ts'
import { useDesk } from '../../core/ui/desk.tsx'
import { useGoogleRoute } from '../../core/ui/GoogleTrip.tsx'
import { sameFareInputs } from './format.ts'

function waypoints(b: Booking): Stop[] {
  return [
    { address: b.pickup, point: b.pickupPoint, placeId: b.pickupPlaceId },
    ...(b.stops ?? []),
    { address: b.destination ?? '', point: b.destinationPoint, placeId: b.destinationPlaceId },
  ]
}

function measurement(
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
  return { source: 'google', distanceMeters, durationMinutes }
}

export function useTripRoute(booking: Booking, cached?: PlacePoint[], saved?: Reservation, quoteRequested = false) {
  const { routing, retryMaps } = useDesk()
  useLayoutEffect(() => {
    if (cached) routing?.reusePoints(cached)
  }, [routing, cached])
  const selected = waypoints(booking)
  const linked = routeLocations(selected)
  // Only a fleet-owned return pickup can hint at the missing destination
  // of an unchanged import. Never write a hint into the booking or pricing.
  const hint = saved?.importedDestinationHint
  const approximate = !!hint && !!booking.destination && !booking.destinationPoint && !booking.destinationPlaceId &&
    saved.booking.destination === booking.destination
  const stops = selected.map((stop, i) =>
    approximate && i === selected.length - 1 ? { ...stop, point: hint } : stop,
  )
  const mapped = !!linked || (approximate && !!routeLocations(stops))
  const calculate = mapped && (!booking.distanceMeters || !booking.durationMinutes) &&
    (!saved || quoteRequested || !sameFareInputs(booking, saved.booking))
  const { result, retry } = useGoogleRoute(calculate && routing ? routing : undefined, stops, 'estimate', cached)
  const previewEstimate = result?.route
    ? measurement(result.route.distanceMeters, result.route.durationMinutes)
    : undefined
  const estimate = approximate ? undefined : previewEstimate
  const pending = calculate && (routing ? !result : !retryMaps)
  const retryDirections = result?.failed || (result?.route && !previewEstimate) ? retry : undefined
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
  return { retryDirections, stops, cached, estimate, previewEstimate, approximate, mapped, pending, linked, forSave }
}
export type TripRouteData = ReturnType<typeof useTripRoute>
