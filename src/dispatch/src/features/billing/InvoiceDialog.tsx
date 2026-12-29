import { useCallback, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Charge, Invoice } from '../../core/repositories/operations.ts'
import { useDesk, useData, useWrite } from '../../core/ui/desk.tsx'
import { Editor, Modal, Input } from '../../core/ui/Forms.tsx'
import { LoadError } from '../../core/ui/Status.tsx'
import { money, when } from '../../core/models/display.ts'
import { Amounts } from '../../core/ui/Amounts.tsx'
import './invoice.css'

export function Issue({
  blocked,
  entries,
  close,
  show,
}: {
  entries: Charge[]
  blocked?: string
  close: () => void
  show: (id: string) => void
}) {
  const { operations } = useDesk()
  const cmd = useWrite()
  return (
    <Editor
      sheet="compact"
      title="Create corporate invoice"
      blocked={blocked}
      close={close}
      task={cmd}
      action="Issue invoice"
      submit={() =>
        void cmd.save(
          (key) => operations.invoice(key, entries),
          'Invoice issued.',
          (v) => show(v.id),
        )
      }
    >
      <h3>
        {entries[0].account} · {entries.length} {entries.length === 1 ? 'ride' : 'rides'}
      </h3>
      <dl className="desk-pairs">
        {entries.map((e) => (
          <div key={e.id} style={{ display: 'contents' }}>
            <dt>{e.id}</dt>
            <dd>{money(e.charges.total)}</dd>
          </div>
        ))}
        <dt>
          <strong>Total CAD</strong>
        </dt>
        <dd>
          <strong>{money(entries.reduce((sum, r) => sum + r.charges.total, 0))}</strong>
        </dd>
      </dl>
      <p>After issuing the invoice, print or download a copy to share with the account.</p>
    </Editor>
  )
}
function Document({ invoice: i, entries }: { invoice: Invoice; entries: Charge[] }) {
  return (
    <article className="invoice-paper">
      <header>
        <div>
          <h2>{i.company}</h2>
          {i.returnAddress}
        </div>
        <div>
          <h2>Invoice {i.id}</h2>
          {when(i.issuedAt)}
          <br />
          {i.paidAt ? 'Paid ' + when(i.paidAt) : 'Due ' + i.dueOn}
        </div>
      </header>
      <div>
        Bill to
        <br />
        <b>{i.customer}</b>
        <br />
        {i.address}
      </div>
      <table>
        <thead>
          <tr>
            <th>Reservation</th>
            <th>Pickup · Edmonton</th>
            <th>Tax</th>
            <th>Total</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((r) => (
            <tr key={r.id}>
              <td>{r.id}</td>
              <td>{when(r.pickupAt)}</td>
              <td>{money(r.charges.tax)}</td>
              <td>{money(r.charges.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <footer>
        <strong>Total CAD · {money(i.total)}</strong>
        <br />
        {i.paidAt ? 'Paid · ' + i.reference : 'Due ' + i.dueOn}
      </footer>
    </article>
  )
}
export function InvoiceDialog({ id, close }: { id: string; close: () => void }) {
  const { operations } = useDesk()
  const read = useCallback(() => operations.billing({ invoiceId: id }), [operations, id])
  const { value, error } = useData(read)
  const cmd = useWrite()
  const [reference, type] = useState('')
  const [settling, settle] = useState<Invoice>()
  const i = value?.invoices[0]
  if (settling)
    return (
      <Editor
        sheet="compact"
        title={'Settle ' + id}
        blocked={
          error || !i || i.version !== settling.version
            ? 'The invoice changed. Check the updated payment status before settling.'
            : undefined
        }
        task={cmd}
        close={() => {
          type('')
          if (cmd.uncertain) close()
          else settle(undefined)
        }}
        action="Record payment"
        dirty={!!reference}
        submit={() =>
          void cmd.save(
            (key) => operations.payInvoice(key, settling, reference.trim()),
            'Invoice payment recorded.',
            close,
          )
        }
      >
        <p>
          Confirm full payment of {money(settling.total)} from {settling.customer}.{' '}
          {settling.count === 1 ? 'This ride' : 'All ' + settling.count + ' rides'} will be marked settled.
          This does not transfer funds.
        </p>
        <Input label="Payment reference" value={reference} required maxLength={250} set={type} />
      </Editor>
    )
  const ready = !!value && !!i && i.count === value.entries.length && !value.more && !error
  return (
    <Modal title={id} close={close} sheet="wide">
      <div className="desk-scroll">
        <LoadError error={error} />
        {ready ? (
          <>
            <Document entries={value.entries} invoice={i} />
            <div className="desk-body">
              <h3>Line items</h3>
              {value.entries.map((r) => (
                <details key={r.id} className="invoice-line">
                  <summary>
                    {r.id} · {when(r.pickupAt)} · {money(r.charges.total)}
                  </summary>
                  <Amounts value={r.charges} />
                </details>
              ))}
              <h3>Payments</h3>
              {i.paidAt ? (
                <p>
                  {when(i.paidAt)} · {money(i.total)} · {i.reference}
                </p>
              ) : (
                <p>No payment recorded.</p>
              )}
              <strong>Balance due · {money(i.paidAt ? 0 : i.total)}</strong>
            </div>
            {createPortal(
              <div className="invoice-print" aria-hidden="true">
                <Document entries={value.entries} invoice={i} />
              </div>,
              document.body,
            )}
          </>
        ) : (
          !error && (
            <p className="desk-empty">
              {value ? 'Invoice details are incomplete. Reopen the invoice.' : 'Loading invoice…'}
            </p>
          )
        )}
      </div>
      <footer className="desk-actions">
        <button className="desk-button desk-left" onClick={close}>
          Close
        </button>
        <button className="desk-button" disabled={!ready} onClick={() => window.print()}>
          Print / PDF
        </button>
        {i && !i.paidAt && (
          <button className="desk-primary" disabled={!ready} onClick={() => settle(i)}>
            Record payment
          </button>
        )}
      </footer>
    </Modal>
  )
}
