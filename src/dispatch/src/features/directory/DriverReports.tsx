import { useCallback, useState } from 'react'
import { dayAfter, when } from '../../core/models/display.ts'
import type { DriverDetails } from '../../core/repositories/operations.ts'
import { useDesk, useData } from '../../core/ui/desk.tsx'
import { Toggle, Numeric } from '../../core/ui/Forms.tsx'
import { LoadError } from '../../core/ui/Status.tsx'
import { download } from '../../core/ui/Table.tsx'
import type { ChangeDetails } from './DriverProfile.tsx'

type Rates = NonNullable<DriverDetails['commission']>
export function Commissions({
  defaults,
  override,
  change,
}: {
  defaults: Rates
  override?: Rates
  change: ChangeDetails
}) {
  const rates = override ?? defaults
  return (
    <section className="driver-commissions">
      <h3>Commission Rates</h3>
      {!defaults.enabled ? (
        <p>Commissions are disabled.</p>
      ) : (
        <>
          <Toggle
            label="Use fleet commission rates"
            value={!override}
            change={(use) => change({ commission: use ? undefined : { ...defaults } })}
          />
          <fieldset className="desk-grid" disabled={!override}>
            <Toggle
              label="Enable commissions for this driver"
              value={rates.enabled}
              change={(enabled) => change({ commission: { ...rates, enabled } })}
            />
            {(['subtotal', 'waiting', 'tolls', 'tips', 'adjustment'] as const).map((key) => {
              const adjustment = key === 'adjustment'
              return (
                <Numeric
                  key={key}
                  label={adjustment ? 'Adjustment (CAD)' : key[0].toUpperCase() + key.slice(1) + ' (%)'}
                  scale={100}
                  min={adjustment ? -9999999 : 0}
                  max={adjustment ? 9999999 : 10000}
                  value={rates[key]}
                  set={(n) => change({ commission: { ...rates, [key]: n } })}
                />
              )
            })}
          </fieldset>
          <small>Changes apply when future fares are closed. Recorded earnings stay the same.</small>
        </>
      )}
    </section>
  )
}

export function Ratings({ id }: { id: string }) {
  const { operations } = useDesk()
  const [offset, page] = useState(0)
  const read = useCallback(() => operations.driverRatings(id, offset), [operations, id, offset])
  const { value, error, retry, pending } = useData(read, false)
  if (error) return <LoadError error={error} retry={retry} />
  if (!value) return <p role="status">Loading ratings…</p>
  return (
    <section className="driver-ratings">
      <h3>
        {value.count
          ? value.average.toFixed(1) +
            ' out of 5 · ' +
            value.count +
            ' ' +
            (value.count === 1 ? 'rating' : 'ratings')
          : 'Ratings'}
      </h3>
      {!value.count && <p>No ratings yet.</p>}
      {value.items.map((r) => (
        <article key={r.rideId}>
          <span aria-label={r.stars + ' out of 5'}>
            {'★'.repeat(r.stars)}
            {'☆'.repeat(5 - r.stars)}
          </span>
          <small>
            {r.rideId} · {when(r.at)}
          </small>
          {r.comment && <p>{r.comment}</p>}
        </article>
      ))}
      {(offset > 0 || value.count > 25) && (
        <div className="desk-choices">
          <button
            type="button"
            className="desk-link"
            disabled={!offset || pending}
            onClick={() => page(offset - 25)}
          >
            Previous
          </button>
          <button
            type="button"
            className="desk-link"
            disabled={offset + 25 >= value.count || pending}
            onClick={() => page(offset + 25)}
          >
            Next
          </button>
        </div>
      )}
    </section>
  )
}

function History({ id, kind, zone }: { id: string; kind: 'rides' | 'online'; zone: string }) {
  const { operations, describe } = useDesk()
  const today = new Date().toLocaleDateString('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  const [from, start] = useState(() => dayAfter(today, -6))
  const [to, end] = useState(today)
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [count, total] = useState<number>()
  const rides = kind === 'rides'
  const label = rides ? 'Ride History' : 'Online History'
  const invalid =
    !from || !to || from < '2000-01-01' || to > '2100-12-31' || from > to || to > dayAfter(from, 365)
  async function save() {
    if (busy || invalid) return
    wait(true)
    fail('')
    total(undefined)
    try {
      const rows = await operations.driverHistory(id, kind, from, to)
      const time = new Intl.DateTimeFormat('en-CA', {
        timeZone: rows.zone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
        timeZoneName: 'shortOffset',
      })
      const stamp = (date: string) => time.format(new Date(date))
      const file = 'driver-' + kind + '-' + from + '-' + to
      if (rides)
        download(file, [
          [
            'Reservation',
            'Pickup (' + rows.zone + ')',
            'Service',
            'Status',
            'Billed (CAD)',
            'Commission (CAD)',
          ],
          ...rows.rides.map((r) => [
            r.rideId,
            stamp(r.pickupAt),
            r.service,
            r.status,
            (r.billed / 100).toFixed(2),
            r.commission == null ? '' : (r.commission / 100).toFixed(2),
          ]),
        ])
      else
        download(file, [
          ['Online (' + rows.zone + ')', 'Offline or cutoff (' + rows.zone + ')', 'Duration (seconds)'],
          ...rows.online.map((r) => [
            stamp(r.start),
            stamp(r.end),
            Math.round((Date.parse(r.end) - Date.parse(r.start)) / 1000),
          ]),
        ])
      total(rides ? rows.rides.length : rows.online.length)
    } catch (err) {
      fail(describe(err))
    } finally {
      wait(false)
    }
  }
  return (
    <section aria-label={label} className="driver-history">
      <h3>{label}</h3>
      <div>
        <label className="desk-field">
          <span>Start Date</span>
          <input
            type="date"
            disabled={busy}
            value={from}
            onChange={(e) => {
              start(e.target.value)
              total(undefined)
              fail('')
            }}
          />
        </label>
        <label className="desk-field">
          <span>End Date</span>
          <input
            type="date"
            disabled={busy}
            value={to}
            onChange={(e) => {
              end(e.target.value)
              total(undefined)
              fail('')
            }}
          />
        </label>
        <button className="desk-primary" type="button" disabled={busy || invalid} onClick={() => void save()}>
          {busy ? 'Preparing…' : 'Download (CSV)'}
        </button>
      </div>
      <small>
        {zone}
        {!rides && ' · Includes recorded sessions within this range. Active sessions end at export time.'}
      </small>
      {invalid && <p role="alert">Choose up to 366 days, starting on or before the end date.</p>}
      {error && <p role="alert">{error}</p>}
      {count !== undefined && (
        <p role="status">
          {count === 0
            ? 'No records for these dates. Downloaded column headings only.'
            : count + ' ' + (count === 1 ? 'record' : 'records') + ' exported.'}
        </p>
      )}
    </section>
  )
}

export function DriverReports({ id }: { id: string }) {
  const { references } = useDesk()
  const zone = references?.settings.reportZone || 'America/Edmonton'
  return (
    <div className="driver-reports">
      <History zone={zone} id={id} kind="rides" />
      <History zone={zone} id={id} kind="online" />
    </div>
  )
}
