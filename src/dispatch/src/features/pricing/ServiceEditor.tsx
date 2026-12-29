import { useRef, useState } from 'react'
import { equipment, vehicleTypes } from '../../core/models/vehicle.ts'
import type { Rule } from '../../core/repositories/operations.ts'
import { Problem, useDesk, useWrite } from '../../core/ui/desk.tsx'
import { Field, Input, Numeric, Tabs, Toggle } from '../../core/ui/Forms.tsx'
import { useDraftGuard } from '../../core/ui/guard.ts'
import { useRowKeys } from '../../core/ui/useRowKeys.ts'
import { RatesEditor, type Edit, type Detail } from './RatesEditor.tsx'
import { NameDialog, ToggleArchive } from './PriceDialogs.tsx'
import { GroupSummary, ZoneSelect } from './RateGroups.tsx'
import { ServiceFields } from './RuleFields.tsx'
import './service.css'

const tabs = [
  ['basic', 'Basic'],
  ['rates', 'Rates'],
  ['vehicles', 'Vehicles'],
] as const
type Tab = (typeof tabs)[number][0]
export function ServiceEditor({ rule, back }: { rule: Rule; back: () => void }) {
  const { references, operations } = useDesk()
  const task = useWrite()
  const [draft, set] = useState<Rule>()
  const scroll = useRef<HTMLDivElement>(null)
  const [tab, show] = useState<Tab>('basic')
  const [modal, open] = useState<'rename' | 'delete'>()
  const editing = draft ?? rule
  const data = editing.data
  const stale = editing.version !== rule.version
  useDraftGuard(!!draft, task.busy, task.uncertain)
  function change(patch: Partial<Detail>) {
    task.clear()
    set((prev) => {
      const base = prev ?? rule
      return { ...base, data: { ...base.data, ...patch } }
    })
  }
  const groups = references?.rules.filter((r) => !r.archived && r.kind === 'group' && !r.data.serviceId) ?? []
  const group = groups.find((r) => r.id === data.rateGroupId)
  const ready = !!draft && !task.locked && !stale && !data.fees?.some((f) => f.startMinute >= f.endMinute)
  return (
    <>
      <div className="price-title">
        <h2>{data.name}</h2>
        <button
          className="desk-link"
          type="button"
          disabled={task.locked || stale}
          onClick={() => open('rename')}
        >
          Edit
        </button>
        <button className="price-button white" type="button" disabled={task.busy} onClick={back}>
          ‹ Back
        </button>
      </div>
      <Tabs
        choices={tabs}
        value={tab}
        change={(next) => {
          show(next)
          scroll.current?.scrollTo(0, 0)
        }}
      />
      <form
        onInvalidCapture={() => show('basic')}
        aria-label="Service level settings"
        className="service-editor"
        onSubmit={(e) => {
          e.preventDefault()
          if (ready)
            void task.save(
              (key) => operations.saveRule(key, editing),
              'Service level saved.',
              () => set(undefined),
            )
        }}
      >
        <div className="price-body" ref={scroll}>
          <fieldset disabled={task.locked || stale} hidden={tab !== 'basic'}>
            <div className="service-columns">
              <section className="service-fares">
                <RatesEditor data={data} change={change}>
                  <div className="price-section">
                    <Toggle
                      label="Enable hourly quote"
                      value={data.hourlyRate !== undefined}
                      change={(yes) => change({ hourlyRate: yes ? 0 : undefined })}
                    />
                    {data.hourlyRate !== undefined && (
                      <Numeric
                        label="Hourly rate (CAD)"
                        min={1}
                        value={data.hourlyRate}
                        scale={100}
                        set={(hourlyRate) => change({ hourlyRate })}
                        hint="Prorated by the minute in Dispatch. Replaces base, distance and duration rates."
                      />
                    )}
                  </div>
                </RatesEditor>
              </section>
              <section className="service-coverage">
                <h3>Coverage Zone</h3>
                <ZoneSelect
                  label="Zone"
                  value={data.coverageZone}
                  change={(coverageZone) => change({ coverageZone })}
                />
                <small>Only pickups in this zone qualify. Leave empty for unrestricted coverage.</small>
                <h3>Settings</h3>
                <div className="desk-grid">
                  <ServiceFields data={data} change={change} />
                </div>
                <Toggle
                  label="Drivers will enter metered fare"
                  value={!!data.driverMeter}
                  change={(driverMeter) => change({ driverMeter })}
                  hint="Drivers need permission to view and edit pricing. Dispatch can always close the fare."
                />
                <Toggle
                  label="Drivers must enter passenger count"
                  value={!!data.confirmPassengers}
                  change={(confirmPassengers) => change({ confirmPassengers })}
                  hint="A different count needs review by Dispatch."
                />
                <RideFields data={data} change={change} />
              </section>
            </div>
          </fieldset>
          <fieldset className="service-rates" disabled={task.locked || stale} hidden={tab !== 'rates'}>
            <div className="rate-controls">
              <Field label="Rate Group">
                <select
                  value={data.rateGroupId ?? ''}
                  onChange={(e) => change({ rateGroupId: e.target.value || undefined })}
                >
                  <option value="">None</option>
                  {groups.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.data.name}
                    </option>
                  ))}
                </select>
              </Field>
              <details>
                <summary>Learn about Rate Groups</summary>
                <p>
                  A group sets one-way prices between zones. A matching company rate takes priority, followed
                  by the service group and the standard fare.
                </p>
              </details>
            </div>
            {group && <GroupSummary group={group} />}
          </fieldset>
          <fieldset disabled={task.locked || stale} hidden={tab !== 'vehicles'}>
            <div className="service-columns service-vehicles">
              <section>
                <h3>Vehicle Types</h3>
                <p>Choose all permitted types. Leave clear for any type.</p>
                <div className="desk-grid">
                  {vehicleTypes.map((v) => (
                    <Toggle
                      key={v}
                      label={v}
                      value={!!data.vehicleTypes?.includes(v)}
                      change={(yes) =>
                        change({
                          vehicleTypes: yes
                            ? [...(data.vehicleTypes ?? []), v]
                            : data.vehicleTypes?.filter((t) => t !== v),
                        })
                      }
                    />
                  ))}
                </div>
              </section>
              <section>
                <h3>Vehicle Requirements</h3>
                <p>Every selected feature is required in the driver's vehicle.</p>
                <div className="desk-grid">
                  {equipment.map((v) => (
                    <Toggle
                      key={v}
                      label={v}
                      value={!!data.requirements?.includes(v)}
                      change={(yes) =>
                        change({
                          requirements: yes
                            ? [...(data.requirements ?? []), v]
                            : data.requirements?.filter((t) => t !== v),
                        })
                      }
                    />
                  ))}
                </div>
              </section>
            </div>
          </fieldset>
        </div>
        {stale && <p role="alert">This service changed. Cancel this draft and reopen the latest version.</p>}
        <Problem
          task={task}
          review={() => {
            set(undefined)
            back()
          }}
        />
        <footer className="price-footer">
          <button className="price-button green" disabled={!ready}>
            Save
          </button>
          <button className="price-button orange" type="button" disabled={task.busy} onClick={back}>
            Cancel
          </button>
          <button
            className="price-remove"
            type="button"
            disabled={!!draft || task.locked}
            onClick={() => open('delete')}
          >
            Delete Service Level
          </button>
        </footer>
      </form>
      {modal === 'rename' && (
        <NameDialog
          local
          service
          rule={editing}
          close={() => open(undefined)}
          done={(r) => {
            set(r)
            open(undefined)
          }}
        />
      )}
      {modal === 'delete' && <ToggleArchive rule={rule} close={() => open(undefined)} done={back} />}
    </>
  )
}

