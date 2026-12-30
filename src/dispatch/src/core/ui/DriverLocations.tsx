import { useCallback } from 'react'
import type { MapPin } from '../models/map.ts'
import type { Routing } from '../repositories/operations.ts'
import { useDesk } from './desk.tsx'
import { GoogleMap, MapStatus } from './GoogleMap.tsx'

type Props = {
  pins: MapPin[]
  selected?: string
  reset?: number
  select?: (id: string) => void
  caption?: string
}

export function DriverLocations(props: Props) {
  const { routing } = useDesk()
  const label = props.select ? 'Driver locations' : 'Driver location'
  return routing ? <GoogleFleet {...props} routing={routing} label={label} /> : <MapStatus label={label} />
}

function GoogleFleet({
  routing,
  pins,
  selected = '',
  reset = 0,
  select,
  label,
  caption,
}: Props & { routing: Routing; label: string }) {
  const load = useCallback(async () => {
    const create = await routing.fleet()
    return (target: HTMLElement) => create(target, select)
  }, [routing, select])
  return (
    <GoogleMap
      label={label}
      className="fleet-canvas"
      load={load}
      draw={(chart) => chart.render(pins, selected, reset)}
      caption={caption}
    />
  )
}
