import { serviceFor } from '../../core/models/customer.ts'
import { useRowKeys } from '../../core/ui/useRowKeys.ts'
import { useEffect, useState } from 'react'
import type { Booking, Point, Stop } from '../../core/models/rides.ts'
import type { Directions } from '../../core/repositories/operations.ts'
import { useDesk } from '../../core/ui/desk.tsx'
import { StreetMap } from '../../core/ui/StreetMap.tsx'
import { PlaceInput } from '../../core/ui/PlaceInput.tsx'
import { Numeric } from '../../core/ui/Forms.tsx'
import { GoogleRoute } from './GoogleRoute.tsx'
import './trip.css'

type Props = { booking: Booking; change: (patch: Partial<Booking>) => void }
function waypoints(b: Booking): Stop[] {
  return [
    { address: b.pickup, point: b.pickupPoint, placeId: b.pickupPlaceId },
    ...(b.stops ?? []),
    { address: b.destination ?? '', point: b.destinationPoint, placeId: b.destinationPlaceId },
  ]
}
function useEstimate(stops: Stop[]) {
  const { operations, describe } = useDesk()
  const key = JSON.stringify(stops.map((s) => s.point))
  const [estimate, got] = useState<{ route?: Directions; error?: string; key: string }>()
  const ready = stops.every((s) => s.point)
  useEffect(() => {
    if (!ready) return
    let active = true
    const timer = setTimeout(() => {
      operations
        .route(JSON.parse(key) as Point[])
        .then((route) => {
          if (active) got({ route, key })
        })
        .catch((e) => {
          if (active) got({ error: describe(e), key })
        })
    }, 200)
    return () => {
      clearTimeout(timer)
      active = false
    }
  }, [ready, key, operations, describe])
  return { key, ready, ...(estimate?.key === key ? estimate : {}) }
}

function TripMetrics({ booking, change }: Props) {
  return (
    <div className="ow-res-pair ow-metrics">
      <Numeric
        label="Distance (km)"
        scale={1000}
        max={9999999}
        value={booking.distanceMeters}
        required={false}
        set={(distanceMeters) => change({ distanceMeters })}
        clear={() => change({ distanceMeters: undefined })}
      />
      <Numeric
        label="Duration (min)"
        max={10080}
        value={booking.durationMinutes}
        required={false}
        set={(durationMinutes) => change({ durationMinutes })}
        clear={() => change({ durationMinutes: undefined })}
      />
    </div>
  )
}

