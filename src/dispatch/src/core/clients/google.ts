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
    async route(stops: RouteLocation[]) {
      if (!routableCount(stops.length)) throw new Error('Choose pickup, destination and up to eight stops.')
      const sdk = await load(key)
      const { Route } = await sdk.importLibrary('routes')
      const points = await Promise.all(stops.map(async (s) => {
        if (!('placeId' in s)) return { lat: s.latitude, lng: s.longitude }
        const { Place } = await sdk.importLibrary('places')
        return new Place({ id: s.placeId })
      }))
      const { routes } = await Route.computeRoutes({
        origin: points[0],
        destination: points.at(-1)!,
        intermediates: points.slice(1, -1).map((location) => ({ location })),
        travelMode: 'DRIVING',
        routingPreference: 'TRAFFIC_UNAWARE',
        fields: ['distanceMeters', 'durationMillis'],
      })
      const route = routes?.[0]
      if (route?.distanceMeters == null || route.durationMillis == null)
        throw new Error('No route available')
      return {
        distanceMeters: route.distanceMeters,
        durationMinutes: Math.ceil(route.durationMillis / 60000),
      }
    },
  }
}
