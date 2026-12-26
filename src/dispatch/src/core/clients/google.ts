/// <reference types="google.maps" />
import { edmonton, type RouteLocation } from '../models/map.ts'

type SDK = typeof import('@googlemaps/js-api-loader')
const center = { lat: edmonton.latitude, lng: edmonton.longitude }

// Google's loader is page-global. Never load it at login or in a public form.
let session: { key: string; ready: Promise<SDK> } | undefined
function load(key: string): Promise<SDK> {
  if (!session) {
    session = {
      key,
      ready: import('@googlemaps/js-api-loader').then((sdk) => {
        sdk.setOptions({ key, v: 'weekly', region: 'CA', language: 'en', authReferrerPolicy: 'origin' })
        return sdk
      }).catch(error=>{session=undefined;throw error}),
    }
  }
  if (key !== session.key) throw new Error('The map settings changed. Reload Dispatch.')
  return session.ready
}

export function googleClient(key: string) {
  return {
    async search(onSelect: (id: string) => void, onError: () => void) {
      const sdk = await load(key)
      const { PlaceAutocompleteElement } = await sdk.importLibrary('places')
      const element = new PlaceAutocompleteElement({
        placeholder: 'Search for a place in Canada',
        locationBias: { center, radius: 45000 },
        includedRegionCodes: ['ca'],
        requestedRegion: 'ca',
        requestedLanguage: 'en',
      })
      element.setAttribute('aria-label', 'Search Google Places')
      element.addEventListener('gmp-error', onError)
      element.addEventListener('gmp-select', (e) => onSelect(e.placePrediction.placeId))
      return element
    },
    async route(stops: RouteLocation[]) {
      const sdk = await load(key)
      const [{ Route }, { Place }, { Map, Circle }] = await Promise.all([
        sdk.importLibrary('routes'),
        sdk.importLibrary('places'),
        sdk.importLibrary('maps'),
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
          'legs.startLocation',
          'legs.endLocation',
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
      const bounds = route.viewport
      return {
        kilometers: route.distanceMeters / 1000,
        minutes: Math.ceil(route.durationMillis / 60000),
        warnings: route.warnings ?? [],
        display(element: HTMLElement) {
          const map = new Map(element, {
            center,
            zoom: 11,
            mapTypeControl: false,
            streetViewControl: false,
            fullscreenControl: true,
          })
          for (const line of route.createPolylines()) line.setMap(map)
          map.fitBounds(bounds, 40)
          const legs = route.legs ?? []
          const locations = [legs[0]?.startLocation, ...legs.map((l) => l.endLocation)]
          locations.forEach((point, i) => {
            if (point)
              new Circle({
                map,
                center: point,
                radius: 40,
                strokeWeight: 2,
                strokeColor: '#fff',
                fillOpacity: 1,
                fillColor: i === 0 ? '#447932' : i === locations.length - 1 ? '#b53636' : '#176082',
              })
          })
        },
      }
    },
  }
}
