import type { Booking } from '../../core/models/rides.ts'
import { useDesk } from '../../core/ui/desk.tsx'
import { MapStatus } from '../../core/ui/GoogleMap.tsx'
import { StreetMap } from '../../core/ui/StreetMap.tsx'
import { GoogleCanvas } from '../../core/ui/GoogleTrip.tsx'
import type { TripRouteData } from './useTripRoute.ts'
import { DrivingSummary } from './DrivingSummary.tsx'

export function ReservationMap({ route, booking }: { route: TripRouteData; booking: Booking }) {
  const { routing, localMaps } = useDesk()
  const { result, stops, local } = route
  const pins = stops.flatMap((s, i) =>
    !s.point
      ? []
      : [
          {
            key: String(i),
            stop: true,
            title: s.address,
            point: s.point,
            text: i === 0 ? 'A' : i === stops.length - 1 ? 'B' : String(i),
          },
        ],
  )
  return (
    <div className="ow-res-route">
      <div className="ow-res-canvas">
        {routing ? (
          <GoogleCanvas maps={routing} data={result?.drawing} />
        ) : localMaps ? (
          <StreetMap
            compact
            label="Reservation map"
            pins={pins}
            route={local.route?.points}
            reset={local.key}
            caption={local.error ? 'Route unavailable' : undefined}
          />
        ) : (
          <MapStatus label="Reservation map" />
        )}
      </div>
      <DrivingSummary booking={booking} route={route} />
      {result?.route?.warnings.map((message, i) => (
        <small key={i}>{message}</small>
      ))}
    </div>
  )
}
