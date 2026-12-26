import { useEffect, useRef, useState } from 'react'
import { routeLocations } from '../../core/models/map.ts'
import type { Stop } from '../../core/models/rides.ts'
import type { Routing } from '../../core/repositories/operations.ts'

type Preview = Awaited<ReturnType<Routing['route']>>
type Props = { maps: Routing; stops: Stop[] }

function MapResult({ data }: { data: Preview }) {
  const map = useRef<HTMLDivElement>(null)
  const [failed, fail] = useState(false)
  useEffect(() => {
    const el = map.current!
    let dispose: (() => void) | undefined
    try {
      dispose = data.display(el)
    } catch {
      fail(true)
    }
    return () => {
      dispose?.()
      el.replaceChildren()
    }
  }, [data])
  if (failed) return <p role="alert">Map unavailable</p>
  return (
    <>
      <div className="ow-google-map" ref={map} role="region" aria-label="Google driving route" />
      <strong>
        {data.kilometers.toFixed(2)} km · ~{data.minutes} min · No traffic
      </strong>
      {data.warnings.map((warning, i) => (
        <p key={i}>{warning}</p>
      ))}
    </>
  )
}

// A route is requested only on a click. This component is keyed to the
// ordered waypoints, so changing a stop also discards an outstanding result.
function PreviewRoute({ maps, stops }: Props) {
  const [data, set] = useState<Preview>()
  const [busy, wait] = useState(false)
  const [error, fail] = useState(false)
  const locations = routeLocations(stops)
  async function show() {
    if (!locations || busy) return
    wait(true)
    fail(false)
    try {
      set(await maps.route(locations))
    } catch {
      fail(true)
    } finally {
      wait(false)
    }
  }
  return (
    <>
      {data ? (
        <MapResult data={data} />
      ) : locations ? (
        <button className="desk-link" type="button" onClick={show} disabled={busy}>
          {busy ? 'Finding route…' : 'Preview driving route'}
        </button>
      ) : (
        <p>Choose a suggestion for each stop to preview the drive.</p>
      )}
      {error && <p role="alert">No route available. Check the stops or try the local map.</p>}
    </>
  )
}

export function GoogleRoute({ maps, stops }: Props) {
  return (
    <div className="ow-google">
      <PreviewRoute key={JSON.stringify(stops)} maps={maps} stops={stops} />
      <p>
        Google Maps receives address searches and selected route points.{' '}
        <a target="_blank" rel="noopener noreferrer" href="https://www.google.com/intl/en/help/terms_maps/">
          Terms
        </a>{' '}
        ·{' '}
        <a target="_blank" rel="noopener noreferrer" href="https://policies.google.com/privacy">
          Privacy
        </a>
      </p>
    </div>
  )
}
