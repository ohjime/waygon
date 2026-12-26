import type { Settings } from '../../core/repositories/operations.ts'
import { Note, Numeric, Toggle } from '../../core/ui/Forms.tsx'

type Billing = Settings['billing']
const reviewFields = [
  ['subtotal', 'Subtotal'],
  ['surcharges', 'Surcharges'],
  ['tolls', 'Tolls'],
  ['distanceKm', 'Distance (km)'],
] as const
const shares = [
  ['subtotal', 'Fare'],
  ['waiting', 'Waiting time'],
  ['tolls', 'Tolls'],
  ['tips', 'Tips'],
] as const
export function BillingSettings({ value: v, set }: { value: Billing; set: (b: Billing) => void }) {
  const change = (patch: Partial<Billing>) => set({ ...v, ...patch })
  const c = v.commission
  return (
    <>
      <h3>Invoice terms</h3>
      <div className="desk-grid">
        <Note
          label="Return address"
          maxLength={500}
          value={v.invoiceAddress}
          set={(invoiceAddress) => change({ invoiceAddress })}
        />
        <Numeric
          label="Payment due in days"
          value={v.invoiceDays}
          max={365}
          set={(invoiceDays) => change({ invoiceDays })}
        />
      </div>
      <h3>Late cancellation</h3>
      <div className="desk-grid">
        <Numeric
          label="Fee (CAD)"
          scale={100}
          value={v.cancellationFee}
          hint="Zero waives the fee."
          set={(cancellationFee) => change({ cancellationFee })}
        />
        <Numeric
          label="Minutes before pickup"
          value={v.cancellationMinutes}
          max={10080}
          set={(cancellationMinutes) => change({ cancellationMinutes })}
        />
      </div>
      <h3>Charges requiring review</h3>
      <p>
        Flag charges at or outside each limit. Leave a field blank for no limit. With no methods selected, the
        rules apply to all methods.
      </p>
      <div className="desk-choices">
        {['Cash', 'External', 'Invoice'].map((method) => (
          <Toggle
            key={method}
            label={method}
            value={v.reviewMethods.includes(method)}
            change={(on) =>
              change({
                reviewMethods: on ? [...v.reviewMethods, method] : v.reviewMethods.filter((m) => m !== method),
              })
            }
          />
        ))}
      </div>
      <div className="desk-grid">
        {reviewFields.flatMap(([key, label]) =>
          (['low', 'high'] as const).map((direction) => {
            const adjust = (n?: number) => change({ [key]: { ...v[key], [direction]: n } })
            return (
              <Numeric
                key={key + direction}
                label={label + (direction === 'low' ? ' · minimum' : ' · maximum')}
                value={v[key][direction]}
                scale={key === 'distanceKm' ? 1 : 100}
                max={999999999}
                required={false}
                clear={() => adjust()}
                set={adjust}
              />
            )
          }),
        )}
      </div>
      <h3>Driver commission</h3>
      <Toggle
        label="Calculate commission when a trip closes"
        value={c.enabled}
        change={(enabled) => change({ commission: { ...c, enabled } })}
      />
      {c.enabled && (
        <div className="desk-grid">
          {shares.map(([key, label]) => (
            <Numeric
              key={key}
              label={label + ' (%)'}
              scale={100}
              max={10000}
              value={c[key]}
              set={(n) => change({ commission: { ...c, [key]: n } })}
            />
          ))}
          <Numeric
            label="Fixed adjustment (CAD)"
            scale={100}
            min={-9999999}
            value={c.adjustment}
            set={(adjustment) => change({ commission: { ...c, adjustment } })}
          />
        </div>
      )}
      <p>
        Recorded commissions appear in Banking once the corresponding payment has settled. Marking a payout
        reconciles an external transfer.
      </p>
    </>
  )
}
