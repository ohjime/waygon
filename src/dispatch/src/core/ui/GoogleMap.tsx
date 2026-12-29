import { useEffect, useRef, useState } from 'react'
import { useDesk } from './desk.tsx'
import './street.css'

type Chart = { dispose: () => void }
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

// Each surface owns one SDK instance. Draft edits and live board updates
// redraw overlays without loading another map. Dispose even after a failure.
function MapInstance<T extends Chart>({
  label,
  className,
  load,
  draw,
  caption,
  retry,
}: Props<T> & { retry: () => void }) {
  const container = useRef<HTMLDivElement>(null)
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
        set(instance)
      })
      .catch(() => {
        clearTimeout(timeout)
        if (active) fail(true)
      })
    return () => {
      active = false
      clearTimeout(timeout)
      instance?.dispose()
    }
  }, [load])
  useEffect(() => {
    if (!chart || failed) return
    try {
      draw(chart)
    } catch {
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
