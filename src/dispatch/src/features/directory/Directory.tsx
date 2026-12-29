import './directory.css'
import { CustomerFields } from './CustomerFields.tsx'
import { AccountFields } from './AccountFields.tsx'
import { equipment, vehicleTypes } from '../../core/models/vehicle.ts'
import { useState } from 'react'
import { withAccount, withCustomer } from '../../core/models/customer.ts'
import { match, nameOf, when } from '../../core/models/display.ts'
import type { Entry } from '../../core/repositories/operations.ts'
import { useDesk, useWrite } from '../../core/ui/desk.tsx'
import { Editor, Field, Input, Note, Numeric, PageHead, Tabs, Toggle } from '../../core/ui/Forms.tsx'
import { Confirm, State } from '../../core/ui/Status.tsx'
import { Export, SearchBox, Table, type Column } from '../../core/ui/Table.tsx'

type Kind = Entry['kind']
const titles = { customer: 'Customers', account: 'Accounts', vehicle: 'Vehicles' }
const singular = { customer: 'Customer', account: 'Account', vehicle: 'Vehicle' }
const tabs = [
  ['current', 'Current'],
  ['active', 'Active'],
  ['pending', 'Pending'],
  ['suspended', 'Suspended'],
  ['archived', 'Archived'],
] as const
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
  const [tab, change] = useState<(typeof tabs)[number][0]>('current')
  const [query, search] = useState('')
  const [entry, edit] = useState<Entry>()
  const label = titles[kind]
  const active = references?.records.filter((r) => r.kind === kind) ?? []
  const account = (e: Entry) => references?.records.find((a) => a.id === e.data.accountId)?.data.name
  const driver = (e: Entry) => board?.drivers.find((a) => a.id === e.data.driverId)?.name
  const data = active.filter(
    (r) =>
      r.archived === (tab === 'archived') &&
      (tab === 'archived' || tab === 'current' || r.data.status === tab) &&
      match(
        query,
        nameOf(r.data),
        r.data.phone,
        r.data.email,
        r.data.make,
        r.data.model,
        r.data.plate,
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
      show: (r) => <State value={r.archived ? 'archived' : r.data.status} />,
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
      {
        label: 'Members',
        value: (r) =>
          references?.records.filter((c) => c.kind === 'customer' && !c.archived && c.data.accountId === r.id)
            .length,
      },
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
  const canBook = (kind === 'customer' || kind === 'account') && tab !== 'archived'
  return (
    <>
      <PageHead title={label} count={data.length}>
        <Export file={kind} columns={columns} rows={data} />
        <button className="desk-primary" disabled={!references} onClick={() => edit(start(kind))}>
          + Add {singular[kind]}
        </button>
      </PageHead>
      <div className="desk-toolbar">
        <Tabs choices={tabs} value={tab} change={change} />
        <div className="desk-spacer" />
        <SearchBox label={'Search ' + label.toLowerCase()} value={query} change={search} />
      </div>
      <Table
        label={label}
        rows={data}
        columns={
          canBook
            ? [
                ...columns,
                {
                  label: 'Rides',
                  value: () => '',
                  show: (r) =>
                    r.data.status === 'active' && (
                      <button className="desk-link" disabled={!board} onClick={() => reserve(r)}>
                        New Booking
                      </button>
                    ),
                },
              ]
            : columns
        }
        onOpen={edit}
        selected={entry?.id}
        empty={
          !references
            ? 'Loading…'
            : !active.length
              ? 'No ' + label.toLowerCase() + ' yet. Add the first ' + kind + ' to get started.'
              : undefined
        }
      />
      {entry && <EntryEditor original={entry} close={() => edit(undefined)} />}
    </>
  )
}

function EntryEditor({ original, close }: { original: Entry; close: () => void }) {
  const { operations, references, board } = useDesk()
  const [d, set] = useState(original.data)
  const [confirm, ask] = useState(false)
  const task = useWrite()
  const { kind, archived, id } = original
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
        save={(key) =>
          operations.saveEntry(key, {
            ...person,
            data: { ...person.data, accountId: adding ? id : undefined },
          })
        }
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
      action={archived ? 'Restore' : 'Save'}
      disabled={!archived && d === original.data}
      submit={() =>
        void task.save(
          (key) => operations.saveEntry(key, { ...original, data: d, archived: false }),
          title + (archived ? ' restored.' : ' saved.'),
          close,
        )
      }
      extra={
        id &&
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
      {archived && <p>Review the details before restoring this {kind}.</p>}
      {kind === 'account' ? (
        <AccountFields original={original} data={d} update={update} choose={choose} />
      ) : kind === 'customer' ? (
        <CustomerFields original={original} data={d} dirty={!!blocked || d !== original.data} update={update} />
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
              <Field label="Assigned driver" wide>
                <select
                  value={d.driverId ?? ''}
                  onChange={(e) => update({ driverId: e.target.value || undefined })}
                >
                  <option value="">Unassigned</option>
                  {d.driverId && !board?.drivers.some((v) => v.id === d.driverId) && (
                    <option value={d.driverId}>Unavailable driver</option>
                  )}
                  {board?.drivers.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </Field>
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
