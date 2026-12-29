import { useCallback, useState, useEffect, useRef } from 'react'
import { dayAfter, money, when } from '../../core/models/display.ts'
import type { Report, ReportType } from '../../core/repositories/operations.ts'
import { useDesk, useData, useWrite, Problem } from '../../core/ui/desk.tsx'
import { download, Export, Table, type Column } from '../../core/ui/Table.tsx'
import { LoadError } from '../../core/ui/Status.tsx'
import { Modal } from '../../core/ui/Forms.tsx'
import { Weekly } from './Weekly.tsx'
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
const fileName = (run: Report) => 'report-' + run.kind + '-' + run.from + '-' + run.to
function reportData(run: Report) {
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
  if (run.kind === 'drivers' && (!data.length || data.some((row) => row.driverId)))
    columns.splice(1, 0, { label: 'Driver ID', value: (r) => r.driverId })
  if (run.kind === 'trips' && (!data.length || data.some((row) => row.pickup)))
    columns.splice(
      1,
      0,
      { label: 'Pickup (' + run.zone + ')', value: (r) => r.pickup },
      { label: 'Service', value: (r) => r.service },
      { label: 'Driver', value: (r) => r.driver },
      { label: 'Status', value: (r) => r.status?.replaceAll('_', ' ') },
    )
  return { data, columns }
}
function Results({ id, exported, only }: { id: string; exported?: () => void; only?: () => void }) {
  const { operations, open } = useDesk()
  const read = useCallback(() => operations.report(id), [operations, id])
  // Saved reports are immutable. Only a new selection or an explicit retry reads one.
  const { value: run, error, retry } = useData(read, false)
  if (error) return <LoadError error={error} retry={retry} />
  if (!run) return <p className="desk-empty">Opening report…</p>
  const { columns, data } = reportData(run)
  if (only) return <Download file={fileName(run)} columns={columns} data={data} finish={only} />
  const total = (key: 'completed' | 'rides' | 'billed' | 'settled' | 'lost' | 'commission') =>
    data.reduce((sum, r) => sum + r[key], 0)
  return (
    <>
      {exported && <Download file={fileName(run)} columns={columns} data={data} finish={exported} />}
      <div className="desk-toolbar">
        <strong>
          {titles[run.kind as ReportType]} · {run.from} – {run.to}
        </strong>
        <small>
          {run.author} · {when(run.at)} · {run.zone || 'America/Edmonton'}
        </small>
        <div className="desk-spacer" />
        <Export file={fileName(run)} rows={data} columns={columns} />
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

type Run = Omit<Report, 'lines'>
function History({ close, open }: { close: () => void; open: (id: string) => void }) {
  const { operations } = useDesk()
  const { value, error, retry } = useData(operations.reports, false)
  const [exportId, request] = useState('')
  const columns: Column<Run>[] = [
    { label: 'Date Requested', value: (r) => when(r.at), sortValue: (r) => r.at },
    { label: 'Report Type', value: (r) => titles[r.kind as ReportType] ?? r.kind },
    { label: 'Date Range', value: (r) => r.from + ' – ' + r.to },
    { label: 'Filters', value: (r) => r.zone || 'America/Edmonton' },
    { label: 'Report Status', value: () => 'Ready', show: () => <span className="report-ready">Ready</span> },
    {
      label: 'Actions',
      value: () => 'Download CSV',
      show: (r) => (
        <button type="button" className="desk-link" onClick={() => request(r.id)}>
          Download CSV
        </button>
      ),
    },
  ]
  return (
    <Modal sheet="reports" title="Report History" close={close}>
      <aside aria-label="Saved reports">
        <LoadError error={error} retry={retry} />
        {!!exportId && <Results key={exportId} id={exportId} only={() => request('')} />}
        <Table
          rows={value ?? []}
          label="Report History"
          columns={columns}
          rowLabel={(r) => 'View ' + (titles[r.kind as ReportType] ?? r.kind) + ' ' + r.from + ' to ' + r.to}
          empty={!value ? 'Loading reports…' : 'No saved reports.'}
          onOpen={(r) => open(r.id)}
        />
      </aside>
    </Modal>
  )
}

export function Reports() {
  const { operations, references, reload } = useDesk()
  const zone = references?.settings.reportZone || 'America/Edmonton'
  const today = new Date().toLocaleDateString('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  const [kind, set] = useState<'trips' | 'drivers'>('trips')
  const [dates, range] = useState(() => ({ from: dayAfter(today, -6), to: today }))
  const { from, to } = dates
  const [history, toggle] = useState(false)
  const [id, show] = useState('')
  const [pending, request] = useState('')
  const [weeklyExport, downloadWeek] = useState('')
  const cmd = useWrite()
  const { value: weeks, error, retry } = useData(operations.weeklyReports, false)
  const locked = cmd.locked || !!pending || !!weeklyExport
  function open(id: string) {
    show(id)
    request('')
    toggle(false)
  }
  function generate(type: 'trips' | 'drivers', start: string, end: string, weekly = false) {
    if (locked) return
    void cmd.save(
      (key) => operations.generate(key, type, start, end),
      'Report saved.',
      (row) => {
        if (weekly) downloadWeek(row.id)
        else {
          show(row.id)
          request(row.id)
        }
      },
    )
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
          generate(kind, from, to)
        }}
      >
        <fieldset disabled={locked}>
          <label>
            <span className="ow-reader">Start</span>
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
            <span className="ow-reader">End</span>
            <input
              required
              type="date"
              min={from}
              max={from.length === 10 ? dayAfter(from, 365) : '2100-12-31'}
              value={to}
              onChange={(e) => range({ ...dates, to: e.target.value })}
            />
          </label>
          <select
            aria-label="Report type"
            value={kind}
            onChange={(e) => set(e.target.value === 'drivers' ? 'drivers' : 'trips')}
          >
            <option value="trips">Ride Summary</option>
            <option value="drivers">Driver Summary</option>
          </select>
          <button className="report-generate">{cmd.busy ? 'Generating…' : 'Custom Report (CSV)'}</button>
        </fieldset>
        <button
          type="button"
          className="desk-link report-history"
          aria-expanded={history}
          onClick={() => toggle(true)}
        >
          View Report History
        </button>
      </form>
      <Problem
        task={cmd}
        review={() => {
          open('')
          reload()
        }}
      />
      {history && <History close={() => toggle(false)} open={open} />}
      {weeklyExport && (
        <div className="report-export">
          <Results key={weeklyExport} id={weeklyExport} only={() => downloadWeek('')} />
          <button type="button" className="desk-link" onClick={() => downloadWeek('')}>
            Close
          </button>
        </div>
      )}
      {id ? (
        <section className="report-lines">
          <button className="desk-link" onClick={() => open('')}>
            ‹ Back to Weekly Reports
          </button>
          <Results key={id} id={id} exported={pending === id ? () => request('') : undefined} />
        </section>
      ) : (
        <>
          <LoadError error={error} retry={retry} />
          {weeks ? (
            <Weekly
              reports={weeks}
              locked={locked}
              generate={(kind, start, end) => generate(kind, start, end, true)}
            />
          ) : (
            !error && (
              <p className="desk-empty" role="status">
                Loading weekly reports…
              </p>
            )
          )}
        </>
      )}
    </>
  )
}
