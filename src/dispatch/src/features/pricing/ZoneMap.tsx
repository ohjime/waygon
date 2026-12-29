import { useEffect, useState } from 'react'
import { useDesk } from '../../core/ui/desk.tsx'
import { StreetMap } from '../../core/ui/StreetMap.tsx'
import { GoogleMap, MapStatus } from '../../core/ui/GoogleMap.tsx'
import type { Rule } from '../../core/repositories/operations.ts'
import type { Area, Drawing } from '../../core/models/map.ts'
import type { Point } from '../../core/models/rides.ts'
import './zones.css'

export type Region = NonNullable<Rule['data']['regions']>[number]
type Props = {
  zones: Rule['data'][]
  drawing?: Drawing
  reset?: string
  compact?: boolean
  editing?: number
  moveCenter?: (p: Point) => void
}

function circle(c: Point, meters: number) {
  const north = meters / 111195
  const east = north / Math.max(0.001, Math.cos((c.latitude * Math.PI) / 180))
  return Array.from({ length: 128 }, (_, i) => ({
    latitude: c.latitude + Math.sin((i * Math.PI) / 64) * north,
    longitude: c.longitude + Math.cos((i * Math.PI) / 64) * east,
  }))
}

const colors = ['#2679ba', '#18895c', '#8257a2', '#ba5f2c', '#1495a4']
export function ZoneMap({ zones, drawing, reset = '', compact = false, editing, moveCenter }: Props) {
  const { operations, describe, routing, localMaps } = useDesk()
  const [loaded, set] = useState<Record<string, Point[][]>>({})
  const [error, fail] = useState('')
  const [attempt, retry] = useState(0)
  const postal = [
    ...new Set(
      zones.flatMap((z) =>
        (z.regions ?? []).flatMap((r) => (r.code && r.country ? [r.country + '/' + r.code] : [])),
      ),
    ),
  ]
    .sort()
    .join(',')
  useEffect(() => {
    let active = true
    fail('')
    const read = async () => {
      const areas: Record<string, Point[][]> = {}
      for (const item of postal ? postal.split(',') : []) {
        const [country, code] = item.split('/')
        try {
          const area = await operations.postal(country === 'US' ? 'US' : 'CA', code)
          if (!active) return
          areas[item] = area.rings.filter((ring): ring is Point[] => !!ring?.length)
        } catch (e) {
          if (active) fail(describe(e))
        }
      }
      if (active) set(areas)
    }
    void read()
    return () => {
      active = false
    }
  }, [postal, operations, attempt, describe])
  const areas: Area[] = []
  zones.forEach((zone, i) => {
    const tint = colors[i % colors.length]
    if (zone.center && zone.radiusMeters)
      areas.push({ paths: [circle(zone.center, zone.radiusMeters)], tint })
    for (const [j, r] of (zone.regions ?? []).entries()) {
      if (j === editing && i === 0) continue
      const paths = r.points ? [r.points] : loaded[r.country + '/' + r.code]
      if (paths) areas.push({ paths, tint })
    }
  })
  const focus =
    reset +
    ':' +
    postal +
    ':' +
    (areas.length + (editing !== undefined && editing < (zones[0]?.regions?.length ?? 0) ? 1 : 0))
  return (
    <div className="zone-map" data-drawing={!!drawing}>
      {routing ? (
        <GoogleMap
          label="Zone boundaries"
          className="zone-google"
          load={routing.zones}
          draw={(chart) => chart.render(areas, drawing, focus, moveCenter)}
          caption={moveCenter ? 'Click to move the centre' : undefined}
        />
      ) : localMaps ? (
        <StreetMap
          areas={areas}
          drawing={drawing}
          pins={[]}
          reset={focus}
          compact={compact}
          label="Zone boundaries"
        />
      ) : (
        <MapStatus label="Zone boundaries" />
      )}
      {postal && (
        <small className="zone-credit">Boundaries · Statistics Canada 2021 / U.S. Census 2020</small>
      )}
      {error && (
        <div className="zone-error" role="alert">
          {error}{' '}
          <button type="button" className="desk-link" onClick={() => retry((a) => a + 1)}>
            Retry
          </button>
        </div>
      )}
      {drawing && (
        <span className="zone-guide">
          Tap the map to add points. Drag to adjust. Close the shape at the green point.
        </span>
      )}
    </div>
  )
}
