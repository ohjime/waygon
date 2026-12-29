import { useEffect, useRef, useState } from 'react'
import { useDesk } from './desk.tsx'
import './street.css'

type Chart = { dispose: (reusable: boolean) => void }
type Props<T extends Chart> = {
  label: string
  className: string
  load: () => Promise<(target: HTMLElement) => T>
  draw: (chart: T) => void
  caption?: string
}

// Keep the map region in place while loading. A retry never selects a
// different provider or resets the form around it.
export function MapStatus({ label, retry }: { label: string; retry?: () => void }) {
  const { retryMaps } = useDesk()
  const again = retry ?? retryMaps
  return (
    <div className="street-map map-status" role="region" aria-label={label} aria-busy={!again}>
      {again ? (
        <button type="button" onClick={again} className="desk-link">
          Map unavailable · Retry
        </button>
      ) : (
        <span role="status">Loading map…</span>
      )}
    </div>
  )
}

export function GoogleMap<T extends Chart>(props: Props<T>) {
  const [attempt, retry] = useState(0)
  return <MapInstance key={attempt} {...props} retry={() => retry((n) => n + 1)} />
}

// Draft edits and live board updates only redraw overlays. A map that failed
// during drawing must not be offered to a retry or the next reservation.
function MapInstance<T extends Chart>({
  label,
  className,
  load,
  draw,
  caption,
  retry,
}: Props<T> & { retry: () => void }) {
  const container = useRef<HTMLDivElement>(null)
  const activeChart = useRef<T | null>(null)
  const [chart, set] = useState<T>()
  const [failed, fail] = useState(false)
  useEffect(() => {
    let active = true
    let instance: T | undefined
    const timeout = setTimeout(() => {
      active = false
      fail(true)
    }, 10_000)
    load()
      .then((create) => {
        if (!active) return
        clearTimeout(timeout)
        instance = create(container.current!)
        activeChart.current = instance
        set(instance)
      })
      .catch(() => {
        clearTimeout(timeout)
        if (active) fail(true)
      })
    return () => {
      active = false
      clearTimeout(timeout)
      const reusable = activeChart.current === instance
      activeChart.current = null
      instance?.dispose(reusable)
    }
  }, [load])
  useEffect(() => {
    // A changed loader can release a map before the next drawing effect runs.
    if (!chart || failed || chart !== activeChart.current) return
    try {
      draw(chart)
    } catch {
      activeChart.current = null
      fail(true)
    }
  }, [chart, draw, failed])
  if (failed) return <MapStatus label={label} retry={retry} />
  return (
    <div className="street-map" role="region" aria-label={label} aria-busy={!chart}>
      <div className={'google-canvas ' + className} ref={container} />
      {(!chart || caption) && <span className="street-info">{chart ? caption : 'Loading map…'}</span>}
    </div>
  )
}
