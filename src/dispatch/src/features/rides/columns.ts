import type { RideRow } from '../../core/models/rides.ts'
import { rideDay, rideTime, rowStatus, timeZone } from './format.ts'

// Widths are CSS pixels. Keep room for street names and a long month.
export const columns = {
  Reservation: [200, (r: RideRow) => r.id],
  Date: [140, (r: RideRow) => rideDay(r.pickupAt)],
  Time: [100, (r: RideRow) => rideTime(r.pickupAt)],
  Timezone: [180, (r: RideRow) => timeZone(r.pickupAt)],
  'Pick-Up': [260, (r: RideRow) => r.pickup],
  'Drop-Off': [260, (r: RideRow) => r.destination || '—'],
  Passengers: [190, (r: RideRow) => '(' + r.passengers + ') ' + r.passenger],
  Driver: [160, (r: RideRow) => r.driverName || 'Unassigned'],
  Service: [180, (r: RideRow) => r.service],
  Account: [160, (r: RideRow) => r.account || 'Personal'],
  Payment: [
    120,
    (r: RideRow) =>
      r.billing === 'open'
        ? r.pendingEstimate
          ? 'Fare pending'
          : r.payment
        : r.billing === 'closed'
          ? 'Closed'
          : 'Void',
  ],
  Status: [120, rowStatus],
} as const

export type ColumnName = keyof typeof columns
export type Layout = {
  order: ColumnName[]
  hidden: ColumnName[]
  widths: Partial<Record<ColumnName, number>>
}
export type ColumnView = {
  layout: Layout
  change: (layout: Layout) => void
  width: (name: ColumnName) => number
}
export const defaultLayout: Layout = {
  order: Object.keys(columns) as ColumnName[],
  hidden: ['Timezone'],
  widths: {},
}
const compactWidths: Layout['widths'] = { Reservation: 120, Time: 80 }
export const columnWidth = (name: ColumnName, compact: boolean) =>
  (compact ? compactWidths[name] : undefined) ?? columns[name][0]

export const minWidth = 60
export const maxWidth = 800
export const clampWidth = (width: number) => Math.max(minWidth, Math.min(maxWidth, Math.round(width)))
export function resized(layout: Layout, name: ColumnName, width?: number): Layout {
  const widths = { ...layout.widths }
  if (width === undefined) delete widths[name]
  else widths[name] = clampWidth(width)
  return { ...layout, widths }
}

export function moved(layout: Layout, index: number, shift: -1 | 1): Layout {
  const order = [...layout.order]
  const next = index + shift
  if (!order[index] || !order[next]) return layout
  order.splice(next, 0, ...order.splice(index, 1))
  return { ...layout, order }
}

// Store only validated column names and dimensions. Never persist a search or a ride.
const storageKey = 'waygon.rideColumns.v1'
export function loadLayout(): Layout {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
    if (!Array.isArray(saved?.order) || !Array.isArray(saved.hidden)) return defaultLayout
    const order = new Set<ColumnName>()
    for (const key of saved.order) if (defaultLayout.order.includes(key)) order.add(key)
    const widths: Layout['widths'] = {}
    for (const name of defaultLayout.order) {
      order.add(name)
      const width = saved.widths?.[name]
      if (Number.isFinite(width)) widths[name] = clampWidth(width)
    }
    const hidden = defaultLayout.order.filter((name) => name !== 'Reservation' && saved.hidden.includes(name))
    return { order: [...order], hidden, widths }
  } catch {
    return defaultLayout
  }
}

export function saveLayout(layout: Layout) {
  try {
    if (layout === defaultLayout) localStorage.removeItem(storageKey)
    else localStorage.setItem(storageKey, JSON.stringify(layout))
  } catch {
    // Private browsing may disable storage. The open board still keeps its layout.
  }
}
