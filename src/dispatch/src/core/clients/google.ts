/// <reference types="google.maps" />
import { zoneMap } from './googleZones.ts'
import { tripChart, type TripChart } from './googleTrip.ts'
import { fleetMap } from './googleFleet.ts'
import { edmonton, type RouteLocation } from '../models/map.ts'

type SDK = typeof import('@googlemaps/js-api-loader')
const center = { lat: edmonton.latitude, lng: edmonton.longitude }

// Google's loader is page-global. Never load it at login or in a public form.
let session: { key: string; ready: Promise<SDK> } | undefined
function load(key: string): Promise<SDK> {
  if (!session) {
    session = {
      key,
      ready: import('@googlemaps/js-api-loader')
        .then((sdk) => {
          sdk.setOptions({ key, v: 'weekly', region: 'CA', language: 'en', authReferrerPolicy: 'origin' })
          return sdk
        })
        .catch((error) => {
          session = undefined
          throw error
        }),
    }
  }
  if (key !== session.key) throw new Error('The map settings changed. Reload Dispatch.')
  return session.ready
}

export function googleClient(key: string) {
  return {
    async zones() {
      const sdk = await load(key)
      const [maps, core] = await Promise.all([sdk.importLibrary('maps'), sdk.importLibrary('core')])
      return (target: HTMLElement) => zoneMap(target, maps, core)
    },
    async fleet() {
      const sdk = await load(key)
      const [maps, core] = await Promise.all([sdk.importLibrary('maps'), sdk.importLibrary('core')])
      return (target: HTMLElement, select?: (id: string) => void) => fleetMap(target, select, maps, core)
    },
    // The booking form keeps the user's own trip label for a landmark.
    // Only a selected street address can complete the booking address.
    async suggest(input: string) {
      const sdk = await load(key)
      const { AutocompleteSuggestion } = await sdk.importLibrary('places')
      const { suggestions } = await AutocompleteSuggestion.fetchAutocompleteSuggestions({
        input,
        locationBias: { center, radius: 45000 },
        includedRegionCodes: ['ca'],
        region: 'ca',
        language: 'en',
      })
      return suggestions.flatMap(({ placePrediction: p }) => {
        if (!p?.placeId || !p.text?.text) return []
        const civic =
          p.types.includes('street_address') ||
          (p.types.some((type) => type === 'premise' || type === 'subpremise') &&
            /^(?:#|unit\s+|suite\s+)?\d/i.test(p.text.text) &&
            !p.types.includes('establishment'))
        const address = civic ? p.text.text : undefined
        return [{ placeId: p.placeId, label: p.text.text, address }]
      })
    },
    async tripMap() {
      const sdk = await load(key)
      const [maps, core] = await Promise.all([sdk.importLibrary('maps'), sdk.importLibrary('core')])
      return (target: HTMLElement) => tripChart(target, maps, core)
    },
    // A pickup without a destination still gets a pin. Never submit a saved
    // address or a passenger label to geocode an incomplete itinerary.
    async pins(stops: (RouteLocation | null)[]) {
      const sdk = await load(key)
      // An expired place ID must not hide the other valid stops.
      const positions = await Promise.allSettled(
        stops.map(async (point) => {
          if (!point) return null
          if (!('placeId' in point)) return { lat: point.latitude, lng: point.longitude }
          const { Place } = await sdk.importLibrary('places')
          const place = new Place({ id: point.placeId })
          await place.fetchFields({ fields: ['location'] })
          if (!place.location) throw new Error('Place unavailable')
          return place.location.toJSON()
        }),
      )
      const points = positions.map((p) => (p.status === 'fulfilled' ? p.value : null))
      return {
        incomplete: positions.some((p) => p.status === 'rejected'),
        draw: (chart: TripChart) => chart.draw(points),
      }
    },
    async route(stops: RouteLocation[]) {
      const sdk = await load(key)
      const [{ Route }, { Place }] = await Promise.all([
        sdk.importLibrary('routes'),
        sdk.importLibrary('places'),
      ])
      const points = stops.map((s) =>
        'placeId' in s ? new Place({ id: s.placeId }) : { lat: s.latitude, lng: s.longitude },
      )
      const { routes } = await Route.computeRoutes({
        origin: points[0],
        destination: points.at(-1)!,
        intermediates: points.slice(1, -1).map((location) => ({ location })),
        travelMode: 'DRIVING',
        routingPreference: 'TRAFFIC_UNAWARE',
        fields: [
          'path',
          'distanceMeters',
          'durationMillis',
          'viewport',
          'warnings',
          // The JS Route class rejects nested leg masks used by the REST API.
          'legs',
        ],
      })
      const route = routes?.[0]
      if (
        !route?.path?.length ||
        !route.viewport ||
        route.distanceMeters == null ||
        route.durationMillis == null
      )
        throw new Error('No route available')
      const path = route.path
      return {
        kilometers: route.distanceMeters / 1000,
        minutes: Math.ceil(route.durationMillis / 60000),
        warnings: route.warnings ?? [],
        draw(chart: TripChart) {
          const legs = route.legs ?? []
          const locations = [
            legs[0]?.startLocation ?? path[0],
            ...legs
              .slice(0, -1)
              .map((leg, i) => leg.endLocation ?? legs[i + 1]?.startLocation ?? leg.path?.at(-1)),
            legs.at(-1)?.endLocation ?? path.at(-1),
          ]
          chart.draw(
            locations.map((point) => (point ? { lat: point.lat, lng: point.lng } : null)),
            route,
          )
        },
      }
    },
  }
}
