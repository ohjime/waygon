import { useState } from 'react'
import { Text, View } from 'react-native'
import {
  allowedToClose,
  money,
  type Adjustment,
  type Charges,
  type Permissions,
} from '../../core/models/driver'
import { adjustments, amounts, initialTerms, type Terms } from '../../core/models/billing'
import type { Ride } from '../../core/models/rides'
import { describe } from '../../core/models/failure'
import { Action, Field, Problem, Sheet, Toggle } from '../../core/ui/controls'
import { useStyles } from '../../core/ui/styles'
import type { Shift } from './shift'

type Props = {
  ride: Ride
  p: Permissions
  shift: Shift
  disabled: boolean
  connected: boolean
  close: () => void
  done: () => void
}
type Summary = { charges?: Charges; change: Adjustment; key: string }
function Breakdown({ charges: c }: { charges: Charges }) {
  const styles = useStyles()
  return (
    <View style={styles.card}>
      {amounts(c).map(([label, n]) => (
        <View key={label} style={styles.line}>
          <Text style={[styles.text, styles.grow]}>{label}</Text>
          <Text style={styles.text}>
            {n < 0 ? '−' : ''}
            {money(Math.abs(n))}
          </Text>
        </View>
      ))}
      <View style={[styles.line, styles.separator]}>
        <Text style={[styles.title, styles.grow]}>Total CAD</Text>
        <Text style={styles.title}>{money(c.total)}</Text>
      </View>
    </View>
  )
}
function TermsForm({
  meter,
  value,
  set,
  p,
  disabled,
}: {
  meter?: boolean
  disabled: boolean
  value: Terms
  set: (v: Terms) => void
  p: Permissions
}) {
  const styles = useStyles()
  function field(key: Exclude<keyof Terms, 'taxable'>, label: string) {
    const text = key === 'label'
    return (
      <Field
        label={label}
        keyboardType={text ? 'default' : key === 'waiting' ? 'number-pad' : 'decimal-pad'}
        editable={!disabled}
        value={value[key]}
        maxLength={text ? 100 : 12}
        onChangeText={(v) => set({ ...value, [key]: v })}
      />
    )
  }
  return (
    <>
      <Text style={styles.small}>
        Leave optional fields blank to use the original terms. Amounts are in CAD.
      </Text>
      {p.editPricing && field('fare', meter ? 'Metered fare (required)' : 'Override fare')}
      {p.addSurcharges && (
        <>
          {field('waiting', 'Waiting minutes')}
          {field('tolls', 'Tolls')}
          {field('label', 'Extra charge name')}
          {field('extra', 'Extra charge amount')}
          <Toggle
            label="Taxable extra"
            disabled={disabled}
            checked={value.taxable}
            onChange={(taxable) => set({ ...value, taxable })}
          />
        </>
      )}
      {p.addTip && field('tip', 'Tip')}
    </>
  )
}
export function Billing({ ride, p, shift, disabled, connected, close, done }: Props) {
  const styles = useStyles()
  const access = [p.viewPricing, p.editPricing, p.addSurcharges, p.addTip].join('/')
  const [initial] = useState({ version: ride.version, access })
  const stale = initial.version !== ride.version || initial.access !== access
  const [uncertain, hold] = useState(false)
  const [leave, ask] = useState(false)
  const [terms, edit] = useState(initialTerms)
  const [count, setCount] = useState('')
  const [fees, setFees] = useState<Record<number, string>>({})
  const [summary, review] = useState<Summary | undefined>(() =>
    !ride.driverMeter &&
    !ride.confirmPassengers &&
    ride.payment !== 'Cash' &&
    (!p.viewPricing || ride.charges)
      ? { charges: p.viewPricing ? ride.charges : undefined, change: {}, key: shift.requestId() }
      : undefined,
  )
  const [error, fail] = useState('')
  const [pending, wait] = useState(false)
  const cash = ride.payment === 'Cash'
  const external = ride.payment === 'External'
  const allowed = !stale && allowedToClose(ride, p)
  function requestClose() {
    if (uncertain && !stale && !leave) ask(true)
    else close()
  }
  const adjust = p.viewPricing && (p.editPricing || p.addSurcharges || p.addTip || !!ride.confirmPassengers)
  async function preview() {
    if (pending || disabled || !allowed) return
    let change: Adjustment
    try {
      change = adjustments(terms, p, ride, count, fees)
    } catch (e) {
      fail((e as Error).message)
      return
    }
    wait(true)
    fail('')
    try {
      const charges = await shift.preview(ride, change)
      review({ charges, change, key: shift.requestId() })
    } catch (e) {
      fail(describe(e))
    } finally {
      wait(false)
    }
  }
  async function save() {
    if (!summary || pending || disabled || !allowed) return
    wait(true)
    fail('')
    try {
      if (await shift.close(ride, summary.change, summary.key)) done()
      else {
        const state = shift.snapshot()
        hold(!state.connected)
        fail(state.error || 'Close unconfirmed. Refresh to check the latest status.')
      }
    } finally {
      wait(false)
    }
  }
  return (
    <Sheet title={ride.id + ' · ' + ride.payment} onClose={requestClose} busy={pending}>
      {leave && !stale ? (
        <>
          <Problem message="This payment may already be recorded. Check history or ask Dispatch before collecting again." />
          <Action label="Keep checking" onPress={() => ask(false)} />
          <Action label="Close and check later" tone="secondary" onPress={close} />
        </>
      ) : stale ? (
        <Problem message="Ride or permissions changed. Close this sheet and review the latest fare." />
      ) : !allowed ? (
        <Problem message="Dispatch must close this fare." />
      ) : summary ? (
        <>
          {summary.charges && <Breakdown charges={summary.charges} />}
          <Text style={styles.text}>
            {cash
              ? 'Only confirm after receiving ' +
                money(summary.charges!.total) +
                ' in cash. This records the payment.'
              : external
                ? 'Record that this ride will be billed externally? No payment is taken.'
                : 'Send this charge to the account ledger for invoicing? No payment is taken.'}
          </Text>
          {adjust && !uncertain && (
            <Action
              label="Adjust fare"
              tone="secondary"
              disabled={pending}
              onPress={() => {
                fail('')
                review(undefined)
              }}
            />
          )}
          <Problem message={error} />
          <Action
            label={
              uncertain
                ? 'Retry same billing request'
                : cash
                  ? 'Confirm cash received'
                  : external
                    ? 'Confirm external close'
                    : 'Confirm invoice'
            }
            disabled={pending || disabled}
            onPress={save}
          />
        </>
      ) : (
        <>
          {ride.confirmPassengers && (
            <Field
              label={'Passenger count (booked ' + ride.passengers + ')'}
              keyboardType="number-pad"
              editable={!pending}
              value={count}
              maxLength={2}
              onChangeText={(v) => {
                setCount(v)
                fail('')
              }}
            />
          )}
          {p.addSurcharges &&
            ride.editableFees?.map((f) => (
              <Field
                key={f.index}
                label={f.label + ' · ' + money(f.amount) + ' (optional)'}
                keyboardType="decimal-pad"
                editable={!pending}
                value={fees[f.index] ?? ''}
                maxLength={12}
                onChangeText={(v) => {
                  setFees((prev) => ({ ...prev, [f.index]: v }))
                  fail('')
                }}
              />
            ))}
          {adjust && (
            <TermsForm
              meter={ride.driverMeter}
              p={p}
              disabled={pending}
              value={terms}
              set={(value) => {
                edit(value)
                fail('')
              }}
            />
          )}
          <Problem message={error} />
          <Action
            label={pending ? 'Checking total…' : 'Preview total'}
            disabled={pending || disabled}
            onPress={preview}
          />
        </>
      )}
      {!leave && !connected && (
        <Action label="Reconnect" tone="secondary" disabled={pending} onPress={shift.refresh} />
      )}
      {!leave && <Action label="Go back" tone="secondary" disabled={pending} onPress={requestClose} />}
    </Sheet>
  )
}
