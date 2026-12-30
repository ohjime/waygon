import { useCallback, useEffect, useState } from 'react'
import { money, when, monthRange, today } from '../../core/models/display.ts'
import type { Charge, Invoice, LedgerFilter } from '../../core/repositories/operations.ts'
import { useData, useDesk } from '../../core/ui/desk.tsx'
import { PageHead, Modal, Toggle } from '../../core/ui/Forms.tsx'
import { LoadError, State } from '../../core/ui/Status.tsx'
import { Export, SearchBox, Table, type Column } from '../../core/ui/Table.tsx'
import { Processor } from './Processor.tsx'
import { ChargeDialog } from './ChargeDialog.tsx'
import { Issue, InvoiceDialog } from './InvoiceDialog.tsx'
import { eligible, commissionState, invoiceState, paymentLabel, state } from './entries.ts'

const headings = {
  unsettled: 'Unsettled',
  settled: 'Settled',
  invoices: 'Invoices',
  disputes: 'Disputes',
  banking: 'Banking',
}
export type Section = keyof typeof headings
const invoiceColumns: Column<Invoice>[] = [
  { label: 'Invoice', value: (i) => i.id },
  { label: 'Account', value: (i) => i.customer },
  { label: 'Status', value: invoiceState, show: (i) => <State value={invoiceState(i)} /> },
  { label: 'Issued', value: (i) => when(i.issuedAt), sortValue: (i) => Date.parse(i.issuedAt ?? '') || 0 },
  { label: 'Due', value: (i) => i.dueOn },
  { label: 'Rides', value: (i) => i.count, align: 'right' },
  { label: 'Total CAD', value: (i) => i.total / 100, show: (i) => money(i.total), align: 'right' },
  { label: 'Paid', value: (i) => when(i.paidAt), sortValue: (i) => Date.parse(i.paidAt ?? '') || 0 },
  { label: 'Reference', value: (i) => i.reference },
]
function amount(label: string, read: (r: Charge) => number | undefined): Column<Charge> {
  return {
    label,
    value: (r) => {
      const v = read(r)
      return v === undefined ? undefined : v / 100
    },
    show: (r) => {
      const n = read(r)
      return n === undefined ? '—' : money(n)
    },
    align: 'right',
  }
}
function entryColumns(section: Section) {
  const columns: Column<Charge>[] = [
    { label: 'Reservation', value: (r) => r.id },
    { label: 'Status', value: state, show: (r) => <State value={state(r)} /> },
  ]
  if (section === 'disputes')
    columns.push(
      amount('Disputed', (r) => r.dispute?.amount),
      {
        label: 'Opened',
        value: (r) => when(r.dispute?.openedAt),
        sortValue: (r) => Date.parse(r.dispute?.openedAt ?? '') || 0,
      },
      { label: 'Reason', value: (r) => r.dispute?.reason },
      { label: 'Resolution', value: (r) => r.dispute?.resolution },
    )
  if (section === 'banking')
    columns.push(
      { label: 'Payout', value: commissionState, show: (r) => <State value={commissionState(r)} /> },
      amount('Earnings', (r) => r.commission),
      {
        label: 'Paid on',
        value: (r) => when(r.payoutAt),
        sortValue: (r) => Date.parse(r.payoutAt ?? '') || 0,
      },
      { label: 'Payout reference', value: (r) => r.payoutRef },
    )
  columns.push(
    { label: 'Payment', value: paymentLabel },
    amount('Total CAD', (r) => r.charges.total),
    { label: 'Driver', value: (r) => r.driver },
    { label: 'Passenger', value: (r) => r.passenger },
    { label: 'Account', value: (r) => r.account },
    { label: 'Invoice', value: (r) => r.invoiceId },
    { label: 'Pickup', value: (r) => when(r.pickupAt), sortValue: (r) => Date.parse(r.pickupAt ?? '') || 0 },
    {
      label: 'Recorded',
      value: (r) => when(r.recordedAt),
      sortValue: (r) => Date.parse(r.recordedAt ?? '') || 0,
    },
    { label: 'Flags', value: (r) => r.flags.join(', ') },
    {
      label: 'Approved',
      value: (r) => when(r.approvedAt),
      sortValue: (r) => Date.parse(r.approvedAt ?? '') || 0,
    },
    {
      label: 'Settled',
      value: (r) => r.importedPaid ? 'Paid in export · date unknown' : when(r.settledAt),
      sortValue: (r) => Date.parse(r.settledAt ?? '') || 0,
    },
    { label: 'Reference', value: (r) => r.reference },
    amount('Fare', (r) => r.charges.subtotal),
    amount('Discount', (r) => r.charges.discount),
    amount('Waiting', (r) => r.charges.waiting),
    amount('Tolls', (r) => r.charges.tolls),
    amount('Surcharges', (r) => r.charges.surcharges),
    amount('Tax', (r) => r.charges.tax),
    amount('Tip', (r) => r.charges.tip),
  )
  return columns
}

