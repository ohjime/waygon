import { when } from './display.ts'
import type { Driver, Point, Progress, Stop } from './rides.ts'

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

export type Area = { paths: Point[][]; tint: string }
export type Drawing = {
  points: Point[]
  add: (p: Point) => void
  finish: () => void
  move: (index: number, p: Point) => void
}

type XY = { x: number; y: number }

export const edmonton = { latitude: 53.5447, longitude: -113.4902 }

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
