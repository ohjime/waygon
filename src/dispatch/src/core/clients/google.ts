/// <reference types="google.maps" />
import { googlePlaces } from './googlePlaces.ts'
import { zoneMap } from './googleZones.ts'
import { tripChart, type TripChart } from './googleTrip.ts'
import { fleetMap } from './googleFleet.ts'
import { createMapViews } from './googleRoadmap.ts'
import { edmonton, routableCount, type RouteLocation } from '../models/map.ts'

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
  const places = googlePlaces(async () => (await load(key)).importLibrary('places'), center)
  const mount = createMapViews()
  return {
    ...places,
    async zones() {
      const sdk = await load(key)
      const [maps, core] = await Promise.all([sdk.importLibrary('maps'), sdk.importLibrary('core')])
      return (target: HTMLElement) => zoneMap(target, maps, core, mount)
    },
    async fleet() {
      const sdk = await load(key)
      const [maps, core] = await Promise.all([sdk.importLibrary('maps'), sdk.importLibrary('core')])
      return (target: HTMLElement, select?: (id: string) => void) => fleetMap(target, select, maps, core, mount)
    },
    async tripMap() {
      const sdk = await load(key)
      const [maps, core] = await Promise.all([sdk.importLibrary('maps'), sdk.importLibrary('core')])
      return (target: HTMLElement) => tripChart(target, maps, core, mount)
    },
    // A pickup without a destination still gets a pin. Never submit a saved
    // address or a passenger label to geocode an incomplete itinerary.
    async pins(stops: (RouteLocation | null)[]) {
      // An expired place ID must not hide the other valid stops.
      const positions = await Promise.allSettled(
        stops.map(async (point) => {
          if (!point) return null
          if (!('placeId' in point)) return { lat: point.latitude, lng: point.longitude }
          const p = await places.point(point.placeId)
          if (!p) throw new Error('Place unavailable')
          return { lat: p.latitude, lng: p.longitude }
        }),
      )
      const points = positions.map((p) => (p.status === 'fulfilled' ? p.value : null))
      return {
        incomplete: positions.some((p) => p.status === 'rejected'),
        draw: (chart: TripChart) => chart.draw(points),
      }
    },
    async route(stops: RouteLocation[], mode: 'map' | 'estimate', pins = stops) {
      if (!routableCount(stops.length)) throw new Error('Choose pickup, destination and up to eight stops.')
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
        // Booking and quotes only need measurements. The settings preview draws the route.
        fields: [
          'distanceMeters', 'durationMillis', 'warnings',
          ...(mode === 'map' ? ['path', 'viewport', 'legs'] : []),
        ],
      })
      const route = routes?.[0]
      if (route?.distanceMeters == null || route.durationMillis == null)
        throw new Error('No route available')
      const estimate = {
        kilometers: route.distanceMeters / 1000,
        minutes: Math.ceil(route.durationMillis / 60000),
        warnings: route.warnings ?? [],
      }
      if (mode === 'estimate') return { ...estimate, draw: undefined }
      const path = route.path
      if (!path?.length || !route.viewport) throw new Error('No route map available')
      return {
        ...estimate,
        draw(chart: TripChart) {
          const legs = route.legs ?? []
          // Keep the selected positions even when directions snap both
          // entrances to one road. Only the line follows the snapped path.
          chart.draw(stops.map((_, i) => {
            const pin = pins[i]
            if (pin && !('placeId' in pin)) return { lat: pin.latitude, lng: pin.longitude }
            const point = i === 0 ? path[0] ?? legs[0]?.startLocation
              : i === stops.length - 1 ? path.at(-1) ?? legs.at(-1)?.endLocation
              : legs[i - 1]?.path?.at(-1) ?? legs[i - 1]?.endLocation ?? legs[i]?.startLocation
            return point ? { lat: point.lat, lng: point.lng } : null
          }), route)
        },
      }
    },
  }
}
