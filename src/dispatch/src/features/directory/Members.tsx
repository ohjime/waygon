import { useState } from 'react'
import { DirectoryList, Photo, ListStatus } from './DirectoryList.tsx'
import { DriverSheet } from './DriverProfile.tsx'
export { DriverSheet }
import { match, nameOf } from '../../core/models/display.ts'
import type { Driver } from '../../core/models/rides.ts'
import type { Member } from '../../core/repositories/operations.ts'
import { useDesk, useData, useWrite } from '../../core/ui/desk.tsx'
import { Editor, Field, Input, PageHead, Tabs } from '../../core/ui/Forms.tsx'
import { Confirm, State, LoadError } from '../../core/ui/Status.tsx'
import { Export, SearchBox, Table, type Column } from '../../core/ui/Table.tsx'
import { EndShift } from '../../core/ui/EndShift.tsx'

const tabs = [
  ['all', 'All'],
  ['active', 'Active'],
  ['pending', 'Pending'],
  ['suspended', 'Suspended'],
] as const
function status(m: Member) {
  return m.disabled ? 'suspended' : m.pending ? 'pending' : 'active'
}
function start(role: Member['role']): Member {
  return {
    id: '',
    role,
    version: 0,
    self: false,
    username: '',
    pending: true,
    disabled: false,
    profile: { name: '' },
  }
}