function MapPreview({
  booking,
  change,
  detail,
  metrics,
}: {
  detail: boolean
  metrics: boolean
  booking: Booking
  change?: Props['change']
}) {
  const stops = waypoints(booking)
  const { key, ready, route, error } = useEstimate(stops)
  const [choose, select] = useState(-1)
  const pins = stops.flatMap((stop, i) =>
    !stop.point
      ? []
      : [
          {
            key: String(i),
            title: stop.address,
            point: stop.point,
            color: !i ? '#478337' : i === stops.length - 1 ? '#c44e46' : '#176082',
            text: !i ? 'A' : i === stops.length - 1 ? 'B' : String(i),
          },
        ],
  )
  const pin = stops[choose]?.address ? choose : -1
  function place(point: Point) {
    if (!change) return
    if (pin === 0) change({ pickupPoint: point, pickupPlaceId: undefined })
    else if (pin === stops.length - 1) change({ destinationPoint: point, destinationPlaceId: undefined })
    else if (pin > 0)
      change({
        stops: booking.stops?.map((s, i) => (i === pin - 1 ? { ...s, point, placeId: undefined } : s)),
      })
    select(-1)
  }
  const same = route && route.meters === booking.distanceMeters && route.minutes === booking.durationMinutes
  const [expanded, expand] = useState(false)
  const shown = expanded || detail || !!pins.length || pin >= 0
  return (
    <>
      <div className="ow-route-actions">
        <button
          type="button"
          className="desk-link"
          aria-expanded={shown}
          onClick={() => expand(!expanded)}
          hidden={detail || !!pins.length || pin >= 0}
        >
          Map &amp; distance
        </button>
        {change && stops.some((s) => s.address.trim()) && (
          <select aria-label="Set a pin on map" value={pin} onChange={(e) => select(Number(e.target.value))}>
            <option value={-1}>Set a pin…</option>
            {stops.map(
              (s, i) =>
                s.address.trim() && (
                  <option key={i} value={i}>
                    {i === 0 ? 'Pickup' : i === stops.length - 1 ? 'Destination' : 'Stop ' + i}
                  </option>
                ),
            )}
          </select>
        )}
      </div>
      {shown && (
        <>
          <div className="ow-res-map">
            <StreetMap
              compact
              label="Reservation map"
              route={route?.points}
              pins={pins}
              reset={key}
              caption={
                pin >= 0
                  ? 'Click to place this pin'
                  : !pins.length
                    ? 'No pins selected'
                    : ready && !route && !error
                      ? 'Estimating…'
                      : undefined
              }
              onMapClick={pin >= 0 ? place : undefined}
            />
          </div>
          {error && <p className="ow-assignment-status">{error}</p>}
          {route && (
            <div className="ow-route-actions">
              <small>
                {(route.meters / 1000).toFixed(2)} km · ~{route.minutes} min · No traffic
              </small>
              {change && (
                <button
                  type="button"
                  className="desk-link"
                  disabled={same}
                  onClick={() => change({ distanceMeters: route.meters, durationMinutes: route.minutes })}
                >
                  {same ? 'Applied' : 'Use estimate'}
                </button>
              )}
            </div>
          )}
        </>
      )}
      {change && (metrics || shown || booking.distanceMeters != null || booking.durationMinutes != null) && (
        <TripMetrics booking={booking} change={change} />
      )}
    </>
  )
}

