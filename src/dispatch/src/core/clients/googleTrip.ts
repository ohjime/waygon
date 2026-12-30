/// <reference types="google.maps" />
import type { Point } from '../models/rides.ts'
import { edmonton, googleCarScale, tripDirections, tripPinLabel, type MapPin } from '../models/map.ts'
import type { MountMap } from './googleRoadmap.ts'

type Position = google.maps.LatLngLiteral | null
export type TripChart = ReturnType<typeof tripChart>

// Keep the same interactive map while the addresses or the live ride change.
// Only the point overlays are replaced.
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
  const pins: { position: google.maps.LatLngLiteral; label: HTMLElement }[] = []
  let car: { key: string; location: google.maps.LatLng; label: HTMLElement } | undefined

  // The trip pins and the GPS marker have separate lifetimes. Project all
  // markers together so a zoom or GPS update can flip overlapping pins.
  class PinLayer extends maps.OverlayView {
    group = document.createElement('div')
    onAdd() {
      this.getPanes()?.overlayLayer.append(this.group)
    }
    draw() {
      const projection = this.getProjection()
      if (!projection) return
      const gps = car && projection.fromLatLngToDivPixel(car.location)
      const scale = googleCarScale(map.getZoom(), map.getCenter()?.lat())
      if (car) {
        car.label.hidden = !gps
        car.label.style.setProperty('--car-scale', String(scale))
        if (gps) Object.assign(car.label.style, { left: gps.x + 'px', top: gps.y + 'px' })
      }
      const visible = pins.flatMap(({ position, label }) => {
        const pixel = projection.fromLatLngToDivPixel(position)
        label.hidden = !pixel
        return pixel ? [{ x: pixel.x, y: pixel.y, label }] : []
      })
      const directions = tripDirections(visible, undefined, gps ? { x: gps.x, y: gps.y, scale } : undefined)
      visible.forEach(({ x, y, label }, i) => {
        label.dataset.facing = directions[i]
        Object.assign(label.style, { left: x + 'px', top: y + 'px' })
      })
    }
    onRemove() {
      this.group.remove()
    }
  }
  const layer = new PinLayer()
  layer.setMap(map)
  function marker(text: string) {
    const label = document.createElement('span')
    label.className = text ? 'ow-route-pin' : 'street-pin'
    label.hidden = true
    label.setAttribute('role', 'img')
    if (text) {
      label.dataset.tag = tripPinLabel(text)
      label.setAttribute('aria-label', label.dataset.tag + ' map pin')
      label.textContent = text
      const dot = document.createElement('i')
      dot.className = 'ow-pin-dot'
      dot.setAttribute('aria-hidden', 'true')
      label.append(dot)
    }
    layer.group.append(label)
    return label
  }
  // Only a deliberate map click may supply an editable zone-pricing pin.
  // A Places lookup is display-only.
  let pick: ((p: Point) => void) | undefined
  let openedPlace = false
  const click = map.addListener('click', (e: google.maps.MapMouseEvent) => {
    if ('placeId' in e) openedPlace = true
    if (e.latLng) pick?.({ latitude: e.latLng.lat(), longitude: e.latLng.lng() })
  })
  function frame() {
    const bounds = new core.LatLngBounds()
    for (const pin of pins) bounds.extend(pin.position)
    if (car) bounds.extend(car.location)
    if (pins.length + Number(!!car) > 1) {
      map.fitBounds(bounds, { top: 68, bottom: 84, left: 48, right: 48 })
    } else {
      map.setCenter(pins[0]?.position ?? car?.location ?? center)
      map.setZoom(pins.length || car ? 14 : 11)
    }
  }
  function clear() {
    for (const pin of pins) pin.label.remove()
    pins.length = 0
  }
  return {
    clear() {
      clear()
      layer.draw()
      frame()
    },
    vehicle(pin: MapPin | undefined, redraw: boolean) {
      if (!car && !pin) return
      const previous = car?.location
      const changed = car?.key !== pin?.key
      if (pin) {
        const label = car?.label ?? marker('')
        const location = new core.LatLng(pin.point.latitude, pin.point.longitude)
        car = { key: pin.key, location, label }
        label.dataset.vehicle = pin.vehicle ?? 'last'
        label.dataset.progress = pin.progress ?? 'scheduled'
        label.toggleAttribute('data-last-known', !!pin.lastKnown)
        label.title = pin.title
        label.setAttribute('aria-label', pin.title)
      } else {
        car?.label.remove()
        car = undefined
      }
      if (redraw) return // New pins below will fit everything once.
      if (!changed && car && previous?.equals(car.location)) return
      layer.draw()
      // Preserve the dispatcher's zoom during normal GPS updates.
      if (changed || !car || !map.getBounds()?.contains(car.location)) frame()
    },
    select(handler?: (p: Point) => void) {
      pick = handler
      map.setOptions({ draggableCursor: pick ? 'crosshair' : '', clickableIcons: !pick })
    },
    draw(positions: Position[]) {
      clear()
      positions.forEach((point, i) => {
        if (!point) return
        const label = marker(!i ? 'A' : i === positions.length - 1 ? 'B' : String(i))
        pins.push({ position: point, label })
      })
      layer.draw()
      frame()
    },
    dispose(reusable = true) {
      click.remove()
      layer.setMap(null)
      clear()
      // Google's own place popup or panorama may still show the previous stop.
      release(reusable && !openedPlace && !map.getStreetView().getVisible())
    },
  }
}
