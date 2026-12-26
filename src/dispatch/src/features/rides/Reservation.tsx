import { useCallback, useState } from 'react'
import type { Booking, Draft, Reservation as Record } from '../../core/models/rides.ts'
import { Popup } from './Controls.tsx'
import { Assignment, Contact, Payment, Pickup, ServiceFields } from './Fields.tsx'
import { emptyRates } from '../../core/models/rates.ts'
import { useDesk } from '../../core/ui/desk.tsx'
import { money } from '../../core/models/display.ts'
import { TripActions, nextStage, type Action } from './TripActions.tsx'
import { logTime, progressLabel, repeatBooking } from './format.ts'
import { Pricing, RateType, Surcharges, Quote } from './Pricing.tsx'
import { useLiveRead } from '../../core/ui/useLiveRead.ts'
import { type DrawerProps, useSave } from './useSave.ts'

import { NotificationLog } from './NotifyGuest.tsx'

function History({ ride }: { ride: Record }) {
  const [expanded, set] = useState(false)
  return (
    <details className="ow-history" onToggle={(e) => set(e.currentTarget.open)}>
      <summary>Notification Logs</summary>
      {expanded && <NotificationLog id={ride.id} />}
      <h3>Driver app receipts</h3>
      {!ride.deliveries.length && <p>No driver receipts yet.</p>}
      {ride.deliveries.map((d) => (
        <p key={d.id}>
          <b>{d.driver}</b> · {d.kind} · {logTime(d.createdAt)}
          <br />
          {d.receivedAt ? 'App received · ' + logTime(d.receivedAt) : 'Awaiting driver app receipt'}
        </p>
      ))}
      <h3>Ride history</h3>
      {ride.events.map((e, i) => (
        <p key={i} title={'Recorded ' + logTime(e.recordedAt)}>
          {e.action.replaceAll('_', ' ')} · {logTime(e.occurredAt)}
        </p>
      ))}
    </details>
  )
}

