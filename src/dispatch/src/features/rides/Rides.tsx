import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { keepOpen, allowNavigation, useDraftGuard, interrupted, clearInterrupted } from '../../core/ui/guard.ts'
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
import { RideTable } from './RideTable.tsx'
import { Reservation } from './Reservation.tsx'
import type { Guard, NextStep } from './useSave.ts'
import { useBoard } from './useBoard.ts'
import './rides.css'
import './booking.css'
import './reservation.css'
import './interactions.css'

type Panel = { kind: 'booking'; draft: Draft } | { kind: 'trip'; id: string; messages?: boolean }
type Props = {
  route: string
  boardSearch?: Search
  visitBoard: (page: Page, search: Search) => void
  operations: Operations
  children: ReactNode
  repository: RideRepository
  onSignOut: () => Promise<boolean>
  onExpired: () => void
}
type Success = { action: 'booked' | 'updated' | 'canceled'; ride: Revision }

function Drawer({
  panel,
  onClose,
  children,
}: {
  panel: Panel
  onClose: () => void
  children: React.ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const backdrop = useRef(false)
  const booking = panel.kind === 'booking'
  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  return (
    <dialog
      ref={dialog}
      onClose={keepOpen}
      className="ow-drawer"
      data-side={booking ? 'left' : 'right'}
      aria-label={booking ? 'New Booking' : 'Reservation'}
      onCancel={(event) => {
        if (event.target === event.currentTarget) {
          event.preventDefault()
          onClose()
        }
      }}
      onPointerDown={(event) => {
        backdrop.current = event.target === event.currentTarget
      }}
      onClick={(event) => {
        if (!backdrop.current || event.target !== event.currentTarget) return
        const { left, right } = event.currentTarget.getBoundingClientRect()
        if (event.clientX < left || event.clientX >= right) onClose()
      }}
    >
      {children}
    </dialog>
  )
}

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
  const { value: routing, error: mapsError, retry: retryMaps } = useLiveRead(operations.maps, 0, handleError)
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
  const [roster, setRoster] = useState(false)
  const [saving, setSaving] = useState(false)
  const [guard, setGuard] = useState<Guard>(null)
  useDraftGuard(!!guard, saving, guard === 'uncertain')
  const [recheck, mark] = useState(interrupted)
  const [discard, setDiscard] = useState(false)
  const [collapsed, setCollapsed] = useState(() => window.matchMedia(narrowScreen).matches)
  useEffect(() => {
    const screen = window.matchMedia(narrowScreen)
    const sync = () => setCollapsed(screen.matches)
    screen.addEventListener('change', sync)
    return () => screen.removeEventListener('change', sync)
  }, [])
  const [hidden, setHidden] = useState(['Timezone', 'Farm Status'])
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
  function book(draft = newBooking()) {
    if (draft) setPanel({ kind: 'booking', draft })
  }
  const desk: Desk = {
    page,
    routing,
    retryMaps: mapsError ? retryMaps : undefined,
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
            ✓ {notice.ride.id} {notice.action} · View reservation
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
            {references?.settings.company || 'Waygon'} /{' '}
            {import.meta.env.DEV || import.meta.env.VITE_EXAMPLES === 'true' ? 'Local Fleet' : 'Dispatch'}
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
            <Controls
              value={filters}
              search={filterRides}
              drivers={drivers}
              hidden={hidden}
              changeHidden={setHidden}
            />
            <RideTable
              key={JSON.stringify(filters)}
              board={board}
              loading={pending}
              failed={error}
              hidden={hidden}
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
          <Drawer key={panel.kind + sequence} panel={panel} onClose={close}>
            {panel.kind === 'booking' ? (
              <Booking {...drawerProps} initial={panel.draft} />
            ) : (
              <Reservation
                initialMessages={panel.messages}
                key={panel.id}
                {...drawerProps}
                id={panel.id}
                revision={revision}
              />
            )}
          </Drawer>
        )}
        {discard && (
          <Popup
            title={guard === 'uncertain' ? 'Close without confirmation?' : 'Discard changes?'}
            close={() => setDiscard(false)}
          >
            <p>
              {guard === 'uncertain'
                ? 'The change may already be saved. Check the board before entering it again.'
                : 'Your unsaved changes will be lost.'}
            </p>
            <div className="ow-popup-actions">
              <button onClick={() => setDiscard(false)}>
                {guard === 'uncertain' ? 'Go back' : 'Keep editing'}
              </button>
              <button className="ow-danger" onClick={dismiss}>
                {guard === 'uncertain' ? 'Close anyway' : 'Discard changes'}
              </button>
            </div>
          </Popup>
        )}
      </main>
    </DeskContext.Provider>
  )
}
