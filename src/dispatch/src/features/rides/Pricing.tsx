import { rideTime } from './format.ts'
import logo from '../../core/ui/google-maps.svg'
import type { TripRouteData } from './useTripRoute.ts'
import { measurements } from './DrivingSummary.tsx'
import { useRowKeys } from '../../core/ui/useRowKeys.ts'
import { useCallback, useState, type ReactNode } from 'react'
import type { Booking, Rates } from '../../core/models/rides.ts'
import { emptyRates } from '../../core/models/rates.ts'
import { money } from '../../core/models/display.ts'
import { Amounts } from '../../core/ui/Amounts.tsx'
import { useData, useDesk } from '../../core/ui/desk.tsx'
import { Numeric, NumberInput, Toggle } from '../../core/ui/Forms.tsx'
import { Field } from './Fields.tsx'
import { Popup } from './Controls.tsx'

export function Pricing({
  value,
  set,
  children,
}: {
  value: Rates
  set: (rates: Rates) => void
  children?: ReactNode
}) {
  function amount(name: Exclude<keyof Rates, 'mode' | 'unit' | 'interval'>, label: string, unit?: string) {
    const scale = name === 'grace' ? 1 : 100
    const max = scale === 1 ? 1440 : name === 'tax' || name === 'tip' ? 100 : 99999.99
    const input = (
      <NumberInput
        accessibleName={label}
        value={value[name]}
        scale={scale}
        max={Math.round(max * scale)}
        set={(n) => set({ ...value, [name]: n })}
      />
    )
    return (
      <label className="ow-book-field">
        {label}
        {unit ? (
          <span className="ow-res-rate">
            {input}
            {name === 'distance' ? (
              <select
                aria-label="Distance unit"
                value={value.unit ?? 'km'}
                onChange={(e) => set({ ...value, unit: e.target.value === 'mile' ? 'mile' : 'km' })}
              >
                <option value="km">per kilometer</option>
                <option value="mile">per mile</option>
              </select>
            ) : (
              <select
                aria-label="Duration interval"
                value={value.interval || 1}
                onChange={(e) => set({ ...value, interval: Number(e.target.value) })}
              >
                {[1, 15, 30, 60].map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? 'per minute' : n === 60 ? 'per hour' : 'per ' + n + ' minutes'}
                  </option>
                ))}
              </select>
            )}
          </span>
        ) : (
          input
        )}
      </label>
    )
  }
  return (
    <div className="ow-res-pair" data-pricing>
      {amount('base', value.mode === 'flat' ? 'Flat Fare' : 'Base Fare')}
      {value.mode === 'custom' && (
        <>
          {amount('minimum', 'Minimum Fare')}
          {amount('distance', 'Distance Rate', 'per kilometer')}
          {amount('duration', 'Duration Rate', 'per minute')}
          {amount('extraPassenger', 'Rate Per Additional Passenger')}
        </>
      )}
      {amount('waiting', 'Waiting Rate (per minute)')}
      {amount('grace', 'Waiting Time Grace Period (minutes)')}
      {amount('tax', 'Tax (%)')}
      {amount('tip', 'Default Tip (%)')}
      {children}
    </div>
  )
}

export function RateType({ value, set }: { value: Rates; set: (rates: Rates) => void }) {
  return (
    <select
      aria-label="Rate type"
      className="ow-rate-type"
      value={value.mode}
      onChange={(e) => set({ ...value, mode: e.target.value === 'flat' ? 'flat' : 'custom' })}
    >
      <option value="flat">Flat Rate</option>
      <option value="custom">Custom</option>
    </select>
  )
}

