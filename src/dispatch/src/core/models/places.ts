import type { RouteLocation } from './map.ts'
import type { Booking, PlacePoint } from './rides.ts'

export type TextMatch = { startOffset: number; endOffset: number }
export type PlaceText = { text: string; matches?: readonly TextMatch[] }

// Match the server's 28-day cutoff, including for a draft left open or
// copied across the boundary. A trip edit must never renew a pin's age.
export function currentPlacePoint(point: PlacePoint, now = Date.now()) {
  const age = now - Date.parse(point.fetchedAt)
  return (
    age >= -5 * 60_000 && age < 28 * 86_400_000 &&
    Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90 &&
    Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180
  )
}

// Neither the display label nor the cache metadata belongs in directions.
// Keep the ID as a fallback when a location could not be retrieved.
export function tripPosition(location: RouteLocation, points?: PlacePoint[]): RouteLocation {
  if (!('placeId' in location)) return location
  const point = points?.find((p) => p.placeId === location.placeId && currentPlacePoint(p))
  return point ? { latitude: point.latitude, longitude: point.longitude } : location
}

export function placeFallback(address: string) {
  return address === 'Saved map pin' ? 'Place name unavailable' : address
}

export function partialPlace(address: string) {
  return address === 'Saved map pin' || /(?:…|\.\.\.)\s*$/.test(address)
}

export function placeIds(b: Booking): string[] {
  const ids = [b.pickupPlaceId, ...(b.stops ?? []).map((s) => s.placeId), b.destinationPlaceId]
  return [...new Set(ids.filter((id): id is string => !!id))]
}

// Earlier versions saved the operator's partial query for a landmark,
// alongside a valid place ID. Ordinary autocomplete street addresses already
// contain the city. Do not geocode or replace a free-text booking.
export function withLegacyLandmarks(booking: Booking): Booking {
  if (booking.landmarkIds) return booking
  const ids = new Set<string>()
  function add(address?: string, id?: string) {
    if (address && id && !address.includes(',')) ids.add(id)
  }
  add(booking.pickup, booking.pickupPlaceId)
  for (const stop of booking.stops ?? []) add(stop.address, stop.placeId)
  add(booking.destination, booking.destinationPlaceId)
  return ids.size ? { ...booking, landmarkIds: [...ids].sort() } : booking
}

// Google offsets count Unicode characters, not UTF-16 code units. When no
// ranges are supplied, match inside words and across spaces or punctuation.
export function matchedParts({ text, matches }: PlaceText, input: string) {
  const chars = Array.from(text)
  const highlight = new Set<number>()
  if (matches?.length) {
    for (const range of matches) {
      for (let i = Math.max(range.startOffset, 0); i < Math.min(range.endOffset, chars.length); i++) {
        highlight.add(i)
      }
    }
  } else {
    const fold = (s: string) =>
      s
        .normalize('NFD')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]/gu, '')
    const needle = fold(input)
    const positions: number[] = []
    const line = chars
      .map((c, i) => {
        const token = fold(c)
        for (let n = 0; n < token.length; n++) positions.push(i)
        return token
      })
      .join('')
    if (needle) {
      for (let n = line.indexOf(needle); n >= 0; n = line.indexOf(needle, n + needle.length)) {
        for (let i = positions[n]; i <= positions[n + needle.length - 1]; i++) highlight.add(i)
      }
    }
  }
  const parts: { text: string; bold: boolean }[] = []
  chars.forEach((c, i) => {
    const bold = highlight.has(i)
    const last = parts.at(-1)
    if (last && last.bold === bold) last.text += c
    else parts.push({ text: c, bold })
  })
  return parts
}
