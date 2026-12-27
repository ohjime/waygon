import { useEffect, useRef, useState } from 'react'
import { useDesk } from '../../core/ui/desk.tsx'
import { StreetMap } from '../../core/ui/StreetMap.tsx'
import type { Rule, Routing } from '../../core/repositories/operations.ts'
import type { Area, Drawing } from '../../core/models/map.ts'
import type { Point } from '../../core/models/rides.ts'
import './zones.css'

type Chart = ReturnType<Awaited<ReturnType<Routing['zones']>>>
export type Region = NonNullable<Rule['data']['regions']>[number]
type Props = { zones: Rule['data'][]; drawing?: Drawing; reset?: string; compact?: boolean; editing?: number }

function GoogleZones({
  areas,
  drawing,
  reset,
  routing,
  local,
}: {
  areas: Area[]
  drawing?: Drawing
  reset: string
  routing: Routing
  local: () => void
}) {
  const element = useRef<HTMLDivElement>(null)
  const [chart, set] = useState<Chart>()
  const [error, fail] = useState(false)
  useEffect(() => {
    let active = true
    let instance: Chart | undefined
    const el = element.current!
    routing
      .zones()
      .then((create) => {
        if (!active) return
        instance = create(el)
        set(instance)
      })
      .catch(() => {
        if (active) fail(true)
      })
    return () => {
      active = false
      instance?.dispose()
    }
  }, [routing])
  useEffect(() => {
    try {
      chart?.render(areas, drawing, reset)
    } catch {
      fail(true)
    }
  }, [chart, areas, drawing, reset])
  return (
    <div className="street-map" role="region" aria-label="Zone boundaries">
      <div className="zone-google" ref={element} />
      {error ? (
        <button type="button" className="street-info" onClick={local}>
          Google Maps unavailable · Use local map
        </button>
      ) : (
        !chart && <span className="street-info">Loading map…</span>
      )}
    </div>
  )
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
export function ZoneMap({ zones, drawing, reset = '', compact = false, editing }: Props) {
  const { operations, describe, routing } = useDesk()
  const [useGoogle, enable] = useState(true)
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
      {useGoogle && routing ? (
        <GoogleZones
          areas={areas}
          reset={focus}
          drawing={drawing}
          routing={routing}
          local={() => enable(false)}
        />
      ) : (
        <StreetMap
          areas={areas}
          drawing={drawing}
          pins={[]}
          reset={focus}
          compact={compact}
          label="Zone boundaries"
        />
      )}
      {routing && !compact && (
        <button type="button" className="zone-source" onClick={() => enable(!useGoogle)}>
          {useGoogle ? 'Local map' : 'Google Maps'}
        </button>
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
