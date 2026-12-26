import { useState } from 'react'
import { withAccount, withCustomer } from '../../core/models/customer.ts'
import { match, nameOf, when } from '../../core/models/display.ts'
import type { Entry } from '../../core/repositories/operations.ts'
import { useDesk, useWrite } from '../../core/ui/desk.tsx'
import { Editor, Field, Input, Note, Numeric, PageHead, Tabs, Toggle } from '../../core/ui/Forms.tsx'
import { Confirm, State } from '../../core/ui/Status.tsx'
import { Export, SearchBox, Table, type Column } from '../../core/ui/Table.tsx'

type Kind = Entry['kind']
const titles = { customer: 'Customers', account: 'Accounts', vehicle: 'Vehicles', affiliate: 'Affiliates' }
const singular = { customer: 'Customer', account: 'Account', vehicle: 'Vehicle', affiliate: 'Affiliate' }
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
      status: kind === 'affiliate' ? 'pending' : 'active',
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
      { label: 'Restricted to', value: (r) => (r.data.driverId ? (driver(r) ?? 'Unavailable') : 'Unassigned') },
    )
  else
    columns.push(
      { label: 'Phone', value: (r) => r.data.phone },
      { label: 'Email', value: (r) => r.data.email },
      { label: 'Address', value: (r) => r.data.address },
    )
  if (kind === 'customer') columns.push({ label: 'Account', value: account })
  if (kind === 'account')
    columns.push({ label: 'Settlement', value: (r) => r.data.settlementMethods?.join(', ') })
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
  const methods = d.settlementMethods ?? []
  const title = singular[kind]
  const customer = kind === 'customer'
  const toggle = archived ? 'Restore' : 'Archive'
  if (confirm)
    return (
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
  return (
    <Editor
      blocked={blocked}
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
      {kind === 'affiliate' && (
        <p>
          This directory tracks partners. Adding a contact does not send an invitation or transfer any rides.
        </p>
      )}
      {archived && <p>Review the details before restoring this {kind}.</p>}
      <div className="desk-grid">
        <Input
          label={customer ? 'First name' : kind === 'vehicle' ? 'Fleet name or unit' : 'Name'}
          required
          value={d.name}
          set={text('name')}
          maxLength={customer ? 80 : 120}
        />
        {customer && (
          <Input label="Last name" required value={d.lastName} set={text('lastName')} maxLength={80} />
        )}
        {kind === 'vehicle' ? (
          <>
            <Input label="Plate" required maxLength={24} value={d.plate} set={text('plate')} />
            <Input label="Make" required maxLength={64} value={d.make} set={text('make')} />
            <Input label="Model" required maxLength={64} value={d.model} set={text('model')} />
            <Numeric label="Year" min={1900} max={2100} value={d.year} set={(year) => update({ year })} />
            <Input label="Colour" maxLength={32} value={d.color} set={text('color')} />
            <Numeric
              label="Seat capacity"
              min={1}
              max={50}
              value={d.capacity}
              set={(capacity) => update({ capacity })}
            />
            <Field label="Assigned driver">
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
          </>
        ) : (
          <>
            <Input
              label="Phone"
              type="tel"
              required={customer}
              maxLength={32}
              value={d.phone}
              set={text('phone')}
            />
            <Input
              label="Email"
              type="email"
              required={kind === 'affiliate'}
              maxLength={254}
              value={d.email}
              set={text('email')}
            />
            <Input
              wide
              label={customer ? 'Default pickup' : 'Address'}
              maxLength={300}
              value={d.address}
              set={text('address')}
            />
          </>
        )}
        <Input label="External reference" maxLength={100} value={d.reference} set={text('reference')} />
        <Field label="Status">
          <select value={d.status} onChange={(e) => text('status')(e.target.value)}>
            <option value="active">Active</option>
            <option value="pending">Pending</option>
            <option value="suspended">Suspended</option>
          </select>
        </Field>
        {customer && (
          <Field label="Corporate account" wide>
            <select
              value={d.accountId ?? ''}
              onChange={(e) => update({ accountId: e.target.value || undefined })}
            >
              <option value="">Individual</option>
              {d.accountId && !references?.accounts.some((a) => a.id === d.accountId) && (
                <option value={d.accountId}>Unavailable account</option>
              )}
              {references?.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.data.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        {kind === 'account' && (
          <div className="wide">
            <h3>Accepted settlement methods</h3>
            <div className="desk-choices">
              {['Invoice', 'Cash', 'External'].map((method) => (
                <Toggle
                  key={method}
                  label={method}
                  value={methods.includes(method)}
                  change={(v) =>
                    update({
                      settlementMethods: v ? [...methods, method] : methods.filter((m) => m !== method),
                    })
                  }
                />
              ))}
            </div>
          </div>
        )}
        <Note label="Internal notes" value={d.notes} set={text('notes')} />
      </div>
    </Editor>
  )
}
