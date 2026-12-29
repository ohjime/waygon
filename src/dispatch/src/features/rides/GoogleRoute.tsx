import { useState } from 'react'
import type { TripRouteData } from './useTripRoute.ts'
import type { Point, Stop } from '../../core/models/rides.ts'
import type { Routing } from '../../core/repositories/operations.ts'
import { GoogleCanvas, useGoogleRoute } from '../../core/ui/GoogleTrip.tsx'

type Props = { maps: Routing; stops: Stop[] }
export function GooglePins({ maps, stops, pick }: Props & { pick?: (point: Point) => void }) {
  const { result } = useGoogleRoute(maps, stops, false)
  return <GoogleCanvas maps={maps} data={result?.drawing} pick={pick} />
}

// The map is optional. Expanding it draws the already priced itinerary.
export function GoogleRoute({ maps, route }: { maps: Routing; route: TripRouteData }) {
  const [shown, show] = useState(false)
  return (
    <div className="ow-google">
      <button className="desk-link" type="button" aria-expanded={shown} onClick={() => show(!shown)}>
        {shown ? 'Hide driving route' : 'Preview driving route'}
      </button>
      {shown && (
        <div className="ow-google-preview">
          <GoogleCanvas maps={maps} data={route.result?.drawing} />
        </div>
      )}
      {route.result?.route?.warnings.map((message, i) => (
        <p key={i}>{message}</p>
      ))}
    </div>
  )
}
