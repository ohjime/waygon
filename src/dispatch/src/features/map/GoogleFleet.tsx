import { useEffect, useRef, useState } from 'react'
import type { MapPin } from '../../core/models/map.ts'
import type { Routing } from '../../core/repositories/operations.ts'

type Chart = ReturnType<Awaited<ReturnType<Routing['fleet']>>>

export function GoogleFleet({
  routing,
  pins,
  selected,
  reset,
  select,
  local,
  caption,
}: {
  routing: Routing
  pins: MapPin[]
  selected: string
  reset: number
  select: (key: string) => void
  local: () => void
  caption?: string
}) {
  const container = useRef<HTMLDivElement>(null)
  const [chart, set] = useState<Chart>()
  const [failed, fail] = useState(false)
  useEffect(() => {
    const target = container.current!
    let active = true
    let instance: Chart | undefined
    routing
      .fleet()
      .then((create) => {
        if (!active) return
        instance = create(target, select)
        set(instance)
      })
      .catch(() => {
        if (active) fail(true)
      })
    return () => {
      active = false
      instance?.dispose()
    }
  }, [routing, select])
  useEffect(() => {
    try {
      chart?.render(pins, selected, reset)
    } catch {
      fail(true)
    }
  }, [chart, pins, selected, reset])
  return (
    <div className="street-map fleet-google" role="region" aria-label="Driver locations">
      <div className="fleet-canvas" ref={container} />
      {failed ? (
        <button type="button" onClick={local} className="street-info">
          Google Maps unavailable · Use local map
        </button>
      ) : (
        (!chart || caption) && <span className="street-info">{chart ? caption : 'Loading Google Maps…'}</span>
      )}
    </div>
  )
}
