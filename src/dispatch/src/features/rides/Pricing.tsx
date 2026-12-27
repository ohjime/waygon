import { useRowKeys } from '../../core/ui/useRowKeys.ts'
import { useCallback, type ReactNode } from 'react'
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

export function Quote({ booking, close, rideId }: { booking: Booking; close: () => void; rideId?: string }) {
  const { operations } = useDesk()
  const read = useCallback(() => operations.quote(booking, rideId), [operations, booking, rideId])
  const { value: fare, error, pending, retry } = useData(read, false)
  return (
    <Popup title="Fare estimate" close={close}>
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
              <strong>{fare.source}</strong> · {fare.service}
            </p>
            {fare.rates.mode === 'custom' && (
              <p>
                {(fare.distanceMeters / 1000).toFixed(2)} km · {fare.durationMinutes} min
              </p>
            )}
            <Amounts value={fare.charges} />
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
      <div className="ow-popup-actions">
        <button type="button" onClick={close}>
          Done
        </button>
      </div>
    </Popup>
  )
}
