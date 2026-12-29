import { Toggle } from '../../core/ui/Forms.tsx'
import { RideInputs, passengerRange } from '../../core/ui/RideInputs.tsx'
import { useEffect, useState, type ComponentProps } from 'react'
import type { Booking, Driver, Guest } from '../../core/models/rides.ts'
import type { RideRepository } from '../../core/repositories/rides.ts'
import { TripRoute } from './RouteMap.tsx'
import { useDesk } from '../../core/ui/desk.tsx'
import {
  serviceFor,
  withAccount,
  withCustomer,
  withService,
  allowedPayments,
} from '../../core/models/customer.ts'
import { match, nameOf } from '../../core/models/display.ts'
import { Icon } from './Icons.tsx'
import { DriverChoice } from './DriverChoice.tsx'
import type { Entry } from '../../core/repositories/operations.ts'
import { pad, type BookingPatch } from './format.ts'

type Fields = { booking: Booking; change: (patch: BookingPatch) => void }

export function Field({ label, ...input }: ComponentProps<'input'> & { label: string }) {
  return (
    <label className="ow-book-field">
      {label}
      <input {...input} />
    </label>
  )
}

function GuestSearch({
  repository,
  choose,
  chooseCustomer,
  handleError,
}: {
  chooseCustomer: (customer: Entry) => void
  repository: RideRepository
  choose: (guest: Guest) => void
  handleError: (e: unknown) => string
}) {
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState(false)
  const { references } = useDesk()
  const profiles =
    query.trim().length >= 2
      ? (references?.customers
          .filter((c) => match(query, nameOf(c.data), c.data.phone, c.data.email, c.data.reference))
          .slice(0, 6) ?? [])
      : []
  const [matches, setMatches] = useState<Guest[]>([])
  const [message, setMessage] = useState('')
  useEffect(() => {
    if (query.trim().length < 3) return
    let active = true
    const timer = setTimeout(async () => {
      try {
        const guests = await repository.guests(query)
        if (active) {
          setMatches(guests)
          if (!guests.length) setMessage('No matches. Enter a new guest below.')
        }
      } catch (e) {
        if (active) setMessage(handleError(e))
      }
    }, 250)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [repository, query, handleError])

  function clear(text: string) {
    setQuery(text)
    setMatches([])
    setMessage('')
  }
  return (
    <div
      className="ow-guest-search"
      onFocus={() => setExpanded(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setExpanded(false)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && expanded && query) {
          e.preventDefault()
          e.stopPropagation()
          setExpanded(false)
        }
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault()
      }}
    >
      <input
        className="ow-book-choice"
        type="search"
        aria-label="Search existing passengers"
        placeholder="Search for an existing customer here..."
        maxLength={100}
        value={query}
        onChange={(e) => {
          setExpanded(true)
          clear(e.target.value)
        }}
      />
      {expanded && (message || profiles.length > 0 || matches.length > 0) && (
        <div className="ow-matches">
          {message && !profiles.length && <p role="status">{message}</p>}
          {profiles.map((profile) => (
            <button
              type="button"
              key={profile.id}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                chooseCustomer(profile)
                clear('')
              }}
            >
              {nameOf(profile.data)} · {profile.data.phone} · Customer
            </button>
          ))}
          {matches.length > 0 && <p>Recent passengers</p>}
          {matches.map((guest, i) => (
            <button
              type="button"
              key={i}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                choose(guest)
                clear('')
              }}
            >
              {guest.firstName} {guest.lastName} · {guest.phone}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function Contact({
  booking,
  change,
  repository,
  handleError,
}: Fields & {
  repository?: RideRepository
  handleError: (e: unknown) => string
}) {
  const { references } = useDesk()
  const customer = references?.customers.find((c) => c.id === booking.customerId)
  const phoneOptional = references?.settings.phoneOptional
  const readOnly =
    !!booking.customerId || (!repository && (!references || !!references.settings.dispatchOnly))
  const g = booking.guest
  const set = (patch: Partial<Guest>) => change((previous) => ({ guest: { ...previous.guest, ...patch } }))
  return (
    <div className="ow-book-contact">
      {repository && (
        <GuestSearch
          repository={repository}
          handleError={handleError}
          choose={(guest) =>
            change({
              ...withAccount(booking, undefined, references?.services ?? []),
              guest,
              customerId: undefined,
            })
          }
          chooseCustomer={(c) =>
            change(withCustomer(booking, c, references?.accounts ?? [], references?.services ?? []))
          }
        />
      )}
      {readOnly && !repository && (
        <small className="ow-profile-readonly">Customer details are read-only for this trip.</small>
      )}
      {booking.customerId && (
        <div className="ow-route-actions">
          <small>{customer ? 'Customer · ' + nameOf(customer.data) : 'Unavailable profile'}</small>
          {repository && (
            <button className="desk-link" type="button" onClick={() => change({ customerId: undefined })}>
              Use as guest
            </button>
          )}
        </div>
      )}
      <div className="ow-book-phones">
        <label className="ow-book-field">
          {phoneOptional ? 'Phone' : 'Phone *'}
          <span className="ow-book-phone">
            <span aria-hidden="true">🇨🇦 ▾</span>
            <input
              type="tel"
              aria-label={phoneOptional ? 'Phone' : 'Phone *'}
              placeholder="(555) 555-0100"
              required={!phoneOptional}
              minLength={7}
              maxLength={32}
              readOnly={readOnly}
              value={g.phone}
              onChange={(e) => set({ phone: e.target.value })}
            />
          </span>
        </label>
        <Field
          label="Phone Ext"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={10}
          readOnly={readOnly}
          value={g.extension ?? ''}
          onChange={(e) => set({ extension: e.target.value })}
        />
      </div>
      <Field
        label="First Name *"
        placeholder="First Name"
        maxLength={80}
        required
        readOnly={readOnly}
        value={g.firstName}
        onChange={(e) => set({ firstName: e.target.value })}
      />
      <Field
        label="Last Name *"
        placeholder="Last Name"
        maxLength={80}
        required
        readOnly={readOnly}
        value={g.lastName}
        onChange={(e) => set({ lastName: e.target.value })}
      />
      <Field
        label="External Id"
        placeholder="External ID"
        maxLength={100}
        readOnly={readOnly}
        value={g.externalId ?? ''}
        onChange={(e) => set({ externalId: e.target.value })}
      />
      <Field
        label="Email"
        placeholder="example@domain.com"
        type="email"
        maxLength={254}
        readOnly={readOnly}
        value={g.email ?? ''}
        onChange={(e) => set({ email: e.target.value })}
      />
      {g.email &&
        (booking.emailConsent ||
          references?.settings.alerts.emailPassenger ||
          !!references?.settings.alerts.passengerEmailReminders?.length) && (
          <Toggle
            label="Passenger agrees to email notices for this booking"
            value={!!booking.emailConsent}
            change={(emailConsent) => change({ emailConsent })}
            hint="Confirmations and reminders follow the fleet’s email settings."
          />
        )}
    </div>
  )
}

function Stepper({
  label,
  min,
  max,
  value,
  set,
}: {
  label: string
  min: number
  max: number
  value: number
  set: (value: number) => void
}) {
  const [editing, edit] = useState<string | null>(null)
  return (
    <span>
      <button
        className="ow-step"
        type="button"
        aria-label={'Increase ' + label}
        onClick={() => {
          edit(null)
          set(value === max ? min : value + 1)
        }}
      />
      <input
        aria-label={'Pickup ' + label}
        type="number"
        required
        min={min}
        max={max}
        inputMode="numeric"
        value={editing ?? pad(value)}
        onBlur={(e) => {
          if (e.target.validity.valid) edit(null)
        }}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          edit(e.target.value)
          if (e.target.validity.valid) set(e.target.valueAsNumber)
        }}
      />
      <button
        className="ow-step"
        type="button"
        aria-label={'Decrease ' + label}
        onClick={() => {
          edit(null)
          set(value === min ? max : value - 1)
        }}
      />
    </span>
  )
}

function Clock({ value, change }: { value: string; change: (value: string) => void }) {
  const [hour, minute] = value.split(':').map(Number)
  const set = (h: number, m: number) => change(pad(h) + ':' + pad(m))
  return (
    <div className="ow-book-clock">
      <Stepper
        label="hour"
        min={1}
        max={12}
        value={hour % 12 || 12}
        set={(h) => set((h % 12) + (hour >= 12 ? 12 : 0), minute)}
      />
      <b>:</b>
      <Stepper label="minute" min={0} max={59} value={minute} set={(m) => set(hour, m)} />
      <button type="button" onClick={() => set((hour + 12) % 24, minute)}>
        {hour >= 12 ? 'PM' : 'AM'}
      </button>
    </div>
  )
}

const dateLabel = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' })

export function Pickup({ booking, change, saved }: Fields & { saved?: Booking }) {
  const externalId = (
    <Field
      label="External Trip ID"
      maxLength={100}
      value={booking.externalTripId ?? ''}
      onChange={(e) => change({ externalTripId: e.target.value })}
    />
  )
  const [date, time] = booking.pickupLocal.split('T')
  return (
    <>
      {!saved && (
        <h3>
          <svg aria-hidden="true" width="10" height="14" viewBox="0 0 10 14" fill="currentColor">
            <path
              fillRule="evenodd"
              d="M5 14C4 12 0 7.5 0 5a5 5 0 0 1 10 0c0 2.5-4 7-5 9Zm0-11a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z"
            />
          </svg>
          Ride Details
        </h3>
      )}
      <div className="ow-book-datetime">
        <label className="ow-book-field">
          Pickup Date/Time *
          <input
            aria-label="Pickup Date/Time *"
            type="date"
            title="Local time in Edmonton"
            min="2000-01-01"
            max="2100-12-31"
            required
            value={date}
            onChange={(e) => change({ pickupLocal: e.target.value + 'T' + time })}
          />
          {date && <span aria-hidden="true">{dateLabel.format(new Date(date + 'T00:00:00Z'))}</span>}
        </label>
        <Clock value={time} change={(next) => change({ pickupLocal: date + 'T' + next })} />
      </div>
      {saved && (
        <div className="ow-res-zone">
          <strong>Local timezone:</strong> America/Edmonton
        </div>
      )}
      {!saved && externalId}
      <TripRoute booking={booking} change={change} saved={saved} />
      {saved && externalId}
    </>
  )
}

export function ServiceFields({ booking, change, detail = false }: Fields & { detail?: boolean }) {
  const { references } = useDesk()
  const services = references?.services ?? []
  const level = serviceFor(booking, services)
  return (
    <>
      <label className="ow-book-field">
        Pick A Service
        <select
          className="ow-book-choice"
          value={level?.id ?? ''}
          required={!!references}
          disabled={!references}
          onChange={(e) => {
            const next = services.find((s) => s.id === e.target.value)
            if (next)
              change(
                withService(
                  booking,
                  next,
                  references?.accounts.find((a) => a.id === booking.accountId),
                ),
              )
          }}
        >
          {!level && (
            <option value="">
              {booking.service}
              {references ? ' · Select active service' : ''}
            </option>
          )}
          {services.map((s) => (
            <option key={s.id} value={s.id}>
              {s.data.name}
            </option>
          ))}
        </select>
      </label>
      <div>
        <Field
          label="Passengers"
          name="passengers"
          type="number"
          required
          {...passengerRange(level?.data.inputs, level?.data.capacity)}
          value={booking.passengers || ''}
          onChange={(e) => change({ passengers: Number(e.target.value) })}
        />
        <Field
          label="Coupon Code"
          placeholder={detail ? 'Enter coupon code' : undefined}
          title="The server checks eligibility when quoting or booking."
          maxLength={60}
          value={booking.coupon ?? ''}
          onChange={(e) => change({ coupon: e.target.value })}
        />
      </div>
      <div data-booking-only>
        <RideInputs
          inputs={level?.data.inputs}
          answers={booking.answers}
          change={(answers) => change({ answers })}
          compact
        />
      </div>
      {(!!level?.data.hourlyRate || !!booking.hourly) && (
        <label className="ow-book-override">
          <input
            type="checkbox"
            checked={!!booking.hourly}
            onChange={(e) => change({ hourly: e.target.checked, rates: undefined })}
          />
          Hourly quote {level?.data.hourlyRate ? '· $' + (level.data.hourlyRate / 100).toFixed(2) + '/h' : ''}
        </label>
      )}
      {!detail && level && (!!level.data.requirements?.length || !!level.data.vehicleTypes?.length) && (
        <p className="desk-muted">
          Vehicle · {level.data.vehicleTypes?.join(' or ') || 'Any type'}{' '}
          {level.data.requirements?.join(', ')}
        </p>
      )}
      <label className="ow-book-field">
        Customer's Notes
        <textarea
          maxLength={1500}
          placeholder={
            detail
              ? 'Visible to dispatchers, drivers, and customers'
              : 'Visible to dispatchers, drivers and customers'
          }
          value={booking.customerNotes ?? ''}
          onChange={(e) => change({ customerNotes: e.target.value })}
        />
      </label>
      <label className="ow-book-field">
        Internal Notes
        <textarea
          className="ow-book-internal"
          maxLength={1500}
          placeholder="Only visible to dispatchers"
          value={booking.internalNotes ?? ''}
          onChange={(e) => change({ internalNotes: e.target.value })}
        />
      </label>
    </>
  )
}

export function Assignment({
  driverId,
  drivers,
  assign,
  booking,
  change,
  detail = false,
  allowUnassigned = true,
}: Fields & {
  allowUnassigned?: boolean
  driverId: string
  drivers: Driver[]
  assign: (id: string) => void
  detail?: boolean
}) {
  const permissions = useDesk().references?.settings.permissions
  return (
    <>
      <h3>{detail ? <Icon name="wheel" size={18} /> : <span aria-hidden="true">◉</span>}Driver</h3>
      {detail ? (
        <DriverChoice
          allowUnassigned={allowUnassigned}
          driverId={driverId}
          drivers={drivers}
          assign={assign}
        />
      ) : (
        <select
          className="ow-book-choice"
          aria-label="Driver"
          value={driverId}
          onChange={(e) => assign(e.target.value)}
        >
          <option value="">
            No driver assigned
            {permissions &&
              (permissions.viewJobs
                ? permissions.acceptJobs
                  ? ' · Eligible drivers can claim'
                  : ' · Drivers can view only'
                : ' · Dispatch only')}
          </option>
          {driverId && !drivers.some((d) => d.id === driverId) && (
            <option value={driverId}>Assigned driver</option>
          )}
          {drivers.map((d) => (
            <option key={d.id} value={d.id}>
              {[d.name, d.vehicle, d.online ? 'Online' : 'Offline'].filter(Boolean).join(' · ')}
            </option>
          ))}
        </select>
      )}
      {drivers.some((driver) => driver.id === driverId && !driver.online) && (
        <p className="ow-assignment-status">Driver offline. Changes will appear when the app reconnects.</p>
      )}
      <label className="ow-book-field">
        Driver's Notes
        <textarea
          maxLength={1500}
          className={detail ? 'ow-book-internal' : undefined}
          placeholder={
            detail ? 'Only visible to dispatchers and drivers' : 'Visible to dispatchers and drivers only'
          }
          value={booking.driverNotes ?? ''}
          onChange={(e) => change({ driverNotes: e.target.value })}
        />
      </label>
    </>
  )
}

export function Payment({ booking, change }: Fields) {
  const { references } = useDesk()
  const account = references?.accounts.find((v) => v.id === booking.accountId)
  const service = serviceFor(booking, references?.services)
  const methods = allowedPayments(account, service)
  return (
    <>
      <label className="ow-book-field">
        Account
        <select
          value={booking.accountId ?? ''}
          required={service?.data.corporate}
          onChange={(e) => {
            const next = references?.accounts.find((a) => a.id === e.target.value)
            change(withAccount(booking, next, references?.services ?? []))
          }}
        >
          <option value="">{service?.data.corporate ? 'Select corporate account' : 'Individual'}</option>
          {booking.accountId && !account && <option value={booking.accountId}>Account unavailable</option>}
          {references?.accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.data.name}
            </option>
          ))}
        </select>
      </label>
      <label className="ow-book-field">
        Payment Method
        <select
          value={methods.includes(booking.payment) ? booking.payment : ''}
          required
          onChange={(e) => change({ payment: e.target.value as Booking['payment'] })}
        >
          {!methods.includes(booking.payment) && (
            <option value="">{methods.length ? 'Choose payment' : 'Select corporate service'}</option>
          )}
          {methods.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </label>
    </>
  )
}
