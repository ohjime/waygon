import { parseCSV } from './csv.ts'
import { emptyRates } from './rates.ts'
import type { Rates } from './rides.ts'

type Zone = { id: string; data: { name: string } }
type Rate = { name: string; pickupZone?: string; destinationZone?: string; rates: Rates }

const columns = [
  'Name',
  'Start Zone',
  'End Zone',
  'Base Fare',
  'Type',
  'Minimum Fare',
  'Distance Rate',
  'Unit',
  'Duration Rate',
  'Interval',
  'Additional Passenger',
  'Waiting Rate',
  'Grace Minutes',
  'Tax %',
  'Tip %',
]
const decimal = (n: number) => (n / 100).toFixed(2)
export function exportRates(rows: Rate[], zones: Zone[]) {
  const label = (id?: string) => zones.find((z) => z.id === id)?.data.name ?? ''
  return [
    columns,
    ...rows.map(({ name, pickupZone, destinationZone, rates: r }) => [
      name,
      label(pickupZone),
      label(destinationZone),
      decimal(r.base),
      r.mode,
      decimal(r.minimum),
      decimal(r.distance),
      r.unit || 'km',
      decimal(r.duration),
      String(r.interval || 1),
      decimal(r.extraPassenger),
      decimal(r.waiting),
      String(r.grace),
      decimal(r.tax),
      decimal(r.tip),
    ]),
  ]
}

export function importRates(text: string, zones: Zone[]): Rate[] {
  const [header, ...rows] = parseCSV(text)
  if (
    !header ||
    ![4, columns.length].includes(header.length) ||
    header.some((v, i) => columns[i] !== v) ||
    !rows.length ||
    rows.length > 500
  )
    throw new Error(
      'Use the downloaded column headings and 1 to 500 rates. Flat fares need only the first four columns.',
    )
  const directions = new Set<string>()
  return rows.map((row, index) => {
    const error = (message: string) => new Error('Row ' + (index + 2) + '. ' + message)
    function zone(value: string) {
      if (!value) return undefined
      const found = zones.find((z) => z.data.name.toLowerCase() === value.toLowerCase())
      if (!found) throw error('Choose an active zone.')
      return found.id
    }
    function amount(i: number, maximum = 9999999) {
      const n = row[i] || '0'
      const value = Math.round(Number(n) * 100)
      if (!/^\d{1,5}(\.\d{1,2})?$/.test(n) || value > maximum) throw error('Check ' + columns[i] + '.')
      return value
    }
    const name = row[0],
      pickupZone = zone(row[1]),
      destinationZone = zone(row[2])
    const key = [pickupZone, destinationZone].join('/')
    if (!name || name.length > 120 || !row[3] || (!pickupZone && !destinationZone) || directions.has(key))
      throw error('Include a name, a fare and a unique direction with at least one zone.')
    directions.add(key)
    const mode = row[4] || 'flat',
      unit = row[7] || 'km'
    const interval = Number(row[9] || 1),
      grace = Number(row[12] || 0)
    if (
      (mode !== 'flat' && mode !== 'custom') ||
      (unit !== 'km' && unit !== 'mile') ||
      ![1, 15, 30, 60].includes(interval) ||
      !/^\d{1,4}$/.test(row[12] || '0') ||
      grace > 1440
    )
      throw error('Check pricing type, distance unit and minutes.')
    return {
      name,
      pickupZone,
      destinationZone,
      rates: {
        ...emptyRates,
        mode,
        base: amount(3),
        minimum: amount(5),
        distance: amount(6),
        duration: amount(8),
        extraPassenger: amount(10),
        waiting: amount(11),
        grace,
        tax: amount(13, 10000),
        tip: amount(14, 10000),
        interval,
        unit,
      },
    }
  })
}
