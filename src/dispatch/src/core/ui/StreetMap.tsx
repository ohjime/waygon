import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import {
  areaExtents,
  type Area,
  type Drawing,
  bar,
  carScale,
  frame,
  offset,
  project,
  tripDirections,
  tripPinLabel,
  viewport,
  zoom,
  type View,
  type MapPin,
  type Ring,
} from '../models/map.ts'
import type { Point } from '../models/rides.ts'
import type { StreetMap as Streets, Directions } from '../repositories/operations.ts'
import { useDesk } from './desk.tsx'
import { paintStreets } from './paintStreets.ts'
import './street.css'

type Options = {
  areas?: Area[]
  drawing?: Drawing
  pins: MapPin[]
  route?: Directions
  ring?: Ring
  onMapClick?: (p: Point) => void
  onPinClick?: (key: string) => void
  label: string
  reset?: string
  selected?: string
  compact?: boolean
  trip?: boolean
  caption?: string
}
export function StreetMap({
  pins,
  areas,
  drawing,
  route,
  ring,
  onMapClick,
  onPinClick,
  label,
  reset = '',
  selected,
  compact,
  trip = false,
  caption,
}: Options) {
  const { operations, describe } = useDesk()
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{
    id: number
    x: number
    y: number
    view: View
    dragging: boolean
    vertex?: number
  } | null>(null)
  const [size, resize] = useState({ width: 0, height: 0 })
  const [custom, move] = useState<{ key: string; view: View }>()
  const [streets, set] = useState<Streets | null>(null)
  const [error, fail] = useState('')
  const [tick, retry] = useState(0)
  const [pending, loading] = useState(false)
  const active = pins.find((p) => p.key === selected)
  const maxScale = areas || trip ? 25000 : 120
  const base = frame(
    active ? [active.point] : [...pins.map((p) => p.point), ...(route?.points ?? []), ...areaExtents(areas ?? [])],
    size,
    ring,
    maxScale,
    trip,
  )
  const key = reset + ':' + (selected ?? '')
  // Preserve the view while the selected polygon is replaced by editable points.
  const current = custom?.key === key ? custom.view : base
  const previous = useRef(current)
  const view = drawing && custom?.key !== key ? previous.current : current
  useLayoutEffect(() => {
    previous.current = view
  }, [view])
  const pan = (next: View) => move({ key, view: next })
  const pixels = pins.map((pin) => project(view, size, pin.point))
  const driver = pixels[pins.findIndex(p => p.vehicle)]
  const factor = carScale(view.scale)
  const directions = trip
    ? tripDirections(pixels.filter((_, i) => pins[i].stop), size.width, driver && { ...driver, scale: factor })
    : []
  let stopIndex = 0
  const scale = bar(view.scale)
  useLayoutEffect(() => {
    const ro = new ResizeObserver((entries) => {
      const { width, height } = entries[0].contentRect
      resize({ width, height })
    })
    ro.observe(canvas.current!)
    return () => ro.disconnect()
  }, [])
  const box = viewport(view, size)
  const { latitude, longitude } = box.center
  useEffect(() => {
    if (!size.width || !size.height) return
    let current = true
    const timer = setTimeout(() => {
      loading(true)
      operations
        .streets(box)
        .then((result) => {
          if (current) {
            set(result)
            fail('')
          }
        })
        .catch((e) => {
          if (current) fail(describe(e))
        })
        .finally(() => {
          if (current) loading(false)
        })
    }, 150)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [latitude, longitude, box.width, box.height, operations, describe, tick])
  useLayoutEffect(() => {
    if (size.width > 0) paintStreets(canvas.current!, size, view, streets, route, ring, areas, drawing)
  }, [size, view.center.latitude, view.center.longitude, view.scale, streets, route, ring, areas, drawing])
  function pointer(e: PointerEvent<HTMLCanvasElement>, end: boolean) {
    const start = drag.current
    if (!start || start.id !== e.pointerId) return
    const dx = start.x - e.clientX,
      dy = start.y - e.clientY
    if (Math.hypot(dx, dy) > 4) start.dragging = true
    if (drawing && start.vertex !== undefined && start.vertex >= 0) {
      if (start.dragging) {
        const bounds = e.currentTarget.getBoundingClientRect()
        drawing.move(
          start.vertex,
          offset(
            start.view,
            e.clientX - bounds.left - size.width / 2,
            e.clientY - bounds.top - size.height / 2,
          ),
        )
      } else if (end && start.vertex === 0 && drawing.points.length >= 3) drawing.finish()
    } else if (start.dragging) pan({ ...start.view, center: offset(start.view, dx, dy) })
    else if (end && (drawing || onMapClick)) {
      const bounds = e.currentTarget.getBoundingClientRect()
      const pick = drawing?.add ?? onMapClick!
      pick(
        offset(
          start.view,
          e.clientX - bounds.left - size.width / 2,
          e.clientY - bounds.top - size.height / 2,
        ),
      )
    }
    if (end) drag.current = null
  }
  return (
    <div
      className="street-map"
      data-compact={!!compact}
      role="region"
      aria-label={label}
      aria-busy={pending || (!streets && !error)}
    >
      <canvas
        ref={canvas}
        tabIndex={0}
        data-drawing={!!drawing}
        aria-label={
          drawing
            ? 'Zone map. Use arrow keys to pan, Enter to add a vertex at the centre and plus or minus to zoom.'
            : 'Street map. Use arrow keys to pan, plus and minus to zoom.' +
              (onMapClick ? ' Press Enter to place the pin at the centre.' : '')
        }
        onPointerDown={(e) => {
          if (e.button !== 0 || drag.current) return
          e.currentTarget.setPointerCapture(e.pointerId)
          const bounds = e.currentTarget.getBoundingClientRect()
          const vertex = drawing?.points.findIndex((p) => {
            const { x, y } = project(view, size, p)
            return Math.hypot(x + bounds.left - e.clientX, y + bounds.top - e.clientY) < 10
          })
          drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, view, dragging: false, vertex }
        }}
        onPointerCancel={() => {
          drag.current = null
        }}
        onLostPointerCapture={() => {
          drag.current = null
        }}
        onPointerMove={(e) => pointer(e, false)}
        onPointerUp={(e) => pointer(e, true)}
        onDoubleClick={(e) => {
          if (!onMapClick && !drawing)
            pan(
              zoom(
                view,
                0.5,
                e.nativeEvent.offsetX - size.width / 2,
                e.nativeEvent.offsetY - size.height / 2,
                maxScale,
              ),
            )
        }}
        onKeyDown={(e) => {
          const shifts: Record<string, [number, number]> = {
            ArrowDown: [0, 80],
            ArrowUp: [0, -80],
            ArrowRight: [80, 0],
            ArrowLeft: [-80, 0],
          }
          if (e.key === 'Enter' && drawing) drawing.add(view.center)
          else if (e.key === 'Enter' && onMapClick) onMapClick(view.center)
          else if (e.key === '+' || e.key === '=') pan(zoom(view, 0.5, 0, 0, maxScale))
          else if (e.key === '-') pan(zoom(view, 2, 0, 0, maxScale))
          else if (e.key in shifts) pan({ ...view, center: offset(view, ...shifts[e.key]) })
          else return
          e.preventDefault()
        }}
      />
      {(onMapClick || drawing) && (
        <span className="street-crosshair" aria-hidden="true">
          +
        </span>
      )}
      {pins.map((pin, i) => {
        const { x, y } = pixels[i]
        const facing = pin.stop ? directions[stopIndex++] : undefined
        if (x < 0 || y < 0 || x > size.width || y > size.height) return null
        const props = {
          className: 'street-pin',
          'data-vehicle': pin.vehicle,
          'data-last-known': pin.lastKnown ? '' : undefined,
          'data-stop': pin.stop,
          'data-facing': facing,
          'data-progress': pin.progress,
          'data-tag': pin.stop ? tripPinLabel(pin.text) : undefined,
          title: pin.title,
          'aria-label': pin.title,
          style: { left: x, top: y, background: pin.color, '--car-scale': factor },
        }
        return onPinClick ? (
          <button
            type="button"
            key={pin.key}
            {...props}
            aria-pressed={pin === active}
            onClick={() => onPinClick(pin.key)}
          >
            {pin.text}
          </button>
        ) : (
          <span key={pin.key} role={trip || pin.vehicle ? 'img' : undefined} {...props}>
            {pin.text}
            {pin.stop && <i className="ow-pin-dot" aria-hidden="true" />}
          </span>
        )
      })}
      <div className="street-zoom">
        <button
          type="button"
          aria-label="Zoom in"
          disabled={view.scale <= 0.25}
          onClick={() => pan(zoom(view, 0.5, 0, 0, maxScale))}
        >
          +
        </button>
        <button
          type="button"
          aria-label="Zoom out"
          disabled={view.scale >= maxScale}
          onClick={() => pan(zoom(view, 2, 0, 0, maxScale))}
        >
          −
        </button>
        <button type="button" aria-label="Reset map view" onClick={() => move(undefined)}>
          ⌖
        </button>
      </div>
      {!compact && (
        <span className="street-scale" style={{ width: scale.width }}>
          {scale.label}
        </span>
      )}
      {error ? (
        <button className="street-info" type="button" onClick={() => retry((n) => n + 1)} title={error}>
          Map unavailable · Retry
        </button>
      ) : (
        <span className="street-info">
          {pending || !streets
            ? 'Loading roads…'
            : !streets?.date && streets
              ? 'Street data unavailable'
              : streets && !streets.streets.length
                ? 'Outside city coverage'
                : caption}
        </span>
      )}
      <a
        className="street-credit"
        href="https://data.edmonton.ca/stories/s/City-of-Edmonton-Open-Data-Terms-of-Use/msh8-if28/"
        target="_blank"
        rel="noopener noreferrer"
      >
        Contains information licensed under the Open Government Licence – City of Edmonton.
      </a>
    </div>
  )
}
