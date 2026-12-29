import { useState, type FormEvent } from 'react'
import { nameOf } from '../../core/models/display.ts'
import type { Entry } from '../../core/repositories/operations.ts'
import { useDesk } from '../../core/ui/desk.tsx'
import { Field, Input, Note, Tabs, Toggle } from '../../core/ui/Forms.tsx'
import { State } from '../../core/ui/Status.tsx'
import { useRowKeys } from '../../core/ui/useRowKeys.ts'

const tabs = [
  ['company', 'Company'],
  ['members', 'Members'],
  ['billing', 'Pricing & Billing'],
] as const
type Tab = (typeof tabs)[number][0]
type Props = {
  original: Entry
  data: Entry['data']
  update: (patch: Partial<Entry['data']>) => void
  choose: (person?: Entry) => void
}

export function AccountFields({ original, data: d, update, choose }: Props) {
  const { references } = useDesk()
  const { id, archived } = original
  const canManageMembers = references && !references.settings.dispatchOnly
  const [tab, show] = useState<Tab>('company')
  const methods = d.settlementMethods ?? []
  const concierges = d.concierges ?? []
  const keys = useRowKeys(concierges)
  const members =
    references?.records.filter((c) => c.kind === 'customer' && !c.archived && c.data.accountId === id) ?? []
  const groups = references?.rules.filter((r) => r.kind === 'group' && !r.archived && !r.data.serviceId) ?? []

  // Keep the full draft mounted and validate all fields, including inactive tabs.
  function revealInvalid(event: FormEvent<HTMLDivElement>) {
    const field = event.target
    if (!(field instanceof HTMLInputElement) || !field.closest('[hidden]')) return
    event.preventDefault()
    if (field !== event.currentTarget.querySelector('input:invalid')) return
    show(field.closest('.directory-people') ? 'members' : 'company')
    requestAnimationFrame(() => field.reportValidity())
  }

  return (
    <div className="directory-account directory-tabs" onInvalidCapture={revealInvalid}>
      {id && <Tabs choices={tabs} value={tab} change={show} />}
      <section className="directory-columns" hidden={!!id && tab !== 'company'}>
        <div className="desk-stack">
          <h3>Company Details</h3>
          <Input label="Name" required value={d.name} set={(name) => update({ name })} maxLength={120} />
          <Input
            label="External reference"
            value={d.reference}
            set={(reference) => update({ reference })}
            maxLength={100}
          />
          <Note label="Internal notes" value={d.notes} set={(notes) => update({ notes })} />
        </div>
        <div className="desk-stack">
          <h3>Contact Information</h3>
          <Input
            label="Email"
            type="email"
            value={d.email}
            set={(email) => update({ email })}
            maxLength={254}
          />
          <Input label="Phone" type="tel" value={d.phone} set={(phone) => update({ phone })} maxLength={32} />
          <Input label="Address" value={d.address} set={(address) => update({ address })} maxLength={300} />
          <Field label="Status">
            <select value={d.status} onChange={(e) => update({ status: e.target.value as typeof d.status })}>
              <option value="active">Active</option>
              <option value="pending">Pending</option>
              <option value="suspended">Suspended</option>
            </select>
          </Field>
        </div>
      </section>
      <section className="directory-columns" hidden={!!id && tab !== 'billing'}>
        <div>
          <h3>Pricing</h3>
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
        </div>
        <div>
          <h3>Accepted Settlement Methods</h3>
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
      </section>
      <section className="directory-columns directory-people" hidden={!!id && tab !== 'members'}>
        <div>
          <h3>Members ({members.length})</h3>
          <p>
            Members are customers associated with this account. Dispatch reviews which rides to bill to the
            company.
          </p>
          {members.map((m) => (
            <div className="directory-member" key={m.id}>
              <span>{nameOf(m.data)}</span>
              <State value={m.data.status} />
              {canManageMembers && (
                <button
                  type="button"
                  className="desk-link"
                  disabled={d !== original.data || archived}
                  onClick={() => choose(m)}
                >
                  Remove
                </button>
              )}
            </div>
          ))}
          {!canManageMembers ? null : id && !archived && d.status === 'active' && d === original.data ? (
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
        </div>
        <div>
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
      </section>
    </div>
  )
}
