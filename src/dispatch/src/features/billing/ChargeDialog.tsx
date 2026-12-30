import { useState } from 'react'
import type { Charge, AccountingAction, Ledger } from '../../core/repositories/operations.ts'
import { Checkout } from './Checkout.tsx'
import { useDesk, useWrite, useData, Problem } from '../../core/ui/desk.tsx'
import { cancelDialog } from '../../core/ui/Dialog.tsx'
import { Amounts } from '../../core/ui/Amounts.tsx'
import { Editor, Input, Numeric, Modal, Toggle } from '../../core/ui/Forms.tsx'
import { State, LoadError } from '../../core/ui/Status.tsx'
import { money, when } from '../../core/models/display.ts'
import { actions, labels, state, review } from './entries.ts'

type Props = { entry: Charge; close: () => void; blocked?: string }
function Reconcile({
  entry: r,
  action,
  close,
  done,
  blocked,
}: { action: AccountingAction; done: () => void } & Props) {
  const { operations } = useDesk()
  const cmd = useWrite()
  const [text, set] = useState('')
  const [amount, change] = useState(r.charges.total)
  const issue = action === 'dispute'
  const [checked, verify] = useState(false)
  const release = action === 'release'
  const amountLabel =
    action === 'payout' ? r.commission : issue ? amount : (r.dispute?.amount ?? r.charges.total)
  return (
    <Editor
      sheet="compact"
      blocked={blocked}
      title={labels[action] + ' · ' + r.id}
      close={close}
      task={cmd}
      dirty={!!text || amount !== r.charges.total}
      action={labels[action]}
      disabled={release && !checked}
      danger={action === 'lost' || issue || release}
      submit={() =>
        void cmd.save(
          (key) => operations.reconcile(key, r, action, text.trim(), issue ? amount : undefined),
          'Saved the billing entry.',
          done,
        )
      }
    >
      <p>
        {r.method} · {money(amountLabel ?? 0)} · {r.passenger}
      </p>
      {release && (
        <>
          <p>
            Waygon did not receive a checkout link. At least 48 hours have passed. Check the provider directly.
            Releasing this hold allows a new payment attempt.
          </p>
          <Toggle
            label="I confirmed there is no active checkout and no payment was collected"
            value={checked}
            change={verify}
          />
        </>
      )}
      {issue && (
        <Numeric
          label="Disputed amount ($)"
          min={1}
          max={r.charges.total}
          scale={100}
          value={amount}
          set={change}
        />
      )}
      {action === 'approve' && <p>Reviewed flags · {r.flags.join(' · ')}</p>}
      {action === 'payout' && (
        <p>Confirm a payment already made to {r.driver}. This action updates the ledger only.</p>
      )}
      {action === 'settle' && (
        <p>Confirm receipt of the full amount. This records a payment already made outside Waygon.</p>
      )}
      {r.dispute && <p>{r.dispute.reason}</p>}
      <Input
        label={
          release
            ? 'Provider verification reference'
            : issue
              ? 'Reason'
              : action === 'approve'
                ? 'Review note'
                : action === 'won' || action === 'lost'
                  ? 'Resolution'
                  : 'Payment reference'
        }
        value={text}
        set={set}
        maxLength={250}
        required
        hint="Use a receipt or transaction reference. Leave card and bank details out."
      />
    </Editor>
  )
}

