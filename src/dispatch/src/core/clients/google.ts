/// <reference types="google.maps" />
import { zoneMap } from './googleZones.ts'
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
      return (target: HTMLElement, select: (id: string) => void) => fleetMap(target, select, maps, core)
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
    async route(stops: RouteLocation[]) {
      const sdk = await load(key)
      const [{ Route }, { Place }, { Map, OverlayView }] = await Promise.all([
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
          const lines = route.createPolylines()
          for (const line of lines) line.setMap(map)
          map.fitBounds(bounds, 40)
          const legs = route.legs ?? []
          const locations = [legs[0]?.startLocation, ...legs.map((l) => l.endLocation)]
          // A fixed pixel label stays visible on a city-wide route.
          class StopPin extends OverlayView {
            location: google.maps.LatLngLiteral
            label = document.createElement('span')
            constructor(location: google.maps.LatLngLiteral, index: number) {
              super()
              this.location = location
              this.label.className = 'ow-route-pin'
              this.label.textContent = !index ? 'A' : index === locations.length - 1 ? 'B' : String(index)
              this.label.style.background = !index
                ? '#447932'
                : index === locations.length - 1
                  ? '#b53636'
                  : '#176082'
              this.setMap(map)
            }
            onAdd() {
              this.getPanes()?.overlayLayer.append(this.label)
            }
            draw() {
              const pixel = this.getProjection()?.fromLatLngToDivPixel(this.location)
              if (pixel) Object.assign(this.label.style, { left: pixel.x + 'px', top: pixel.y + 'px' })
            }
            onRemove() {
              this.label.remove()
            }
          }
          const pins = locations.flatMap((point, i) =>
            point ? [new StopPin({ lat: point.lat, lng: point.lng }, i)] : [],
          )
          return () => {
            for (const pin of pins) pin.setMap(null)
            for (const line of lines) line.setMap(null)
          }
        },
      }
    },
  }
}
