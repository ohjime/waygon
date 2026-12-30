import { driverPin } from '../../core/models/map.ts'
import { when } from '../../core/models/display.ts'
import type { Booking, Driver, Progress } from '../../core/models/rides.ts'
import { useDesk } from '../../core/ui/desk.tsx'
import { MapStatus } from '../../core/ui/GoogleMap.tsx'
import { GoogleCanvas, useGoogleRoute } from '../../core/ui/GoogleTrip.tsx'
import type { TripRouteData } from './useTripRoute.ts'
import { DrivingSummary } from './DrivingSummary.tsx'

export function ReservationMap({ route, booking, driver, progress, requestEstimate }: {
  route: TripRouteData
  booking: Booking
  driver?: Driver
  progress: Progress
  requestEstimate?: () => void
}) {
  const { routing } = useDesk()
  const { stops } = route
  const markers = useGoogleRoute(routing ?? undefined, stops, 'pins', route.cached)
  const missing = stops.flatMap((s, i) =>
    s.point || s.placeId ? [] : [i === 0 ? 'pickup' : i === stops.length - 1 ? 'destination' : 'stop ' + i],
  )
  const vehicle = driver && driverPin(driver, progress)
  return (
    <div className="ow-res-route">
      <div className="ow-res-canvas">
        {routing ? (
          <GoogleCanvas maps={routing} data={markers.result?.drawing} vehicle={vehicle} label="Reservation map" />
        ) : (
          <MapStatus label="Reservation map" />
        )}
      </div>
      {driver && (
        <small className="ow-trip-driver" data-vehicle={vehicle?.vehicle}>
          {driver.name} · {vehicle
            ? (vehicle.lastKnown ? 'Last known location' : 'Location updated') + ' · ' +
              when((driver.location ?? driver.lastLocation)?.sampledAt)
            : 'Location unavailable'}
        </small>
      )}
      {route.approximate && <small>Approximate pin from a matching address. Confirm the entrance before pickup.</small>}
      {markers.result?.failed && (
        <button type="button" className="desk-link" onClick={markers.retry}>Retry missing pins</button>
      )}
      {!!missing.length && (
        <small>Missing {missing.join(' and ')} pin. Select an address or use Pricing &amp; stops → Edit route pins.</small>
      )}
      <DrivingSummary booking={booking} route={route} />
      {routing && requestEstimate && route.mapped && !route.previewEstimate && !route.pending && !route.retryDirections &&
        (!booking.distanceMeters || !booking.durationMinutes) && (
          <button type="button" className="desk-link" onClick={requestEstimate}>
            Estimate distance and duration
          </button>
        )}
    </div>
  )
}
