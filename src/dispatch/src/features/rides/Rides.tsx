import { flushSync } from 'react-dom'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { allowNavigation, useDraftGuard, interrupted, clearInterrupted } from '../../core/ui/guard.ts'
import { Dialog } from '../../core/ui/Dialog.tsx'
import { DeskContext, type Desk } from '../../core/ui/desk.tsx'
import { pageFromHash, ridesPages, type Page } from '../../core/models/navigation.ts'
import { serviceDefaults, type Operations } from '../../core/repositories/operations.ts'
import { useLiveRead } from '../../core/ui/useLiveRead.ts'
import '../../core/ui/desk.css'
import type { Draft, Revision, Search } from '../../core/models/rides.ts'
import type { RideRepository } from '../../core/repositories/rides.ts'
import { useActivitySound, ActivityLinks, Threads } from './Activity.tsx'
import { Booking } from './Booking.tsx'
import { AccountMenu } from './AccountMenu.tsx'
import { Controls, Roster, Sidebar, Popup, narrowScreen } from './Controls.tsx'
import { allRides, mergeSearch, newDraft, repeatBooking } from './format.ts'
import { columnWidth, loadLayout, saveLayout, type ColumnView } from './columns.ts'
import { RideTable } from './RideTable.tsx'
import { Reservation } from './Reservation.tsx'
import type { Guard, NextStep, SavedAction } from './useSave.ts'
import { useBoard } from './useBoard.ts'
import './rides.css'
import './booking.css'
import './reservation.css'
import './interactions.css'

type Panel =
  | { kind: 'booking'; draft: Draft; prefilled: boolean }
  | { kind: 'trip'; id: string; messages?: boolean }
type Props = {
  route: string
  boardSearch?: Search
  visitBoard: (page: Page, search?: Search) => boolean
  operations: Operations
  children: ReactNode
  repository: RideRepository
  onSignOut: () => Promise<boolean>
  onExpired: () => void
}
type Success = { action: SavedAction; ride: Revision }
type RowAddresses = { version: number; pickup?: string; destination?: string }

