/// <reference types="google.maps" />
import type { Point } from '../models/rides.ts'
import { edmonton } from '../models/map.ts'
import type { MountMap } from './googleRoadmap.ts'

type Position = google.maps.LatLngLiteral | null
export type TripChart = ReturnType<typeof tripChart>

// Keep the same interactive map while the addresses or the live ride change.
// Only the overlays are replaced. Route geometry stays in the Maps client.
export function tripChart(
  target: HTMLElement,
  maps: google.maps.MapsLibrary,
  core: google.maps.CoreLibrary,
  mount: MountMap,
) {
  const center = { lat: edmonton.latitude, lng: edmonton.longitude }
  const { map, release } = mount('trip', target, maps, {
    streetViewControl: true,
    fullscreenControl: true,
    clickableIcons: true,
    draggableCursor: '',
  })
  class StopPin extends maps.OverlayView {
    position: google.maps.LatLngLiteral
    label = document.createElement('span')
    constructor(position: google.maps.LatLngLiteral, text: string) {
      super()
      this.position = position
      this.label.className = 'ow-route-pin'
      this.label.textContent = text
      this.setMap(map)
    }
    onAdd() {
      this.getPanes()?.overlayLayer.append(this.label)
    }
    draw() {
      const pixel = this.getProjection()?.fromLatLngToDivPixel(this.position)
      if (pixel) Object.assign(this.label.style, { left: pixel.x + 'px', top: pixel.y + 'px' })
    }
    onRemove() {
      this.label.remove()
    }
  }
  // Only a deliberate map click may supply an editable zone-pricing pin.
  // A Places lookup or a snapped directions point is display-only.
  let pick: ((p: Point) => void) | undefined
  let openedPlace = false
  const click = map.addListener('click', (e: google.maps.MapMouseEvent) => {
    if ('placeId' in e) openedPlace = true
    if (e.latLng) pick?.({ latitude: e.latLng.lat(), longitude: e.latLng.lng() })
  })
  const pins: StopPin[] = []
  let lines: google.maps.Polyline[] = []
  function clear() {
    for (const pin of pins) pin.setMap(null)
    for (const line of lines) line.setMap(null)
    pins.length = 0
    lines = []
  }
  return {
    clear,
    select(handler?: (p: Point) => void) {
      pick = handler
      map.setOptions({ draggableCursor: pick ? 'crosshair' : '', clickableIcons: !pick })
    },
    draw(positions: Position[], route?: google.maps.routes.Route) {
      clear()
      if (route) {
        lines = route.createPolylines({
          polylineOptions: { strokeColor: '#348eff', strokeOpacity: 0.68, strokeWeight: 6 },
        })
        for (const line of lines) line.setMap(map)
      }
      const bounds = new core.LatLngBounds()
      positions.forEach((point, i) => {
        if (!point) return
        bounds.extend(point)
        pins.push(new StopPin(point, !i ? 'A' : i === positions.length - 1 ? 'B' : String(i)))
      })
      if (route?.viewport) map.fitBounds(route.viewport, 56)
      else if (pins.length > 1) map.fitBounds(bounds, 50)
      else {
        map.setCenter(pins[0]?.position ?? center)
        map.setZoom(pins.length ? 14 : 11)
      }
    },
    dispose(reusable = true) {
      click.remove()
      clear()
      // Google's own place popup or panorama may still show the previous stop.
      release(reusable && !openedPlace && !map.getStreetView().getVisible())
    },
  }
}
