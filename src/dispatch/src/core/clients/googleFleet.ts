/// <reference types="google.maps" />
import { edmonton, googleCarScale, type MapPin } from '../models/map.ts'
import type { MountMap } from './googleRoadmap.ts'

const center = { lat: edmonton.latitude, lng: edmonton.longitude }

// Keep one map for the lifetime of the fleet view. Driver labels and
// actions live in our overlay. There is no geocoding or Places lookup.
export function fleetMap(
  target: HTMLElement,
  select: ((id: string) => void) | undefined,
  maps: google.maps.MapsLibrary,
  core: google.maps.CoreLibrary,
  mount: MountMap,
) {
  const { map, release } = mount(select ? 'fleet' : 'driver', target, maps, {
    streetViewControl: false,
    clickableIcons: false,
    disableDefaultUI: !select,
  })
  class Pin extends maps.OverlayView {
    button = document.createElement('button')
    location: google.maps.LatLng
    constructor(pin: MapPin) {
      super()
      this.location = new core.LatLng(pin.point.latitude, pin.point.longitude)
      this.button.type = 'button'
      this.button.className = 'street-pin'
      if (select) {
        this.button.onclick = () => select(pin.key)
        this.button.setAttribute('aria-haspopup', 'dialog')
      } else this.button.disabled = true
      maps.OverlayView.preventMapHitsAndGesturesFrom(this.button)
      this.setMap(map)
    }
    onAdd() {
      this.getPanes()?.overlayMouseTarget.append(this.button)
    }
    draw() {
      const xy = this.getProjection()?.fromLatLngToDivPixel(this.location)
      this.button.style.setProperty('--car-scale', String(googleCarScale(map.getZoom(), map.getCenter()?.lat())))
      if (xy) Object.assign(this.button.style, { left: xy.x + 'px', top: xy.y + 'px' })
    }
    update(pin: MapPin, active: boolean) {
      this.location = new core.LatLng(pin.point.latitude, pin.point.longitude)
      this.button.textContent = pin.text
      if (pin.vehicle) this.button.dataset.vehicle = pin.vehicle
      else delete this.button.dataset.vehicle
      this.button.toggleAttribute('data-last-known', !!pin.lastKnown)
      this.button.title = pin.title
      this.button.setAttribute('aria-label', pin.title)
      this.button.setAttribute('aria-pressed', String(active))
      this.button.style.background = pin.color ?? ''
      this.draw()
    }
    onRemove() {
      this.button.remove()
    }
  }
  const markers = new Map<string, Pin>()
  let previous = ''
  return {
    render(pins: MapPin[], selected: string, reset: number) {
      const keys = new Set(pins.map((p) => p.key))
      for (const [id, marker] of markers)
        if (!keys.has(id)) {
          marker.setMap(null)
          markers.delete(id)
        }
      const bounds = new core.LatLngBounds()
      for (const pin of pins) {
        const item = markers.get(pin.key) ?? new Pin(pin)
        markers.set(pin.key, item)
        item.update(pin, selected === pin.key)
        bounds.extend(item.location)
      }
      const focus = markers.get(selected)
      const view = [reset, focus ? selected : '', !!pins.length].join(':')
      if (previous === view) return
      previous = view
      if (focus) {
        map.panTo(focus.location)
        map.setZoom(15)
      } else if (!pins.length) {
        map.setCenter(center)
        map.setZoom(11)
      } else if (bounds.getNorthEast().equals(bounds.getSouthWest())) {
        map.setCenter(bounds.getCenter())
        map.setZoom(14)
      } else map.fitBounds(bounds, 50)
    },
    dispose(reusable = true) {
      for (const marker of markers.values()) marker.setMap(null)
      markers.clear()
      release(reusable)
    },
  }
}
