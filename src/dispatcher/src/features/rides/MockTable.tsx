import { useEffect, useRef, useState } from 'react'

const columns = [
  ['Reservation', 175], ['Date', 122], ['Time', 88], ['Pick-Up', 227],
  ['Drop-Off', 227], ['Passengers', 140], ['Driver', 140], ['Farm Status', 105],
  ['Service', 175], ['Account', 122], ['Payment', 105], ['Status', 105],
] as const

// Fictional stops, with deliberately long labels to exercise the table's clipping.
const stops = [
  'Northview Centre, 12 Cedar Avenue', 'Westlake Clinic, 80 Birch Street',
  'Linden House, 22 Primrose Road', 'Orchard Medical Plaza, 65 Grove Lane',
  'Oak Terrace, 117 Willow Boulevard', 'Riverpark Pavilion, 41 Spruce Court',
  'Pine Ridge, 8 Westbrook Place', 'Maple Gardens, 605 Meadow Road',
  'Hilltop Centre, 45 Old Mill Drive', 'Cloverfield Square, 36 Garden Way',
  'Springvale Hospital, 77 Sunrise Avenue', 'Kingswood Lodge, 92 Cypress Street',
  'Lakeshore Village, 208 Crescent Lane',
]

const batchSize = 40
const rows = Array.from({ length: 5 * batchSize }, (_, i) => {
  const minutes = 10 * 60 + Math.floor(i / 3) * 10
  const hour = Math.floor(minutes / 60)
  return [
    'RES-OW' + (1001 + i), 'Fri, December 25',
    (hour % 12 || 12) + ':' + String(minutes % 60).padStart(2, '0') + (hour < 12 ? ' AM' : ' PM'),
    stops[i * 3 % stops.length] + ', North District', stops[(i * 3 + 1 + i % 7) % stops.length] + ', West District',
    '(' + (i % 7 === 5 ? 2 : 1) + ') Passenger P' + (i + 1), 'Driver D' + (1 + i * 5 % 11),
    'Not Farmed', 'Accessible Van', '—', 'External', 'Scheduled',
  ]
})

export function MockTable({ onOpen, selected }: {
  onOpen: (id: string) => void
  selected: string | null
}) {
  const [limit, setLimit] = useState(batchSize)
  const viewport = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!end.current) return
    // Simulate incremental loading only. There is no ride-list endpoint.
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setLimit(n => Math.min(n + batchSize, rows.length))
    }, { root: viewport.current, rootMargin: '0px 0px 96px' })
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [limit])

  return (
    <div className="ow-table-window" ref={viewport}>
      <table aria-label="Sample rides">
        <colgroup>{columns.map(([name, width]) => <col key={name} width={width} />)}</colgroup>
        <thead><tr>{columns.map(([name]) => <th key={name} scope="col">{name}</th>)}</tr></thead>
        <tbody>
          {rows.slice(0, limit).map(row => (
            <tr key={row[0]} data-selected={selected === row[0]} onClick={() => onOpen(row[0])}>
              {row.map((value, i) => (
                <td key={columns[i][0]}>
                  {i === 0
                    ? <button type="button" aria-haspopup="dialog">{value}</button>
                    : value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {limit < rows.length && <div ref={end} className="ow-load-edge" />}
    </div>
  )
}
