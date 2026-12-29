import { memo, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import type { Board, RideRow } from '../../core/models/rides.ts'
import type { Routing } from '../../core/repositories/operations.ts'
import { useDesk } from '../../core/ui/desk.tsx'
import mapsLogo from '../../core/ui/google-maps.svg'
import { placeFallback } from '../../core/models/places.ts'
import { rowStatus, rowStatusKey } from './format.ts'
import {
  clampWidth,
  columns,
  maxWidth,
  minWidth,
  resized,
  type ColumnName,
  type ColumnView,
} from './columns.ts'

type Preview = { name: ColumnName; width: number }
export type RowAddresses = { version: number; pickup?: string; destination?: string }
type TableData = {
  board: Board | null
  addresses: ReadonlyMap<string, RowAddresses>
  selected?: string
  onOpen: (id: string) => void
}

function landmarkId(row: RideRow, column: ColumnName) {
  if (column === 'Pick-Up') return row.pickupLandmarkId
  if (column === 'Drop-Off') return row.destinationLandmarkId
}

export function RideTable({
  board,
  addresses,
  selected,
  onOpen,
  columnView,
  loadMore,
  loading,
  failed,
  filtered,
  reset,
}: TableData & {
  columnView: ColumnView
  loadMore: () => void
  loading: boolean
  failed: boolean
  filtered: boolean
  reset: () => void
}) {
  const { routing } = useDesk()
  const viewport = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const { layout, width, change } = columnView
  const [preview, setPreview] = useState<Preview>()
  const visible = useMemo(() => layout.order.filter((name) => !layout.hidden.includes(name)), [layout])
  const size = (name: ColumnName) => (preview?.name === name ? preview.width : width(name))
  const total = visible.reduce((sum, name) => sum + size(name), 0)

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
      <table aria-label="Rides" aria-busy={loading} style={{ width: total }}>
        <colgroup>
          {visible.map((name) => (
            <col key={name} data-column={name} style={{ width: size(name) }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {visible.map((name) => (
              <th key={name} scope="col" aria-label={name}>
                {name}
                {routing && (name === 'Pick-Up' || name === 'Drop-Off') && board?.rows.some(row => landmarkId(row, name)) && (
                  <img className="ow-column-attribution" src={mapsLogo} alt="Google Maps" />
                )}
                <ResizeHandle
                  name={name}
                  width={size(name)}
                  preview={setPreview}
                  commit={(px) => change(resized(layout, name, px))}
                />
              </th>
            ))}
          </tr>
        </thead>
        <RideRows board={board} addresses={addresses} visible={visible} selected={selected} onOpen={onOpen} />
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
            'No active rides. Choose a different status or open New Booking.'
          )}
        </div>
      )}
      {board?.more && <div ref={end} className="ow-load-edge" />}
    </div>
  )
}

// Pointer moves only update the column tracks and header, even after paging in many rides.
const RideRows = memo(function RideRows({
  board,
  addresses,
  visible,
  selected,
  onOpen,
}: TableData & { visible: ColumnName[] }) {
  const { routing } = useDesk()
  const offline = new Set(board?.drivers.filter((d) => !d.online).map((d) => d.id))
  return (
    <tbody>
      {board?.rows.map((row) => (
        <tr
          key={row.id}
          data-selected={selected === row.id}
          data-status={rowStatusKey(row)}
          onClick={() => onOpen(row.id)}
        >
          {visible.map((name) => {
            const id = landmarkId(row, name)
            const raw = columns[name][1](row)
            const value = id ? placeFallback(raw) : raw
            if (routing && id) {
              const recent = addresses.get(row.id)
              const saved = recent?.version === row.version ? recent : undefined
              const label = name === 'Pick-Up' ? saved?.pickup : saved?.destination
              return label ? (
                <td key={name} data-column={name} title={label}>{label}</td>
              ) : (
                <LandmarkCell key={name + id} column={name} id={id} maps={routing} fallback={value} />
              )
            }
            const isOffline = name === 'Driver' && row.billing === 'open' && offline.has(row.driverId)
            const pending = name === 'Driver' && row.pending
            const title = [value, isOffline && 'Driver offline', pending && 'Awaiting driver app receipt']
              .filter(Boolean)
              .join(' · ')
            return (
              <td key={name} title={title} data-column={name}>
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
  )
})

// The board never fetches a place on mount, refresh or scroll. A historical
// Google-only business may still have just the operator's original text.
function LandmarkCell({ column, id, maps, fallback }: {
  column: ColumnName
  id: string
  maps: Routing
  fallback: string
}) {
  const [attempt, request] = useState(0)
  const [result, set] = useState<{ maps: Routing; label?: string }>()
  useEffect(() => {
    if (!attempt) return
    return maps.showLandmark(id, label => set({ maps, label }))
  }, [maps, id, attempt])
  const loaded = result?.maps === maps
  const address = maps.label(id) ?? (loaded && result.label)
  const pending = !!attempt && !loaded
  const action = loaded ? 'Retry' : 'Show full'
  return (
    <td data-column={column} title={address || fallback}>
      {address || (
        <button
          type="button"
          className="desk-link"
          aria-label={action + ' ' + column + ' address'}
          disabled={pending}
          onClick={(event) => {
            event.stopPropagation()
            set(undefined)
            request(n => n + 1)
          }}
        >
          {pending ? 'Loading place…' : loaded ? 'Retry · ' + fallback :
            fallback === 'Place name unavailable' ? 'Show full address' : fallback}
        </button>
      )}
    </td>
  )
}

function ResizeHandle({
  name,
  width,
  preview,
  commit,
}: {
  name: ColumnName
  width: number
  preview: (size?: Preview) => void
  commit: (width?: number) => void
}) {
  const drag = useRef<{ id: number; x: number; width: number } | null>(null)
  function move(event: PointerEvent, done = false) {
    const start = drag.current
    if (!start || start.id !== event.pointerId) return
    const px = clampWidth(start.width + event.clientX - start.x)
    if (!done) return preview({ name, width: px })
    drag.current = null
    preview()
    if (start.width !== px) commit(px)
  }
  function cancel() {
    if (!drag.current) return
    drag.current = null
    preview()
  }
  return (
    <span
      role="separator"
      tabIndex={0}
      aria-label={'Resize ' + name}
      aria-orientation="vertical"
      aria-valuemin={minWidth}
      aria-valuemax={maxWidth}
      aria-valuenow={width}
      aria-valuetext={width + ' pixels'}
      className="ow-resize"
      title="Drag or use the arrow keys to resize. Double-click or press Home to reset."
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return
        e.preventDefault()
        e.currentTarget.focus({ preventScroll: true })
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { id: e.pointerId, x: e.clientX, width }
      }}
      onPointerMove={(e) => move(e)}
      onPointerUp={(e) => move(e, true)}
      onLostPointerCapture={cancel}
      onPointerCancel={cancel}
      onDoubleClick={() => commit()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') return cancel()
        if (drag.current || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
        e.preventDefault()
        if (e.key === 'Home') commit()
        else if (e.key === 'End') commit(maxWidth)
        else commit(width + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 20 : 5))
      }}
    />
  )
}
