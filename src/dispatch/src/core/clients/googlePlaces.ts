/// <reference types="google.maps" />
import { driverAddress, type CityLookup, type PlaceText } from '../models/places.ts'
import type { PlacePoint } from '../models/rides.ts'

type Places = () => Promise<google.maps.PlacesLibrary>
type Selection = {
  label?: string
  formatted?: string
  driver?: Promise<string | undefined>
  point?: PlacePoint
  pending?: Promise<void>
  wantsLabel?: boolean
  readers: number
}

function predictionText(p: google.maps.places.PlacePrediction) {
  const label = p.text.text.trim()
  const main: PlaceText = p.mainText ?? { text: label.split(',')[0] }
  const secondary: PlaceText = p.secondaryText ?? {
    text: label.slice(main.text.length).replace(/^,?\s*/, ''),
  }
  // The Canadian region bias can suppress the country in Canadian results.
  const country = /(?:^|,\s*)Canada$/i.test(label) ? '' : ', Canada'
  return {
    label: label + country,
    main,
    secondary: {
      text: secondary.text ? secondary.text + country : country.slice(2),
      matches: secondary.matches,
    },
  }
}

// Reuse a live place while it is on the board or in the open trip. Never
// persist the provider's business directory or query an unlinked address.
export function googlePlaces(library: Places, center: google.maps.LatLngLiteral) {
  const selected = new Map<string, Selection>()
  const displayed = new Map<string, Selection>()
  function resolve(id: string, landmark: boolean, prediction?: google.maps.places.PlacePrediction, row = false) {
    const entry: Selection = selected.get(id) ?? displayed.get(id) ?? { readers: 0 }
    if (row) displayed.set(id, entry)
    else selected.set(id, entry)
    if (prediction) entry.label ??= predictionText(prediction).label
    if (landmark) entry.wantsLabel = true
    if (entry.pending || (entry.point && (!landmark || entry.label))) return entry
    let finished = false
    const fetch = async (): Promise<void> => {
      const place = prediction ? prediction.toPlace() : new (await library()).Place({ id })
      // An autocomplete business result may only include the street name.
      // Get the numbered address in the same call as its coordinates.
      const withLabel = entry.wantsLabel
      const fields = !withLabel ? ['location'] : prediction
        ? ['location', 'formattedAddress']
        : ['location', 'displayName', 'formattedAddress']
      await place.fetchFields({ fields })
      if (finished) return
      if (withLabel) {
        const name = prediction?.mainText?.text.trim() || place.displayName?.trim() || prediction?.text.text.split(',')[0].trim()
        const address = place.formattedAddress?.trim()
        entry.formatted = address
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
    label: (id: string) => selected.get(id)?.label ?? displayed.get(id)?.label,
    driverAddress: (id: string) => selected.get(id)?.driver,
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
      return entry.point
    },
    async points(ids: string[]) {
      const entries = ids.map((id) => selected.get(id))
      await Promise.all(entries.map((entry) => entry?.pending))
      return entries.flatMap((entry) => (entry?.point ? [entry.point] : []))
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
          if (!p?.placeId || !p.text?.text) return []
          const parts = predictionText(p)
          const civic =
            p.types.includes('street_address') ||
            (p.types.some((type) => type === 'premise' || type === 'subpremise') &&
              /^(?:#|unit\s+|suite\s+)?\d/i.test(parts.label) &&
              !p.types.includes('establishment'))
          const landmark = !civic || parts.label.length > 300
          // The prediction can be shown immediately. A business needs a
          // separate durable driver address. Never use the search fragment.
          return [
            {
              ...parts,
              landmark,
              stop: { placeId: p.placeId, address: landmark ? '' : parts.label },
              choose: (lookup: CityLookup) => {
                const entry = resolve(p.placeId, landmark, p)
                if (!landmark) return
                const details = Promise.resolve(entry.pending).then(() => entry.formatted)
                entry.driver = driverAddress(parts.main.text, parts.secondary.text, details, lookup)
              },
            },
          ]
        })
      }
    },
  }
}