type RideInput = NonNullable<Detail['inputs']>[number]
function RideFields({ data, change }: Edit) {
  const fields = data.inputs ?? []
  const keys = useRowKeys(fields)
  const update = (i: number, patch: Partial<RideInput>) =>
    change({ inputs: fields.map((f, j) => (i === j ? { ...f, ...patch } : f)) })
  return (
    <>
      <h3>Ride Input Fields</h3>
      <p>
        These fields also appear on the public request form for this service. Use them only for trip details.
      </p>
      {fields.map((f, i) => (
        <fieldset className="pricing-fee" key={keys[i]}>
          <legend>Input {i + 1}</legend>
          <div className="desk-grid">
            <Input label="Name" value={f.name} set={(name) => update(i, { name })} maxLength={80} required />
            <Field label="Type">
              <select
                value={f.kind}
                onChange={(e) => {
                  const kind = e.target.value as RideInput['kind']
                  update(i, {
                    kind,
                    min: undefined,
                    max: undefined,
                    options: undefined,
                    required: kind === 'Passengers' || f.required,
                    name: kind === 'Passengers' ? 'Passengers' : f.name,
                  })
                }}
              >
                {['Text', 'Number', 'Dropdown', 'Airport', 'Passengers'].map((type) => (
                  <option key={type}>{type}</option>
                ))}
              </select>
            </Field>
            {f.kind === 'Dropdown' && (
              <Field label="Options · one per line" wide>
                <textarea
                  rows={4}
                  required
                  value={(f.options ?? []).join('\n')}
                  onChange={(e) => update(i, { options: e.target.value.split('\n') })}
                />
              </Field>
            )}
            {(f.kind === 'Number' || f.kind === 'Passengers') &&
              (['min', 'max'] as const).map((k) => (
                <Numeric
                  key={k}
                  label={k === 'min' ? 'Minimum' : 'Maximum'}
                  value={f[k]}
                  min={f.kind === 'Passengers' ? 1 : 0}
                  max={f.kind === 'Passengers' ? data.capacity : 999999}
                  required={false}
                  set={(n) => update(i, { [k]: n })}
                  clear={() => update(i, { [k]: undefined })}
                />
              ))}
            <Toggle
              label="Required"
              value={f.required}
              disabled={f.kind === 'Passengers'}
              change={(required) => update(i, { required })}
            />
            <button
              className="desk-link"
              type="button"
              onClick={() => change({ inputs: fields.filter((_, j) => j !== i) })}
            >
              Remove field
            </button>
          </div>
        </fieldset>
      ))}
      <button
        type="button"
        className="price-button blue"
        disabled={fields.length >= 15}
        onClick={() => change({ inputs: [...fields, { kind: 'Text', name: '', required: false }] })}
      >
        + Add Input Field
      </button>
    </>
  )
}
