import { useEffect, useRef, useState } from 'react'
import { routeLocations } from '../../core/models/map.ts'
import type { Stop } from '../../core/models/rides.ts'
import type { Routing } from '../../core/repositories/operations.ts'

type Preview = Awaited<ReturnType<Routing['route']>>
type Props = { maps: Routing; stops: Stop[]; link: (index: number, placeId?: string) => void }
function label(index: number, count: number) {
  return index === 0 ? 'Pickup' : index === count - 1 ? 'Destination' : 'Stop ' + index
}

function Search({ maps, pick }: { maps: Routing; pick: (placeId: string) => void }) {
  const container = useRef<HTMLDivElement>(null)
  const selected = useRef(pick)
  const [error, fail] = useState(false)
  useEffect(() => {
    selected.current = pick
  }, [pick])
  useEffect(() => {
    let active = true
    const node = container.current!
    const report = () => {
      if (active) fail(true)
    }
    maps
      .search((id) => {
        if (active) selected.current(id)
      }, report)
      .then((element) => {
        if (active) node.replaceChildren(element)
      })
      .catch(report)
    return () => {
      active = false
      node.replaceChildren()
    }
  }, [maps])
  return (
    <>
      <div
        ref={container}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.preventDefault()
        }}
      />
      {error && <p role="alert">Place search unavailable. You can keep using manual addresses.</p>}
    </>
  )
}

function MapResult({ data }: { data: Preview }) {
  const map = useRef<HTMLDivElement>(null)
  const [failed, fail] = useState(false)
  useEffect(() => {
    const el = map.current!
    try {
      data.display(el)
    } catch {
      fail(true)
    }
    return () => {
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
function PreviewRoute({ maps, stops }: Omit<Props, 'link'>) {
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
        <p>Link a place or set a local pin for each address to preview the route.</p>
      )}
      {error && <p role="alert">No route available. Check the stops or try the local map.</p>}
    </>
  )
}

export function GoogleRoute({ maps, stops, link }: Props) {
  const [selected, select] = useState(0)
  const index = Math.min(selected, stops.length - 1)
  const stop = stops[index]
  return (
    <div className="ow-google">
      <div className="ow-route-actions">
        <b>Google Maps</b>
        <select aria-label="Address to link" value={index} onChange={(e) => select(Number(e.target.value))}>
          {stops.map((s, i) => (
            <option value={i} key={i}>
              {label(i, stops.length)}
              {s.placeId ? ' ✓' : ''}
            </option>
          ))}
        </select>
        {stop.placeId && (
          <button className="desk-link" type="button" onClick={() => link(index)}>
            Unlink
          </button>
        )}
      </div>
      <p>
        {stop.address.trim()
          ? 'Select a match for the address above. Only the place ID is saved, replacing any local pin.'
          : 'Enter the reservation address above first.'}
      </p>
      {!!stop.address.trim() && (
        <Search key={index + '|' + stop.address} maps={maps} pick={(id) => link(index, id)} />
      )}
      <PreviewRoute key={JSON.stringify(stops)} maps={maps} stops={stops} />
      <p>
        Google receives searches and route points. Estimates are for reference only.{' '}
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
