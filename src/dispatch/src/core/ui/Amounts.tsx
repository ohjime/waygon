import { Fragment } from 'react'
import { money } from '../models/display.ts'
import type { Charges } from '../models/rides.ts'

export function Amounts({ value, showTotal = true }: { value: Charges; showTotal?: boolean }) {
  const lines: [string, number][] = [
    ['Fare', value.subtotal],
    ['Discount', -value.discount],
    ['Wait time', value.waiting],
    ['Tolls', value.tolls],
    ['Surcharges', value.surcharges],
    ['Tax', value.tax],
    ['Tip', value.tip],
  ]
  return (
    <dl className="desk-pairs">
      {lines.map(([label, amount]) =>
        amount || label === 'Fare' ? (
          <Fragment key={label}>
            <dt>{label}</dt>
            <dd>{money(amount)}</dd>
          </Fragment>
        ) : null,
      )}
      {showTotal && (
        <>
          <dt><strong>Total CAD</strong></dt>
          <dd><strong>{money(value.total)}</strong></dd>
        </>
      )}
    </dl>
  )
}
