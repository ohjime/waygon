import type { ReactNode } from 'react'
import { useRowKeys } from '../../core/ui/useRowKeys.ts'
import { emptyRates } from '../../core/models/rates.ts'
import type { Rule } from '../../core/repositories/operations.ts'
import { Field, Input, Numeric, Toggle } from '../../core/ui/Forms.tsx'

export type Detail = Rule['data']
export type Edit = { data: Detail; change: (patch: Partial<Detail>) => void }
type Fee = NonNullable<Detail['fees']>[number]
type Rates = NonNullable<Detail['rates']>
const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
function time(value: number) {
  const pair = (n: number) => String(n).padStart(2, '0')
  return pair(Math.floor(value / 60) % 24) + ':' + pair(value % 60)
}
function minutes(text: string) {
  const [hh, mm] = text.split(':').map(Number)
  return hh * 60 + mm
}

export function RatesEditor({
  data,
  change,
  single = false,
  children,
}: Edit & { single?: boolean; children?: ReactNode }) {
  const r = data.rates ?? emptyRates
  const set = (patch: Partial<Rates>) => change({ rates: { ...r, ...patch } })
  const fees = data.fees ?? []
  const keys = useRowKeys(fees)
  const add = () =>
    change({
      fees: [...fees, { label: '', amount: 0, days: [], startMinute: 0, endMinute: 1440, taxable: true }],
    })
  const update = (i: number, patch: Partial<Fee>) =>
    change({ fees: fees.map((fee, j) => (i === j ? { ...fee, ...patch } : fee)) })
  const timed = r.mode === 'custom'
  return (
    <>
      <h3>Pricing (CAD)</h3>
      <div className="desk-grid fare-rates">
        <Field label="Pricing">
          <select value={r.mode} onChange={(e) => set({ mode: e.target.value as Rates['mode'] })}>
            <option value="flat">Flat Rate</option>
            <option value="custom">Custom</option>
          </select>
        </Field>
        <Numeric
          label={timed ? 'Base fare' : 'Flat fare'}
          value={r.base}
          scale={100}
          set={(base) => set({ base })}
        />
        {timed && (
          <>
            <Numeric label="Minimum fare" value={r.minimum} scale={100} set={(minimum) => set({ minimum })} />
            <div className="fare-unit">
              {' '}
              <Numeric
                label={'Per ' + (r.unit || 'km')}
                scale={100}
                value={r.distance}
                set={(distance) => set({ distance })}
              />{' '}
              <Field label="Distance unit">
                <select
                  value={r.unit || 'km'}
                  onChange={(e) => set({ unit: e.target.value as Rates['unit'] })}
                >
                  <option value="km">Kilometre</option>
                  <option value="mile">Mile</option>
                </select>
              </Field>
            </div>
            <div className="fare-unit">
              {' '}
              <Numeric
                label="Per time unit"
                value={r.duration}
                set={(duration) => set({ duration })}
                scale={100}
              />{' '}
              <Field label="Time unit">
                <select value={r.interval || 1} onChange={(e) => set({ interval: Number(e.target.value) })}>
                  {[1, 15, 30, 60].map((n) => (
                    <option key={n} value={n}>
                      {n === 1 ? 'Minute' : n + ' minutes'}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <Numeric
              label="Per additional passenger"
              value={r.extraPassenger}
              scale={100}
              set={(extraPassenger) => set({ extraPassenger })}
            />
          </>
        )}
        <Numeric
          label="Per minute waiting"
          value={r.waiting}
          set={(waiting) => set({ waiting })}
          scale={100}
        />
        <Numeric label="Free waiting minutes" value={r.grace} set={(grace) => set({ grace })} max={1440} />
        <Numeric label="Tax (%)" value={r.tax} set={(tax) => set({ tax })} scale={100} max={10000} />
        <Numeric label="Default tip (%)" value={r.tip} set={(tip) => set({ tip })} scale={100} max={10000} />
      </div>
      {children}
      {!single && (
        <>
          <h3>Surcharges</h3>
          <p>
            Applies at pickup time in Edmonton. Leave all days clear for every day. Midnight ends the day.
            Split overnight fees across two windows.
          </p>
          {fees.map((fee, i) => (
            <fieldset key={keys[i]} className="pricing-fee">
              <legend>Surcharge {i + 1}</legend>
              <div className="desk-grid">
                <Input
                  label="Description"
                  value={fee.label}
                  required
                  maxLength={100}
                  set={(label) => update(i, { label })}
                />
                <Numeric
                  label="Charge (CAD)"
                  value={fee.amount}
                  scale={100}
                  set={(amount) => update(i, { amount })}
                />
                <Input
                  label="Starts at"
                  type="time"
                  required
                  value={time(fee.startMinute)}
                  set={(v) => {
                    if (v) update(i, { startMinute: minutes(v) })
                  }}
                />
                <Input
                  label="Ends before"
                  type="time"
                  required
                  value={time(fee.endMinute)}
                  set={(v) => {
                    if (v) update(i, { endMinute: minutes(v) || 1440 })
                  }}
                />
              </div>
              {fee.startMinute >= fee.endMinute && (
                <p role="alert">Choose an end after the start or midnight.</p>
              )}
              <div className="desk-choices">
                {days.map((name, day) => (
                  <Toggle
                    label={name}
                    key={name}
                    value={fee.days.includes(day)}
                    change={(yes) =>
                      update(i, { days: yes ? [...fee.days, day] : fee.days.filter((d) => d !== day) })
                    }
                  />
                ))}
              </div>
              <div className="desk-choices">
                <Toggle
                  label="Driver editable"
                  value={!!fee.driverEditable}
                  change={(driverEditable) => update(i, { driverEditable })}
                />
                <Toggle label="Taxable" value={fee.taxable} change={(taxable) => update(i, { taxable })} />
                <div className="desk-spacer" />
                <button
                  className="desk-link"
                  type="button"
                  onClick={() => change({ fees: fees.filter((_, j) => i !== j) })}
                >
                  Remove surcharge
                </button>
              </div>
            </fieldset>
          ))}
          <button className="desk-button" type="button" onClick={add} disabled={fees.length >= 12}>
            + Add surcharge
          </button>
        </>
      )}
    </>
  )
}
