import { useCallback, useState, useEffect, useRef } from 'react'
import { dayAfter, monthRange, money, when } from '../../core/models/display.ts'
import type { Report, ReportType } from '../../core/repositories/operations.ts'
import { useDesk, useData, useWrite, Problem } from '../../core/ui/desk.tsx'
import { download, Export, Table, type Column } from '../../core/ui/Table.tsx'
import { LoadError } from '../../core/ui/Status.tsx'
import './reports.css'

const titles: Record<ReportType, string> = {
  trips: 'Ride Summary',
  drivers: 'Driver Summary',
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  accounts: 'Accounts',
  methods: 'Payment methods',
  services: 'Service levels',
}
type Line = Report['lines'][number] & { id: string }
const amounts = {
  billed: 'Billed',
  settled: 'Settled',
  tax: 'Tax',
  disputed: 'Disputed',
  lost: 'Lost',
  commission: 'Earnings',
  paidOut: 'Paid out',
}
function Download({
  file,
  columns,
  data,
  finish,
}: {
  file: string
  columns: Column<Line>[]
  data: Line[]
  finish: () => void
}) {
  const sent = useRef(false)
  useEffect(() => {
    if (sent.current) return
    sent.current = true
    download(file, [columns.map((c) => c.label), ...data.map((r) => columns.map((c) => c.value(r)))])
    finish()
  }, [file, columns, data, finish])
  return null
}
function Results({ id, exported }: { id: string; exported?: () => void }) {
  const { operations, open } = useDesk()
  const read = useCallback(() => operations.report(id), [operations, id])
  // Saved reports are immutable. Only a new selection or an explicit retry reads one.
  const { value: run, error, retry } = useData(read, false)
  if (error) return <LoadError error={error} retry={retry} />
  if (!run) return <p className="desk-empty">Opening report…</p>
  const columns: Column<Line>[] = [
    {
      label: run.kind === 'weekly' ? 'Week of' : (titles[run.kind as ReportType] ?? 'Group'),
      value: (r) => r.label,
    },
    { label: 'Rides', value: (r) => r.rides, align: 'right' },
    { label: 'Passengers', value: (r) => r.passengers, align: 'right' },
    { label: 'Completed', value: (r) => r.completed, align: 'right' },
    { label: 'Canceled', value: (r) => r.canceled, align: 'right' },
  ]
  for (const key of Object.keys(amounts) as (keyof typeof amounts)[]) {
    columns.push({
      label: amounts[key],
      align: 'right',
      value: (r) => r[key] / 100,
      show: (r) => money(r[key]),
    })
  }
  const data = run.lines.map((r, i) => ({ ...r, id: String(i) }))
  const total = (key: Exclude<keyof Line, 'id' | 'label'>) => data.reduce((sum, r) => sum + r[key], 0)
  return (
    <>
      {exported && (
        <Download
          file={'report-' + run.kind + '-' + run.from + '-' + run.to}
          columns={columns}
          data={data}
          finish={exported}
        />
      )}
      <div className="desk-toolbar">
        <strong>
          {titles[run.kind as ReportType]} · {run.from} – {run.to}
        </strong>
        <small>
          {run.author} · {when(run.at)} · {run.zone || 'America/Edmonton'}
        </small>
        <div className="desk-spacer" />
        <Export file={'report-' + run.kind + '-' + run.from + '-' + run.to} rows={data} columns={columns} />
      </div>
      <div className="desk-stats">
        <div>
          <span>Completed / booked</span>
          <strong>
            {total('completed')} / {total('rides')}
          </strong>
        </div>
        <div>
          <span>Billed</span>
          <strong>{money(total('billed'))}</strong>
        </div>
        <div>
          <span>Net settled</span>
          <strong>{money(total('settled') - total('lost'))}</strong>
        </div>
        <div>
          <span>Earnings</span>
          <strong>{money(total('commission'))}</strong>
        </div>
      </div>
      <Table
        label="Report results"
        rows={data}
        columns={columns}
        empty="No trips in this period."
        onOpen={run.kind === 'trips' ? (line) => open(line.label) : undefined}
      />
    </>
  )
}

