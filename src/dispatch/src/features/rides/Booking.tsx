import { useRef, useState } from 'react'
import { serviceFor } from '../../core/models/customer.ts'
import { patchBooking, type BookingPatch } from './format.ts'
import type { Draft } from '../../core/models/rides.ts'
import { Assignment, Contact, Payment, Pickup, ServiceFields } from './Fields.tsx'
import { Popup } from './Controls.tsx'
import { useDesk } from '../../core/ui/desk.tsx'
import { Override, Quote, Surcharges } from './Pricing.tsx'
import { useSave, type DrawerProps } from './useSave.ts'

export function Booking(props: DrawerProps & { initial: Draft }) {
  const { initial, drivers, close, repository, handleError, saving } = props
  const form = useRef<HTMLFormElement>(null)
  const [formKey, clearForm] = useState(0)
  const [draft, setDraft] = useState(initial)
  const [showQuote, setShowQuote] = useState(false)
  const [options, setOptions] = useState(false)
  const [reset, setReset] = useState(false)
  const { save, uncertain, error, clearError } = useSave(props, draft !== initial)
  const { booking, driverId } = draft
  const change = (patch: BookingPatch) =>
    setDraft((current) => ({ ...current, booking: patchBooking(current.booking, patch) }))
  const { references } = useDesk()
  const level = serviceFor(booking, references?.services)
  const fields = { booking, change }

  return (
    <>
      <header className="ow-book-head">
        <h2>New Booking</h2>
        <button type="button" aria-label="Close new booking" disabled={saving} onClick={close}>
          ×
        </button>
      </header>
      <form
        ref={form}
        key={formKey}
        className="ow-book-scroll"
        id="booking"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault()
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
          <div>
            <h3 className="ow-passenger">Passenger</h3>
            <Contact {...fields} repository={repository} handleError={handleError} />
          </div>
          <div className="ow-book-pickup">
            <Pickup {...fields} />
          </div>
          <div className="ow-book-service">
            <div className="ow-book-modes">
              <h3>
                <span aria-hidden="true">⚙︎</span>Service Details
              </h3>
              <button type="button" disabled>
                In-House
              </button>
              <button type="button" disabled title="Affiliate booking is unavailable">
                Farm-Out
              </button>
            </div>
            <ServiceFields {...fields} />
            <Override base={level?.data.rates} rates={booking.rates} set={(rates) => change({ rates })} />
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
            <Payment {...fields} />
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
          <button type="submit" form="booking" value="copy">
            Book &amp; Copy
          </button>
          <button
            type="submit"
            form="booking"
            value="return"
            disabled={!booking.destination?.trim() || !level?.data.roundTrip}
            title="Select a service that allows return trips and enter a destination."
          >
            Book &amp; Create Round-trip
          </button>
          <button type="submit" form="booking" value="edit">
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
            if (form.current?.reportValidity()) {
              setOptions(false)
              setShowQuote(true)
            }
          }}
        >
          <svg aria-hidden="true" width="16" height="15" viewBox="0 0 16 15" fill="none" stroke="currentColor">
            <ellipse cx="6" cy="3" rx="5" ry="2" />
            <path d="M1 3v8c0 3 10 3 10 0V3M1 6c0 3 10 3 10 0M1 8c0 3 9 3 10 0M11 7q8 4 0 5M15 10v2" />
          </svg>
          Quote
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
        <button type="submit" form="booking" disabled={saving}>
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
      {reset && (
        <Popup title="Clear this booking?" close={() => setReset(false)}>
          <p>All unsaved booking fields will be cleared.</p>
          <div className="ow-popup-actions">
            <button onClick={() => setReset(false)}>Keep editing</button>
            <button
              onClick={() => {
                setDraft(initial)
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
      {showQuote && <Quote booking={booking} close={() => setShowQuote(false)} />}
    </>
  )
}
