import { useRef, useState } from 'react'
import { serviceFor } from '../../core/models/customer.ts'
import { patchBooking, sameDraft, type BookingPatch } from './format.ts'
import type { Draft } from '../../core/models/rides.ts'
import { Assignment, Contact, Payment, Pickup, ServiceFields } from './Fields.tsx'
import { DrivingSummary } from './DrivingSummary.tsx'
import { RoutePins } from './RouteMap.tsx'
import { Popup } from './Controls.tsx'
import { useDesk } from '../../core/ui/desk.tsx'
import { useTripRoute } from './useTripRoute.ts'
import { Override, Quote, Surcharges, validForQuote } from './Pricing.tsx'
import { useSave, type DrawerProps } from './useSave.ts'

export function Booking(props: DrawerProps & { initial: Draft; prefilled: boolean }) {
  const { initial, drivers, close, repository, handleError, saving } = props
  const form = useRef<HTMLFormElement>(null)
  const [formKey, clearForm] = useState(0)
  const [draft, setDraft] = useState(initial)
  const [showQuote, setShowQuote] = useState(false)
  const [options, setOptions] = useState(false)
  const [reset, setReset] = useState(false)
  const { booking, driverId } = draft
  const missingCard = booking.payment === 'Credit' && (!booking.customerId || !booking.cardAuthorization)
  const route = useTripRoute(booking, draft.placePoints)
  // Copied rides, return trips and bookings started from a profile already
  // contain data. A partial number or search can also live outside Draft.
  const [pendingInput, setPendingInput] = useState(false)
  const dirty = props.prefilled || pendingInput || !sameDraft(draft, initial)
  const { save, uncertain, error, clearError } = useSave(props, dirty, route)
  const change = (patch: BookingPatch) =>
    setDraft((current) => ({ ...current, booking: patchBooking(current.booking, patch) }))
  const [pins, showPins] = useState(false)
  const { references, retryMaps } = useDesk()
  const level = serviceFor(booking, references?.services)
  const rates = booking.rates ?? level?.data.rates
  const groupId = references?.accounts.find((a) => a.id === booking.accountId)?.data.rateGroupId
  const groups =
    references?.rules.filter(
      (r) =>
        r.kind === 'group' &&
        !r.archived &&
        (r.id === level?.data.rateGroupId || r.id === groupId || r.data.serviceId === level?.id),
    ) ?? []
  const zonePins =
    !!level?.data.coverageZone ||
    groups.some((g) => g.data.zoneRates?.length || g.data.pickupZone || g.data.destinationZone)
  const metered =
    !!booking.hourly ||
    groups.some(
      (g) => g.data.rates?.mode === 'custom' || g.data.zoneRates?.some((z) => z.rates.mode === 'custom'),
    ) ||
    (rates?.mode === 'custom' && !!(rates.distance || rates.duration))
  const fields = { booking, change }

  return (
    <>
      <form
        ref={form}
        key={formKey}
        className="ow-book-scroll"
        id="booking"
        autoComplete="off"
        onChange={(e) => {
          const field = e.target
          if (field instanceof HTMLInputElement && (field.type === 'search' || field.type === 'number')) {
            const search = e.currentTarget.querySelector<HTMLInputElement>('input[type="search"]')
            setPendingInput(
              Boolean(search?.value.trim() || e.currentTarget.querySelector('input[type="number"]:invalid')),
            )
          }
        }}
        onSubmit={(e) => {
          e.preventDefault()
          if (missingCard && !uncertain) return
          setOptions(false)
          const mode = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value')
          void save(
            draft,
            undefined,
            mode === 'copy' || mode === 'return' || mode === 'edit' ? mode : undefined,
          )
        }}
      >
        <fieldset disabled={saving || !!uncertain} className="ow-book-grid">
          <div data-booking-only>
            <h3 className="ow-passenger">Passenger</h3>
            <Contact {...fields} repository={repository} handleError={handleError} />
          </div>
          <div className="ow-book-pickup">
            <Pickup {...fields} />
            <DrivingSummary booking={booking} route={route} metered={metered} />
            {route.result?.route?.warnings.map((message, i) => (
              <small key={i}>{message}</small>
            ))}
            {retryMaps && (
              <button type="button" className="desk-link" onClick={retryMaps}>
                Address search unavailable · Retry
              </button>
            )}
          </div>
          <div className="ow-book-service">
            <div className="ow-book-modes">
              <h3>
                <span aria-hidden="true">⚙︎</span>Service Details
              </h3>
            </div>
            <ServiceFields {...fields} />
            {!booking.hourly && (
              <Override base={level?.data.rates} rates={booking.rates} set={(rates) => change({ rates })} />
            )}
            <Assignment
              {...fields}
              driverId={driverId}
              drivers={drivers}
              assign={(id) => setDraft((current) => ({ ...current, driverId: id }))}
            />
          </div>
          <div className="ow-book-payment">
            <h3>
              <svg
                aria-hidden="true"
                width="15"
                height="12"
                viewBox="0 0 15 12"
                fill="none"
                stroke="currentColor"
              >
                <rect x=".5" y=".5" width="14" height="11" rx="1" />
                <path strokeWidth="2" d="M1 4h13M2 8h5" />
              </svg>
              Payment Method
            </h3>
            <Payment {...fields} creating />
            <Surcharges {...fields} />
          </div>
        </fieldset>
      </form>
      {error && (
        <div role="alert" className="ow-drawer-message">
          {error}
        </div>
      )}
      {options && !saving && !uncertain && (
        <div className="ow-action-menu">
          {zonePins && (
            <button
              type="button"
              onClick={() => {
                setOptions(false)
                showPins(true)
              }}
            >
              Set zone pins
            </button>
          )}
          <button type="submit" form="booking" value="copy" disabled={missingCard}>
            Book &amp; Copy
          </button>
          <button
            type="submit"
            form="booking"
            value="return"
            disabled={missingCard || !booking.destination?.trim() || !level?.data.roundTrip}
            title="Select a service that allows return trips and enter a destination."
          >
            Book &amp; Create Round-trip
          </button>
          <button type="submit" form="booking" value="edit" disabled={missingCard}>
            Book &amp; Edit
          </button>
          <button
            onClick={() => {
              setReset(true)
              setOptions(false)
            }}
          >
            Reset booking
          </button>
        </div>
      )}
      <footer className="ow-book-foot">
        <button type="button" disabled={saving} onClick={close}>
          <span aria-hidden="true">⊘</span> Cancel
        </button>
        <button
          type="button"
          disabled={saving || !!uncertain}
          onClick={() => {
            if (validForQuote(form.current)) {
              setOptions(false)
              setShowQuote(true)
            }
          }}
        >
          <svg
            aria-hidden="true"
            width="16"
            height="15"
            viewBox="0 0 16 15"
            fill="none"
            stroke="currentColor"
          >
            <ellipse cx="6" cy="3" rx="5" ry="2" />
            <path d="M1 3v8c0 3 10 3 10 0V3M1 6c0 3 10 3 10 0M1 8c0 3 9 3 10 0M11 7q8 4 0 5M15 10v2" />
          </svg>
          Get Quote
        </button>
        <button
          type="button"
          disabled={saving || !!uncertain}
          aria-label="Reset pricing"
          title="Reset pricing"
          onClick={() => change({ rates: undefined })}
        >
          ⟳
        </button>
        <button type="submit" form="booking" disabled={saving || (missingCard && !uncertain)}>
          <span aria-hidden="true">✔︎</span> {saving ? 'Saving…' : uncertain ? 'Retry save' : 'Book Ride'}
        </button>
        <button
          type="button"
          disabled={saving || !!uncertain}
          aria-label="More booking options"
          aria-expanded={options}
          onClick={() => setOptions(!options)}
        >
          ⌃
        </button>
      </footer>
      {pins && (
        <Popup title="Set zone pins" close={() => showPins(false)}>
          <p>Choose a stop and click its position to check zone pricing.</p>
          <RoutePins {...fields} trip={route} />
          <div className="ow-popup-actions">
            <button type="button" onClick={() => showPins(false)}>
              Done
            </button>
          </div>
        </Popup>
      )}
      {reset && (
        <Popup title="Clear this booking?" close={() => setReset(false)}>
          <p>All unsaved booking fields will be cleared.</p>
          <div className="ow-popup-actions">
            <button onClick={() => setReset(false)}>Keep editing</button>
            <button
              onClick={() => {
                setDraft(initial)
                setPendingInput(false)
                clearForm((n) => n + 1)
                setReset(false)
                clearError()
              }}
            >
              Reset booking
            </button>
          </div>
        </Popup>
      )}
      {showQuote && <Quote booking={booking} route={route} close={() => setShowQuote(false)} />}
    </>
  )
}