function Editor({
  ride,
  refresh,
  initialMessages,
  ...props
}: DrawerProps & { initialMessages?: boolean; ride: Record; refresh: () => void }) {
  const { drivers, saving, close, handleError } = props
  const [edit, setEdit] = useState<(Draft & { version: number }) | null>(null)
  const [formKey, clearForm] = useState(0)
  const [actions, setActions] = useState(false)
  const [confirm, setConfirm] = useState<Record | null>(null)
  const { save, cancel, uncertain, error, clearError } = useSave(props, !!edit, refresh)
  const { booking, driverId, version } = edit ?? ride
  const { references, book } = useDesk()
  const [action, show] = useState<Action | undefined>(() =>
    initialMessages ? { type: 'messages', ride } : undefined,
  )
  const [quote, showQuote] = useState(false)
  const stage = nextStage(ride)
  const billing = references?.settings.billing
  const act = (type: Action['type']) => {
    setActions(false)
    show({ type, ride })
  }
  const service = references?.services.find((r) => r.id === booking.serviceId)
  const rates =
    booking.rates ??
    (booking.serviceId === ride.booking.serviceId ? ride.fare?.rates : undefined) ??
    service?.data.rates ??
    emptyRates
  const stale = version !== ride.version || (confirm && confirm.version !== ride.version)
  const canEdit = ride.progress === 'scheduled'
  const canCancel = ['scheduled', 'en_route', 'arrived'].includes(ride.progress)
  const fields = {
    booking,
    change: (patch: Partial<Booking>) =>
      setEdit((previous) => ({
        booking: { ...(previous?.booking ?? booking), ...patch },
        driverId,
        version,
      })),
  }
  const assign = (id: string) => setEdit({ booking, driverId: id, version })
  const driver = drivers.find((d) => d.id === ride.driverId)
  function discard() {
    setActions(false)
    setEdit(null)
    setConfirm(null)
    clearError()
    clearForm((n) => n + 1)
  }
  function update() {
    if (!uncertain && (stale || !canEdit || !edit)) return
    setActions(false)
    void save({ booking, driverId }, { id: ride.id, version })
  }

  return (
    <>
      <form
        className="ow-book-scroll"
        id="reservation"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault()
          update()
        }}
      >
        <fieldset
          key={version + '-' + formKey}
          className="ow-book-grid ow-res-grid"
          disabled={saving || !canEdit || !!stale || !!uncertain}
        >
          <div>
            <h3 className="ow-passenger">Passenger</h3>
            <details
              className="ow-customer"
              onInvalid={(e) => {
                e.currentTarget.open = true
              }}
            >
              <summary className="ow-res-contacts">
                Customer{' '}
                <b>
                  {booking.guest.firstName} {booking.guest.lastName} ↗
                </b>
              </summary>
              <Contact {...fields} handleError={handleError} />
            </details>
            <h3>
              <span aria-hidden="true">⚙︎</span>Service Details
            </h3>
            <ServiceFields {...fields} bookedBy={ride.bookedBy} />
            <Assignment {...fields} driverId={driverId} drivers={drivers} assign={assign} detail />
            <History ride={ride} />
            {ride.source && <p className="desk-muted">Source · {ride.source}</p>}
            {ride.reviewFare && (
              <p className="ow-assignment-status">Driver changed the route. Review the fare before closing.</p>
            )}
          </div>
          <div>
            <Pickup {...fields} showZone />
            <h3>
              <span aria-hidden="true">$</span>Pricing
              {canEdit && <RateType value={rates} set={(rates) => fields.change({ rates })} />}
              <small>
                {booking.rates ? 'Override' : (ride.fare?.source ?? 'Service rates')} · {ride.billing}
              </small>
            </h3>
            <Pricing
              key={(booking.serviceId ?? '') + rates.mode}
              value={rates}
              set={(rates) => fields.change({ rates })}
            >
              <Payment {...fields} />
            </Pricing>
            <Surcharges {...fields} />
            {ride.fare && <p className="ow-quote-total">Booked estimate · {money(ride.fare.charges.total)}</p>}
            {booking.rates && (
              <button
                className="ow-res-log"
                type="button"
                onClick={() => {
                  fields.change({ rates: undefined })
                  clearForm((n) => n + 1)
                }}
              >
                Reset pricing
              </button>
            )}
          </div>
        </fieldset>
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
      {actions && !uncertain && !saving && (
        <div className="ow-action-menu">
          {stage && !edit && (
            <button type="button" onClick={() => act('progress')}>
              Mark {progressLabel(stage)}
            </button>
          )}
          {ride.progress === 'completed' && ride.billing === 'open' && (
            <button type="button" onClick={() => act('bill')}>
              Close billing
            </button>
          )}
          <button type="button" onClick={() => act('messages')}>
            Messages &amp; ratings
          </button>
          {!edit && (canEdit || (ride.progress === 'completed' && ride.billing === 'closed')) && (
            <button type="button" onClick={() => act('notify')}>
              Passenger {canEdit ? 'confirmation' : 'receipt'}
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={() => {
                setActions(false)
                showQuote(true)
              }}
            >
              Quote
            </button>
          )}
          {!edit && (
            <button type="button" onClick={() => book(repeatBooking(ride, false))}>
              Copy to new booking
            </button>
          )}
          {!edit && service?.data.roundTrip && ride.booking.destination && (
            <button type="button" onClick={() => book(repeatBooking(ride, true))}>
              Create return trip
            </button>
          )}
          {ride.progress === 'canceled' && (
            <button type="button" onClick={() => act('archive')}>
              {ride.archived ? 'Restore ride' : 'Archive ride'}
            </button>
          )}
          {canCancel && (
            <button
              type="button"
              onClick={() => {
                setActions(false)
                setConfirm(ride)
              }}
            >
              Cancel ride
            </button>
          )}
          {edit && (
            <button type="button" onClick={discard}>
              Discard edits
            </button>
          )}
        </div>
      )}
      <footer className="ow-res-foot">
        <select
          aria-label="Reservation status"
          value={ride.progress}
          disabled={(!canCancel && !stage) || saving || !!uncertain || !!stale}
          onChange={(e) => {
            if (e.target.value === 'canceled') setConfirm(ride)
            else if (e.target.value === stage) act('progress')
          }}
        >
          <option value={ride.progress}>{progressLabel(ride.progress)}</option>
          {stage && !edit && <option value={stage}>{progressLabel(stage)}…</option>}
          {canCancel && <option value="canceled">Canceled…</option>}
        </select>
        <button type="button" disabled={saving} onClick={close}>
          Close
        </button>
        <button
          type="submit"
          form="reservation"
          disabled={saving || uncertain === 'cancel' || (!uncertain && (!edit || !canEdit || !!stale))}
        >
          <span aria-hidden="true">✔︎</span> {saving ? 'Saving…' : uncertain ? 'Retry save' : 'Update'}
        </button>
        <button
          type="button"
          disabled={saving || !!uncertain || !!stale}
          aria-expanded={actions}
          onClick={() => setActions(!actions)}
        >
          Actions <span aria-hidden="true">▴</span>
        </button>
      </footer>
      {quote && <Quote booking={booking} close={() => showQuote(false)} />}
      {action && (
        <TripActions
          action={action}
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
          title={'Cancel ' + confirm.id + '?'}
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
              ? (driver?.name || 'The assigned driver') + ' will see the cancellation on the next app refresh.'
              : 'This job will disappear from Available. No driver is assigned.'}
          </p>
          <p>No passenger text, email, push notification or automatic charge will be sent.</p>
          {!!billing?.cancellationFee && (
            <p role="alert">
              A {money(billing.cancellationFee)} billing entry applies within {billing.cancellationMinutes}{' '}
              minutes of pickup or later.
            </p>
          )}
          {edit && <p>Your unsaved edits will be discarded.</p>}
          {stale && !uncertain && <p role="alert">The reservation has changed. Review it before canceling.</p>}
          {error && <p role="alert">{uncertain ? 'Cancellation outcome unknown. Retry to confirm.' : error}</p>}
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
              onClick={() => void cancel(confirm)}
            >
              {uncertain ? 'Retry cancellation' : 'Confirm cancellation'}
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
}: DrawerProps & { id: string; revision: number; initialMessages?: boolean }) {
  const { repository, handleError, close, saving } = props
  const [retry, setRetry] = useState(0)
  const refresh = () => setRetry((n) => n + 1)
  const read = useCallback(() => repository.reservation(id), [repository, id])
  const { value: ride, error } = useLiveRead(read, revision + retry, handleError)

  return (
    <>
      <header className="ow-book-head">
        <h2>Reservation {id}</h2>
        <button type="button" aria-label="Close reservation" disabled={saving} onClick={close}>
          ×
        </button>
      </header>
      {error && (
        <div className="ow-drawer-message" role="alert">
          {error}
          <button onClick={() => setRetry((n) => n + 1)}>Retry</button>
        </div>
      )}
      {ride ? (
        <Editor refresh={refresh} ride={ride} {...props} />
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
