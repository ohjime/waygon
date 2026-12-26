import type { Adjustment, Charges, Permissions } from './driver'

export type Terms = {
  fare: string
  tip: string
  waiting: string
  tolls: string
  label: string
  extra: string
  taxable: boolean
}
export const initialTerms: Terms = {
  fare: '',
  tip: '',
  waiting: '',
  tolls: '',
  label: '',
  extra: '',
  taxable: false,
}

// Convert decimal text directly to CAD cents. Reject scientific notation,
// clipped values and negative amounts instead of silently rounding them.
function cents(text: string) {
  const n = text.trim().replace(',', '.')
  if (n === '') return undefined
  if (!/^(?:\d{1,5}(?:\.\d{1,2})?|\.\d{1,2})$/.test(n))
    throw new Error('Enter a positive amount or zero with up to two decimal places.')
  const [whole, frac = ''] = n.split('.')
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'))
}

export function adjustments(t: Terms, p: Permissions): Adjustment {
  const result: Adjustment = {}
  if (!p.viewPricing) return result
  if (p.editPricing) result.fareCents = cents(t.fare)
  if (p.addTip) result.tipCents = cents(t.tip)
  if (p.addSurcharges) {
    if (t.waiting.trim()) {
      if (!/^\d{1,5}$/.test(t.waiting.trim()) || Number(t.waiting) > 10080)
        throw new Error('Enter whole waiting minutes up to 10,080.')
      result.waitingMinutes = Number(t.waiting)
    }
    result.tolls = cents(t.tolls)
    const amount = cents(t.extra)
    if (amount !== undefined || t.label.trim()) {
      if (!t.label.trim() || amount === undefined)
        throw new Error('Include a name and amount for the extra charge.')
      result.extra = { label: t.label.trim(), amount, taxable: t.taxable }
    }
  }
  return result
}

export function amounts(c: Charges): [string, number][] {
  const all: [string, number][] = [
    ['Fare', c.subtotal],
    ['Discount', -c.discount],
    ['Waiting', c.waiting],
    ['Surcharges', c.surcharges],
    ['Tolls', c.tolls],
    ['Tax', c.tax],
    ['Tip', c.tip],
  ]
  return all.filter(([name, v]) => v !== 0 || name === 'Fare')
}