// Keep navigation outside the disabled edit controls of a completed ride.
// There is no change callback or Google Places search in this view.
export function SavedRoute({ booking }: { booking: Booking }) {
  const { routing } = useDesk()
  const [google, show] = useState(true)
  return (
    <>
      {routing && (
        <div className="ow-route-actions">
          <button type="button" className="desk-link" onClick={() => show(!google)}>
            {google ? 'Use local map' : 'Google Maps'}
          </button>
        </div>
      )}
      {google && routing ? (
        <GoogleRoute maps={routing} stops={waypoints(booking)} />
      ) : (
        <MapPreview booking={booking} detail metrics={false} />
      )}
      {(booking.distanceMeters != null || booking.durationMinutes != null) && (
        <p className="desk-muted">
          Booked ·{' '}
          {[
            booking.distanceMeters != null ? (booking.distanceMeters / 1000).toFixed(2) + ' km' : '',
            booking.durationMinutes != null ? booking.durationMinutes + ' min' : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
    </>
  )
}

export function TripRoute({
  booking,
  change,
  detail,
  readOnly,
}: { detail: boolean; readOnly?: boolean } & Props) {
  const { references, routing, retryMaps } = useDesk()
  const [google, show] = useState(true)
  const stops = booking.stops ?? []
  const keys = useRowKeys(stops)
  function update(patch: Partial<Booking>) {
    change({ distanceMeters: undefined, durationMinutes: undefined, ...patch })
  }
  const maps = google && routing && !readOnly ? routing : undefined
  const service = serviceFor(booking, references?.services)
  const rates = booking.rates ?? service?.data.rates
  const groupId = references?.accounts.find((a) => a.id === booking.accountId)?.data.rateGroupId
  const groups =
    references?.rules.filter(
      (r) =>
        r.kind === 'group' &&
        !r.archived &&
        (r.id === service?.data.rateGroupId || r.id === groupId || r.data.serviceId === service?.id),
    ) ?? []
  const zonePins =
    !!service?.data.coverageZone ||
    groups.some((g) => g.data.zoneRates?.length || g.data.pickupZone || g.data.destinationZone)
  const metered =
    !!booking.hourly ||
    groups.some(
      (g) => g.data.rates?.mode === 'custom' || g.data.zoneRates?.some((z) => z.rates.mode === 'custom'),
    ) ||
    (rates?.mode === 'custom' && !!(rates.distance || rates.duration))
  return (
    <>
      {!readOnly && retryMaps && (
        <div className="ow-route-actions">
          <small role="status">Map settings unavailable. Using local search.</small>
          <button type="button" className="desk-link" onClick={retryMaps}>
            Retry map settings
          </button>
        </div>
      )}
      <PlaceInput
        maps={maps}
        compact
        label="Pickup Location *"
        required
        stop={{ address: booking.pickup, point: booking.pickupPoint, placeId: booking.pickupPlaceId }}
        placeholder={maps ? 'Search Google Maps for pickup' : 'Enter a start address'}
        change={(s) => update({ pickup: s.address, pickupPoint: s.point, pickupPlaceId: s.placeId })}
      />
      {stops.map((stop, i) => (
        <div className="ow-waypoint" key={keys[i]}>
          <PlaceInput
            maps={maps}
            compact
            label={'Stop ' + (i + 1)}
            required
            stop={stop}
            change={(s) => update({ stops: stops.map((p, j) => (j === i ? s : p)) })}
          />
          {!readOnly && i > 0 && (
            <button
              type="button"
              aria-label={'Move stop ' + (i + 1) + ' up'}
              onClick={() => {
                const next = [...stops]
                next.splice(i - 1, 0, ...next.splice(i, 1))
                update({ stops: next })
              }}
            >
              ↑
            </button>
          )}
          {!readOnly && (
            <button
              type="button"
              aria-label={'Remove stop ' + (i + 1)}
              onClick={() => update({ stops: stops.filter((_, j) => j !== i) })}
            >
              ×
            </button>
          )}
        </div>
      ))}
      <PlaceInput
        maps={maps}
        compact
        label="Destination"
        stop={{
          address: booking.destination ?? '',
          point: booking.destinationPoint,
          placeId: booking.destinationPlaceId,
        }}
        placeholder={maps ? 'Search Google Maps for destination' : 'Enter an address'}
        required={service?.data.destinationRequired}
        change={(s) =>
          update({ destination: s.address, destinationPoint: s.point, destinationPlaceId: s.placeId })
        }
      />
      {!readOnly && (
        <>
          <div className="ow-route-actions">
            <button
              className="desk-link"
              type="button"
              disabled={stops.length >= 12}
              onClick={() => update({ stops: [...stops, { address: '' }] })}
            >
              + Add stop
            </button>
            {routing && (
              <button className="desk-link" type="button" onClick={() => show(!google)}>
                {google ? 'Use local map' : 'Google Maps'}
              </button>
            )}
            {booking.destination && (
              <button
                className="desk-link"
                type="button"
                onClick={() =>
                  update({
                    pickup: booking.destination!,
                    destination: booking.pickup,
                    pickupPoint: booking.destinationPoint,
                    destinationPoint: booking.pickupPoint,
                    pickupPlaceId: booking.destinationPlaceId,
                    destinationPlaceId: booking.pickupPlaceId,
                    stops: [...stops].reverse(),
                  })
                }
              >
                ⇅ Swap
              </button>
            )}
          </div>
          {zonePins && (!booking.pickupPoint || (booking.destination && !booking.destinationPoint)) && (
            <p className="ow-assignment-status">
              Zone prices use local map pins.{' '}
              {google && routing ? (
                <button className="desk-link" type="button" onClick={() => show(false)}>
                  Set local pins
                </button>
              ) : (
                'Choose a local suggestion or use Set a pin.'
              )}
            </p>
          )}
          {google && routing ? (
            <>
              <GoogleRoute maps={routing} stops={waypoints(booking)} />
              {(metered || detail || booking.distanceMeters != null || booking.durationMinutes != null) && (
                <TripMetrics booking={booking} change={change} />
              )}
            </>
          ) : (
            <MapPreview
              booking={booking}
              detail={detail}
              metrics={metered}
              change={(patch) =>
                Object.keys(patch).some((k) => k.endsWith('Point') || k === 'stops')
                  ? update(patch)
                  : change(patch)
              }
            />
          )}
        </>
      )}
    </>
  )
}
