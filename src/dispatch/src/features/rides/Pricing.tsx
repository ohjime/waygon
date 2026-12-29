import { usePlaceLabel } from '../../core/ui/PlaceInput.tsx'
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

type QuoteProps = {
  booking: Booking
  close: () => void
  rideId?: string
  booked?: number
  reviewFare?: boolean
  pricing?: () => void
  estimate?: { meters: number; minutes: number; source: string }
  pendingRoute?: boolean
}

function StopLabel({ id, address, booking }: { id?: string; address: string; booking: Booking }) {
  const { routing } = useDesk()
  const { label } = usePlaceLabel(
    routing ?? undefined,
    id && booking.landmarkIds?.includes(id) ? id : undefined,
  )
  return label || address
}

export function Quote({
  booking: draft,
  close,
  rideId,
  booked,
  reviewFare,
  pricing,
  estimate,
  pendingRoute,
}: QuoteProps) {
  // A board refresh can recreate the same booking while the quote is open.
  // Price the reviewed draft once per ride version, including any unsaved edits.
  const [booking] = useState(draft)
  const needsRoute = !booking.distanceMeters || !booking.durationMinutes
  const useRoute = needsRoute && !!estimate
  return (
    <Popup title="Fare estimate" close={close}>
      {rideId && (
        <div className="ow-quote-trip">
          <strong>{rideId}</strong> · {booking.pickupLocal.replace('T', ' ')} Edmonton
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
            <p role="alert">
              The route changed during the trip. Verify the distance and duration before using this estimate.
            </p>
          )}
          <h3>Current quote</h3>
          {useRoute && (
            <small className="ow-quote-source">
              {estimate.source} supplied the{' '}
              {booking.distanceMeters
                ? 'duration'
                : booking.durationMinutes
                  ? 'distance'
                  : 'distance and duration'}{' '}
              for this quote. No traffic adjustment.
            </small>
          )}
        </div>
      )}
      {needsRoute && pendingRoute ? (
        <p role="status">Finding driving distance and time…</p>
      ) : (
        <QuoteResult
          booking={booking}
          rideId={rideId}
          meters={useRoute && !booking.distanceMeters ? estimate.meters : undefined}
          minutes={useRoute && !booking.durationMinutes ? estimate.minutes : undefined}
        />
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
}: {
  booking: Booking
  rideId?: string
  meters?: number
  minutes?: number
}) {
  const { operations } = useDesk()
  // The quote is a read. Never transfer a route estimate to the saved booking.
  const read = useCallback(
    () =>
      operations.quote(
        {
          ...booking,
          distanceMeters: meters ?? booking.distanceMeters,
          durationMinutes: minutes ?? booking.durationMinutes,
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
          <button className="desk-link" type="button" onClick={retry}>
            Retry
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
            {(fare.rates.mode === 'custom' || !!fare.distanceMeters || !!fare.durationMinutes) && (
              <p>
                {(fare.distanceMeters / 1000).toFixed(2)} km · {fare.durationMinutes} min
              </p>
            )}
            <Amounts value={fare.charges} showTotal={false} />
            {fare.surcharges.map((fee, i) => (
              <p key={i}>
                {fee.label} · {money(fee.amount)}
                {fee.taxable ? ' + tax' : ''}
              </p>
            ))}
            <p className="ow-quote-total">Estimated CAD {money(fare.charges.total)}</p>
            <small>Waiting, tolls and final adjustments may change this amount. No money is collected.</small>
          </>
        )
      )}
    </>
  )
}