export function ChargeDialog({
  entry: r,
  blocked,
  events,
  close,
  invoice,
}: { events: Ledger['events']; invoice: (id: string) => void } & Props) {
  const { open, operations, notify: report } = useDesk()
  const { value: config, error, retry } = useData(operations.connections, false)
  const status = useWrite()
  const [action, choose] = useState<AccountingAction>()
  const [checkout, chooseCheckout] = useState(false)
  const payments = events.filter((e) => e.rideId === r.id)
  const liveCheckout = r.checkoutOpen || !!config?.livePayments
  const canPay =
    r.method === 'External' &&
    !r.settledAt &&
    !review(r) &&
    r.charges.total >= 50 &&
    r.charges.total <= 99999999
  if (checkout && config)
    return (
      <Checkout blocked={blocked} entry={r} config={config} cancel={() => chooseCheckout(false)} done={close} />
    )
  if (action)
    return (
      <Reconcile blocked={blocked} action={action} entry={r} done={close} close={() => choose(undefined)} />
    )
  return (
    <Modal
      sheet="wide"
      title={'Billing · ' + r.id}
      close={close}
      busy={status.busy}
      uncertain={status.uncertain}
    >
      <div className="desk-body">
        <LoadError error={error} retry={retry} />
        {blocked && <p role="alert">{blocked}</p>}
        <div className="desk-grid charge-summary">
          <section>
            <h3>Ride Summary</h3>
            <dl className="desk-pairs">
              <dt>Reservation</dt>
              <dd>
                <button
                  className="desk-link"
                  disabled={status.locked}
                  onClick={() => {
                    close()
                    open(r.id)
                  }}
                >
                  {r.id} ↗
                </button>
              </dd>
              <dt>Status</dt>
              <dd>
                <State value={state(r)} />
              </dd>
              <dt>Passenger</dt>
              <dd>{r.passenger}</dd>
              <dt>Driver</dt>
              <dd>{r.driver || '—'}</dd>
              <dt>Pickup</dt>
              <dd>{when(r.pickupAt)}</dd>
              <dt>Method</dt>
              <dd>
                {r.method} {r.account}
              </dd>
              {r.invoiceId && (
                <>
                  <dt>Invoice</dt>
                  <dd>
                    <button className="desk-link" disabled={status.locked} onClick={() => invoice(r.invoiceId)}>
                      {r.invoiceId}
                    </button>
                  </dd>
                </>
              )}
              {r.commission !== undefined && (
                <>
                  <dt>Driver earnings</dt>
                  <dd>
                    {money(r.commission)} {r.payoutRef}
                  </dd>
                </>
              )}
            </dl>
          </section>
          <section>
            <h3>Charges</h3>
            <Amounts value={r.charges} />
            {!!r.adjustments.waitingMinutes && <p>Waiting · {r.adjustments.waitingMinutes} min</p>}
            {r.adjustments.extra && (
              <p>
                {r.adjustments.extra.label} · {money(r.adjustments.extra.amount)}
              </p>
            )}
            {!!r.flags.length && (
              <p>
                {r.approvedAt ? 'Approved' : 'Review required'} · {r.flags.join(' · ')}
              </p>
            )}
            {r.dispute && (
              <>
                <h3>
                  Dispute · {money(r.dispute.amount)} · {r.dispute.status}
                </h3>
                <p>{r.dispute.reason}</p>
                <p>{r.dispute.resolution}</p>
              </>
            )}
            {canPay && (
              <>
                <h3>Hosted payment</h3>
                {r.checkoutOpen && (
                  <p>
                    A provider payment is in progress. Manual settlement is paused until confirmation or expiration.
                  </p>
                )}
                {(r.checkoutOpen || config?.payment.enabled) && (
                  <>
                    <button
                      className="desk-link"
                      disabled={status.locked || !!blocked}
                      onClick={() =>
                        void status.save(
                          () => operations.verifyCheckout(r, liveCheckout),
                          '',
                          (result) => {
                            report((liveCheckout ? 'Provider checkout · ' : 'Simulated checkout · ') + result.state)
                            close()
                          },
                        )
                      }
                    >
                      Check provider status
                    </button>
                    <Problem task={status} />
                  </>
                )}
                {config?.payment.enabled && (!r.checkoutOpen || config.livePayments) ? (
                  <button
                    type="button"
                    disabled={status.locked || !!blocked}
                    className="desk-button"
                    onClick={() => chooseCheckout(true)}
                  >
                    {config.payment.provider} · {config.livePayments ? 'Live payment link' : 'Sandbox payment link'}
                  </button>
                ) : (
                  <p>
                    {error
                      ? 'Payment status unavailable.'
                      : config
                        ? 'Hosted payments are switched off in Integrations.'
                        : 'Checking payment settings…'}
                  </p>
                )}
              </>
            )}
          </section>
        </div>
        <h3>Payment log</h3>
        {!payments.length && <p>No payment activity recorded.</p>}
        {payments.map((e, i) => (
          <p key={i}>
            <b>{e.action}</b> · {when(e.at)} · {e.author}
            <br />
            {e.reference}
          </p>
        ))}
      </div>
      <div className="desk-actions">
        <button
          type="button"
          className="desk-button desk-left"
          disabled={status.busy}
          onClick={cancelDialog}
        >
          Close
        </button>
        {actions(r).map((a) => (
          <button
            key={a}
            disabled={status.locked || !!blocked}
            className={
              a === 'release' ? 'desk-danger' : a === 'dispute' || a === 'lost' ? 'desk-button' : 'desk-primary'
            }
            onClick={() => choose(a)}
          >
            {labels[a]}
          </button>
        ))}
      </div>
    </Modal>
  )
}