export function Override({
  rates,
  set,
  base,
}: {
  base?: Rates
  rates?: Rates
  set: (rates?: Rates) => void
}) {
  return (
    <>
      <label className="ow-book-override" title="Save specific rates for this reservation.">
        <input
          type="checkbox"
          checked={!!rates}
          onChange={(e) => set(e.target.checked ? { ...(base ?? emptyRates) } : undefined)}
        />
        Override pricing <span aria-hidden="true">?</span>
      </label>
      {rates && (
        <>
          <label className="ow-book-field">
            Rate type
            <RateType value={rates} set={set} />
          </label>
          <Pricing key={rates.mode} value={rates} set={set} />
        </>
      )}
    </>
  )
}

export function Surcharges({
  booking,
  change,
}: {
  booking: Booking
  change: (patch: Partial<Booking>) => void
}) {
  const fees = booking.surcharges ?? []
  const keys = useRowKeys(fees)
  return (
    <>
      {fees.map((fee, index) => {
        const edit = (patch: Partial<typeof fee>) =>
          change({ surcharges: fees.map((v, i) => (index === i ? { ...fee, ...patch } : v)) })
        return (
          <div className="ow-fee" key={keys[index]}>
            <Field
              label="Surcharge"
              required
              maxLength={100}
              value={fee.label}
              onChange={(e) => edit({ label: e.target.value })}
            />
            <Numeric label="Amount ($)" scale={100} value={fee.amount} set={(amount) => edit({ amount })} />
            <Toggle label="Taxable" value={fee.taxable} change={(taxable) => edit({ taxable })} />
            <button
              className="desk-link"
              type="button"
              onClick={() => change({ surcharges: fees.filter((_, i) => index !== i) })}
            >
              Remove
            </button>
          </div>
        )
      })}
      <button
        className="desk-link"
        type="button"
        disabled={fees.length >= 12}
        onClick={() => change({ surcharges: [...fees, { label: '', amount: 0, taxable: true }] })}
      >
        + Add surcharge
      </button>
    </>
  )
}

// Keep native validation for trip and pricing fields without blocking
// a caller who has not yet supplied passenger details or instructions.
export function validForQuote(form: HTMLFormElement | null) {
  if (!form) return false
  const pending = form.querySelector('[data-address-pending]')
  if (pending) {
    pending.scrollIntoView({ block: 'nearest' })
    return false
  }
  const invalid = form.querySelectorAll<HTMLInputElement>('input:invalid,select:invalid,textarea:invalid')
  for (const field of invalid) {
    if (!field.closest('[data-booking-only]')) return field.reportValidity()
  }
  return true
}

type QuoteProps = {
  booking: Booking
  close: () => void
  rideId?: string
  booked?: number
  reviewFare?: boolean
  pricing?: () => void
  route: TripRouteData
  apply?: () => void
}

function StopLabel({ id, address, booking }: { id?: string; address: string; booking: Booking }) {
  const { routing } = useDesk()
  // The location field owns place resolution. Quoting never fetches it again.
  return (id && booking.landmarkIds?.includes(id) && routing?.label(id)) || address
}

