import { useEffect, useState } from 'react'
import { match, when } from '../../core/models/display.ts'
import type { Driver } from '../../core/models/rides.ts'
import { useDesk } from '../../core/ui/desk.tsx'
import { EndShift } from '../../core/ui/EndShift.tsx'
import { Toggle, PageHead } from '../../core/ui/Forms.tsx'
import { State } from '../../core/ui/Status.tsx'
import { StreetMap } from '../../core/ui/StreetMap.tsx'
import { SearchBox } from '../../core/ui/Table.tsx'
import { GoogleFleet } from './GoogleFleet.tsx'
import './live.css'

export function LiveMap() {
  const { board, refresh, showRides, routing } = useDesk()
  const [google, show] = useState(true)
  const [frozen, freeze] = useState<Driver[] | null>(null)
  const [query, search] = useState('')
  const [selected, select] = useState('')
  const [shift, end] = useState<Driver>()
  const [reset, fit] = useState(0)
  // Pausing fixes the viewport data, but a suspended driver must disappear immediately.
  const roster = board?.drivers ?? []
  const visible = frozen ? frozen.filter((d) => roster.some((current) => current.id === d.id)) : roster
  const online = visible.filter((d) => d.online)
  const drivers = visible
    .filter((d) => match(query, d.name, d.vehicle))
    .sort((a, b) => Number(b.online) - Number(a.online))
  const pins = drivers.flatMap((d) => {
    const point = d.location ?? d.lastLocation
    if (!point) return []
    return [
      {
        point,
        key: d.id,
        text: d.name
          .split(' ')
          .slice(0, 2)
          .map((s) => s[0])
          .join('')
          .toUpperCase(),
        title: [d.name, d.vehicle, !d.location && 'Last known · ' + when(point.sampledAt)]
          .filter(Boolean)
          .join(' · '),
        color: !d.location ? '#68727c' : d.busy ? '#a0631f' : '#267747',
      },
    ]
  })
  const caption = frozen
    ? 'Position updates paused'
    : !pins.length
      ? 'No driver locations to show'
      : undefined
  useEffect(() => {
    if (frozen) return
    const timer = setInterval(() => {
      if (!document.hidden) refresh()
    }, 5000)
    return () => clearInterval(timer)
  }, [frozen, refresh])
  return (
    <>
      <PageHead title="Map">
        {routing && (
          <button className="desk-button" type="button" onClick={() => show(!google)}>
            {google ? 'Use local map' : 'Google Maps'}
          </button>
        )}
        <Toggle
          label="Auto-refresh (5 seconds)"
          value={!frozen}
          change={(on) => {
            freeze(on ? null : (board?.drivers ?? []))
            if (on) refresh()
          }}
        />
        <button
          className="desk-button"
          onClick={() => {
            fit((n) => n + 1)
            select('')
          }}
        >
          Zoom to Fit
        </button>
      </PageHead>
      <div className="map-desk">
        {google && routing ? (
          <GoogleFleet
            routing={routing}
            pins={pins}
            selected={selected}
            select={select}
            reset={reset}
            local={() => show(false)}
            caption={caption}
          />
        ) : (
          <StreetMap
            pins={pins}
            selected={selected}
            label="Driver locations"
            reset={String(reset)}
            onPinClick={(id) => select(id)}
            caption={caption}
          />
        )}
        <aside>
          <div className="map-title">
            Drivers Online <strong>{online.length}</strong>
          </div>
          <SearchBox label="Search drivers or vehicles" value={query} change={search} />
          <div className="map-scroll">
            {drivers.map((d) => (
              <section key={d.id}>
                <button
                  type="button"
                  className="map-driver"
                  aria-expanded={d.id === selected}
                  onClick={() => select(d.id === selected ? '' : d.id)}
                >
                  <strong>{d.name}</strong>
                  <State value={!d.online ? 'offline' : d.busy ? 'busy' : 'available'} />
                  <small>
                    {d.vehicle || 'No vehicle'} ·{' '}
                    {d.location
                      ? 'GPS ' + when(d.location.sampledAt)
                      : d.lastLocation
                        ? 'Last known · ' + when(d.lastLocation.sampledAt)
                        : 'No GPS shared'}
                  </small>
                </button>
                {d.id === selected && (
                  <div className="desk-choices">
                    <button className="desk-link" onClick={() => showRides({ driverId: d.id })}>
                      View rides
                    </button>
                    {d.online && (
                      <button className="desk-link" disabled={!!frozen} onClick={() => end(d)}>
                        Take offline
                      </button>
                    )}
                  </div>
                )}
              </section>
            ))}
            {!drivers.length && (
              <div className="desk-empty">
                {visible.length ? 'No matching drivers.' : board ? 'No drivers.' : 'Loading drivers…'}
              </div>
            )}
          </div>
          <p>
            {pins.length} of {drivers.length} shown on map · Gray pins show the last shared position.
          </p>
        </aside>
      </div>
      {shift && <EndShift driver={shift} close={() => end(undefined)} />}
    </>
  )
}
