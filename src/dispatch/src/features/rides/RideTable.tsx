import { useEffect, useRef } from 'react'
import type { Board, RideRow } from '../../core/models/rides.ts'
import { rideDay, rideTime, rowStatus, rowStatusKey, timeZone } from './format.ts'

// Minimum widths keep all default columns visible beside the expanded rail at 1280px.
// The fixed-layout table shares any extra room across the visible columns.
export const columns = [
  ['Reservation', 108, (r: RideRow) => r.id],
  ['Date', 78, (r: RideRow) => rideDay(r.pickupAt)],
  ['Time', 72, (r: RideRow) => rideTime(r.pickupAt)],
  ['Timezone', 148, (r: RideRow) => timeZone(r.pickupAt)],
  ['Pick-Up', 144, (r: RideRow) => r.pickup],
  ['Drop-Off', 144, (r: RideRow) => r.destination || '—'],
  ['Passengers', 115, (r: RideRow) => '(' + r.passengers + ') ' + r.passenger],
  ['Driver', 84, (r: RideRow) => r.driverName || 'Unassigned'],
  ['Service', 84, (r: RideRow) => r.service],
  ['Account', 80, (r: RideRow) => r.account || 'Personal'],
  [
    'Payment',
    71,
    (r: RideRow) =>
      r.billing === 'open'
        ? r.pendingEstimate
          ? 'Fare pending'
          : r.payment
        : r.billing === 'closed'
          ? 'Closed'
          : 'Void',
  ],
  ['Status', 88, rowStatus],
] as const

export function RideTable({
  board,
  selected,
  onOpen,
  hidden,
  loadMore,
  loading,
  failed,
  filtered,
  reset,
}: {
  board: Board | null
  selected?: string
  onOpen: (id: string) => void
  hidden: string[]
  loadMore: () => void
  loading: boolean
  failed: boolean
  filtered: boolean
  reset: () => void
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const offline = new Set(board?.drivers.filter((d) => !d.online).map((d) => d.id))
  const visible = columns.filter(([name]) => !hidden.includes(name))

  useEffect(() => {
    if (!end.current || failed || loading) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        observer.disconnect()
        loadMore()
      },
      { root: viewport.current, rootMargin: '0px 0px 96px' },
    )
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [loadMore, loading, failed, board?.more])

  return (
    <div className="ow-table-window" ref={viewport}>
      <table aria-label="Rides" aria-busy={loading}>
        <colgroup>
          {visible.map(([name, width]) => (
            <col key={name} data-column={name} width={width} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {visible.map(([name]) => (
              <th key={name} scope="col">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {board?.rows.map((row) => (
            <tr
              key={row.id}
              data-selected={selected === row.id}
              data-status={rowStatusKey(row)}
              onClick={() => onOpen(row.id)}
            >
              {visible.map(([name, , format]) => {
                const value = format(row)
                const isOffline = name === 'Driver' && row.billing === 'open' && offline.has(row.driverId)
                const pending = name === 'Driver' && row.pending
                const title = [value, isOffline && 'Driver offline', pending && 'Awaiting driver app receipt']
                  .filter(Boolean)
                  .join(' · ')
                return (
                  <td key={name} title={title}>
                    {name === 'Reservation' ? (
                      <button type="button" aria-haspopup="dialog" aria-description={rowStatus(row)}>
                        {value}
                      </button>
                    ) : (
                      value
                    )}
                    {pending && (
                      <span
                        role="img"
                        className="ow-pending"
                        title="Awaiting driver app receipt"
                        aria-label="Awaiting driver app receipt"
                      >
                        {' '}
                        ◷
                      </span>
                    )}
                    {isOffline && <span role="img" aria-label="Driver offline" className="ow-offline" />}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {!board?.rows.length && !failed && (
        <div className="ow-empty" role="status">
          {loading ? (
            'Loading rides…'
          ) : filtered ? (
            <>
              No matching rides. <button onClick={reset}>Clear filters</button>
            </>
          ) : (
            'No rides yet. Choose New Booking to schedule the first ride.'
          )}
        </div>
      )}
      {board?.more && <div ref={end} className="ow-load-edge" />}
    </div>
  )
}
