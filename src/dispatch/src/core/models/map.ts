import { when } from './display.ts'
import type { Driver, Point, Progress, Stop } from './rides.ts'

export type Size = { width: number; height: number }
export type View = { center: Point; scale: number }
export type MapPin = {
  point: Point
  key: string
  text: string
  title: string
  color?: string
  stop?: boolean
  vehicle?: 'available' | 'busy' | 'last'
  lastKnown?: boolean
  progress?: Progress
}

export function driverPin(driver: Driver, progress?: Progress): MapPin | undefined {
  const point = driver.location ?? driver.lastLocation
  if (!point) return
  // A heartbeat can keep the shift online after the GPS sample expires.
  const vehicle = !driver.online ? 'last' : driver.busy ? 'busy' : 'available'
  const lastKnown = !driver.online || !driver.location
  const status = driver.online ? (driver.busy ? 'Busy' : 'Available') : ''
  const last = lastKnown ? 'Last known · ' + when(point.sampledAt) : ''
  return {
    point,
    key: driver.id,
    text: '',
    title: [driver.name, driver.vehicle, status, last].filter(Boolean).join(' · '),
    vehicle,
    lastKnown,
    progress,
  }
}

// At street scale reduce the artwork around the exact GPS fix. The
// interactive fleet map keeps its full 44 px touch area at every zoom.
export function carScale(metresPerPixel: number) {
  return Math.max(0.58, Math.min(1, 1 + 0.16 * Math.log2(metresPerPixel / 4)))
}
export function googleCarScale(zoom = 11, latitude = edmonton.latitude) {
  return carScale(156543.03 * Math.cos(latitude * Math.PI / 180) / 2 ** zoom)
}

export function tripPinLabel(text: string) {
  return text === 'A' ? 'Pickup' : text === 'B' ? 'Drop-off' : 'Stop ' + text
}

// Orient the artwork around each fixed tip in screen space. Two pins at
// one entrance point toward each other. A third can come in from the side.
type Direction = 'down' | 'up' | 'left' | 'right'
export function tripDirections(points: XY[], width?: number, car?: XY & { scale: number }) {
  const result: Direction[] = []
  const order = points.map((p, i) => ({ x: p.x, y: p.y, i })).sort((a, b) => a.y - b.y)
  const placed: { x: number; y: number; w: number; h: number }[] = []
  if (car) placed.push({ ...car, w: 10 * car.scale, h: 20 * car.scale })
  for (const { x, y, i } of order) {
    const sides: Direction[] = width && x > width / 2 ? ['right', 'left'] : ['left', 'right']
    const candidates: Direction[] = ['down', 'up', ...sides]
    for (const direction of candidates) {
      const dx = direction === 'left' ? 1 : direction === 'right' ? -1 : 0
      const dy = direction === 'down' ? -1 : direction === 'up' ? 1 : 0
      // Measure the wide tag separately from the narrow pointed body. The
      // last few pixels at the tip may touch a perpendicular pin.
      const boxes = [
        { x: x + dx * 27, y: y + dy * 27, w: dx ? 15 : 12, h: dy ? 15 : 12 },
        { x: x + dx * 73, y: y + dy * 54, w: 29, h: 10 },
      ]
      if (boxes.some((a) => placed.some((b) =>
        Math.abs(a.x - b.x) < a.w + b.w && Math.abs(a.y - b.y) < a.h + b.h
      ))) continue
      placed.push(...boxes)
      result[i] = direction
      break
    }
    result[i] ??= 'down'
  }
  return result
}

export type Ring = { center: Point; meters: number }
export type Area = { paths: Point[][]; tint: string }
export type Drawing = {
  points: Point[]
  add: (p: Point) => void
  finish: () => void
  move: (index: number, p: Point) => void
}

export function areaExtents(areas: Area[]) {
  let top = -Infinity,
    bottom = Infinity,
    left = Infinity,
    right = -Infinity
  for (const area of areas)
    for (const path of area.paths)
      for (const p of path) {
        top = Math.max(top, p.latitude)
        bottom = Math.min(bottom, p.latitude)
        left = Math.min(left, p.longitude)
        right = Math.max(right, p.longitude)
      }
  return Number.isFinite(top)
    ? [
        { latitude: top, longitude: left },
        { latitude: bottom, longitude: right },
      ]
    : []
}

type XY = { x: number; y: number }

export const edmonton = { latitude: 53.5447, longitude: -113.4902 }
export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
// A local equirectangular projection. All distances on this canvas are approximate.
const east = 66200,
  north = 111300
export function project(view: View, size: Size, p: Point): XY {
  return {
    x: size.width / 2 + ((p.longitude - view.center.longitude) * east) / view.scale,
    y: size.height / 2 - ((p.latitude - view.center.latitude) * north) / view.scale,
  }
}
export function offset(view: View, dx: number, dy: number): Point {
  return {
    latitude: clamp(view.center.latitude - (dy * view.scale) / north, -90, 90),
    longitude: clamp(view.center.longitude + (dx * view.scale) / east, -180, 180),
  }
}
export function zoom(view: View, ratio: number, dx = 0, dy = 0, maximum = 120): View {
  const scale = clamp(view.scale * ratio, 0.25, maximum)
  return { center: offset(view, dx * (1 - scale / view.scale), dy * (1 - scale / view.scale)), scale }
}
export function frame(points: Point[], size: Size, ring?: Ring, maximum = 120, trip = false): View {
  if (ring) points = [...points, ring.center]
  if (!points.length) return { center: edmonton, scale: Math.min(40, 9000 / Math.max(size.width, 200)) }
  const latitudes = points.map((p) => p.latitude),
    longitudes = points.map((p) => p.longitude)
  const top = Math.max(...latitudes),
    bottom = Math.min(...latitudes),
    left = Math.min(...longitudes),
    right = Math.max(...longitudes)
  const ext = (ring?.meters ?? 0) * 2
  const scale = clamp(
    Math.max(
      ((top - bottom) * north + ext) / Math.max(40, size.height - (trip ? 150 : 88)),
      ((right - left) * east + ext) / Math.max(60, size.width - 135),
      points.length === 1 ? 3 : 1.1,
    ),
    0.25,
    maximum,
  )
  // Reserve a little more room below the pins for the map credit.
  const latitude = (top + bottom) / 2 - (trip ? 8 * scale / north : 0)
  return { center: { latitude, longitude: (left + right) / 2 }, scale }
}

export function viewport(view: View, size: Size) {
  const length = (n: number) => clamp(Math.ceil(n * view.scale * 1.25), 50, 300000)
  return { center: view.center, width: length(size.width), height: length(size.height) }
}

export function bar(scale: number) {
  const meters =
    [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000].filter((n) => n / scale <= 100).at(-1) ?? 10
  return { width: Math.round(meters / scale), label: meters < 1000 ? meters + ' m' : meters / 1000 + ' km' }
}

export type RouteLocation = Point | { placeId: string }
export const maxStops = 8
export function routableCount(count: number) {
  return count >= 2 && count <= maxStops + 2
}
export function stopLocation(stop: Stop): RouteLocation | null {
  if (stop.placeId) return { placeId: stop.placeId }
  if (stop.point) return { latitude: stop.point.latitude, longitude: stop.point.longitude }
  return null
}
export function routeLocations(stops: Stop[]): RouteLocation[] | null {
  if (!routableCount(stops.length)) return null
  const result: RouteLocation[] = []
  for (const stop of stops) {
    const location = stopLocation(stop)
    if (!location) return null
    result.push(location)
  }
  return result
}