export function Rides({
  repository,
  onExpired,
  onSignOut,
  operations,
  route,
  boardSearch,
  visitBoard,
  children,
}: Props) {
  const { page, id: detail } = pageFromHash(route)
  const {
    board,
    filters,
    search,
    pending,
    more,
    live,
    error,
    refresh,
    revision,
    activityRevision,
    handleError,
  } = useBoard(repository, onExpired)
  const [lookups, load] = useState(0)
  const [message, notify] = useState('')
  const [activity, showActivity] = useState(false)
  const { value: references, error: refError } = useLiveRead(operations.references, lookups, handleError)
  const {
    value: routing,
    pending: checkingMaps,
    retry: retryMaps,
  } = useLiveRead(operations.maps, 0, handleError)
  const { value: activityData, error: activityError } = useLiveRead(
    operations.activity,
    activityRevision,
    handleError,
  )
  useActivitySound(references?.settings.alerts, activityData, activityData?.unconfirmed)
  const reload = useCallback(() => {
    load((n) => n + 1)
    refresh()
  }, [refresh])
  const boardPage = !!ridesPages[page]
  useLayoutEffect(() => {
    const status = ridesPages[page]
    if (status) search(boardSearch ?? { ...allRides, status })
    load((n) => n + 1)
  }, [page, search, boardSearch])
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => notify(''), 5500)
    return () => clearTimeout(timer)
  }, [message])
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) load((n) => n + 1)
    }, 60000)
    return () => clearInterval(timer)
  }, [])
  const showRides = useCallback(
    (patch: Partial<Search>) => {
      const target =
        (Object.keys(ridesPages) as Page[]).find((p) => ridesPages[p] === patch.status) ?? 'rides/all'
      const next = { ...allRides, ...patch }
      if (target === page) search(next)
      else visitBoard(target, next)
    },
    [page, search, visitBoard],
  )
  const filterRides = useCallback(
    (patch: Partial<Search>) => {
      const next = mergeSearch(filters, patch)
      if (next.status !== filters.status) showRides(next)
      else search(patch)
    },
    [filters, search, showRides],
  )
  const [logout, setLogout] = useState<'ready' | 'busy' | 'failed'>('ready')
  const [notice, setNotice] = useState<Success | null>(null)
  const [sequence, advance] = useState(0)
  const [panel, setPanel] = useState<Panel | null>(null)
  // Clear search sessions, tokens and coordinates when leaving a drawer.
  useLayoutEffect(() => () => routing?.clearPlaces(), [panel, routing])
  const [addresses, setAddresses] = useState(() => new Map<string, RowAddresses>())
  const [roster, setRoster] = useState(false)
  const [saving, setSaving] = useState(false)
  const [guard, setGuard] = useState<Guard>(null)
  useDraftGuard(!!guard, saving, guard === 'uncertain')
  const [recheck, mark] = useState(interrupted)
  const [discard, setDiscard] = useState(false)
  const reservationForm = useRef<HTMLFormElement>(null)
  const unsaved = panel?.kind === 'trip' && (guard === 'dirty' || guard === 'stale')
  function updateBeforeClose() {
    // Release modal focus before native validation and submit the reviewed
    // values synchronously, before the next keystroke can change the form.
    flushSync(() => setDiscard(false))
    reservationForm.current?.requestSubmit()
  }
  const [compact, setCompact] = useState(() => window.matchMedia(narrowScreen).matches)
  const [collapsed, setCollapsed] = useState(compact)
  useEffect(() => {
    const screen = window.matchMedia(narrowScreen)
    const sync = () => {
      setCompact(screen.matches)
      setCollapsed(screen.matches)
    }
    screen.addEventListener('change', sync)
    return () => screen.removeEventListener('change', sync)
  }, [])
  const [layout, setLayout] = useState(loadLayout)
  const columnView: ColumnView = {
    layout,
    change(next) {
      setLayout(next)
      saveLayout(next)
    },
    width: (name) => layout.widths[name] ?? columnWidth(name, compact),
  }
  const drivers = board?.drivers ?? []
  const online = drivers.filter((driver) => driver.online).length
  const driverLabel = online === 1 ? 'driver' : 'drivers'
  const filtered = Object.keys(allRides).some(
    (k) => filters[k as keyof typeof filters] !== allRides[k as keyof typeof filters],
  )
  const open = (id: string) => setPanel({ kind: 'trip', id })
  function newBooking() {
    if (!board) {
      refresh()
      return
    }
    const services = references?.services ?? []
    return serviceDefaults(newDraft(board.fleetNow), services.find((r) => !r.data.corporate) ?? services[0])
  }
  function book(input?: Draft) {
    const draft = input ?? newBooking()
    if (draft) setPanel({ kind: 'booking', draft, prefilled: !!input })
  }
  // Loading or failing to load Google must never opt the fleet into the
  // development provider. Wait for the fleet preference before loading an SDK.
  const localMaps = references?.settings.useLocalMaps === true
  // Retain selected labels on this board only, for the revision just saved.
  // Never fetch every row from Google or write display labels into the booking.
  useLayoutEffect(() => setAddresses(new Map()), [route, localMaps, routing])
  const displayBoard =
    !localMaps && board && addresses.size
      ? {
          ...board,
          rows: board.rows.map((row) => {
            const entry = addresses.get(row.id)
            if (entry?.version !== row.version) return row
            return {
              ...row,
              pickup: entry.pickup ?? row.pickup,
              destination: entry.destination ?? row.destination,
            }
          }),
        }
      : board
  const desk: Desk = {
    page,
    localMaps,
    routing: references && !localMaps ? routing : null,
    retryMaps:
      !references && refError ? reload : !routing && !checkingMaps && !localMaps ? retryMaps : undefined,
    detail,
    operations,
    references,
    board,
    revision,
    refresh,
    reload,
    describe: handleError,
    book,
    open,
    notify,
    showRides,
    visitPage: visitBoard,
    newBooking,
  }
  useLayoutEffect(() => {
    setPanel(null)
    setGuard(null)
    setDiscard(false)
    setRoster(false)
    showActivity(false)
  }, [route])
  function dismiss() {
    if (guard === 'uncertain') refresh()
    setPanel(null)
    setGuard(null)
    setDiscard(false)
  }
  function close() {
    if (saving) return
    if (guard) setDiscard(true)
    else dismiss()
  }

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 7000)
    return () => clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    if (logout !== 'failed') return
    const dismiss = setTimeout(() => setLogout('ready'), 7000)
    return () => clearTimeout(dismiss)
  }, [logout])

  async function signOut() {
    if (logout === 'busy' || !allowNavigation()) return
    setLogout('busy')
    if (!(await onSignOut())) setLogout('failed')
  }

  const drawerProps = {
    drivers,
    repository,
    handleError,
    close,
    saving,
    setSaving,
    setGuard,
    saved(ride: Revision, action: Success['action'], next?: NextStep, draft?: Draft) {
      const booking = draft?.booking
      if (!localMaps && routing && booking?.landmarkIds?.length) {
        const label = (id?: string) =>
          id && booking.landmarkIds?.includes(id) ? routing.label(id) : undefined
        const visible = new Map<string, RowAddresses>()
        for (const row of board?.rows ?? []) {
          const entry = addresses.get(row.id)
          if (entry?.version === row.version) visible.set(row.id, entry)
        }
        visible.set(ride.id, {
          version: ride.version,
          pickup: label(booking.pickupPlaceId),
          destination: label(booking.destinationPlaceId),
        })
        setAddresses(visible)
      }
      dismiss()
      setNotice({ ride, action })
      if (next === 'edit') open(ride.id)
      else if (next && draft) {
        advance((n) => n + 1)
        book(repeatBooking(draft, next === 'return'))
        notify(
          ride.id +
            ' booked. Review the ' +
            (next === 'return' ? 'return trip' : 'copy') +
            ' before booking it separately.',
        )
      }
      reload()
    },
  }
  function banner() {
    if (logout === 'failed') return <span role="alert">Couldn’t log out. Please try again.</span>
    if (error)
      return (
        <>
          <span role="alert">Rides unavailable. Data may be stale.</span>
          <button onClick={refresh}>Retry</button>
        </>
      )
    if (recheck)
      return (
        <button
          type="button"
          onClick={() => {
            clearInterrupted()
            mark(false)
          }}
        >
          A prior save may have succeeded. Check records before repeating it. · Dismiss
        </button>
      )
    if (message) return <span role="status">{message}</span>
    if (refError)
      return (
        <>
          <span role="alert">Fleet settings unavailable</span>
          <button onClick={reload}>Retry</button>
        </>
      )
    if (notice)
      return (
        <div role="status">
          <button onClick={() => open(notice.ride.id)}>
            ✓ {notice.ride.id} {notice.action}
            {board?.rows.some(
              (r) =>
                r.id === notice.ride.id &&
                r.version === notice.ride.version &&
                r.billing === 'open' &&
                r.pendingEstimate,
            ) && ' · Fare pending'}{' '}
            · View reservation
          </button>
        </div>
      )
    if (!board) return 'Loading rides…'
    return live ? null : 'Reconnecting…'
  }

  return (
    <DeskContext.Provider value={desk}>
      <main
        className="ow-rides"
        data-collapsed={collapsed}
        aria-label={boardPage ? 'Rides' : 'Dispatch workspace'}
      >
        <div className="ow-notice" aria-live="polite" aria-atomic="true">
          {banner()}
        </div>
        <Sidebar onBook={() => book()} collapsed={collapsed} onCollapse={() => setCollapsed(!collapsed)} />
        <header className="ow-bar">
          <h1>
            Royal Wagon Accessible Inc. / <span>GST Number (701684128)</span>
          </h1>
          {board && (
            <nav className="ow-presence" aria-label="Fleet status">
              <ActivityLinks activity={activityData} />
              {board.unconfirmed > 0 && references?.settings.alerts.overdue !== false && (
                <button className="ow-warning" onClick={() => showRides({ status: 'pending' })}>
                  {board.unconfirmed} awaiting driver receipt
                </button>
              )}
              <button onClick={() => setRoster(true)} aria-label={online + ' ' + driverLabel + ' online'}>
                <span>
                  {online} <span className="ow-drivers">{driverLabel} </span>online
                </span>
              </button>
            </nav>
          )}
          <AccountMenu signOut={signOut} busy={logout === 'busy'} />
        </header>
        {boardPage ? (
          <>
            <Controls value={filters} search={filterRides} drivers={drivers} columnView={columnView} />
            <RideTable
              key={JSON.stringify(filters)}
              board={displayBoard}
              loading={pending}
              failed={error}
              columnView={columnView}
              selected={panel?.kind === 'trip' ? panel.id : undefined}
              onOpen={open}
              loadMore={more}
              filtered={filtered}
              reset={() => showRides(allRides)}
            />
          </>
        ) : (
          <section className="desk-page" key={page}>
            {children}
          </section>
        )}
        <button className="ow-chat" onClick={() => showActivity(true)} aria-label="Messages">
          {!!activityData?.needsReply && references?.settings.alerts.messages && (
            <span>{activityData.needsReply}</span>
          )}
          <svg viewBox="0 0 24 24" width="23" height="23" aria-hidden="true">
            <path fill="currentColor" d="M4 2h16q2 0 2 3v17l-5-2H4q-2 0-2-2V4q0-2 2-2" />
            <path d="M6 14q6 4 12 0" fill="none" stroke="#117e83" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
        </button>
        {activity && (
          <Threads
            activity={activityData}
            error={activityError}
            close={() => showActivity(false)}
            open={(id) => setPanel({ kind: 'trip', id, messages: true })}
          />
        )}
        {roster && (
          <Roster
            drivers={drivers}
            close={() => setRoster(false)}
            filter={(driverId) => {
              showRides({ driverId })
              setRoster(false)
            }}
          />
        )}
        {panel && (
          <Dialog
            key={panel.kind + sequence}
            side={panel.kind === 'booking' ? 'left' : 'right'}
            className={panel.kind === 'trip' ? 'ow-reservation' : undefined}
            label={panel.kind === 'booking' ? 'New Booking' : 'Reservation'}
            title={panel.kind === 'booking' ? 'New Booking' : 'Reservation: ' + panel.id}
            closeLabel={panel.kind === 'booking' ? 'Close new booking' : 'Close reservation'}
            close={close}
            busy={saving}
          >
            {panel.kind === 'booking' ? (
              <Booking {...drawerProps} initial={panel.draft} prefilled={panel.prefilled} />
            ) : (
              <Reservation
                form={reservationForm}
                initialMessages={panel.messages}
                key={panel.id}
                {...drawerProps}
                id={panel.id}
                revision={revision}
              />
            )}
          </Dialog>
        )}
        {discard && (
          <Popup
            title={
              guard === 'uncertain'
                ? 'Close without confirmation?'
                : unsaved
                  ? 'Unsaved changes'
                  : 'Discard booking draft?'
            }
            close={() => setDiscard(false)}
          >
            <p>
              {guard === 'uncertain'
                ? 'The change may already be saved. Check the board before entering it again.'
                : guard === 'stale'
                  ? 'This trip changed while you were editing. Go back to review it or discard your edits.'
                  : unsaved
                    ? 'Would you like to update this reservation before closing?'
                    : 'This booking hasn’t been saved. Discarding the draft will clear its trip details.'}
            </p>
            <div className="ow-popup-actions">
              <button onClick={() => setDiscard(false)}>
                {unsaved || guard === 'uncertain' ? 'Go back' : 'Keep editing'}
              </button>
              <button className="ow-danger" onClick={dismiss}>
                {guard === 'uncertain' ? 'Close anyway' : unsaved ? 'Discard changes' : 'Discard draft'}
              </button>
              {unsaved && guard === 'dirty' && (
                <button type="button" onClick={updateBeforeClose}>
                  Update
                </button>
              )}
            </div>
          </Popup>
        )}
      </main>
    </DeskContext.Provider>
  )
}
