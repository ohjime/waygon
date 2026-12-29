import { serviceFor } from '../../core/models/customer.ts'
import { linkedPin } from '../../core/models/places.ts'
import { useRowKeys } from '../../core/ui/useRowKeys.ts'
import { useState } from 'react'
import type { Booking, Point, Stop } from '../../core/models/rides.ts'
import type { Routing } from '../../core/repositories/operations.ts'
import type { TripRouteData } from './useTripRoute.ts'
import { useDesk } from '../../core/ui/desk.tsx'
import { StreetMap } from '../../core/ui/StreetMap.tsx'
import { PlaceInput } from '../../core/ui/PlaceInput.tsx'
import { Icon } from './Icons.tsx'
import { MapStatus } from '../../core/ui/GoogleMap.tsx'
import { GoogleCanvas, useGoogleRoute } from '../../core/ui/GoogleTrip.tsx'
import './trip.css'

type Props = { booking: Booking; change: (patch: Partial<Booking>) => void }

function GooglePins({ maps, stops, pick }: { maps: Routing; stops: Stop[]; pick?: (point: Point) => void }) {
  const { result } = useGoogleRoute(maps, stops, 'pins')
  return <GoogleCanvas maps={maps} data={result?.drawing} pick={pick} />
}

export function RoutePins({ booking, change, trip }: Props & { trip: TripRouteData }) {
  const { stops, local } = trip
  const { routing, localMaps } = useDesk()
  const { key, ready, route, error } = local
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
    const update = (patch: Partial<Booking>) =>
      change({ distanceMeters: undefined, durationMinutes: undefined, ...patch })
    if (pin === 0) update({ pickupPoint: point, pickupPlaceId: undefined })
    else if (pin === stops.length - 1) update({ destinationPoint: point, destinationPlaceId: undefined })
    else if (pin > 0)
      update({
        stops: booking.stops?.map((s, i) => (i === pin - 1 ? { ...s, point, placeId: undefined } : s)),
      })
    select(-1)
  }
  return (
    <>
      {stops.some((s) => s.address.trim()) && (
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
      <div className="ow-res-map">
        {routing ? (
          <GooglePins maps={routing} stops={stops} pick={pin >= 0 ? place : undefined} />
        ) : localMaps ? (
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
        ) : (
          <MapStatus label="Trip pins" />
        )}
      </div>
    </>
  )
}

function DriverLabels({ booking, change }: Props) {
  const ids = booking.landmarkIds
  if (!ids?.length) return null
  function field(name: string, id: string | undefined, address: string | undefined, edit: (value: string) => void) {
    if (!id || !ids?.includes(id)) return null
    return (
      <label className="ow-book-field" key={name}>
        {name} label for driver
        <input
          maxLength={300}
          placeholder="Optional name or entrance"
          value={address === linkedPin ? '' : address ?? ''}
          onChange={(e) => edit(e.target.value.trimStart() || linkedPin)}
        />
      </label>
    )
  }
  return (
    <details className="ow-driver-labels">
      <summary>Driver location labels</summary>
      <p>Use a familiar name for offline directions and exports. The map pin stays the same.</p>
      {field('Pickup', booking.pickupPlaceId, booking.pickup, (pickup) => change({ pickup }))}
      {booking.stops?.map((stop, i, stops) =>
        field('Stop ' + (i + 1), stop.placeId, stop.address, (address) =>
          change({ stops: stops.map((s, j) => i === j ? { ...s, address } : s) }),
        ),
      )}
      {field('Destination', booking.destinationPlaceId, booking.destination, (destination) => change({ destination }))}
    </details>
  )
}

export function TripRoute({ booking, change, saved }: Props & { saved?: Booking }) {
  const { references, routing, localMaps } = useDesk()
  const stops = booking.stops ?? []
  const keys = useRowKeys(stops)
  function update(patch: Partial<Booking>, landmark?: string) {
    if (landmark) patch.landmarkIds = [...(booking.landmarkIds ?? []), landmark]
    change({ distanceMeters: undefined, durationMinutes: undefined, ...patch })
  }
  const maps = routing ?? undefined
  function swap() {
    if (!booking.destination) return
    update({
      pickup: booking.destination,
      destination: booking.pickup,
      pickupPoint: booking.destinationPoint,
      destinationPoint: booking.pickupPoint,
      pickupPlaceId: booking.destinationPlaceId,
      destinationPlaceId: booking.pickupPlaceId,
      stops: [...stops].reverse(),
    })
  }
  const service = serviceFor(booking, references?.services)
  return (
    <>
      <div className={saved ? 'ow-res-address' : undefined}>
        <PlaceInput
          maps={maps}
          landmarkIds={booking.landmarkIds}
          compact
          plain={!!saved}
          label="Pickup Location *"
          required
          stop={{ address: booking.pickup, point: booking.pickupPoint, placeId: booking.pickupPlaceId }}
          placeholder={!saved && !localMaps ? 'Search Google Maps for pickup' : 'Enter a start address'}
          change={(s, landmark) =>
            update({ pickup: s.address, pickupPoint: s.point, pickupPlaceId: s.placeId }, landmark)
          }
        />
        {saved && (
          <button
            type="button"
            aria-label="Restore saved pickup"
            title="Restore saved pickup"
            disabled={
              booking.pickup === saved.pickup &&
              booking.pickupPlaceId === saved.pickupPlaceId &&
              booking.pickupPoint === saved.pickupPoint
            }
            onClick={() =>
              update(
                {
                  pickup: saved.pickup,
                  pickupPoint: saved.pickupPoint,
                  pickupPlaceId: saved.pickupPlaceId,
                },
                saved.landmarkIds?.find((id) => id === saved.pickupPlaceId),
              )
            }
          >
            <Icon name="restore" />
          </button>
        )}
      </div>
      {stops.map((stop, i) => (
        <div className="ow-waypoint" key={keys[i]}>
          <PlaceInput
            maps={maps}
            landmarkIds={booking.landmarkIds}
            compact
            plain={!!saved}
            label={'Stop ' + (i + 1)}
            required
            stop={stop}
            change={(s, landmark) => update({ stops: stops.map((p, j) => (j === i ? s : p)) }, landmark)}
          />
          {i > 0 && (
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
          <button
            type="button"
            aria-label={'Remove stop ' + (i + 1)}
            onClick={() => update({ stops: stops.filter((_, j) => j !== i) })}
          >
            ×
          </button>
        </div>
      ))}
      <div className={saved ? 'ow-res-address ow-res-destination' : undefined}>
        <PlaceInput
          maps={maps}
          landmarkIds={booking.landmarkIds}
          compact
          plain={!!saved}
          label="Destination"
          stop={{
            address: booking.destination ?? '',
            point: booking.destinationPoint,
            placeId: booking.destinationPlaceId,
          }}
          placeholder="Enter a destination address"
          required={service?.data.destinationRequired}
          change={(s, landmark) =>
            update(
              { destination: s.address, destinationPoint: s.point, destinationPlaceId: s.placeId },
              landmark,
            )
          }
        />
        {saved && (
          <>
            <button
              type="button"
              aria-label="Restore saved destination"
              title="Restore saved destination"
              disabled={
                booking.destination === saved.destination &&
                booking.destinationPlaceId === saved.destinationPlaceId &&
                booking.destinationPoint === saved.destinationPoint
              }
              onClick={() =>
                update(
                  {
                    destination: saved.destination,
                    destinationPoint: saved.destinationPoint,
                    destinationPlaceId: saved.destinationPlaceId,
                  },
                  saved.landmarkIds?.find((id) => id === saved.destinationPlaceId),
                )
              }
            >
              <Icon name="restore" />
            </button>
            <button
              type="button"
              className="ow-swap"
              aria-label="Swap pickup and destination"
              title="Swap pickup and destination"
              onClick={swap}
              disabled={!booking.destination}
            >
              <Icon name="swap" size={20} />
            </button>
          </>
        )}
      </div>
      <DriverLabels booking={booking} change={change} />
      {!saved && (
        <div className="ow-route-actions">
          <button
            className="desk-link"
            type="button"
            disabled={stops.length >= 12}
            onClick={() => update({ stops: [...stops, { address: '' }] })}
          >
            + Add stop
          </button>
          {booking.destination && (
            <button className="desk-link" type="button" onClick={swap}>
              ⇅ Swap
            </button>
          )}
        </div>
      )}
    </>
  )
}
