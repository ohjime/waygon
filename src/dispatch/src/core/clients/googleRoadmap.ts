/// <reference types="google.maps" />
import { edmonton } from '../models/map.ts'

const camera = {
  center: { lat: edmonton.latitude, lng: edmonton.longitude },
  zoom: 11,
}
const roadMap = {
  ...camera,
  mapTypeId: 'roadmap',
  colorScheme: 'LIGHT',
  mapTypeControl: false,
} satisfies google.maps.MapOptions

type View = 'trip' | 'fleet' | 'driver' | 'zone'
type Base = { canvas: HTMLDivElement; map: google.maps.Map; day: string }
export type MountMap = ReturnType<typeof createMapViews>

// An over-quota map can still construct successfully and display a watermark.
// Never carry that instance past Google's daily reset, even in a long-lived tab.
const quotaDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' })

// One idle SDK map per control layout, owned by this signed-in client. The
// fleet and the profile can be visible together. Never share an active map.
// Only the base map is reused. Overlays and callbacks belong to each opening.
export function createMapViews() {
  const idle = new Map<View, Base>()
  return (view: View, target: HTMLElement, maps: google.maps.MapsLibrary, options: google.maps.MapOptions) => {
    const day = quotaDay.format(Date.now())
    const saved = idle.get(view)
    const previous = saved?.day === day ? saved : undefined
    idle.delete(view)
    const canvas = previous?.canvas ?? target.ownerDocument.createElement('div')
    canvas.style.height = '100%'
    target.replaceChildren(canvas)
    // Keep Street View off for every layout, including reused maps.
    const controls = { ...options, streetViewControl: false }
    const map = previous?.map ?? new maps.Map(canvas, { ...roadMap, ...controls })
    if (previous) {
      map.setOptions(controls)
      // Reset the previous location immediately, before the new directions arrive.
      map.moveCamera(camera)
    }
    return {
      map,
      release(reusable: boolean) {
        canvas.remove()
        if (reusable) idle.set(view, { canvas, map, day })
      },
    }
  }
}
