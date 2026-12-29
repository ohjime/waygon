import { useState } from 'react'
import { money, match } from '../../core/models/display.ts'
import { exportRates, importRates } from '../../core/models/rateCSV.ts'
import { emptyRates } from '../../core/models/rates.ts'
import { navigate } from '../../core/models/navigation.ts'
import type { Rule } from '../../core/repositories/operations.ts'
import { useDesk, useWrite, Problem } from '../../core/ui/desk.tsx'
import { cancelDialog } from '../../core/ui/Dialog.tsx'
import { Field, Input, Modal, Editor } from '../../core/ui/Forms.tsx'
import { Table, download, type Column } from '../../core/ui/Table.tsx'
import { RatesEditor, type Detail } from './RatesEditor.tsx'
import { Conditions } from './RuleFields.tsx'
import { PriceSearch } from './PriceSearch.tsx'
import { NameDialog, ToggleArchive } from './PriceDialogs.tsx'
import { ZoneMap } from './ZoneMap.tsx'

type Rate = NonNullable<Detail['zoneRates']>[number]
type Item = Rate & { id: string }
function useZones() {
  const { references } = useDesk()
  return references?.rules.filter((r) => r.kind === 'zone' && !r.archived) ?? []
}
export function ZoneSelect({
  label,
  value,
  change,
}: {
  label: string
  value?: string
  change: (v?: string) => void
}) {
  const zones = useZones()
  const selected = zones.find((z) => z.id === value)
  return (
    <div className="price-zone">
      <Field label={label}>
        <select value={value ?? ''} onChange={(e) => change(e.target.value || undefined)}>
          <option value="">None</option>
          {value && !selected && (
            <option value={value} disabled>
              Unavailable
            </option>
          )}
          {zones.map((r) => (
            <option key={r.id} value={r.id}>
              {r.data.name}
            </option>
          ))}
        </select>
      </Field>
      <div className="pricing-map">
        <ZoneMap zones={selected ? [selected.data] : []} reset={selected?.id ?? ''} compact />
      </div>
    </div>
  )
}

function useRates(group: Rule) {
  const zones = useZones()
  const label = (id?: string) =>
    id ? (zones.find((z) => z.id === id)?.data.name ?? 'Unavailable') : 'Anywhere'
  const items = (group.data.zoneRates ?? []).map((r, i) => ({ ...r, id: String(i) }))
  const columns: Column<Item>[] = [
    { label: 'Name', value: (r) => r.name },
    { label: 'Start Zone', value: (r) => label(r.pickupZone) },
    { label: 'End Zone', value: (r) => label(r.destinationZone) },
    { label: 'Base Fare', value: (r) => money(r.rates.base), sortValue: (r) => r.rates.base, align: 'right' },
  ]
  return { zones, items, columns, label }
}

export function GroupSummary({ group }: { group: Rule }) {
  const { items, columns } = useRates(group)
  return (
    <>
      <p>Account rates take priority. If no direction matches, the service rate applies.</p>
      <button className="desk-link" type="button" onClick={() => navigate('pricing/rateGroups', group.id)}>
        Edit Rate Group
      </button>
      <Table label="Service rates" rows={items} columns={columns.slice(1)} empty="No custom rates." />
    </>
  )
}

