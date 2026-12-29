import type { Booking, DrivingEstimate } from '../../core/models/rides.ts'
import logo from '../../core/ui/google-maps.svg'
import { RouteRetry } from '../../core/ui/GoogleTrip.tsx'
import type { TripRouteData } from './useTripRoute.ts'

export function measurements(b: Booking, estimate?: DrivingEstimate) {
  return {
    distanceMeters: b.distanceMeters || estimate?.distanceMeters,
    durationMinutes: b.durationMinutes || estimate?.durationMinutes,
  }
}

export function DrivingSummary({
  booking,
  route,
  metered,
}: {
  booking: Booking
  route: TripRouteData
  metered?: boolean
}) {
  const { estimate, pending, linked, retryDirections: retry } = route
  const { distanceMeters, durationMinutes } = measurements(booking, estimate)
  const automatic = estimate && (!booking.distanceMeters || !booking.durationMinutes)
  if (
    !distanceMeters &&
    !durationMinutes &&
    !pending &&
    !retry &&
    (!booking.pickup.trim() || !booking.destination?.trim())
  )
    return null
  return (
    <div className="ow-drive-summary" role="status">
      {(!!distanceMeters || !!durationMinutes) && (
        <>
          <strong>
            {[
              distanceMeters && (distanceMeters / 1000).toFixed(2) + ' km',
              durationMinutes && '~' + durationMinutes + ' min',
              automatic && 'Excludes traffic',
            ]
              .filter(Boolean)
              .join(' · ')}
          </strong>
          {automatic && estimate.source === 'google' && <img src={logo} alt="Google Maps" />}
          {automatic && estimate.source === 'local' && <span>Edmonton streets</span>}
        </>
      )}
      {(!booking.distanceMeters || !booking.durationMinutes) && pending && <span>Calculating drive…</span>}
      {retry && <RouteRetry retry={retry} />}
      {!linked && !retry && !distanceMeters && !durationMinutes && (
        <span>Select each address from the suggestions for a driving estimate.</span>
      )}
      {metered && !pending && !estimate && !distanceMeters && !durationMinutes && (
        <span>You can still book. Metered fares will need review.</span>
      )}
    </div>
  )
}
