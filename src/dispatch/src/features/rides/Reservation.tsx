import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { Draft, Reservation as Record } from '../../core/models/rides.ts'
import { importedQuote, serviceFor } from '../../core/models/customer.ts'
import { ReservationMap } from './ReservationMap.tsx'
import { useTripRoute } from './useTripRoute.ts'
import { ReservationContact, ReservationPricing } from './ReservationFields.tsx'
import { AuditLog } from './AuditLog.tsx'
import { Icon } from './Icons.tsx'
import { Popup } from './Controls.tsx'
import { Assignment, Pickup, ServiceFields } from './Fields.tsx'
import { useDesk } from '../../core/ui/desk.tsx'
import { money } from '../../core/models/display.ts'
import { TripActions, nextStage, type Action } from './TripActions.tsx'
import { progressLabel, repeatBooking, reservationChange, sameDraft, type BookingPatch } from './format.ts'
import { Quote, validForQuote } from './Pricing.tsx'
import { useLiveRead } from '../../core/ui/useLiveRead.ts'
import { type DrawerProps, useSave } from './useSave.ts'

import { NotificationLog, useNotificationHistory } from './NotifyGuest.tsx'

function Editor({
  ride,
  refresh,
  initialMessages,
  readFailed,
  form,
  ...props
}: DrawerProps & {
  form: RefObject<HTMLFormElement | null>
  initialMessages?: boolean
  ride: Record
  refresh: () => void
  readFailed: boolean
}) {
  const { drivers, saving, close } = props
  const [edit, setEdit] = useState<(Draft & { version: number }) | null>(null)
  const [formKey, clearForm] = useState(0)
  const [actions, setActions] = useState(false)
  const [confirm, setConfirm] = useState<(Record & { remove?: boolean }) | null>(null)
  const [audit, showAudit] = useState(false)
  const pricing = useRef<HTMLDetailsElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (
      edit &&
      edit.version === ride.version &&
      sameDraft(edit, ride) &&
      !form.current?.querySelector('input:invalid,select:invalid,textarea:invalid')
    ) {
      setEdit(null)
    }
  }, [edit, ride, form])
  const { booking, driverId, version } = edit ?? ride
  const { references, book } = useDesk()
  // Keep an explicitly requested estimate available for the same draft after closing the quote.
  const [estimateVersion, setEstimateVersion] = useState<number>()
  const [quoteOpen, setQuoteOpen] = useState(false)
  const quoteVersion = quoteOpen ? estimateVersion : undefined
  const route = useTripRoute(booking, ride.placePoints, ride, estimateVersion === ride.version && !readFailed)
  function openQuote() {
    setEstimateVersion(version)
    setQuoteOpen(true)
  }
  const { save, cancel, uncertain, error, clearError } = useSave(
    props,
    !!edit,
    route,
    refresh,
    !!edit && edit.version !== ride.version,
  )
  const history = useNotificationHistory(ride.id)
  useEffect(() => {
    if (!actions) return
    function dismiss(e: Event) {
      if (!menu.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node))
        setActions(false)
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        setActions(false)
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('focusin', dismiss)
    document.addEventListener('keydown', escape)
    menu.current?.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true })
    return () => {
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('focusin', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [actions])
  const [action, show] = useState<Action | undefined>(() =>
    initialMessages ? { type: 'messages', ride } : undefined,
  )
  const stage = nextStage(ride)
  const billing = references?.settings.billing
  const act = (type: Action['type']) => {
    setActions(false)
    show({ type, ride })
  }
  const service = serviceFor(booking, references?.services)
  const fixedImport = ride.source?.startsWith('Trip CSV') && ride.fare?.source === 'Fixed CSV fare' &&
    booking.serviceId === ride.booking.serviceId && JSON.stringify(booking.rates) === JSON.stringify(ride.booking.rates)
  const quote = fixedImport
    ? importedQuote(booking, references?.accounts.find((a) => a.id === booking.accountId), service)
    : booking
  const stale = version !== ride.version || (confirm && confirm.version !== ride.version)
  const locked = saving || !!stale || !!uncertain
  const canCancel = ['scheduled', 'en_route', 'arrived'].includes(ride.progress)
  const fields = {
    booking,
    change: (patch: BookingPatch) =>
      setEdit((previous) => ({
        driverId,
        version,
        ...previous,
        booking: reservationChange(previous?.booking ?? booking, patch, ride.booking),
      })),
  }
  const assign = (id: string) => setEdit((previous) => ({ booking, version, ...previous, driverId: id }))
  const driver = drivers.find((d) => d.id === ride.driverId)
  function discard() {
    setEstimateVersion(undefined)
    setQuoteOpen(false)
    setActions(false)
    setEdit(null)
    setConfirm(null)
    clearError()
    clearForm((n) => n + 1)
  }
  function openPricing() {
    setActions(false)
    setQuoteOpen(false)
    const panel = pricing.current!
    panel.open = true
    requestAnimationFrame(() => {
      panel.querySelector('summary')?.focus({ preventScroll: true })
      panel.scrollIntoView({ block: 'start' })
    })
  }
  function addStop() {
    fields.change({
      stops: [...(booking.stops ?? []), { address: '' }],
      distanceMeters: undefined,
      durationMinutes: undefined,
    })
    requestAnimationFrame(() =>
      form.current
        ?.querySelectorAll<HTMLInputElement>('.ow-waypoint input')
        .item(booking.stops?.length ?? 0)
        ?.focus(),
    )
  }
  function update() {
    if (!uncertain && (stale || !edit)) return
    setActions(false)
    void save({ booking, driverId }, { id: ride.id, version })
  }

  return (
    <>
      <form
        className="ow-book-scroll"
        id="reservation"
        ref={form}
        autoComplete="off"
        onChange={(e) => {
          // Number inputs hold invalid/unfinished text locally before the
          // typed value can be committed to the booking model.
          if (e.target instanceof HTMLInputElement && !e.target.validity.valid) {
            setEdit((previous) => previous ?? { booking, driverId, version })
          }
        }}
        onSubmit={(e) => {
          e.preventDefault()
          update()
        }}
      >
        <div className="ow-book-grid ow-res-grid">
          <fieldset key={'trip-' + version + '-' + formKey} className="ow-res-trip" disabled={locked}>
            <ReservationContact {...fields} locked={locked} />
            <Pickup {...fields} saved={ride.booking} />
          </fieldset>
          <ReservationMap
            requestEstimate={!readFailed && version === ride.version ? () => setEstimateVersion(version) : undefined}
            progress={ride.progress}
            route={route}
            booking={booking}
            driver={ride.driverId && !ride.archived && ride.progress !== 'completed' && ride.progress !== 'canceled'
              ? driver : undefined}
          />
          <fieldset key={'service-' + version + '-' + formKey} className="ow-res-service" disabled={locked}>
            <h3>
              <Icon name="gear" size={15} />
              Service Details
            </h3>
            <ServiceFields {...fields} detail />
          </fieldset>
          <div className="ow-res-driver">
            <fieldset key={'driver-' + version + '-' + formKey} disabled={locked}>
              <Assignment
                {...fields}
                allowUnassigned={ride.progress === 'scheduled' || ride.progress === 'canceled'}
                driverId={driverId}
                drivers={drivers}
                assign={assign}
                detail
              />
            </fieldset>
            <section className="ow-res-logs">
              <h3>
                <Icon name="bell" size={17} />
                Ride Notification Logs
              </h3>
              <NotificationLog history={history} />
            </section>
            {ride.billing === 'open' && ride.fare?.pendingEstimate ? (
              <p className="ow-assignment-status">
                Fare pending.{' '}
                {route.estimate || (!edit && route.linked) ? (
                  edit ? (
                    'Update this trip to use the driving estimate.'
                  ) : (
                    <button
                      type="button"
                      className="desk-link"
                      disabled={locked}
                      onClick={() => {
                        setActions(false)
                        openQuote()
                      }}
                    >
                      Review estimate
                    </button>
                  )
                ) : (
                  'Check the locations or review the fare before billing.'
                )}
              </p>
            ) : (
              ride.billing === 'open' &&
              ride.reviewFare && (
                <p className="ow-assignment-status">Review the fare before closing this ride.</p>
              )
            )}
          </div>
          <details
            ref={pricing}
            className="ow-res-pricing"
            onInvalidCapture={(e) => {
              e.currentTarget.open = true
            }}
          >
            <summary>Pricing &amp; stops</summary>
            <ReservationPricing
              key={version + '-' + formKey}
              ride={ride}
              {...fields}
              locked={locked}
              reset={() => clearForm((n) => n + 1)}
              route={route}
              addStop={addStop}
            />
          </details>
        </div>
      </form>
      {stale && !uncertain ? (
        <div role="alert" className="ow-drawer-message">
          This ride changed while you were editing.
          <button onClick={discard}>Reload reservation</button>
        </div>
      ) : (
        error &&
        !confirm && (
          <div role="alert" className="ow-drawer-message">
            {error}
          </div>
        )
      )}
      {actions && !uncertain && !saving && !stale && (
        <div className="ow-action-menu" ref={menu} id="reservation-actions">
          <button
            type="button"
            disabled={!!edit}
            title={edit ? 'Save or discard changes before sending a notification.' : undefined}
            onClick={() => act('notify')}
          >
            Notifications
          </button>
          <button
            type="button"
            onClick={() => {
              setActions(false)
              if (validForQuote(form.current)) openQuote()
            }}
          >
            Get Quote
          </button>
          <button
            type="button"
            onClick={() => {
              setActions(false)
              showAudit(true)
            }}
          >
            View Audit Log
          </button>
          <hr />
          {!edit && (
            <button type="button" onClick={() => book(repeatBooking({ ...ride, booking: quote }, false))}>
              Book a Copy
            </button>
          )}
          {!edit && service?.data.roundTrip && ride.booking.destination && (
            <button
              type="button"
              onClick={() => book(repeatBooking({ ...ride, booking: quote, routeEstimate: route.estimate }, true))}
            >
              Book Return Trip
            </button>
          )}
          <button type="button" onClick={openPricing}>
            Pricing &amp; stops
          </button>
          <button className="ow-mobile-messages" type="button" onClick={() => act('messages')}>
            Messages &amp; ratings
          </button>
          {stage && !edit && (
            <button type="button" onClick={() => act('progress')}>
              Mark {progressLabel(stage)}
            </button>
          )}
          {!edit && ride.progress === 'completed' && ride.billing === 'open' && (
            <button type="button" onClick={() => act('bill')}>
              Close billing
            </button>
          )}
          {edit && (
            <button type="button" onClick={discard}>
              Discard edits
            </button>
          )}
          {!edit && ride.progress === 'canceled' && (
            <>
              <hr />
              <button
                type="button"
                className={ride.archived ? '' : 'ow-delete'}
                onClick={() => act('archive')}
              >
                {ride.archived ? 'Restore Ride' : 'Delete Ride'}
              </button>
            </>
          )}
          {canCancel && (
            <>
              <hr />
              <button
                type="button"
                className="ow-delete"
                onClick={() => {
                  setActions(false)
                  setConfirm({ ...ride, remove: true })
                }}
              >
                Delete Ride
              </button>
            </>
          )}
        </div>
      )}
      <footer className="ow-res-foot">
        <select
          aria-label="Reservation status"
          data-status={ride.progress}
          value={ride.progress}
          disabled={(!canCancel && !stage) || saving || !!uncertain || !!stale}
          onChange={(e) => {
            if (e.target.value === 'canceled') setConfirm(ride)
            else if (e.target.value === stage) act('progress')
          }}
        >
          <option value={ride.progress} data-status={ride.progress}>
            {progressLabel(ride.progress)}
          </option>
          {stage && !edit && (
            <option value={stage} data-status={stage}>
              {progressLabel(stage)}…
            </option>
          )}
          {canCancel && (
            <option value="canceled" data-status="canceled">
              Canceled…
            </option>
          )}
        </select>
        <button type="button" disabled={saving} onClick={close}>
          <Icon name="close" size={14} />
          Close
        </button>
        <button
          type="submit"
          form="reservation"
          disabled={saving || uncertain === 'cancel' || (!uncertain && (!edit || !!stale))}
        >
          <Icon name="check" size={15} />
          {saving ? 'Saving…' : uncertain ? 'Retry save' : 'Update'}
        </button>
        <button
          type="button"
          disabled={saving || !!uncertain || !!stale}
          ref={trigger}
          aria-controls={actions ? 'reservation-actions' : undefined}
          aria-expanded={actions}
          onClick={() => setActions(!actions)}
        >
          Actions <span aria-hidden="true" />
        </button>
      </footer>
      <button
        className="ow-chat ow-res-chat"
        type="button"
        aria-label="Messages & ratings"
        title="Messages & ratings"
        disabled={saving || !!uncertain || !!stale}
        onClick={() => act('messages')}
      >
        <svg viewBox="0 0 24 24" width="25" height="25" aria-hidden="true">
          <path fill="currentColor" d="M4 2h16q2 0 2 3v17l-5-2H4q-2 0-2-2V4q0-2 2-2" />
          <path d="M6 14q6 4 12 0" fill="none" stroke="#0aa99d" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </button>
      {audit && <AuditLog ride={ride} history={history} close={() => showAudit(false)} />}
      {quoteVersion != null &&
        (quoteVersion !== ride.version || readFailed ? (
          <Popup title="Fare estimate" close={() => setQuoteOpen(false)}>
            <p role="alert">
              {readFailed
                ? 'Cannot verify this reservation. Reload the ride before getting a quote.'
                : 'This ride changed. Review the latest reservation before getting a new quote.'}
            </p>
            <div className="ow-popup-actions">
              <button type="button" onClick={() => setQuoteOpen(false)}>
                Done
              </button>
            </div>
          </Popup>
        ) : (
          <Quote
            rideId={ride.id}
            booking={quote}
            booked={ride.fare?.pendingEstimate ? undefined : ride.fare?.charges.total}
            reviewFare={ride.billing === 'open' && ride.reviewFare && !ride.fare?.pendingEstimate}
            route={route}
            apply={
              ride.billing === 'open' && ride.fare?.pendingEstimate && route.estimate && !edit && !locked
                ? () => {
                    setQuoteOpen(false)
                    void save({ booking, driverId }, { id: ride.id, version })
                  }
                : undefined
            }
            pricing={openPricing}
            close={() => setQuoteOpen(false)}
          />
        ))}
      {action && (
        <TripActions
          action={action}
          history={history}
          blocked={
            readFailed
              ? 'Cannot verify this reservation. Close this dialog and reload the ride.'
              : action.ride.version !== ride.version
                ? 'This ride changed. Close this dialog and review the latest reservation before continuing.'
                : undefined
          }
          close={() => show(undefined)}
          done={() => {
            show(undefined)
            if (action.type === 'archive') close()
            else refresh()
          }}
        />
      )}
      {confirm && (
        <Popup
          title={(confirm.remove ? 'Delete ' : 'Cancel ') + confirm.id + '?'}
          close={() => {
            if (!saving && !uncertain) setConfirm(null)
            else if (uncertain) close()
          }}
        >
          <p>
            {confirm.booking.pickup} · {confirm.booking.pickupLocal.replace('T', ' ')} in Edmonton
          </p>
          <p>
            {confirm.driverId
              ? (driver?.name || 'The assigned driver') +
                ' will see the cancellation on the next app refresh.'
              : 'This job will disappear from Available. No driver is assigned.'}
          </p>
          {confirm.remove && (
            <p>
              This cancels the ride and moves it to Archived. Restoring it keeps the canceled status and audit
              log.
            </p>
          )}
          <p>Canceling does not send a passenger text or email or collect payment.</p>
          {!!billing?.cancellationFee && (
            <p role="alert">
              A {money(billing.cancellationFee)} billing entry applies within {billing.cancellationMinutes}{' '}
              minutes of pickup or later.
            </p>
          )}
          {edit && <p>Your unsaved edits will be discarded.</p>}
          {stale && !uncertain && (
            <p role="alert">The reservation has changed. Review it before canceling.</p>
          )}
          {error && (
            <p role="alert">{uncertain ? 'Cancellation outcome unknown. Retry to confirm.' : error}</p>
          )}
          <div className="ow-popup-actions">
            {uncertain ? (
              <button type="button" disabled={saving} onClick={close}>
                Close without retry
              </button>
            ) : (
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setConfirm(null)
                  clearError()
                }}
              >
                Keep ride
              </button>
            )}
            <button
              type="button"
              className="ow-danger"
              disabled={saving || (!!stale && !uncertain)}
              onClick={() => void cancel(confirm, confirm.remove)}
            >
              {uncertain ? 'Retry cancellation' : confirm.remove ? 'Delete Ride' : 'Confirm cancellation'}
            </button>
          </div>
        </Popup>
      )}
    </>
  )
}

export function Reservation({
  id,
  revision,
  ...props
}: DrawerProps & {
  form: RefObject<HTMLFormElement | null>
  id: string
  revision: number
  initialMessages?: boolean
}) {
  const { repository, handleError } = props
  const [retry, setRetry] = useState(0)
  const refresh = () => setRetry((n) => n + 1)
  const read = useCallback(() => repository.reservation(id), [repository, id])
  const { value: ride, error } = useLiveRead(read, revision + retry, handleError)

  return (
    <>
      {error && (
        <div className="ow-drawer-message" role="alert">
          {error}
          <button onClick={() => setRetry((n) => n + 1)}>Retry</button>
        </div>
      )}
      {ride ? (
        <Editor refresh={refresh} ride={ride} readFailed={!!error} {...props} />
      ) : (
        !error && (
          <p className="ow-empty" role="status">
            Loading reservation…
          </p>
        )
      )}
    </>
  )
}