export function Billing({ section }: { section: Section }) {
  const { operations, refresh, references } = useDesk()
  const [query, type] = useState('')
  const [filters, filter] = useState<LedgerFilter>({ section })
  const [selected, select] = useState<Charge[]>([])
  const [issue, create] = useState<Charge[]>()
  const [invoice, view] = useState('')
  const [entry, show] = useState<Charge>()
  const [customize, settings] = useState(false)
  const [hidden, hide] = useState<string[]>([])
  const read = useCallback(
    async () => ({ filters, ledger: await operations.billing(filters) }),
    [operations, filters],
  )
  const { value, error, pending } = useData(read)
  const ledger = value?.filters === filters ? value.ledger : null
  const entries = ledger?.entries ?? []
  const invoices = ledger?.invoices ?? []
  const balance = ledger?.balance
  const isInvoices = section === 'invoices'
  const banking = section === 'banking'
  const offset = filters.offset ?? 0
  const columns = entryColumns(section)
  const visible = columns.filter((c) => !hidden.includes(c.label))
  const choices = isInvoices ? invoiceColumns : columns
  const picked = selected.filter((r) =>
    entries.some((e) => e.id === r.id && e.version === r.version && eligible(e)),
  )
  const invalid = picked.length !== selected.length
  const size = isInvoices ? invoices.length : entries.length
  const label = headings[section]
  function change(patch: LedgerFilter) {
    select([])
    filter((previous) => ({ ...previous, offset: 0, ...patch }))
  }
  useEffect(() => {
    if (query.trim() === (filters.query ?? '')) return
    const timer = setTimeout(() => change({ query: query.trim() || undefined }), 270)
    return () => clearTimeout(timer)
  }, [query, filters.query])
  function toggle(r: Charge) {
    select((list) => (list.some((i) => i.id === r.id) ? list.filter((i) => i.id !== r.id) : [...list, r]))
  }
  const tableColumns = visible.slice()
  if (section === 'unsettled')
    tableColumns.splice(1, 0, {
      label: 'Invoice selection',
      value: (r) => (eligible(r) ? 'Eligible' : ''),
      show: (r) =>
        eligible(r) ? (
          <input
            type="checkbox"
            aria-label={'Invoice ' + r.id}
            checked={selected.some((i) => i.id === r.id)}
            disabled={!!selected.length && selected[0]?.accountId !== r.accountId}
            onChange={() => toggle(r)}
          />
        ) : null,
    })
  const sameAccount = filters.accountId || picked[0]?.accountId
  const batch = entries.filter((r) => eligible(r) && r.accountId === sameAccount)
  const fields = invoiceColumns.filter((c) => !hidden.includes(c.label))
  const empty = pending
    ? 'Loading…'
    : error
      ? 'Could not load billing records.'
      : 'No matching ' +
        (isInvoices
          ? 'invoices'
          : section === 'disputes'
            ? 'disputes'
            : banking
              ? 'driver earnings'
              : 'charges') +
        '.'
  return (
    <>
      <PageHead title={label}>
        <small className="desk-muted">All-time balances · CAD</small>
        <button className="desk-button" onClick={refresh}>
          Refresh
        </button>
        {isInvoices ? (
          <Export file={section} columns={fields} rows={invoices} />
        ) : (
          <Export file={section} columns={visible} rows={entries} />
        )}
      </PageHead>
      {(section === 'banking' || section === 'disputes') &&
        references &&
        !references.settings.dispatchOnly && (
          <Processor key={section} view={section} settings={references.settings} />
        )}
      {balance && (
        <div className="desk-stats">
          <div>
            <span>Unsettled</span>
            <strong>{money(balance.unsettled)}</strong>
          </div>
          <div>
            <span>Net settled</span>
            <strong>{money(balance.settled)}</strong>
          </div>
          <div>
            <span>In dispute</span>
            <strong>{money(balance.disputed)}</strong>
          </div>
          <div>
            <span>Driver earnings due</span>
            <strong>{money(balance.due)}</strong>
          </div>
          <div>
            <span>Paid to drivers</span>
            <strong>{money(balance.paid)}</strong>
          </div>
        </div>
      )}
      {banking && (
        <div className="desk-toolbar">
          <small>
            Reconcile driver payments here. Bank transfers and account verification happen with your payment
            provider.
          </small>
        </div>
      )}
      <div className="desk-toolbar">
        <SearchBox
          label={isInvoices ? 'Invoice, customer, reference' : 'Search charges'}
          value={query}
          change={(v) => type(v.slice(0, 160))}
        />
        {!isInvoices && (
          <select
            aria-label="Payment method"
            value={filters.method ?? ''}
            onChange={(e) => change({ method: (e.target.value || undefined) as LedgerFilter['method'] })}
          >
            <option value="">All methods</option>
            {['Cash', 'External', 'Credit', 'Invoice', 'Cancellation'].map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        )}
        <label>
          {isInvoices ? 'Issued' : 'Recorded'}{' '}
          <input
            type="date"
            value={filters.date ?? ''}
            onChange={(e) => change({ date: e.target.value || undefined, from: undefined, to: undefined })}
          />
        </label>
        <select
          aria-label="Filter by account"
          value={filters.accountId ?? ''}
          onChange={(e) => change({ accountId: e.target.value || undefined })}
        >
          <option value="">All accounts</option>
          {references?.records
            .filter((a) => a.kind === 'account')
            .map((a) => (
              <option value={a.id} key={a.id}>
                {a.data.name}
                {a.archived ? ' (archived)' : ''}
              </option>
            ))}
        </select>
        <label>
          {isInvoices ? 'Issued from' : 'Pickup from'}{' '}
          <input
            type="date"
            value={filters.from ?? ''}
            onChange={(e) => change({ from: e.target.value || undefined, date: undefined })}
          />
        </label>
        <label>
          To{' '}
          <input
            type="date"
            min={filters.from}
            value={filters.to ?? ''}
            onChange={(e) => change({ to: e.target.value || undefined, date: undefined })}
          />
        </label>
        <button className="desk-link" onClick={() => change({ ...monthRange(today(), -1), date: undefined })}>
          Last month
        </button>
        <button className="desk-link" onClick={() => change({ ...monthRange(today()), date: undefined })}>
          This month
        </button>
        <button
          className="desk-link"
          onClick={() => {
            type('')
            select([])
            filter({ section })
          }}
        >
          Clear
        </button>
        <div className="desk-spacer" />
        {section === 'unsettled' && !!sameAccount && !!batch.length && (
          <button
            type="button"
            className="desk-button"
            onClick={() => select(picked.length === batch.length ? [] : batch)}
          >
            {picked.length === batch.length
              ? 'Clear selection'
              : 'Select eligible on page (' + batch.length + ')'}
          </button>
        )}
        {section === 'unsettled' && (
          <button
            className="desk-primary"
            disabled={!picked.length || invalid || !!error}
            onClick={() => create(picked)}
          >
            Create invoice ({picked.length})
          </button>
        )}
        <button className="desk-button" onClick={() => settings(true)}>
          Customize
        </button>
      </div>
      <LoadError error={error} />
      {invalid && (
        <div role="alert">
          An invoice selection changed.{' '}
          <button className="desk-link" onClick={() => select([])}>
            Clear selection
          </button>
        </div>
      )}
      {isInvoices ? (
        <Table label={label} columns={fields} rows={invoices} onOpen={(i) => view(i.id)} empty={empty} />
      ) : (
        <Table
          key={offset}
          label={label}
          columns={tableColumns}
          rows={entries}
          selected={entry?.id}
          onOpen={show}
          empty={empty}
        />
      )}
      <div className="desk-actions">
        <small className="desk-left desk-muted">
          {size ? String(offset + 1) + '–' + (offset + size) : '0'} · CSV exports visible columns on this page
        </small>
        <button
          type="button"
          className="desk-button"
          disabled={!offset || pending}
          onClick={() => change({ offset: offset - 100 })}
        >
          Previous
        </button>
        <button
          type="button"
          className="desk-button"
          disabled={!ledger?.more || pending}
          onClick={() => change({ offset: offset + 100 })}
        >
          Next
        </button>
      </div>
      {customize && (
        <Modal title="Customize columns" close={() => settings(false)}>
          <div className="desk-body desk-grid">
            {choices.slice(1).map((c) => (
              <Toggle
                key={c.label}
                label={c.label}
                value={!hidden.includes(c.label)}
                change={(on) => hide(on ? hidden.filter((h) => h !== c.label) : [...hidden, c.label])}
              />
            ))}
          </div>
          <div className="desk-actions">
            <button className="desk-button" onClick={() => hide([])}>
              Reset
            </button>
            <button className="desk-primary" onClick={() => settings(false)}>
              Done
            </button>
          </div>
        </Modal>
      )}
      {entry && (
        <ChargeDialog
          entry={entry}
          blocked={
            error ||
            !entries.some(
              (r) =>
                r.id === entry.id && r.version === entry.version && r.checkoutOpen === entry.checkoutOpen &&
                r.cardState === entry.cardState && r.creditLink === entry.creditLink &&
                r.cardAuthorization === entry.cardAuthorization,
            )
              ? 'The billing entry changed or is unavailable. Reopen it to check the latest balance.'
              : undefined
          }
          events={ledger?.events ?? []}
          close={() => show(undefined)}
          invoice={(id) => {
            show(undefined)
            view(id)
          }}
        />
      )}
      {issue && (
        <Issue
          entries={issue}
          blocked={
            invalid || error ? 'The selected rides changed. Close and review the current entries.' : undefined
          }
          close={() => create(undefined)}
          show={(id) => {
            create(undefined)
            select([])
            view(id)
          }}
        />
      )}
      {invoice && <InvoiceDialog id={invoice} close={() => view('')} />}
    </>
  )
}
