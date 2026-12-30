/// <reference types="google.maps" />
import { currentPlacePoint, type PlaceText } from '../models/places.ts'
import type { PlacePoint } from '../models/rides.ts'

type Places = () => Promise<google.maps.PlacesLibrary>
type Selection = {
  label?: string
  point?: PlacePoint
  pending?: Promise<void>
  missing?: boolean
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
  function details(id: string, entry: Selection, prediction?: google.maps.places.PlacePrediction) {
    let finished = false
    const fetch = async (choice?: google.maps.places.PlacePrediction): Promise<void> => {
      // Maps JS attaches the query's token to the first fetchFields on
      // this prediction's Place. A new Place by ID would lose the session.
      const place = choice ? choice.toPlace() : new (await library()).Place({ id })
      if (finished) return
      const withLabel = !choice && entry.wantsLabel && !entry.label
      const withLocation = !!choice || !current(entry)
      const fields = withLocation ? ['location'] : []
      if (withLabel) fields.push('displayName', 'formattedAddress')
      if (!fields.length) return
      await place.fetchFields({ fields })
      if (finished) return
      if (withLabel) {
        const name = place.displayName?.trim()
        const address = place.formattedAddress?.trim()
        if (address) entry.label = name && !address.startsWith(name) ? name + ', ' + address : address
        else entry.label ??= name
      }
      const location = withLocation && place.location?.toJSON()
      if (location) {
        const point = {
          placeId: id,
          latitude: location.lat,
          longitude: location.lng,
          fetchedAt: new Date().toISOString(),
        }
        if (currentPlacePoint(point)) entry.point = point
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
    entry.pending = Promise.race([fetch(prediction), timeout])
      .catch(() => {})
      .finally(() => {
        finished = true
        clearTimeout(timer)
        entry.pending = undefined
        // A quick failure must not trigger a second automatic lookup when
        // the reservation map renders its pins a moment later.
        entry.missing = !current(entry)
      })
  }

  function select(prediction: google.maps.places.PlacePrediction) {
    const id = prediction.placeId
    const known = selected.get(id) ?? displayed.get(id)
    // Each selection must terminate its own session. Keep the previous point
    // as a fallback, but isolate this request from late responses for the ID.
    const entry: Selection = { readers: 0, point: known && current(known), label: known?.label }
    selected.set(id, entry)
    details(id, entry, prediction)
  }

  function resolve(id: string, purpose: 'pin' | 'landmark' | 'row') {
    const entry: Selection = selected.get(id) ?? displayed.get(id) ?? { readers: 0 }
    if (purpose === 'row') displayed.set(id, entry)
    else selected.set(id, entry)
    if (purpose !== 'pin') entry.wantsLabel = true
    const needsLookup = purpose === 'pin' ? !current(entry) && !entry.missing : !entry.label
    if (!entry.pending && needsLookup) details(id, entry)
    return entry
  }

  return {
    clearPlaces: () => selected.clear(),
    // Opening, editing or copying a ride does not renew a cached point.
    reusePoints(points: PlacePoint[]) {
      for (const point of points) {
        if (!currentPlacePoint(point)) continue
        const entry: Selection = selected.get(point.placeId) ?? { readers: 0 }
        if (entry.point && Date.parse(entry.point.fetchedAt) >= Date.parse(point.fetchedAt)) continue
        entry.point = point
        entry.missing = false
        selected.set(point.placeId, entry)
      }
    },
    label: (id: string) => selected.get(id)?.label ?? displayed.get(id)?.label,
    // All visible occurrences of an ID share one request, including return
    // trips. Releasing the last cell drops its reference, even after failure.
    showLandmark(id: string, show: (label?: string) => void) {
      const entry = resolve(id, 'row')
      entry.readers++
      let active = true
      void Promise.resolve(entry.pending).then(() => {
        if (active) show(entry.label)
      })
      return () => {
        active = false
        entry.readers--
        if (!entry.readers && displayed.get(id) === entry) displayed.delete(id)
      }
    },
    async landmark(id: string) {
      const entry = resolve(id, 'landmark')
      await entry.pending
      return entry.label
    },
    retryMissing(ids: string[]) {
      for (const id of ids) {
        const entry = selected.get(id)
        if (entry) entry.missing = false
      }
    },
    async point(id: string) {
      const entry = resolve(id, 'pin')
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
      let revision = 0
      function abandon() {
        revision++
        sessionToken = undefined
      }
      async function search(input: string, signal?: AbortSignal) {
        const request = ++revision
        const stale = () => request !== revision || signal?.aborted
        const { AutocompleteSessionToken, AutocompleteSuggestion } = await library()
        if (stale()) return []
        // Autocomplete (New) in Maps JS takes an opaque SDK token. The SDK
        // and both phases use the one browser key configured in google.ts.
        sessionToken ??= new AutocompleteSessionToken()
        const { suggestions } = await AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input,
          sessionToken,
          locationBias: { center, radius: 45000 },
          includedRegionCodes: ['ca'],
          language: 'en',
        })
        if (stale()) return []
        return suggestions.flatMap(({ placePrediction: p }) => {
          if (!p?.placeId || !p.text?.text.trim()) return []
          const parts = predictionText(p)
          // Commit text and ID together. A failed/late coordinate request
          // must never change a selection or restore an earlier search.
          return [{
            ...parts,
            stop: { placeId: p.placeId, address: parts.label },
            choose() {
              if (stale()) return false
              // Retire before any asynchronous work, even on a failed lookup.
              abandon()
              select(p)
              return true
            },
          }]
        })
      }
      return { search, abandon }
    },
  }
}
