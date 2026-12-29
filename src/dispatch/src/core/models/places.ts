import type { Booking } from './rides.ts'

export type TextMatch = { startOffset: number; endOffset: number }
export type PlaceText = { text: string; matches?: readonly TextMatch[] }

export function placeFallback(address: string) {
  return address === 'Saved map pin' ? 'Place name unavailable' : address
}

// Compare the selected result with independently published Edmonton places.
// Keep the local record only when both name and street agree on one site.
// A chain name, a fragment or a location in another city is insufficient.
export function localVenue(
  main: string,
  secondary: string,
  places: { name?: string; address: string }[],
): string | undefined {
  const fold = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  const street = (text: string) => fold(text.toLowerCase()
    .replace(/\bnorthwest\b/g, 'nw').replace(/\bnortheast\b/g, 'ne')
    .replace(/\bsouthwest\b/g, 'sw').replace(/\bsoutheast\b/g, 'se')
    .replace(/\bstreet\b/g, 'st').replace(/\bavenue\b/g, 'ave')
    .replace(/\broad\b/g, 'rd').replace(/\bdrive\b/g, 'dr')
    .replace(/\bboulevard\b/g, 'blvd'))
  const [road, city, province] = secondary.split(',').map(s => s.trim())
  if (!city || !province || fold(city) !== 'edmonton' || !/^(AB|Alberta)\b/i.test(province)) return
  const key = street(road)
  if (!key) return
  const matches = new Set<string>()
  for (const place of places) {
    if (!place.name || fold(place.name) !== fold(main) || !place.address.startsWith(place.name + ', ')) continue
    const civic = place.address.slice(place.name.length + 2).split(',')[0]
    if (key === street(civic) || key === street(civic.replace(/^\d+[A-Za-z]?\s+/, ''))) matches.add(place.address)
  }
  if (matches.size === 1) return [...matches][0]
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
