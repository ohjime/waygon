import type { Booking } from './rides.ts'

export type TextMatch = { startOffset: number; endOffset: number }
export type PlaceText = { text: string; matches?: readonly TextMatch[] }

export function placeFallback(address: string) {
  return address === 'Saved map pin' ? 'Place name unavailable' : address
}

export function partialPlace(address: string) {
  return address === 'Saved map pin' || /(?:…|\.\.\.)\s*$/.test(address)
}

type CityPlace = { name?: string; address: string }
export type CityLookup = (query: string) => Promise<CityPlace[]>
const fold = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const street = (text: string) => text.toLowerCase()
  .replace(/\bnorthwest\b/g, 'nw').replace(/\bnortheast\b/g, 'ne')
  .replace(/\bsouthwest\b/g, 'sw').replace(/\bsoutheast\b/g, 'se')
  .replace(/\bstreet\b/g, 'st').replace(/\bavenue\b/g, 'ave')
  .replace(/\broad\b/g, 'rd').replace(/\bdrive\b/g, 'dr')
  .replace(/\bboulevard\b/g, 'blvd').replace(/\bcrescent\b/g, 'cres')
  .replace(/\btrail\b/g, 'tr').replace(/\bplace\b/g, 'pl')
  .replace(/\./g, '').trim().replace(/\s+/g, ' ')
const number = /^\d+[A-Za-z]?\s+/

function edmontonRoad(text: string) {
  const [road, city, province] = text.split(',').map(s => s.trim())
  if (!city || !province || fold(city) !== 'edmonton' || !/^(AB|Alberta)\b/i.test(province)) return
  return road
}

// Compare the selected result with independently published Edmonton places.
// Keep the local record only when both name and street agree on one site.
// A chain name, a fragment or a location in another city is insufficient.
export function localVenue(
  main: string,
  secondary: string,
  places: CityPlace[],
): string | undefined {
  const road = edmontonRoad(secondary)
  if (!road) return
  const key = street(road)
  if (!key || !fold(main)) return
  const matches = new Set<string>()
  for (const place of places) {
    if (!place.name || fold(place.name) !== fold(main) || !place.address.startsWith(place.name + ', ')) continue
    const civic = place.address.slice(place.name.length + 2).split(',')[0]
    // At the result cap an unseen branch could share a street. Require its number.
    if (key === street(civic) || (places.length < 16 && key === street(civic.replace(number, ''))))
      matches.add(place.address)
  }
  if (matches.size === 1) return [...matches][0]
}

// Query the municipal index by the chosen name, never the typed prefix.
// Details can disambiguate branches. Only an independently sourced label
// goes to Driver, even if a Google business has no public listing.
export async function driverAddress(
  main: string, secondary: string, details: Promise<string | undefined>, lookup: CityLookup,
) {
  const search = (query: string) => query.length >= 3 && query.length <= 300
    ? lookup(query).catch(() => [])
    : Promise.resolve([])
  const [venues, formatted] = await Promise.all([search(main.trim()), details])
  const selected = formatted || secondary
  const venue = localVenue(main, selected, venues)
  if (venue) return venue
  const road = edmontonRoad(selected)
  if (!road || !number.test(road)) return
  const matches = new Set<string>()
  for (const { name, address } of await search(road)) {
    if (name) continue
    const civic = address.includes(',') ? edmontonRoad(address) : address
    if (civic && street(civic) === street(road)) matches.add(civic + ', Edmonton, AB, Canada')
  }
  if (matches.size === 1) return [...matches][0]
}

// A selection is linked immediately for navigation. Leave its driver text
// empty until verified. Apply async results only to still-pending locations,
// even if the dispatcher reordered, swapped or replaced them in the meantime.
export function fillDriverAddress(booking: Booking, id: string, address: string): Booking {
  const next = { ...booking }
  if (next.pickupPlaceId === id && !next.pickup) next.pickup = address
  if (next.destinationPlaceId === id && !next.destination) next.destination = address
  if (next.stops?.some(s => s.placeId === id && !s.address))
    next.stops = next.stops.map(s => s.placeId === id && !s.address ? { ...s, address } : s)
  if (next.pickup === booking.pickup && next.destination === booking.destination && next.stops === booking.stops)
    return booking
  // A patch must explicitly clear the last live label or it hides the
  // completed public address in the original field.
  const remaining = booking.landmarkIds?.filter(key => key !== id)
  next.landmarkIds = remaining?.length ? remaining : undefined
  return next
}

// A fast Book Ride can arrive before React has applied a selected address.
// Join the same lookups and freeze the completed booking for any retry.
export async function bookingAddresses(
  booking: Booking, read?: (id: string) => Promise<string | undefined> | undefined,
) {
  const ids = new Set([
    !booking.pickup && booking.pickupPlaceId,
    ...(booking.stops ?? []).map(s => !s.address && s.placeId),
    !booking.destination && booking.destinationPlaceId,
  ].filter((id): id is string => !!id))
  let next = booking
  for (const id of ids) {
    const address = await read?.(id)
    if (!address) return
    next = fillDriverAddress(next, id, address)
  }
  return next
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