export function Reports() {
  const { operations, reload, references } = useDesk()
  const zone = references?.settings.reportZone || 'America/Edmonton'
  const now = new Date().toLocaleDateString('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  const [kind, set] = useState<ReportType>('trips')
  const [dates, range] = useState({ from: dayAfter(now, -6), to: now })
  const { from, to } = dates
  const [history, toggle] = useState(false)
  const [id, show] = useState('')
  const [pending, request] = useState('')
  const cmd = useWrite()
  const { value, error } = useData(operations.reports)
  const weekly = value?.filter((row) => row.kind === 'weekly')
  function open(id: string) {
    show(id)
    request('')
  }
  return (
    <>
      <div className="desk-heading ow-reader">
        <h2>Reports</h2>
      </div>
      <form
        className="report-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (!cmd.locked)
            void cmd.save(
              (key) => operations.generate(key, kind, from, to),
              'Report saved.',
              (row) => {
                show(row.id)
                request(row.id)
              },
            )
        }}
      >
        <fieldset disabled={cmd.locked}>
          <label>
            Start{' '}
            <input
              required
              type="date"
              min="2000-01-01"
              max="2100-12-31"
              value={from}
              onChange={(e) => range({ ...dates, from: e.target.value })}
            />
          </label>
          <label>
            End{' '}
            <input
              required
              type="date"
              min={from}
              max={from.length === 10 ? dayAfter(from, 365) : '2100-12-31'}
              value={to}
              onChange={(e) => range({ ...dates, to: e.target.value })}
            />
          </label>
          <select aria-label="Group by" value={kind} onChange={(e) => set(e.target.value as ReportType)}>
            {Object.entries(titles).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          <button className="report-generate">{cmd.busy ? 'Generating…' : 'Custom Report (CSV)'}</button>
        </fieldset>
        <div className="report-presets">
          <button type="button" className="desk-link" onClick={() => range(monthRange(now, -1))}>
            Last month
          </button>
          <button type="button" className="desk-link" onClick={() => range(monthRange(now))}>
            This month
          </button>
          <button
            type="button"
            className="desk-link"
            onClick={() => range({ from: dayAfter(now, -6), to: now })}
          >
            Last 7 days
          </button>
          <small>{zone} · CAD</small>
        </div>
        <button
          type="button"
          className="desk-link report-history"
          aria-expanded={history}
          onClick={() => toggle(!history)}
        >
          {history ? 'Hide Report History' : 'View Report History'}
        </button>
      </form>
      <Problem
        task={cmd}
        review={() => {
          open('')
          reload()
        }}
      />
      <LoadError error={error} />
      <div className={'report-rail ' + (history ? 'desk-rail' : 'report-wide')}>
        {history && (
          <aside aria-label="Saved reports">
            {value?.map((run) => (
              <button key={run.id} aria-current={id === run.id} onClick={() => open(run.id)}>
                {titles[run.kind as ReportType]}
                <small>
                  {run.from} – {run.to}
                </small>
                <small>{when(run.at)}</small>
              </button>
            ))}
            {value && !value.length && <p className="desk-empty">No saved reports.</p>}
          </aside>
        )}
        <section className="report-lines">
          {id ? (
            <Results key={id} id={id} exported={pending === id ? () => request('') : undefined} />
          ) : (
            <div className="report-weekly">
              <h2>Weekly Reports</h2>
              {weekly?.map((run) => (
                <button className="desk-link" key={run.id} onClick={() => open(run.id)}>
                  {run.from} – {run.to} · {when(run.at)}
                </button>
              ))}
              {weekly && !weekly.length && <p>Choose Weekly above to save a report grouped by week.</p>}
            </div>
          )}
        </section>
      </div>
    </>
  )
}
