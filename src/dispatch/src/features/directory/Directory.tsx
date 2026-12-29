import './directory.css'
import { CustomerFields } from './CustomerFields.tsx'
import { AccountFields } from './AccountFields.tsx'
import { equipment, vehicleTypes } from '../../core/models/vehicle.ts'
import { useState } from 'react'
import { withAccount, withCustomer } from '../../core/models/customer.ts'
import { match, nameOf, when } from '../../core/models/display.ts'
import type { Entry } from '../../core/repositories/operations.ts'
import { useDesk, useWrite, useData } from '../../core/ui/desk.tsx'
import { Editor, Field, Input, Note, Numeric, Toggle } from '../../core/ui/Forms.tsx'
import { Confirm, LoadError } from '../../core/ui/Status.tsx'
import type { Column } from '../../core/ui/Table.tsx'
import { DirectoryList, Initial, ListStatus, Photo, type ListFilter } from './DirectoryList.tsx'

type Kind = Entry['kind']
const titles = { customer: 'Customers', account: 'Accounts', vehicle: 'Vehicles' }
const singular = { customer: 'Customer', account: 'Account', vehicle: 'Vehicle' } as const
function start(kind: Kind): Entry {
  return {
    id: '',
    version: 0,
    creator: '',
    changedAt: '',
    archived: false,
    kind,
    data: {
      name: '',
      status: 'active',
      ...(kind === 'account' ? { settlementMethods: ['Invoice'] } : {}),
      ...(kind === 'vehicle' ? { capacity: 1, year: new Date().getFullYear() } : {}),
    },
  }
}
export function Directory({ kind }: { kind: Kind }) {
  const { references, board, newBooking, book } = useDesk()
  const [tab, change] = useState<ListFilter>('all')
  const [query, search] = useState('')
  const [entry, edit] = useState<Entry>()
  const label = titles[kind]
  const entries = references?.records.filter((r) => r.kind === kind) ?? []
  // Look up related records once per row, including while filtering and sorting.
  const accounts = new Map<string, string>()
  const members = new Map<string, number>()
  for (const r of references?.records ?? []) {
    if (r.kind === 'account') accounts.set(r.id, r.data.name)
    const id = r.data.accountId
    if (kind === 'account' && r.kind === 'customer' && !r.archived && id)
      members.set(id, (members.get(id) ?? 0) + 1)
  }
  const drivers = new Map(board?.drivers.map((d) => [d.id, d.name]))
  const account = (e: Entry) => accounts.get(e.data.accountId ?? '')
  const driver = (e: Entry) => drivers.get(e.data.driverId ?? '')
  const data = entries.filter(
    (r) =>
      r.archived === (tab === 'archived') &&
      (tab === 'archived' || tab === 'all' || r.data.status === tab) &&
      match(
        query,
        nameOf(r.data),
        r.data.phone,
        r.data.email,
        r.data.make,
        r.data.model,
        r.data.plate,
        r.data.year?.toString(),
        r.data.color,
        r.creator,
        r.data.reference,
        r.data.address,
        driver(r),
        account(r),
      ),
  )
  function reserve(r: Entry) {
    const draft = newBooking()
    if (!draft || !references) return
    book({
      ...draft,
      booking:
        r.kind === 'customer'
          ? withCustomer(draft.booking, r, references.accounts, references.services)
          : withAccount(draft.booking, r, references.services),
    })
  }
  const columns: Column<Entry>[] = [
    { label: singular[kind], value: (r) => nameOf(r.data) },
    {
      label: 'Status',
      value: (r) => (r.archived ? 'Archived' : r.data.status),
    },
  ]
  if (kind === 'vehicle')
    columns.push(
      { label: 'Make / Model', value: (r) => [r.data.make, r.data.model].join(' ') },
      { label: 'Year', value: (r) => r.data.year },
      { label: 'Plate', value: (r) => r.data.plate },
      { label: 'Colour', value: (r) => r.data.color },
      { label: 'Seats', value: (r) => r.data.capacity },
      { label: 'Type', value: (r) => r.data.vehicleType },
      { label: 'Equipment', value: (r) => r.data.features?.join(', ') },
      {
        label: 'Restricted to',
        value: (r) => (r.data.driverId ? (driver(r) ?? 'Unavailable') : 'Unassigned'),
      },
    )
  else
    columns.push(
      { label: 'Phone', value: (r) => r.data.phone },
      { label: 'Email', value: (r) => r.data.email },
      { label: 'Address', value: (r) => r.data.address },
    )
  if (kind === 'customer')
    columns.push(
      { label: 'Account', value: account },
      { label: 'Registration', value: (r) => (r.data.registered ? 'Registered' : 'Guest') },
    )
  if (kind === 'account')
    columns.push(
      { label: 'Settlement', value: (r) => r.data.settlementMethods?.join(', ') },
      { label: 'Members', value: (r) => members.get(r.id) ?? 0 },
      { label: 'Concierges', value: (r) => r.data.concierges?.length ?? 0 },
    )
  columns.push(
    { label: 'Reference', value: (r) => r.data.reference },
    { label: 'Created by', value: (r) => r.creator },
    {
      label: 'Last updated',
      value: (r) => when(r.changedAt),
      sortValue: (r) => Date.parse(r.changedAt ?? '') || 0,
    },
  )
  const status: Column<Entry> = {
    label: 'Status',
    value: (r) => (r.archived ? 'archived' : r.data.status),
    show: (r) => <ListStatus kind={singular[kind]} value={r.archived ? 'archived' : r.data.status} />,
  }
  const view: Column<Entry>[] =
    kind === 'vehicle'
      ? [
          { label: 'Photo', value: (r) => r.data.name, show: () => <Photo vehicle /> },
          {
            label: 'Make',
            value: (r) => r.data.make,
            show: (r) => (
              <>
                {r.data.make}
                <span className="directory-narrow">
                  {' '}
                  {r.data.model} · {r.data.year}
                </span>
              </>
            ),
          },
          { label: 'Model', value: (r) => r.data.model },
          { label: 'Year', value: (r) => r.data.year },
          { label: 'License Plate', value: (r) => r.data.plate },
          { label: 'Identifier', value: (r) => r.data.reference },
          { label: 'Vehicle #', value: (r) => r.data.name },
          status,
          { label: 'Created By', value: (r) => r.creator },
        ]
      : [
          { label: 'Initial', value: (r) => nameOf(r.data), show: (r) => <Initial name={nameOf(r.data)} /> },
          {
            label: singular[kind],
            value: (r) => nameOf(r.data),
            show: (r) => (
              <>
                <span className="directory-name">{nameOf(r.data)}</span>
                <small>{r.data.reference}</small>
              </>
            ),
          },
          {
            label: 'Email',
            value: (r) => r.data.email,
            show: (r) => (
              <>
                <small>Email</small>
                {r.data.email || '—'}
              </>
            ),
          },
          {
            label: 'Phone',
            value: (r) => r.data.phone,
            show: (r) => (
              <>
                <small>Phone</small>
                {r.data.phone || '—'}
              </>
            ),
          },
          kind === 'customer'
            ? {
                label: 'Account',
                value: account,
                show: (r) => (
                  <>
                    <small>Account</small>
                    {account(r) || 'Individual'}
                  </>
                ),
              }
            : {
                label: 'Address',
                value: (r) => r.data.address,
                show: (r) => (
                  <>
                    <small>Address</small>
                    {r.data.address || '—'}
                  </>
                ),
              },
          status,
          {
            label: 'Rides',
            value: () => '',
            show: (r) =>
              !r.archived &&
              r.data.status === 'active' && (
                <button className="desk-link" disabled={!board} onClick={() => reserve(r)}>
                  New Booking
                </button>
              ),
          },
        ]
  return (
    <>
      <DirectoryList
        kind={singular[kind]}
        count={entries.filter((r) => r.archived === (tab === 'archived')).length}
        query={query}
        search={search}
        filter={tab}
        change={change}
        file={kind}
        rows={data}
        columns={view}
        exportColumns={columns}
        selected={entry?.id}
        name={(r) => nameOf(r.data)}
        open={edit}
        create={references ? () => edit(start(kind)) : undefined}
        empty={
          !references
            ? 'Loading…'
            : !entries.length
              ? 'No ' + label.toLowerCase() + ' yet. Add the first ' + kind + ' to get started.'
              : undefined
        }
      />
      {entry && <EntryEditor original={entry} close={() => edit(undefined)} />}
    </>
  )
}

