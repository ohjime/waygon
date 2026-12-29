import type { Booking, PlacePoint } from '../../core/models/rides.ts'
import { useDesk } from '../../core/ui/desk.tsx'
import { MapStatus } from '../../core/ui/GoogleMap.tsx'
import { StreetMap } from '../../core/ui/StreetMap.tsx'
import { GoogleCanvas, RouteRetry, useGoogleRoute } from '../../core/ui/GoogleTrip.tsx'
import { useEstimate, waypoints } from './RouteMap.tsx'

export function useReservationRoute(booking: Booking, cached?: PlacePoint[]) {
  const { routing, localMaps, retryMaps } = useDesk()
  const stops = waypoints(booking)
  const { result, retry } = useGoogleRoute(routing ?? undefined, stops, true, cached)
  const local = useEstimate(stops, localMaps)
  const estimate = result?.route
    ? {
        meters: Math.round(result.route.kilometers * 1000),
        minutes: result.route.minutes,
        source: 'Google Maps',
      }
    : local.route
      ? { meters: local.route.meters, minutes: local.route.minutes, source: 'Edmonton streets' }
      : undefined
  const pending = routing ? !result : localMaps ? local.ready && !local.route && !local.error : !retryMaps
  return { result, retry, stops, local, estimate, pending }
}

export function ReservationMap({ route }: { route: ReturnType<typeof useReservationRoute> }) {
  const { routing, localMaps } = useDesk()
  const { result, retry, stops, local } = route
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
      {result?.failed && <RouteRetry retry={retry} />}
      {result?.route?.warnings.map((message, i) => (
        <small key={i}>{message}</small>
      ))}
    </div>
  )
}
