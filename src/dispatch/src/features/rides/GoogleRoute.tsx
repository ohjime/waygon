import { useState } from 'react'
import { routeLocations } from '../../core/models/map.ts'
import type { Point, Stop } from '../../core/models/rides.ts'
import type { Routing } from '../../core/repositories/operations.ts'
import { GoogleCanvas, RouteRetry, useGoogleRoute } from '../../core/ui/GoogleTrip.tsx'

type Props = { maps: Routing; stops: Stop[] }
export function GooglePins({ maps, stops, pick }: Props & { pick?: (point: Point) => void }) {
  const { result } = useGoogleRoute(maps, stops, false)
  return <GoogleCanvas maps={maps} data={result?.drawing} pick={pick} />
}

// On New Booking, keep an incomplete draft free of map requests until a
// preview is requested. Opening a saved reservation always starts its map.
function PreviewRoute({ maps, stops }: Props) {
  const [requested, show] = useState(false)
  const { result, retry } = useGoogleRoute(requested ? maps : undefined, stops)
  if (!requested)
    return (
      <button className="desk-link" type="button" onClick={() => show(true)}>
        Preview driving route
      </button>
    )
  const data = result?.route
  return (
    <>
      <div className="ow-google-preview">
        <GoogleCanvas maps={maps} data={result?.drawing} />
      </div>
      {data && (
        <>
          <strong>
            {data.kilometers.toFixed(2)} km · ~{data.minutes} min · No traffic
          </strong>
          {data.warnings.map((message, i) => (
            <p key={i}>{message}</p>
          ))}
        </>
      )}
      {result?.failed && <RouteRetry retry={retry} />}
    </>
  )
}

export function GoogleRoute({ maps, stops }: Props) {
  const points = routeLocations(stops)
  return points ? (
    <div className="ow-google">
      <PreviewRoute key={JSON.stringify(points)} maps={maps} stops={stops} />
    </div>
  ) : null
}