export function Members() {
  const { page, operations, board, showRides, references } = useDesk()
  const manage = !!references && (page === 'drivers' || !references.settings.dispatchOnly)
  const dispatchOnly = page === 'settings/dispatchers'
  const driver = page === 'drivers'
  const role = driver ? 'driver' : 'admin'
  const title = driver ? 'Drivers' : page === 'settings/dispatchers' ? 'Dispatchers' : 'Administrators'
  const { value, error } = useData(operations.members)
  const [tab, setTab] = useState<(typeof tabs)[number][0]>('all')
  const [query, search] = useState('')
  const [member, edit] = useState<Member>()
  const [shift, end] = useState<Driver>()
  const drivers = new Map(board?.drivers.map((d) => [d.id, d]))
  const driverOf = (m: Member) => drivers.get(m.id)
  const records =
    value?.filter(
      (m) =>
        m.role === role &&
        !!m.dispatchOnly === dispatchOnly &&
        (tab === 'all' || tab === status(m)) &&
        match(
          query,
          nameOf(m.profile),
          m.profile.email,
          m.profile.phone,
          m.profile.reference,
          m.username,
          driverOf(m)?.vehicle,
        ),
    ) ?? []
  function presence(m: Member) {
    const d = driverOf(m)
    return d?.online ? (d.busy ? 'busy' : 'online') : 'offline'
  }
  const columns: Column<Member>[] = [
    {
      label: 'Name',
      value: (r) => nameOf(r.profile),
      show: (r) => (
        <>
          {nameOf(r.profile)}
          {r.self ? ' (you)' : ''}
        </>
      ),
    },
    { label: 'Access', value: status, show: (r) => <State value={status(r)} /> },
  ]
  if (driver)
    columns.push(
      { label: 'Shift', value: presence, show: (r) => <State value={presence(r)} /> },
      { label: 'Vehicle', value: (r) => driverOf(r)?.vehicle },
    )
  columns.push(
    { label: 'Username', value: (r) => r.username },
    { label: 'Phone', value: (r) => r.profile.phone },
    { label: 'Email', value: (r) => r.profile.email },
    { label: 'Reference', value: (r) => r.profile.reference },
  )
  const roster: Column<Member>[] = [
    { label: 'Photo', value: (r) => nameOf(r.profile), show: (r) => <Photo src={r.photoUrl} /> },
    {
      label: 'First Name',
      value: (r) => r.profile.name,
      show: (r) => (
        <>
          {r.profile.name}
          <span className="directory-narrow"> {r.profile.lastName}</span>
        </>
      ),
    },
    { label: 'Last Name', value: (r) => r.profile.lastName },
    { label: 'Phone', value: (r) => r.profile.phone },
    { label: 'Email', value: (r) => r.profile.email },
    {
      label: 'Identifier',
      value: (r) => r.profile.reference,
      show: (r) => {
        const d = driverOf(r)
        return (
          <>
            {r.profile.reference || '—'}
            {d && (
              <span className="directory-actions">
                <button className="desk-link" onClick={() => showRides({ driverId: r.id })}>
                  View rides
                </button>
                {d.online && (
                  <button className="desk-link" onClick={() => end(d)}>
                    Take offline
                  </button>
                )}
              </span>
            )}
          </>
        )
      },
    },
    { label: 'Status', value: status, show: (r) => <ListStatus kind="Driver" value={status(r)} /> },
  ]
  return (
    <>
      <LoadError error={error} />
      {driver ? (
        <DirectoryList
          kind="Driver"
          count={value?.filter((m) => m.role === 'driver').length ?? 0}
          query={query}
          search={search}
          filter={tab}
          change={(filter) => setTab(filter === 'archived' ? 'all' : filter)}
          file="drivers"
          rows={records}
          columns={roster}
          exportColumns={columns}
          selected={member?.id}
          name={(r) => nameOf(r.profile)}
          open={edit}
          create={manage ? () => edit(start('driver')) : undefined}
          empty={!value ? 'Loading team…' : undefined}
        />
      ) : (
        <>
          <PageHead title={title} count={records.length}>
            <Export file={title.toLowerCase()} columns={columns} rows={records} />
            {manage && (
              <button className="desk-primary" onClick={() => edit({ ...start(role), dispatchOnly })}>
                + Add {dispatchOnly ? 'Dispatcher' : 'Administrator'}
              </button>
            )}
          </PageHead>
          <div className="desk-toolbar">
            <Tabs choices={tabs} value={tab} change={setTab} />
            <small>
              {dispatchOnly
                ? 'Dispatchers can manage rides without managing users or fleet settings.'
                : 'Administrators manage fleet settings, banking and user access.'}
            </small>
            <div className="desk-spacer" />
            <SearchBox label={'Search ' + title.toLowerCase()} value={query} change={search} />
          </div>
          <Table
            label={title}
            rows={records}
            columns={columns}
            onOpen={manage ? edit : undefined}
            selected={member?.id}
            empty={!value ? 'Loading team…' : undefined}
          />
        </>
      )}
      {member && driver && member.id ? (
        <DriverSheet
          key={member.id}
          id={member.id}
          name={nameOf(member.profile)}
          close={() => edit(undefined)}
        />
      ) : (
        member &&
        manage && (
          <Profile
            original={member}
            pending={value?.filter((m) => m.role === 'driver' && status(m) === 'pending') ?? []}
            blocked={
              member.id && (error || value?.find((m) => m.id === member.id)?.version !== member.version)
                ? 'This profile changed or is unavailable. Close it and reopen the latest version.'
                : undefined
            }
            close={() => edit(undefined)}
          />
        )
      )}
      {shift && <EndShift driver={shift} close={() => end(undefined)} />}
    </>
  )
}

