import { useCallback, useState } from 'react'
import { dayAfter, money, today, when } from '../../core/models/display.ts'
import type { Report, ReportType } from '../../core/repositories/operations.ts'
import { useDesk, useData, useWrite, Problem } from '../../core/ui/desk.tsx'
import { PageHead } from '../../core/ui/Forms.tsx'
import { Export, Table, type Column } from '../../core/ui/Table.tsx'
import { LoadError } from '../../core/ui/Status.tsx'
import './reports.css'

const titles: Record<ReportType, string> = {
  trips: 'Trips',
  daily: 'Daily',
  weekly: 'Weekly',
  drivers: 'Drivers',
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
function Results({ id }: { id: string }) {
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
      <div className="desk-toolbar">
        <strong>
          {titles[run.kind as ReportType]} · {run.from} – {run.to}
        </strong>
        <small>
          {run.author} · {when(run.at)}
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
  const { operations, reload } = useDesk()
  const [kind, set] = useState<ReportType>('weekly')
  const [from, start] = useState(dayAfter(today(), -6))
  const [to, end] = useState(today())
  const [id, show] = useState('')
  const cmd = useWrite()
  const { value, error } = useData(operations.reports)
  const active = id || value?.[0]?.id
  return (
    <>
      <PageHead title="Reports">
        <small className="desk-muted">Edmonton pickup dates · CAD</small>
      </PageHead>
      <form
        className="desk-toolbar"
        onSubmit={(e) => {
          e.preventDefault()
          if (!cmd.locked)
            void cmd.save(
              (key) => operations.generate(key, kind, from, to),
              'Report saved.',
              (row) => show(row.id),
            )
        }}
      >
        <select
          aria-label="Group by"
          value={kind}
          onChange={(e) => set(e.target.value as ReportType)}
          disabled={cmd.locked}
        >
          {Object.entries(titles).map(([key, title]) => (
            <option value={key} key={key}>
              {title}
            </option>
          ))}
        </select>
        <label>
          From{' '}
          <input
            required
            type="date"
            min="2000-01-01"
            max="2100-12-31"
            value={from}
            disabled={cmd.locked}
            onChange={(e) => start(e.target.value)}
          />
        </label>
        <label>
          To{' '}
          <input
            required
            type="date"
            min={from}
            max={from.length === 10 ? dayAfter(from, 365) : '2100-12-31'}
            value={to}
            disabled={cmd.locked}
            onChange={(e) => end(e.target.value)}
          />
        </label>
        <button className="desk-primary" disabled={cmd.locked}>
          {cmd.busy ? 'Generating…' : 'Generate report'}
        </button>
      </form>
      <Problem
        task={cmd}
        review={() => {
          show('')
          reload()
        }}
      />
      <LoadError error={error} />
      <div className="desk-rail report-rail">
        <aside aria-label="Saved reports">
          {value?.map((run) => (
            <button key={run.id} aria-current={active === run.id} onClick={() => show(run.id)}>
              {titles[run.kind as ReportType]}
              <small>
                {run.from} – {run.to}
              </small>
              <small>{when(run.at)}</small>
            </button>
          ))}
          {value && !value.length && <p className="desk-empty">No saved reports.</p>}
        </aside>
        <section className="report-lines">
          {active ? (
            <Results key={active} id={active} />
          ) : (
            <div className="desk-empty">
              Choose a date range and generate a report. Saved reports retain the figures from the time you ran
              them.
            </div>
          )}
        </section>
      </div>
    </>
  )
}
