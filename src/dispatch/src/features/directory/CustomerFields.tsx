import { nameOf, when } from '../../core/models/display.ts'
import type { Entry } from '../../core/repositories/operations.ts'
import { useDesk } from '../../core/ui/desk.tsx'
import { Field, Input, Note, Toggle } from '../../core/ui/Forms.tsx'
import { CustomerCards } from '../../core/ui/CustomerCards.tsx'
import { Identity, RecordProfile } from './RecordProfile.tsx'

type Props = {
  original: Entry
  data: Entry['data']
  dirty: boolean
  update: (patch: Partial<Entry['data']>) => void
}

export function CustomerFields({ original, data: d, dirty, update }: Props) {
  const { references } = useDesk()
  const registered = !!original.data.registered
  const notesOnly = !!original.id && (!references || !!references.settings.dispatchOnly)
  const readOnly = registered || notesOnly
  const text = (k: keyof typeof d) => (s: string) => update({ [k]: s })
  const account = (
    <Field label="Corporate account" wide>
      <select
        disabled={notesOnly}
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
  )
  const details = (
    <div className="desk-grid directory-fields">
      <h3>Basic Information</h3>
      <Input
        label="First name"
        required
        readOnly={readOnly}
        value={d.name}
        set={text('name')}
        maxLength={80}
      />
      <Input
        label="Last name"
        required
        readOnly={readOnly}
        value={d.lastName}
        set={text('lastName')}
        maxLength={80}
      />
      <Input
        label="Phone"
        type="tel"
        required={!references?.settings.phoneOptional}
        readOnly={readOnly}
        maxLength={32}
        value={d.phone}
        set={text('phone')}
      />
      <Input
        label="Email"
        type="email"
        readOnly={readOnly}
        required={!!d.registered}
        maxLength={254}
        value={d.email}
        set={text('email')}
      />
      <Input
        label="External reference"
        readOnly={readOnly}
        required={!!d.registered}
        maxLength={100}
        value={d.reference}
        set={text('reference')}
      />
      <Field label="Status">
        <select disabled={notesOnly} value={d.status} onChange={(e) => text('status')(e.target.value)}>
          <option value="active">Active</option>
          <option value="pending">Pending</option>
          <option value="suspended">Suspended</option>
        </select>
      </Field>
      <div className="wide">
        {notesOnly ? (
          <p>Dispatchers can add internal notes. Customer details are read-only.</p>
        ) : registered ? (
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
      </div>
      {!original.id && account}
      <Note label="Internal notes" value={d.notes} set={text('notes')} />
      <h3>Pickup location</h3>
      <Input
        wide
        label="Default pickup"
        maxLength={300}
        readOnly={readOnly}
        value={d.address}
        set={text('address')}
      />
    </div>
  )
  if (!original.id) return details
  const tabs = [{ name: 'Details', content: details }]
  if (references && !original.archived && original.data.status === 'active') {
    tabs.push({
      name: 'Billing',
      content: <CustomerCards entry={original} dirty={dirty} addOnly={notesOnly} />,
    })
  }
  tabs.push({ name: 'Accounts', content: account })
  return (
    <div className="customer-overview">
      <div className="customer-bio">
        <Identity
          name={nameOf(original.data)}
          status={original.archived ? 'archived' : original.data.status}
        />
        <dl className="directory-facts">
          <dt>Phone</dt>
          <dd>{original.data.phone || '—'}</dd>
          <dt>Email</dt>
          <dd>{original.data.email || '—'}</dd>
          <dt>Updated</dt>
          <dd>{when(original.changedAt)}</dd>
        </dl>
      </div>
      <RecordProfile tabs={tabs} />
    </div>
  )
}
