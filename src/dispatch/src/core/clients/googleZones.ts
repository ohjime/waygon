/// <reference types="google.maps" />
import { edmonton, type Area, type Drawing } from '../models/map.ts'
import type { Point } from '../models/rides.ts'
import type { MountMap } from './googleRoadmap.ts'

const ll = (p: Point) => ({ lat: p.latitude, lng: p.longitude })
const point = (p: google.maps.LatLng) => ({ latitude: p.lat(), longitude: p.lng() })

// Draw our own editable path. Postal areas are resolved on the Waygon server.
export function zoneMap(
  target: HTMLElement,
  maps: google.maps.MapsLibrary,
  core: google.maps.CoreLibrary,
  mount: MountMap,
) {
  const { map, release } = mount('zone', target, maps, {
    gestureHandling: 'greedy',
    streetViewControl: false,
    clickableIcons: false,
    fullscreenControl: true,
  })
  let drawing: Drawing | undefined
  let moveCenter: ((p: Point) => void) | undefined
  const shapes: (google.maps.Polygon | google.maps.Polyline | google.maps.Circle)[] = []
  let focus = ''
  const click = map.addListener('click', (e: google.maps.MapMouseEvent) => {
    if (e.latLng) (drawing?.add ?? moveCenter)?.(point(e.latLng))
  })
  let handles: google.maps.Circle[] = []
  function radii() {
    const lat = map.getCenter()?.lat() ?? edmonton.latitude
    const radius = (156543.03 * Math.cos((lat * Math.PI) / 180)) / 2 ** (map.getZoom() ?? 11)
    handles.forEach((dot, i) => dot.setRadius(radius * (i ? 5 : 7)))
  }
  const zoom = map.addListener('zoom_changed', radii)
  function clear() {
    for (const shape of shapes) {
      core.event.clearInstanceListeners(shape)
      shape.setMap(null)
    }
    shapes.length = 0
    handles = []
  }
  return {
    render(areas: Area[], draft: Drawing | undefined, key: string, move?: (p: Point) => void) {
      clear()
      drawing = draft
      moveCenter = move
      map.setOptions({ draggableCursor: drawing ? 'crosshair' : '', disableDoubleClickZoom: !!drawing })
      const bounds = new core.LatLngBounds()
      for (const { tint, paths } of areas) {
        const polygon = new maps.Polygon({
          paths: paths.map((path) => path.map(ll)),
          fillColor: tint,
          fillOpacity: 0.22,
          strokeColor: tint,
          strokeWeight: 2,
          map,
          clickable: false,
        })
        for (const path of paths) for (const p of path) bounds.extend(ll(p))
        shapes.push(polygon)
      }
      if (!drawing && focus !== key) {
        focus = key
        if (!bounds.isEmpty()) map.fitBounds(bounds, 52)
        else {
          map.setZoom(11)
          map.setCenter(ll(edmonton))
        }
      }
      if (!draft?.points.length) return
      const path = draft.points.map(ll)
      shapes.push(new maps.Polyline({ path, map, clickable: false, strokeColor: '#1663bb', strokeWeight: 3 }))
      if (path.length >= 3)
        shapes.push(
          new maps.Polygon({
            paths: [path],
            fillColor: '#268be4',
            fillOpacity: 0.18,
            strokeWeight: 1,
            map,
            clickable: false,
          }),
        )
      for (const [i, position] of path.entries()) {
        const dot = new maps.Circle({
          map,
          center: position,
          strokeColor: i ? '#1663bb' : '#236b42',
          fillColor: i ? 'white' : '#80e49d',
          strokeWeight: 2,
          fillOpacity: 1,
          clickable: true,
          draggable: true,
          zIndex: 5,
        })
        if (!i && path.length >= 3) dot.addListener('click', draft.finish)
        dot.addListener('dragend', () => {
          const p = dot.getCenter()
          if (p) draft.move(i, point(p))
        })
        shapes.push(dot)
        handles.push(dot)
      }
      radii()
    },
    dispose(reusable = true) {
      click.remove()
      zoom.remove()
      clear()
      release(reusable)
    },
  }
}
