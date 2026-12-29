import { useState } from 'react'
import { dayAfter, money } from '../../core/models/display.ts'
import type { WeeklyReports } from '../../core/repositories/operations.ts'

type Week = WeeklyReports['weeks'][number]
const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const fullDate = new Intl.DateTimeFormat('en-CA', {
  month: 'long',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
})
const axis = new Intl.NumberFormat('en-CA', { notation: 'compact', maximumFractionDigits: 2 })
const date = (value: string) => fullDate.format(new Date(value + 'T12:00:00Z'))

// Keep integer cents for the total and tooltip. Only the chart scale rounds.
function RevenueChart({ week: w }: { week: Week }) {
  const [active, select] = useState<number | null>(null)
  const high = Math.max(100, ...w.daily)
  const magnitude = 10 ** Math.floor(Math.log10(high / 5))
  const tick = ([1, 2, 2.5, 5, 10].find((n) => n * magnitude * 5 >= high) ?? 10) * magnitude
  const points = w.daily.map((amount, i) => ({
    x: 56 + 54 * i,
    y: 177 - (165 * amount) / (5 * tick),
    amount,
    day: date(dayAfter(w.from, i)),
  }))
  const polyline = points.map((p) => p.x + ',' + p.y).join(' ')
  const item = active === null ? null : points[active]
  return (
    <figure
      className="report-chart"
      onPointerLeave={(event) => {
        if (event.pointerType === 'mouse') select(null)
      }}
    >
      <svg
        viewBox="0 0 400 210"
        role="img"
        aria-label={'Daily Revenue. ' + points.map((p) => p.day + ' ' + money(p.amount)).join(', ')}
        tabIndex={0}
        onFocus={() => select((day) => day ?? 0)}
        onBlur={() => select(null)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
            e.preventDefault()
            select(((active ?? 0) + (e.key === 'ArrowRight' ? 1 : 6)) % 7)
          }
          if (e.key === 'Escape') select(null)
        }}
      >
        {Array.from({ length: 6 }, (_, i) => (
          <g key={i}>
            <line x1="56" x2="380" y1={177 - 33 * i} y2={177 - 33 * i} stroke="#e4e7e9" />
            <text x="47" y={181 - 33 * i} textAnchor="end">
              {'$' + axis.format((i * tick) / 100)}
            </text>
          </g>
        ))}
        {points.map(({ x }, i) => (
          <g key={i}>
            <line x1={x} x2={x} y1="12" y2="177" stroke="#eceef0" />
            <text x={x} y="197" textAnchor="middle">
              {days[i]}
            </text>
          </g>
        ))}
        <polygon points={'56,177 ' + polyline + ' 380,177'} fill="#0072ae" fillOpacity=".12" />
        <polyline fill="none" points={polyline} stroke="#0072ae" strokeWidth="2.5" strokeLinejoin="round" />
        {points.map(({ x, y }, i) => (
          <g key={i}>
            <circle
              cx={x}
              cy={y}
              r={active === i ? 5.5 : 4}
              fill="#0072ae"
              stroke="white"
              strokeWidth="1.5"
            />
            <rect
              x={x - 25}
              y="0"
              width="52"
              height="205"
              fill="transparent"
              onPointerEnter={() => select(i)}
              onPointerDown={() => select(i)}
              onClick={() => select(i)}
            />
          </g>
        ))}
      </svg>
      <figcaption>
        {item ? (
          <span>
            {item.day} · <b>{money(item.amount)}</b>
          </span>
        ) : (
          <span>Daily Revenue</span>
        )}
      </figcaption>
    </figure>
  )
}

export function Weekly({
  reports,
  generate,
  locked,
}: {
  reports: WeeklyReports
  generate: (kind: 'trips' | 'drivers', from: string, to: string) => void
  locked: boolean
}) {
  return (
    <section aria-label="Weekly Reports" className="report-weekly">
      {reports.weeks.map((w) => {
        const dates = date(w.from) + ' to ' + date(w.to)
        const unknown =
          w.canceled - w.dispatchCanceled - w.driverCanceled - w.riderCanceled - w.automaticCanceled
        return (
          <article key={w.from} aria-label={dates}>
            <div className="report-overview">
              <div className="weekly-revenue">
                <strong>{money(w.billed)}</strong>
                <p>Weekly Revenue</p>
                {!!w.unpostedTrips && (
                  <small>
                    {money(w.unpostedFares ?? 0)} in {w.unpostedTrips} imported {w.unpostedTrips === 1 ? 'fare' : 'fares'} excluded from revenue until billed
                  </small>
                )}
                <time dateTime={w.from}>{date(w.from)}</time> to <br />
                <time dateTime={w.to}>{date(w.to)}</time>
                <small>
                  {w.newCustomers} New / {w.returningCustomers} Returning
                  <br />
                  Customers
                </small>
              </div>
              <RevenueChart week={w} />
              <dl aria-label={w.completed + ' rides completed, ' + w.canceled + ' canceled'}>
                <div>
                  <dt>Rides Completed</dt>
                  <dd>{w.completed}</dd>
                </div>
                <div>
                  <dt>Rider Cancelled</dt>
                  <dd>{w.riderCanceled}</dd>
                </div>
                <div>
                  <dt>Dispatcher Cancelled</dt>
                  <dd>{w.dispatchCanceled}</dd>
                </div>
                <div>
                  <dt>Driver Cancelled</dt>
                  <dd>{w.driverCanceled}</dd>
                </div>
                <div>
                  <dt>Auto-Dispatch Cancelled</dt>
                  <dd>{w.automaticCanceled}</dd>
                </div>
                {unknown > 0 && (
                  <div>
                    <dt>Other Cancellations</dt>
                    <dd>{unknown}</dd>
                  </div>
                )}
              </dl>
            </div>
            <footer>
              <button
                className="desk-link"
                type="button"
                disabled={locked}
                onClick={() => generate('trips', w.from, w.to)}
              >
                Weekly Report (CSV)
              </button>
              <span aria-hidden="true">|</span>
              <button
                className="desk-link"
                type="button"
                disabled={locked}
                onClick={() => generate('drivers', w.from, w.to)}
              >
                Driver Revenue Report (CSV)
              </button>
            </footer>
          </article>
        )
      })}
      <p className="report-legend">
        Billed revenue in CAD · Pickup dates in {reports.zone} · Customer counts use linked, completed rides.
      </p>
    </section>
  )
}
