import { useRef, useState } from 'react'
import { dayAfter, today, when } from '../../core/models/display.ts'
import type { Booking } from '../../core/models/rides.ts'
import { useData, useDesk, useWrite } from '../../core/ui/desk.tsx'
import { Editor, Modal, PageHead, Tabs } from '../../core/ui/Forms.tsx'
import { Table, download, type Column } from '../../core/ui/Table.tsx'
import { LoadError } from '../../core/ui/Status.tsx'
import { headings, readBookings } from './parse.ts'

export function Uploads({ requests }: { requests: React.ReactNode }) {
  const [tab, change] = useState<'requests' | 'csv' | 'history'>('requests')
  return (
    <>
      <PageHead title="Uploads">
        <Tabs
          choices={[
            ['requests', 'Booking requests'],
            ['csv', 'Import CSV'],
            ['history', 'Upload history'],
          ]}
          value={tab}
          change={change}
        />
      </PageHead>
      {tab === 'requests' ? (
        requests
      ) : tab === 'csv' ? (
        <Import onDone={() => change('history')} />
      ) : (
        <History />
      )}
    </>
  )
}

function History() {
  const { operations, open } = useDesk()
  const { value, error } = useData(operations.uploads)
  const rows = (value ?? []).map((b) => ({ ...b, id: b.ids[0] }))
  return (
    <>
      <LoadError error={error} />
      <Table
        label="Upload history"
        rows={rows}
        columns={[
          { label: 'Imported', value: (r) => r.at, show: (r) => when(r.at) },
          { label: 'Dispatcher', value: (r) => r.author },
          { label: 'Rides', value: (r) => r.ids.length },
          {
            label: 'Reservations',
            value: (r) => r.ids.join(', '),
            show: (r) => (
              <div className="desk-choices imported-list">
                {r.ids.map((id) => (
                  <button className="desk-link" key={id} onClick={() => open(id)}>
                    {id}
                  </button>
                ))}
              </div>
            ),
          },
        ]}
        empty={value ? 'No bookings have been imported.' : 'Loading import history…'}
      />
    </>
  )
}
type Preview = Booking & { id: string }
const columns: Column<Preview>[] = [
  { label: 'Row', value: (r) => r.id },
  { label: 'Passenger', value: (r) => r.guest.firstName + ' ' + r.guest.lastName },
  { label: 'Phone', value: (r) => r.guest.phone },
  { label: 'Pickup time', value: (r) => r.pickupLocal.replace('T', ' ') },
  { label: 'Pickup', value: (r) => r.pickup },
  { label: 'km', value: (r) => (r.distanceMeters == null ? '' : r.distanceMeters / 1000) },
  { label: 'Minutes', value: (r) => r.durationMinutes },
  { label: 'Destination', value: (r) => r.destination },
  { label: 'Seats', value: (r) => r.passengers },
  { label: 'Service', value: (r) => r.service },
  { label: 'Payment', value: (r) => r.payment },
  { label: 'Email', value: (r) => r.guest.email },
  { label: 'External ID', value: (r) => r.externalTripId },
  { label: 'Notes', value: (r) => r.customerNotes },
]
function Import({ onDone }: { onDone: () => void }) {
  const { references } = useDesk()
  const [bookings, review] = useState<Booking[]>([])
  const [problem, fail] = useState('')
  const [choosing, choose] = useState(true)
  const [confirm, ask] = useState(false)
  const [loading, busy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const services = references?.services.filter((s) => !s.data.corporate) ?? []
  const sample = [
    'Sample',
    'P1',
    '7805550100',
    '',
    '' + dayAfter(today(), 1),
    '09:30',
    'North entrance',
    'Community centre',
    '1',
    services[0]?.data.name ?? '',
    'External',
    'EXAMPLE-1',
    '',
    '5.5',
    '15',
  ]
  async function select(file: File) {
    busy(true)
    fail('')
    try {
      if (file.size > 1024 * 1024) throw Error('Choose a file smaller than 1 MB.')
      review(readBookings(await file.text(), services))
      choose(false)
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Unable to read the file.')
    } finally {
      busy(false)
    }
  }
  return (
    <>
      <div className="desk-toolbar">
        <button
          className="desk-button"
          disabled={!services.length}
          onClick={() => download('waygon-import-template', [headings, sample])}
        >
          Download template
        </button>
        <button
          className="desk-button"
          disabled={!services.length}
          onClick={() => {
            fail('')
            choose(true)
          }}
        >
          Choose CSV
        </button>
        <span className="desk-spacer" />
        {!!bookings.length && (
          <button className="desk-link" onClick={() => review([])}>
            Clear
          </button>
        )}
        <button className="desk-primary" disabled={!bookings.length} onClick={() => ask(true)}>
          Import {bookings.length || ''} {bookings.length === 1 ? 'ride' : 'rides'}
        </button>
      </div>
      {choosing && services.length > 0 && (
        <Modal title="Upload Ride Manifest" close={() => choose(false)} busy={loading}>
          <div className="desk-body">
            <p>
              Choose a CSV file to preview the rides before importing them.{' '}
              <button className="desk-link" onClick={() => download('waygon-import-template', [headings, sample])}>
                Download template
              </button>
            </p>
            <input
              ref={input}
              type="file"
              hidden
              aria-label="Choose CSV file"
              accept=".csv,text/csv"
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) void select(f)
              }}
            />
            <p>CSV only · Up to 1 MB and 50 rides. Use Edmonton time.</p>
            {problem && <div role="alert">{problem}</div>}
          </div>
          <div className="desk-actions">
            <button className="desk-button" disabled={loading} onClick={() => choose(false)}>
              Cancel
            </button>
            <button className="desk-primary" disabled={loading} onClick={() => input.current?.click()}>
              {loading ? 'Reading…' : 'Choose file'}
            </button>
          </div>
        </Modal>
      )}
      <Table
        label="Bookings to import"
        rows={bookings.map((b, i) => ({ ...b, id: String(i + 2) }))}
        columns={columns}
        empty={
          <>
            {services.length ? (
              <>
                Replace the example row with up to 50 bookings. The file stays on this device until you confirm.
                <br />
                Use Edmonton time, Cash or External, and an active service. Include kilometres and minutes for
                metered rates.
                <br />
                {services.map((s) => s.data.name).join(' · ')}
              </>
            ) : (
              'Add a non-corporate service level to enable file imports.'
            )}
          </>
        }
      />
      {confirm && <ConfirmImport bookings={bookings} close={() => ask(false)} onDone={onDone} />}
    </>
  )
}

// Each confirmation owns its submission key. If the outcome is unknown,
// leaving the confirmation goes to upload history before another import.
function ConfirmImport({
  bookings,
  close,
  onDone,
}: {
  bookings: Booking[]
  close: () => void
  onDone: () => void
}) {
  const { operations } = useDesk()
  const task = useWrite()
  return (
    <Editor
      title="Confirm import"
      task={task}
      close={task.uncertain ? onDone : close}
      action="Import bookings"
      submit={() =>
        void task.save((key) => operations.importRides(key, bookings), 'Bookings imported.', onDone)
      }
    >
      <p>
        Create {bookings.length} unassigned {bookings.length === 1 ? 'ride' : 'rides'} using current rates? If
        any row fails, no rides are created.
      </p>
      <p>Check that this file hasn’t already been imported. Submitting a new file creates a new batch.</p>
    </Editor>
  )
}