function EntryEditor({ original, close }: { original: Entry; close: () => void }) {
  const { operations, references } = useDesk()
  const [d, set] = useState(original.data)
  const [confirm, ask] = useState(false)
  const task = useWrite()
  const { kind, archived, id } = original
  const notesOnly = kind === 'customer' && !!id && (!references || !!references.settings.dispatchOnly)
  const blocked =
    id && references?.records.find((r) => r.id === id)?.version !== original.version
      ? 'This record changed. Close it and reopen the latest version.'
      : undefined
  const update = (patch: Partial<typeof d>) => set((previous) => ({ ...previous, ...patch }))
  const text = (k: keyof typeof d) => (s: string) => update({ [k]: s })
  const title = singular[kind]
  const [person, choose] = useState<Entry>()
  const toggle = archived ? 'Restore' : 'Archive'
  let confirmation
  if (person) {
    const adding = !person.data.accountId
    const action = adding ? 'Add member' : 'Remove member'
    confirmation = (
      <Confirm
        title={action + '?'}
        close={() => choose(undefined)}
        action={action}
        danger={!adding}
        notice={adding ? 'Member added.' : 'Member removed.'}
        blocked={blocked}
        save={(key) => operations.membership(key, original, person, !adding)}
      >
        <p>
          {adding ? 'Add ' : 'Remove '}
          {nameOf(person.data)} {adding ? 'to' : 'from'} {d.name}? Existing trip billing stays the same.
        </p>
      </Confirm>
    )
  } else if (confirm) {
    confirmation = (
      <Confirm
        blocked={blocked}
        close={() => ask(false)}
        done={close}
        action={toggle}
        title={toggle + ' ' + title + '?'}
        danger={!archived}
        save={(key) => operations.saveEntry(key, { ...original, archived: !archived })}
        notice={title + (archived ? ' restored.' : ' archived.')}
      >
        <p>
          {nameOf(original.data)}{' '}
          {archived ? 'will return to the directory.' : 'will be removed from new bookings and assignments.'}{' '}
          Past reservations are kept.
        </p>
      </Confirm>
    )
  }
  const editor = (
    <Editor
      blocked={blocked}
      sheet="wide"
      title={(id ? 'Edit ' : 'Add ') + title}
      close={close}
      task={task}
      dirty={d !== original.data}
      action={notesOnly ? 'Save notes' : archived ? 'Restore' : 'Save'}
      disabled={(!archived || notesOnly) && d === original.data}
      submit={() =>
        void task.save(
          (key) => operations.saveEntry(key, { ...original, data: d, archived: notesOnly && archived }),
          title + (archived && !notesOnly ? ' restored.' : ' saved.'),
          close,
        )
      }
      extra={
        id &&
        !notesOnly &&
        !archived && (
          <button
            className="desk-danger desk-left"
            type="button"
            disabled={!!blocked || task.locked || d !== original.data}
            onClick={() => ask(true)}
          >
            {toggle}
          </button>
        )
      }
    >
      {archived && !notesOnly && <p>Review the details before restoring this {kind}.</p>}
      {kind === 'account' ? (
        <AccountFields original={original} data={d} update={update} choose={choose} />
      ) : kind === 'customer' ? (
        <CustomerFields
          original={original}
          data={d}
          dirty={!!blocked || d !== original.data}
          update={update}
        />
      ) : (
        <div className="desk-grid directory-fields">
          <div className="wide directory-columns">
            <div className="desk-stack">
              <h3>Basic Information</h3>
              <Input label="Fleet name or unit" required value={d.name} set={text('name')} maxLength={120} />
              <Input label="Make" required maxLength={64} value={d.make} set={text('make')} />
              <Input label="Model" required maxLength={64} value={d.model} set={text('model')} />
              <Numeric label="Year" min={1900} max={2100} value={d.year} set={(year) => update({ year })} />
              <Input label="Plate" required maxLength={24} value={d.plate} set={text('plate')} />
              <AssignedDriver current={d.driverId} change={(driverId) => update({ driverId })} />
            </div>
            <div className="desk-stack">
              <h3>Vehicle Attributes</h3>
              <Input label="Colour" maxLength={32} value={d.color} set={text('color')} />
              <Numeric
                label="Seat capacity"
                min={1}
                max={50}
                value={d.capacity}
                set={(capacity) => update({ capacity })}
              />
              <Field label="Vehicle type">
                <select
                  value={d.vehicleType ?? ''}
                  onChange={(e) => update({ vehicleType: e.target.value || undefined })}
                >
                  <option value="">Unspecified</option>
                  {vehicleTypes.map((type) => (
                    <option key={type}>{type}</option>
                  ))}
                </select>
              </Field>
              <div className="desk-choices wide" role="group" aria-label="Equipment">
                {equipment.map((feature) => (
                  <Toggle
                    key={feature}
                    label={feature}
                    value={!!d.features?.includes(feature)}
                    change={(yes) =>
                      update({
                        features: yes
                          ? [...(d.features ?? []), feature]
                          : d.features?.filter((f) => f !== feature),
                      })
                    }
                  />
                ))}
              </div>
            </div>
          </div>
          <h3>Internal Notes</h3>
          <Input label="External reference" maxLength={100} value={d.reference} set={text('reference')} />
          <Field label="Vehicle status">
            <select value={d.status} onChange={(e) => text('status')(e.target.value)}>
              <option value="active">Active</option>
              <option value="pending">Pending</option>
              <option value="suspended">Suspended</option>
            </select>
          </Field>
          <Note label="Internal notes" value={d.notes} set={text('notes')} />
        </div>
      )}
    </Editor>
  )
  return (
    <>
      {editor}
      {confirmation}
    </>
  )
}

function AssignedDriver({ current, change }: { current?: string; change: (id?: string) => void }) {
  const { operations } = useDesk()
  const { value, error, retry } = useData(operations.members, false)
  const drivers = value?.filter((m) => m.role === 'driver' && !m.disabled)
  return (
    <>
      <Field label="Assigned driver" wide>
        <select
          disabled={!drivers}
          value={current ?? ''}
          onChange={(e) => change(e.target.value || undefined)}
        >
          <option value="">Unassigned</option>
          {current && !drivers?.some((d) => d.id === current) && (
            <option value={current}>Unavailable driver</option>
          )}
          {drivers?.map((d) => (
            <option key={d.id} value={d.id}>
              {nameOf(d.profile)}
              {d.pending ? ' · Pending' : ''}
            </option>
          ))}
        </select>
      </Field>
      <LoadError error={error} retry={retry} />
    </>
  )
}
