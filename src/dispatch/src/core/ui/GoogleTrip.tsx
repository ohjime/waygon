import { useCallback, useEffect, useRef, useState } from 'react'
import { routableCount, stopLocation, type MapPin, type RouteLocation } from '../models/map.ts'
import type { Point, Stop, PlacePoint } from '../models/rides.ts'
import type { Routing } from '../repositories/operations.ts'
import { GoogleMap } from './GoogleMap.tsx'

type Preview = Awaited<ReturnType<Routing['route']>>
type Drawing = Pick<Awaited<ReturnType<Routing['pins']>>, 'draw'>
type Result = { key: string; maps: Routing; drawing?: Drawing; route?: Preview; failed?: boolean }
type Chart = ReturnType<Awaited<ReturnType<Routing['tripMap']>>>

// Only linked identifiers and selected points go to directions. Passenger
// edits and board refreshes do not request the same route again.
export function useGoogleRoute(
  maps: Routing | undefined,
  stops: Stop[],
  mode: 'map' | 'estimate' | 'pins' = 'map',
  cached?: PlacePoint[],
) {
  const positions = JSON.stringify(stops.map(stopLocation))
  const pins = JSON.stringify(
    stops.map((stop) => {
      const point = stop.placeId && cached?.find((p) => p.placeId === stop.placeId)
      return point ? { latitude: point.latitude, longitude: point.longitude } : stopLocation(stop)
    }),
  )
  const [attempt, retry] = useState(0)
  const key = [mode, attempt, positions].join(':')
  const [shown, set] = useState<Result>()
  const result = shown?.key === key && shown.maps === maps ? shown : undefined
  useEffect(() => {
    if (!maps) return
    let active = true
    const locations = JSON.parse(positions) as (RouteLocation | null)[]
    function finish(data: Result) {
      if (!active) return
      active = false
      clearTimeout(deadline)
      set(data)
    }
    const deadline = setTimeout(() => finish({ maps, key, failed: true }), 10_000)
    const timer = setTimeout(async () => {
      const complete = mode !== 'pins' && routableCount(locations.length) && locations.every((p) => p !== null)
      if (complete) {
        try {
          const route = await maps.route(locations, mode, JSON.parse(pins) as RouteLocation[])
          finish({ maps, key, drawing: route.draw ? route : undefined, route })
          return
        } catch {
          // A directions outage should leave the linked stops visible.
          if (!active) return
        }
      }
      if (mode === 'estimate') return finish({ maps, key, failed: true })
      try {
        const drawing = await maps.pins(JSON.parse(pins) as (RouteLocation | null)[])
        finish({ maps, key, drawing, failed: complete || drawing.incomplete })
      } catch {
        finish({ maps, key, failed: true })
      }
    }, 150)
    return () => {
      active = false
      clearTimeout(timer)
      clearTimeout(deadline)
    }
  }, [maps, mode, key, positions, pins])
  return { result, retry: () => retry((n) => n + 1) }
}

export function GoogleCanvas({
  maps,
  data,
  vehicle,
  pick,
  label = 'Google driving route',
}: {
  maps: Routing
  label?: string
  data?: Drawing
  vehicle?: MapPin
  pick?: (point: Point) => void
}) {
  const handler = useRef(pick)
  useEffect(() => {
    handler.current = pick
  }, [pick])
  const previous = useRef<{ chart: Chart; data?: Drawing; editing: boolean } | null>(null)
  const editing = !!pick
  const draw = useCallback(
    (chart: Chart) => {
      const last = previous.current
      const redraw = last?.chart !== chart || last.data !== data
      chart.vehicle(vehicle, redraw)
      if (last?.chart !== chart || last.editing !== editing)
        chart.select(editing ? (point) => handler.current?.(point) : undefined)
      previous.current = { chart, data, editing }
      if (!redraw) return
      if (data) data.draw(chart)
      else chart.clear()
    },
    [data, editing, vehicle],
  )
  return (
    <GoogleMap
      label={label}
      className="ow-google-map"
      load={maps.tripMap}
      draw={draw}
      caption={editing ? 'Click to place this pin' : undefined}
    />
  )
}

export function RouteRetry({ retry }: { retry: () => void }) {
  return (
    <button className="desk-link" type="button" onClick={retry}>
      Route unavailable · Retry
    </button>
  )
}
