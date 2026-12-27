import { useCallback, useState } from 'react'
import type { ProcessorPage, Settings } from '../../core/repositories/operations.ts'
import { Problem, useData, useDesk, useWrite } from '../../core/ui/desk.tsx'
import { when } from '../../core/models/display.ts'
import { Input, Modal } from '../../core/ui/Forms.tsx'
import { LoadError, State } from '../../core/ui/Status.tsx'
import { Table, type Column } from '../../core/ui/Table.tsx'
import './processor.css'

type Item = NonNullable<ProcessorPage['items']>[number]
type Props = { view: 'banking' | 'disputes'; settings: Settings }
function paidAmount(item: Item) {
  if (!['CAD', 'USD'].includes(item.currency)) return item.amount + ' ' + item.currency + ' minor units'
  return new Intl.NumberFormat('en-CA', {
    style: 'currency',
    currency: item.currency,
    currencyDisplay: 'code',
  }).format(item.amount / 100)
}
export function Processor({ view, settings }: Props) {
  const { operations } = useDesk()
  const [edit, show] = useState(false)
  const [cursor, go] = useState('')
  const query = useCallback(
    async () => ({ cursor, page: await operations.processor(view, undefined, cursor || undefined) }),
    [operations, view, cursor],
  )
  const { value, error, pending, retry } = useData(query, false)
  const page = value?.cursor === cursor && !error ? value?.page : null
  const banking = view === 'banking'
  const remote = page?.bank
  const local = settings.bank
  const title = banking ? 'Recent payouts' : 'Stripe disputes'
  const columns: Column<Item>[] = [
    { label: 'Created', value: (i) => when(i.date), sortValue: (i) => Date.parse(i.date) },
    { label: 'Status', value: (i) => i.status, show: (i) => <State value={i.status.replaceAll('_', ' ')} /> },
    { label: 'Amount', value: paidAmount, align: 'right' },
    { label: banking ? 'Expected arrival' : 'Evidence due', value: (i) => when(i.due) },
    { label: 'Stripe reference', value: (i) => i.id },
  ]
  if (!banking)
    columns.splice(
      1,
      0,
      { label: 'Reservation', value: (i) => i.rideId },
      { label: 'Reason', value: (i) => i.reason?.replaceAll('_', ' ') },
    )
  return (
    <section className="billing-processor" aria-label={title}>
      {banking && (
        <div className="desk-toolbar">
          <strong>Payout account</strong>
          <span>
            {local?.institution || 'No bank label'} {local?.last4 && '•••• ' + local.last4}
          </span>
          {local?.contact && <span>{local.contact}</span>}
          <button type="button" className="desk-link" onClick={() => show(true)}>
            Edit banking details
          </button>
        </div>
      )}
      {edit && <BankEditor settings={settings} close={() => show(false)} />}
      <header className="desk-toolbar">
        <strong>{title}</strong>
        {page?.enabled && <State value={page.live ? 'Live' : 'Test mode'} />}
        {pending && <span role="status">Checking connection…</span>}
        {page && !page.enabled && (
          <small>
            Stripe is off.{' '}
            {banking ? 'No payouts or verification data will load.' : 'Local disputes are listed below.'}
          </small>
        )}
        <button className="desk-button" disabled={pending} onClick={() => (cursor ? go('') : retry())}>
          Refresh Stripe
        </button>
      </header>
      <LoadError error={error} />
      {remote && (
        <>
          <div className="desk-stats">
            <div>
              <span>Account details</span>
              <strong>{remote.submitted ? 'Submitted' : 'Incomplete'}</strong>
            </div>
            <div>
              <span>Verification</span>
              <strong>
                {remote.due
                  ? 'Action required'
                  : remote.pending
                    ? 'In review'
                    : remote.disabledReason
                      ? 'Restricted'
                      : 'No outstanding items'}
              </strong>
            </div>
            <div>
              <span>Charges</span>
              <strong>{remote.charges ? 'Enabled' : 'Disabled'}</strong>
            </div>
            <div>
              <span>Payouts</span>
              <strong>{remote.payouts ? 'Enabled' : 'Disabled'}</strong>
            </div>
          </div>
          {(remote.disabledReason || remote.due > 0 || remote.pending > 0) && (
            <p>
              {remote.disabledReason?.replaceAll('_', ' ')} · {remote.due} due · {remote.pending} pending
              verification
            </p>
          )}
        </>
      )}
      {page?.enabled && (
        <>
          <Table
            label={title}
            rows={page.items ?? []}
            columns={columns}
            empty={'No ' + title.toLowerCase() + '.'}
          />
          <div className="desk-toolbar">
            <small>Stripe activity is shown separately from the Waygon ledger.</small>
            {page.next && (
              <button className="desk-button" disabled={pending} onClick={() => go(page.next!)}>
                Older {banking ? 'payouts' : 'disputes'}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  )
}

function BankEditor({ settings, close }: { settings: Settings; close: () => void }) {
  const [original] = useState(settings)
  const [draft, edit] = useState(original.bank ?? { institution: '', last4: '', contact: '' })
  const task = useWrite()
  const { operations } = useDesk()
  const stale = original.version !== settings.version
  const dirty = ['institution', 'last4', 'contact'].some(
    (k) => draft[k as keyof typeof draft] !== (original.bank?.[k as keyof typeof draft] ?? ''),
  )
  return (
    <Modal
      title="Edit banking details"
      close={close}
      busy={task.busy}
      dirty={dirty}
      uncertain={task.uncertain}
    >
      <form
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault()
          if (!stale && dirty)
            void task.save(
              (key) => operations.saveSettings(key, { ...original, bank: draft }),
              'Banking details saved.',
              close,
            )
        }}
      >
        <fieldset className="desk-body" disabled={task.locked || stale}>
          <p>
            These details help reconcile payouts in Waygon. Change your actual bank account in the Stripe
            dashboard. Never enter account or routing numbers here.
          </p>
          <div className="desk-grid">
            <Input
              label="Bank name"
              maxLength={90}
              value={draft.institution}
              set={(institution) => edit({ ...draft, institution })}
            />
            <Input
              label="Last four digits"
              inputMode="numeric"
              pattern="[0-9]{4}"
              maxLength={4}
              value={draft.last4}
              set={(last4) => edit({ ...draft, last4 })}
            />
            <Input
              wide
              label="Finance contact email"
              type="email"
              maxLength={254}
              value={draft.contact}
              set={(contact) => edit({ ...draft, contact })}
            />
          </div>
        </fieldset>
        {stale && <p role="alert">Settings changed. Close and reopen to review the new details.</p>}
        <Problem task={task} review={close} />
        <footer className="desk-actions">
          <button
            className="desk-button"
            type="button"
            disabled={task.locked}
            onClick={() => {
              if (!dirty || window.confirm('Discard changes to banking details?')) close()
            }}
          >
            Cancel
          </button>
          <button className="desk-primary" disabled={!dirty || task.locked || stale}>
            Save
          </button>
        </footer>
      </form>
    </Modal>
  )
}
