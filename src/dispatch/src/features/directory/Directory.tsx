import { CustomerCards } from './CustomerCards.tsx'
import { useRowKeys } from '../../core/ui/useRowKeys.ts'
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
  const methods = d.settlementMethods ?? []
  const title = singular[kind]
  const customer = kind === 'customer'
  const registered = customer && !!original.data.registered
  const concierges = d.concierges ?? []
  const keys = useRowKeys(concierges)
  const members =
    references?.records.filter((c) => c.kind === 'customer' && !c.archived && c.data.accountId === id) ?? []
  const [person, choose] = useState<Entry>()
  const groups = references?.rules.filter((r) => r.kind === 'group' && !r.archived && !r.data.serviceId) ?? []
  const toggle = archived ? 'Restore' : 'Archive'
  if (person) {
    const adding = !person.data.accountId
    const action = adding ? 'Add member' : 'Remove member'
    return (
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
  }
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
      wide={kind === 'account'}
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
      <div className="desk-grid">
        <Input
          label={customer ? 'First name' : kind === 'vehicle' ? 'Fleet name or unit' : 'Name'}
          required
          readOnly={registered}
          value={d.name}
          set={text('name')}
          maxLength={customer ? 80 : 120}
        />
        {customer && (
          <Input
            label="Last name"
            required
            readOnly={registered}
            value={d.lastName}
            set={text('lastName')}
            maxLength={80}
          />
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
            <div className="desk-choices wide">
              Equipment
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
          </>
        ) : (
          <>
            <Input
              label="Phone"
              type="tel"
              required={customer && !references?.settings.phoneOptional}
              readOnly={registered}
              maxLength={32}
              value={d.phone}
              set={text('phone')}
            />
            <Input
              label="Email"
              type="email"
              readOnly={registered}
              required={customer && !!d.registered}
              maxLength={254}
              value={d.email}
              set={text('email')}
            />
            <Input
              wide
              label={customer ? 'Default pickup' : 'Address'}
              maxLength={300}
              readOnly={registered}
              value={d.address}
              set={text('address')}
            />
          </>
        )}
        <Input
          label="External reference"
          readOnly={registered}
          required={customer && !!d.registered}
          maxLength={100}
          value={d.reference}
          set={text('reference')}
        />
        <Field label={kind === 'vehicle' ? 'Vehicle status' : 'Status'}>
          <select value={d.status} onChange={(e) => text('status')(e.target.value)}>
            <option value="active">Active</option>
            <option value="pending">Pending</option>
            <option value="suspended">Suspended</option>
          </select>
        </Field>
        {customer && (
          <div className="wide">
            {registered ? (
              <p>Registered customer · Identity and contact details are managed by the customer.</p>
            ) : (
              !references?.settings.dispatchOnly && (
                <Toggle
                  label="Mark existing registration"
                  value={!!d.registered}
                  change={(registered) => update({ registered })}
                  hint="Requires a verified email and registration reference. Saving locks identity and contact fields. This does not create a login."
                />
              )
            )}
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
            {id &&
              references &&
              !references.settings.dispatchOnly &&
              !original.archived &&
              original.data.status === 'active' && (
                <CustomerCards entry={original} dirty={!!blocked || d !== original.data} />
              )}
          </div>
        )}
        {kind === 'account' && (
          <div className="wide">
            <Field label="Rate Group">
              <select
                value={d.rateGroupId ?? ''}
                onChange={(e) => update({ rateGroupId: e.target.value || undefined })}
              >
                <option value="">Use the service's rates</option>
                {d.rateGroupId && !groups.some((g) => g.id === d.rateGroupId) && (
                  <option disabled value={d.rateGroupId}>
                    Unavailable
                  </option>
                )}
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.data.name}
                  </option>
                ))}
              </select>
            </Field>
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
        {kind === 'account' && (
          <div className="wide">
            <h3>Members ({members.length})</h3>
            <p>
              Members are customers associated with this account. Dispatch reviews which rides to bill to the
              company.
            </p>
            {members.map((m) => (
              <div className="desk-choices" key={m.id}>
                {nameOf(m.data)} · {m.data.status}
                <button
                  type="button"
                  className="desk-link"
                  disabled={d !== original.data || archived}
                  onClick={() => choose(m)}
                >
                  Remove
                </button>
              </div>
            ))}
            {id && !archived && d.status === 'active' && d === original.data ? (
              <Field label="Add a member">
                <select
                  value=""
                  onChange={(e) => choose(references?.customers.find((c) => c.id === e.target.value))}
                >
                  <option value="">Choose an individual customer</option>
                  {references?.customers
                    .filter((c) => !c.data.accountId)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {nameOf(c.data)} · {c.data.reference || c.data.phone}
                      </option>
                    ))}
                </select>
              </Field>
            ) : (
              <small>Save the active account before changing memberships.</small>
            )}
            <h3>Concierges ({concierges.length})</h3>
            <p>
              These contacts arrange trips for other passengers. Verify each incoming request before approving
              account billing.
            </p>
            {concierges.map((c, i) => {
              const change = (patch: Partial<typeof c>) =>
                update({ concierges: concierges.map((other, j) => (i === j ? { ...c, ...patch } : other)) })
              return (
                <fieldset key={keys[i]} className="desk-grid">
                  <legend>Booking contact {i + 1}</legend>
                  <Input
                    label="Name"
                    required
                    value={c.name}
                    set={(name) => change({ name })}
                    maxLength={120}
                  />
                  <Input
                    label="Work email"
                    type="email"
                    required
                    value={c.email}
                    set={(email) => change({ email })}
                    maxLength={254}
                  />
                  <Input
                    label="Phone"
                    type="tel"
                    value={c.phone}
                    set={(phone) => change({ phone })}
                    maxLength={32}
                  />
                  <button
                    type="button"
                    className="desk-link"
                    onClick={() => update({ concierges: concierges.filter((_, j) => j !== i) })}
                  >
                    Remove concierge
                  </button>
                </fieldset>
              )
            })}
            <button
              type="button"
              className="desk-button"
              disabled={concierges.length >= 50}
              onClick={() => update({ concierges: [...concierges, { name: '' }] })}
            >
              + Add concierge
            </button>
          </div>
        )}
        <Note label="Internal notes" value={d.notes} set={text('notes')} />
      </div>
    </Editor>
  )
}