type Dialog = { type: 'rename' | 'delete' | 'upload' | 'legacy' | 'rate'; group: Rule; index?: number }
export function RateGroups({ rule, back }: { rule: Rule; back: () => void }) {
  const [dialog, open] = useState<Dialog>()
  const [query, search] = useState('')
  const { zones, items, columns } = useRates(rule)
  const rows = items.filter((r) => match(query, ...columns.map((c) => c.value(r))))
  const close = () => open(undefined)
  const legacy = !!rule.data.serviceId
  return (
    <>
      <div className="price-title">
        <h2>Rates for “{rule.data.name}”</h2>
        <button type="button" className="desk-link" onClick={() => open({ type: 'rename', group: rule })}>
          Edit
        </button>
        <button type="button" className="price-button white" onClick={back}>
          ‹ Back
        </button>
      </div>
      {legacy ? (
        <div className="price-body">
          <h3>Single rate</h3>
          <p>
            This existing rule applies directly to a service. Its priority and restrictions are unchanged.
          </p>
          <button className="price-button blue" onClick={() => open({ type: 'legacy', group: rule })}>
            Edit pricing
          </button>
        </div>
      ) : (
        <>
          <div className="price-tools">
            <PriceSearch label={'Search ' + items.length + ' rates'} value={query} change={search} />
            <button className="desk-link" onClick={() => download('rate-group', exportRates(items, zones))}>
              Download CSV
            </button>
            <button className="desk-link" onClick={() => open({ type: 'upload', group: rule })}>
              Upload CSV
            </button>
            <button
              className="price-button green"
              disabled={items.length >= 500}
              onClick={() => open({ type: 'rate', group: rule })}
            >
              + New Rate
            </button>
          </div>
          <Table
            label="Rates"
            rows={rows}
            columns={columns}
            empty={query ? 'No matching rates.' : 'No rates yet.'}
            onOpen={(item) => open({ type: 'rate', group: rule, index: Number(item.id) })}
          />
        </>
      )}
      <footer className="price-footer">
        <button className="price-remove" onClick={() => open({ type: 'delete', group: rule })}>
          Delete Rate Group
        </button>
      </footer>
      {dialog?.type === 'rename' && (
        <NameDialog service={false} rule={dialog.group} close={close} done={close} />
      )}
      {dialog?.type === 'delete' && <ToggleArchive rule={dialog.group} close={close} done={back} />}
      {dialog?.type === 'rate' && <EditRate group={dialog.group} index={dialog.index} close={close} />}
      {dialog?.type === 'legacy' && <SingleRate group={dialog.group} close={close} />}
      {dialog?.type === 'upload' && <Upload group={dialog.group} close={close} />}
    </>
  )
}

function SingleRate({ group, close }: { group: Rule; close: () => void }) {
  const { operations } = useDesk()
  const task = useWrite()
  const [data, set] = useState(group.data)
  const fields = { data, change: (patch: Partial<Detail>) => set((d) => ({ ...d, ...patch })) }
  return (
    <Editor
      sheet="wide"
      task={task}
      title="Edit Single Rate"
      close={close}
      dirty={data !== group.data}
      disabled={data === group.data}
      submit={() =>
        void task.save((key) => operations.saveRule(key, { ...group, data }), 'Pricing saved.', close)
      }
    >
      <div className="desk-grid">
        <Conditions group {...fields} />
      </div>
      <RatesEditor {...fields} />
    </Editor>
  )
}