type ProfileProps = {
  original: Member
  close: () => void
  blocked?: string
  pending: Member[]
}
function Profile({ original, close, blocked, pending }: ProfileProps) {
  const { operations } = useDesk()
  const [m, update] = useState(original)
  const cmd = useWrite()
  const [confirm, ask] = useState(false)
  const role = m.role === 'driver' ? 'Driver' : m.dispatchOnly ? 'Dispatcher' : 'Administrator'
  const action = m.disabled ? 'Reactivate' : 'Suspend'
  const set = (k: keyof Member['profile']) => (s: string) =>
    update((prev) => ({ ...prev, profile: { ...prev.profile, [k]: s } }))
  const confirmation = confirm && (
    <Confirm
      blocked={blocked}
      title={action + ' ' + role + '?'}
      action={action}
      danger={!m.disabled}
      close={() => ask(false)}
      done={close}
      notice={m.disabled ? 'Access restored.' : 'Application access suspended.'}
      save={(id) => operations.saveMember(id, { ...m, disabled: !m.disabled })}
    >
      <p>
        {nameOf(m.profile)}{' '}
        {m.disabled
          ? 'can use Waygon with the correct Keycloak role again.'
          : 'will lose Waygon access on the next server request.'}{' '}
        The sign-in identity and ride history are preserved.
      </p>
    </Confirm>
  )
  const contact = (
    <>
      <h3>{m.role === 'driver' ? 'Basic Information' : 'Contact Details'}</h3>
      <Input label="First name" required value={m.profile.name} maxLength={120} set={set('name')} />
      <Input label="Last name" value={m.profile.lastName} maxLength={80} set={set('lastName')} />
      <Input
        label="Email"
        type="email"
        required={!m.id}
        value={m.profile.email}
        maxLength={254}
        set={set('email')}
      />
      <Input label="Phone" type="tel" value={m.profile.phone} maxLength={32} set={set('phone')} />
      <Input label="Reference" wide value={m.profile.reference} maxLength={100} set={set('reference')} />
    </>
  )
  const access = (
    <>
      <h3>Sign-in and Access</h3>
      {m.role === 'admin' && (
        <Field
          wide
          label="Waygon access"
          hint={
            m.self
              ? 'Another administrator must change your access.'
              : 'Only administrators can manage users, banking and fleet settings.'
          }
        >
          <select
            value={m.dispatchOnly ? 'dispatch' : 'admin'}
            disabled={m.self}
            onChange={(e) => update({ ...m, dispatchOnly: e.target.value === 'dispatch' })}
          >
            <option value="dispatch">Dispatcher</option>
            <option value="admin">Administrator</option>
          </select>
        </Field>
      )}
      <Input
        label="Keycloak username"
        required
        wide
        maxLength={254}
        readOnly={!!m.id}
        value={m.username}
        set={(username) => update((prev) => ({ ...prev, username }))}
      />
      {m.pending && (
        <p className="desk-hint wide">
          A pending profile is linked on first sign-in. Run <code>make provision-member</code> on the server
          with this username and the <b>{m.role === 'driver' ? 'driver' : 'dispatch-admin'}</b> role. Share
          the temporary password privately.
        </p>
      )}
    </>
  )
  const editor = (
    <Editor
      sheet="wide"
      blocked={blocked}
      title={(m.id ? 'Edit ' : 'Add ') + role}
      close={close}
      task={cmd}
      dirty={m !== original}
      disabled={m === original}
      action={m.id ? 'Save' : 'Create profile'}
      extra={
        m.id &&
        !m.self && (
          <button
            className="desk-danger desk-left"
            type="button"
            disabled={!!blocked || cmd.locked || m !== original}
            onClick={() => ask(true)}
          >
            {action}
          </button>
        )
      }
      submit={() =>
        void cmd.save(
          (key) => operations.saveMember(key, m),
          m.id ? 'Profile saved.' : 'Profile saved. A matching Keycloak sign-in is required.',
          close,
        )
      }
    >
      {m.role === 'driver' ? (
        <div className="directory-driver">
          <div className="desk-grid">
            {contact}
            {access}
          </div>
          <h3>Pending drivers ({pending.length})</h3>
          <p>Pending profiles are linked when the driver first signs in.</p>
          {pending.length > 0 && (
            <table className="driver-pending">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                </tr>
              </thead>
              <tbody>
                {pending.map((person) => (
                  <tr key={person.id}>
                    <td>{nameOf(person.profile)}</td>
                    <td>{person.profile.email}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div className="desk-grid">
          {contact}
          {access}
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