export function Quote({
  booking: draft,
  close,
  rideId,
  booked,
  reviewFare,
  pricing,
  route,
  apply,
}: QuoteProps) {
  // A board refresh can recreate the same booking while the quote is open.
  // Price the reviewed draft once per ride version, including any unsaved edits.
  const [booking] = useState(draft)
  const needsRoute = !booking.distanceMeters || !booking.durationMinutes
  const { previewEstimate: estimate } = route
  const date = new Date(booking.pickupLocal.slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-CA', {
    dateStyle: 'medium',
    timeZone: 'UTC',
  })
  const { distanceMeters, durationMinutes } = measurements(booking, estimate)
  const summary = [
    distanceMeters && (distanceMeters / 1000).toFixed(2) + ' km',
    durationMinutes && durationMinutes + ' min',
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <Popup title="Fare estimate" close={close}>
      <div className="ow-quote-trip">
        {rideId && <strong>{rideId} · </strong>}
        {date} · {rideTime(booking.pickupLocal)} Edmonton
        <ol>
          <li data-pin="A">
            <StopLabel id={booking.pickupPlaceId} address={booking.pickup} booking={booking} />
          </li>
          {booking.stops?.map((stop, i) => (
            <li key={i} data-pin={i + 1}>
              <StopLabel id={stop.placeId} address={stop.address} booking={booking} />
            </li>
          ))}
          {booking.destination && (
            <li data-pin="B">
              <StopLabel id={booking.destinationPlaceId} address={booking.destination} booking={booking} />
            </li>
          )}
        </ol>
        <p>
          {booking.passengers} {booking.passengers === 1 ? 'passenger' : 'passengers'} · {booking.payment}
        </p>
        {booked != null && <p>Booked estimate · CAD {money(booked)}</p>}
        {reviewFare && (
          <p role="alert">The route changed during the trip. Review the fare before closing the ride.</p>
        )}
        {rideId && <h3>Current quote</h3>}
        {route.approximate && <p>Map preview uses an approximate address match.</p>}
      </div>
      {needsRoute && route.pending ? (
        <p role="status">Finding driving distance and time…</p>
      ) : (
        <>
          {summary && (
            <div className="ow-drive-summary">
              <strong>{summary}</strong>
              {needsRoute && estimate && (
                <>
                  <span>Excludes traffic</span>
                  {estimate.source === 'google' ? (
                    <img src={logo} alt="Google Maps" />
                  ) : (
                    <span>Edmonton streets</span>
                  )}
                </>
              )}
            </div>
          )}
          <QuoteResult
            booking={booking}
            rideId={rideId}
            meters={distanceMeters}
            minutes={durationMinutes}
            retryRoute={route.retryDirections}
            apply={apply}
          />
        </>
      )}
      <div className="ow-popup-actions">
        {pricing && (
          <button type="button" onClick={pricing}>
            Pricing &amp; stops
          </button>
        )}
        <button type="button" onClick={close}>
          Done
        </button>
      </div>
    </Popup>
  )
}

function QuoteResult({
  booking,
  rideId,
  meters,
  minutes,
  retryRoute,
  apply,
}: {
  booking: Booking
  rideId?: string
  meters?: number
  minutes?: number
  retryRoute?: () => void
  apply?: () => void
}) {
  const { operations } = useDesk()
  // Pricing is read-only. Saving or resolving a pending fare is a separate request.
  const read = useCallback(
    () =>
      operations.quote(
        {
          ...booking,
          distanceMeters: meters,
          durationMinutes: minutes,
        },
        rideId,
      ),
    [operations, booking, rideId, meters, minutes],
  )
  const { value: fare, error, pending, retry } = useData(read, false)
  return (
    <>
      {pending ? (
        <p role="status">Quoting…</p>
      ) : error ? (
        <p role="alert">
          {error}{' '}
          <button className="desk-link" type="button" onClick={retryRoute ?? retry}>
            {retryRoute ? 'Retry directions' : 'Retry'}
          </button>
        </p>
      ) : (
        fare && (
          <>
            <p>
              <strong>{fare.service}</strong>
              {fare.source !== fare.service && ' · ' + fare.source}
              {fare.account && ' · ' + fare.account}
            </p>
            <Amounts value={fare.charges} showTotal={false} />
            {fare.surcharges.map((fee, i) => (
              <p key={i}>
                {fee.label} · {money(fee.amount)}
                {fee.taxable ? ' + tax' : ''}
              </p>
            ))}
            <p className="ow-quote-total">Estimated CAD {money(fare.charges.total)}</p>
            {booking.coupon && !booking.customerId && !booking.guest.phone && (
              <p>Passenger coupon eligibility is checked at booking.</p>
            )}
            <small>Waiting, tolls and final adjustments may change this amount. No money is collected.</small>
            {apply && (
              <div className="ow-popup-actions">
                <button type="button" onClick={apply}>
                  Save fare to trip
                </button>
              </div>
            )}
          </>
        )
      )}
    </>
  )
}