function EditRate({ group, index, close }: { group: Rule; index?: number; close: () => void }) {
  const { operations } = useDesk()
  const { label } = useRates(group)
  const task = useWrite()
  const original = group.data.zoneRates ?? []
  const [initial] = useState<Rate>(() =>
    index === undefined ? { name: '', rates: { ...emptyRates } } : original[index],
  )
  const [rate, set] = useState(initial)
  const [deleting, remove] = useState(false)
  const automatic = label(rate.pickupZone) + ' to ' + label(rate.destinationZone)
  const duplicate = original.some(
    (r, i) => i !== index && r.pickupZone === rate.pickupZone && r.destinationZone === rate.destinationZone,
  )
  const ready =
    !task.locked &&
    (deleting || (rate !== initial && !duplicate && (!!rate.pickupZone || !!rate.destinationZone)))
  function save() {
    if (!ready) return
    const zoneRates = original.slice()
    const name = rate.name.trim() || automatic
    zoneRates.splice(
      index ?? zoneRates.length,
      index === undefined ? 0 : 1,
      ...(deleting ? [] : [{ ...rate, name }]),
    )
    void task.save(
      (key) => operations.saveRule(key, { ...group, data: { ...group.data, zoneRates } }),
      deleting ? 'Rate deleted.' : 'Rate saved.',
      close,
    )
  }
  return (
    <Modal
      sheet="wide"
      title={index === undefined ? 'New Custom Rate' : 'Edit Custom Rate'}
      close={close}
      busy={task.busy}
      dirty={rate !== initial}
      uncertain={task.uncertain}
    >
      <form
        className="price-rate-drawer"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        {deleting ? (
          <p className="desk-body">Delete {initial.name} from this rate group?</p>
        ) : (
          <fieldset className="desk-body desk-stack" disabled={task.locked}>
            <h3>Zones</h3>
            <div className="price-rate-columns">
              <ZoneSelect
                label="Start Zone"
                value={rate.pickupZone}
                change={(pickupZone) => set((r) => ({ ...r, pickupZone }))}
              />
              <ZoneSelect
                label="End Zone"
                value={rate.destinationZone}
                change={(destinationZone) => set((r) => ({ ...r, destinationZone }))}
              />
            </div>
            <small>Leave one zone empty for anywhere. Add a separate rate for the return direction.</small>
            {duplicate && <div role="alert">This direction already has a rate.</div>}
            <div className="price-rate-columns">
              <div>
                <h3>Details (One Way)</h3>
                <Input
                  label="Rate Name"
                  placeholder={automatic}
                  value={rate.name}
                  set={(name) => set((r) => ({ ...r, name }))}
                  maxLength={120}
                />
              </div>
              <div>
                <RatesEditor
                  data={{ name: rate.name, rates: rate.rates }}
                  change={(p) => {
                    if (p.rates) set({ ...rate, rates: p.rates })
                  }}
                  single
                />
              </div>
            </div>
          </fieldset>
        )}
        <Problem task={task} review={close} />
        <footer className="desk-actions">
          {index !== undefined && !deleting && (
            <button
              type="button"
              className="price-remove"
              disabled={task.locked}
              onClick={() => remove(true)}
            >
              Delete Rate
            </button>
          )}
          <button
            type="button"
            className="price-button orange"
            disabled={task.busy}
            onClick={deleting && !task.uncertain ? () => remove(false) : cancelDialog}
          >
            Cancel
          </button>
          <button className={'price-button ' + (deleting ? 'danger' : 'green')} disabled={!ready}>
            {deleting ? 'Confirm delete' : 'Save'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

function Upload({ group, close }: { group: Rule; close: () => void }) {
  const { operations } = useDesk()
  const zones = useZones()
  const task = useWrite()
  const [rates, set] = useState<Rate[]>()
  const [error, fail] = useState('')
  const [busy, read] = useState(false)
  const prior = group.data.zoneRates ?? []
  async function load(file?: File) {
    fail('')
    set(undefined)
    if (!file) return
    if (file.size > 500000) {
      fail('Choose a CSV under 500 KB.')
      return
    }
    read(true)
    try {
      set(importRates(await file.text(), zones))
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Could not open the CSV.')
    } finally {
      read(false)
    }
  }
  return (
    <Editor
      title="Upload CSV"
      action="Replace rates"
      close={close}
      task={task}
      dirty={!!rates}
      disabled={!rates || busy}
      submit={() =>
        void task.save(
          (key) => operations.saveRule(key, { ...group, data: { ...group.data, zoneRates: rates } }),
          'Rates imported.',
          close,
        )
      }
    >
      <p>
        Download the CSV first to get the column headings. Use active zone names and CAD amounts. The first
        four columns are enough for flat fares.
      </p>
      <Field label="Choose rates CSV">
        <input
          type="file"
          accept=".csv,text/csv"
          disabled={busy}
          onChange={(e) => void load(e.target.files?.[0])}
        />
      </Field>
      {error && <div role="alert">{error}</div>}
      {rates && (
        <p className="price-warning">
          Replace all {prior.length} rates in this group with {rates.length} from the CSV? This affects future
          quotes.
        </p>
      )}
    </Editor>
  )
}
