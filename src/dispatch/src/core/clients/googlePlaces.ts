/// <reference types="google.maps" />
import { currentPlacePoint, type PlaceText } from '../models/places.ts'
import type { PlacePoint } from '../models/rides.ts'

type Places = () => Promise<google.maps.PlacesLibrary>
type Selection = {
  label?: string
  point?: PlacePoint
  pending?: Promise<void>
  wantsLabel?: boolean
  readers: number
}

function predictionText(p: google.maps.places.PlacePrediction) {
  // Use the same complete prediction for the option and the trip. Google's
  // structured fields are only for highlighting and can omit parts of it.
  const label = p.text.text
  const main: PlaceText = p.mainText ?? { text: label.split(',')[0] }
  if (!main.text || !label.startsWith(main.text)) return { label, main: p.text }
  const tail = label.slice(main.text.length)
  const secondary = p.secondaryText
  if (!secondary?.text || !tail.endsWith(secondary.text)) return { label, main, secondary: { text: tail } }
  return {
    label,
    main,
    suffix: tail.slice(0, -secondary.text.length),
    secondary,
  }
}

// Reuse a live place while it is on the board or in the open trip. Never
// persist the provider's business directory or query an unlinked address.
export function googlePlaces(library: Places, center: google.maps.LatLngLiteral) {
  const selected = new Map<string, Selection>()
  const displayed = new Map<string, Selection>()
  function current(entry: Selection) {
    if (entry.point && !currentPlacePoint(entry.point)) entry.point = undefined
    return entry.point
  }
  function resolve(id: string, landmark: boolean, prediction?: google.maps.places.PlacePrediction, row = false) {
    const entry: Selection = selected.get(id) ?? displayed.get(id) ?? { readers: 0 }
    if (row) displayed.set(id, entry)
    else selected.set(id, entry)
    if (landmark) entry.wantsLabel = true
    if (entry.pending || (current(entry) && (!landmark || entry.label))) return entry
    let finished = false
    const fetch = async (): Promise<void> => {
      const place = prediction ? prediction.toPlace() : new (await library()).Place({ id })
      // New selections already have the dispatcher's exact text. Only a
      // legacy landmark can need a display name and formatted address.
      const withLabel = entry.wantsLabel
      if (withLabel || !place.location) {
        await place.fetchFields({ fields: withLabel ? ['location', 'displayName', 'formattedAddress'] : ['location'] })
      }
      if (finished) return
      if (withLabel) {
        const name = place.displayName?.trim()
        const address = place.formattedAddress?.trim()
        if (address) entry.label = name && !address.startsWith(name) ? name + ', ' + address : address
        else entry.label ??= name
      }
      const location = place.location?.toJSON()
      if (location && Number.isFinite(location.lat) && Number.isFinite(location.lng)) {
        entry.point = {
          placeId: id,
          latitude: location.lat,
          longitude: location.lng,
          fetchedAt: new Date().toISOString(),
        }
      }
      // The table may mount after a coordinates-only map request has left.
      // Join it when possible, then ask for the name only if it is missing.
      if (!withLabel && entry.wantsLabel && !entry.label &&
          (selected.get(id) === entry || displayed.get(id) === entry)) await fetch()
    }
    // A provider outage cannot hold a dispatcher's save open indefinitely.
    let timer: ReturnType<typeof setTimeout>
    const timeout = new Promise<void>((done) => {
      timer = setTimeout(done, 6000)
    })
    entry.pending = Promise.race([fetch(), timeout])
      .catch(() => {})
      .finally(() => {
        finished = true
        clearTimeout(timer)
        entry.pending = undefined
      })
    return entry
  }

  return {
    clearPlaces: () => selected.clear(),
    // A dispatcher can select the same place again while editing or
    // copying a ride. Reuse its original timestamp, even on a return trip.
    reusePoints(points: PlacePoint[]) {
      for (const point of points) {
        if (!currentPlacePoint(point)) continue
        const entry: Selection = selected.get(point.placeId) ?? { readers: 0 }
        if (entry.point && Date.parse(entry.point.fetchedAt) >= Date.parse(point.fetchedAt)) continue
        entry.point = point
        selected.set(point.placeId, entry)
      }
    },
    label: (id: string) => selected.get(id)?.label ?? displayed.get(id)?.label,
    // All visible occurrences of an ID share one request, including return
    // trips. Releasing the last cell drops its reference, even after failure.
    showLandmark(id: string, show: (label?: string) => void) {
      const entry = resolve(id, true, undefined, true)
      entry.readers++
      let active = true
      void Promise.resolve(entry.pending).then(() => {
        if (active) show(entry.label)
      })
      return () => {
        active = false
        entry.readers--
        if (!entry.readers) displayed.delete(id)
      }
    },
    async landmark(id: string) {
      const entry = resolve(id, true)
      await entry.pending
      return entry.label
    },
    async point(id: string) {
      const entry = resolve(id, false)
      await entry.pending
      return current(entry)
    },
    async points(ids: string[]) {
      const entries = ids.map((id) => selected.get(id))
      await Promise.all(entries.map((entry) => entry?.pending))
      return entries.flatMap((entry) => (entry && current(entry)) || [])
    },
    // Each field gets its own token until a choice or a dismissed search.
    autocomplete() {
      let sessionToken: google.maps.places.AutocompleteSessionToken | undefined
      return async (input: string) => {
        const { AutocompleteSessionToken, AutocompleteSuggestion } = await library()
        sessionToken ??= new AutocompleteSessionToken()
        const { suggestions } = await AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input,
          sessionToken,
          locationBias: { center, radius: 45000 },
          includedRegionCodes: ['ca'],
          language: 'en',
        })
        return suggestions.flatMap(({ placePrediction: p }) => {
          if (!p?.placeId || !p.text?.text.trim()) return []
          const parts = predictionText(p)
          // Commit text and ID together. A failed/late coordinate request
          // must never change a selection or restore an earlier search.
          return [{
            ...parts,
            stop: { placeId: p.placeId, address: parts.label },
            choose: () => { resolve(p.placeId, false, p) },
          }]
        })
      }
    },
  }
}
