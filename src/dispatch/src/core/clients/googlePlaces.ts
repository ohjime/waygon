/// <reference types="google.maps" />
import type { PlaceText } from '../models/places.ts'
import type { PlacePoint } from '../models/rides.ts'

type Places = () => Promise<google.maps.PlacesLibrary>
type Selection = { label?: string; point?: PlacePoint; pending?: Promise<void> }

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

// Bound to the open trip. Only IDs, selected civic addresses and expiring
// points cross the wire. Re-read landmark names from Places when reopening.
export function googlePlaces(library: Places, center: google.maps.LatLngLiteral) {
  const selected = new Map<string, Selection>()
  function resolve(id: string, landmark: boolean, prediction?: google.maps.places.PlacePrediction) {
    const entry: Selection = selected.get(id) ?? {}
    if (prediction) entry.label = predictionText(prediction).label
    if (entry.pending || (entry.point && (!landmark || entry.label))) return entry
    selected.set(id, entry)
    const fetch = async () => {
      const place = prediction ? prediction.toPlace() : new (await library()).Place({ id })
      const fields = landmark && !entry.label ? ['location', 'displayName', 'formattedAddress'] : ['location']
      await place.fetchFields({ fields })
      if (!entry.label && landmark) {
        const name = place.displayName?.trim()
        const address = place.formattedAddress?.trim()
        entry.label = name && address && !address.startsWith(name) ? name + ', ' + address : address || name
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
    }
    // A provider outage cannot hold a dispatcher's save open indefinitely.
    let timer: ReturnType<typeof setTimeout>
    const timeout = new Promise<void>((done) => {
      timer = setTimeout(done, 6000)
    })
    entry.pending = Promise.race([fetch(), timeout])
      .catch(() => {})
      .finally(() => {
        clearTimeout(timer)
        entry.pending = undefined
      })
    return entry
  }

  return {
    clearPlaces: () => selected.clear(),
    label: (id: string) => selected.get(id)?.label,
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
          return [
            {
              ...parts,
              landmark,
              stop: { placeId: p.placeId, address: landmark ? input : parts.label },
              choose: () => resolve(p.placeId, landmark, p),
            },
          ]
        })
      }
    },
  }
}
