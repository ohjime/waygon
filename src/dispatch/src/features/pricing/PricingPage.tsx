import { useLayoutEffect, useState } from 'react'
import { match, money } from '../../core/models/display.ts'
import { edmonton } from '../../core/models/map.ts'
import { navigate } from '../../core/models/navigation.ts'
import { emptyRates } from '../../core/models/rates.ts'
import type { Rule } from '../../core/repositories/operations.ts'
import { useDesk, useWrite } from '../../core/ui/desk.tsx'
import { Editor, Input, Note, PageHead, Tabs } from '../../core/ui/Forms.tsx'
import { Confirm } from '../../core/ui/Status.tsx'
import { Table, SearchBox, Export, type Column } from '../../core/ui/Table.tsx'
import { RatesEditor, type Detail } from './RatesEditor.tsx'
import { Conditions, CouponFields, ServiceFields, ZoneFields } from './RuleFields.tsx'
import './pricing.css'

type Kind = Rule['kind']
const titles = { service: 'Service Levels', group: 'Rate Groups', coupon: 'Coupon Codes', zone: 'Zones' }
const singular = { service: 'Service Level', group: 'Rate Group', coupon: 'Coupon Code', zone: 'Zone' }
const tabs = [
  ['active', 'Active'],
  ['archived', 'Archived'],
] as const

function create(kind: Kind): Rule {
  const data: Detail = { name: '' }
  if (kind === 'service' || kind === 'group') data.rates = { ...emptyRates }
  if (kind === 'service') Object.assign(data, { capacity: 4, defaultPayment: 'External', roundTrip: true })
  if (kind === 'zone') Object.assign(data, { center: edmonton, radiusMeters: 1000 })
  return { id: '', archived: false, version: 0, data, kind }
}

export function PricingPage() {
  const { page, references, detail } = useDesk()
  const kind: Kind =
    page === 'pricing/serviceLevels'
      ? 'service'
      : page === 'pricing/rateGroups'
        ? 'group'
        : page === 'pricing/zones'
          ? 'zone'
          : 'coupon'
  const [query, search] = useState('')
  const [tab, filter] = useState<'active' | 'archived'>('active')
  const [local, set] = useState<Rule>()
  const rows = references?.rules.filter((r) => r.kind === kind) ?? []
  // Remove the editor and its navigation guard before leaving its detail URL.
  const [leaving, dismiss] = useState<string>()
  const current = detail && detail !== leaving ? rows.find((r) => r.id === detail) : local
  useLayoutEffect(() => {
    if (!leaving) return
    if (detail === leaving) navigate(page)
    else dismiss(undefined)
  }, [leaving, detail, page])
  function open(rule: Rule) {
    if (rule.id && (kind === 'service' || kind === 'group')) navigate(page, rule.id)
    else {
      if (detail) dismiss(detail)
      set(rule)
    }
  }
  function close() {
    set(undefined)
    if (detail) dismiss(detail)
  }
  const title = titles[kind]
  const label = (id: string | undefined, any: string) =>
    !id ? any : (references?.rules.find((r) => r.id === id)?.data.name ?? 'Unavailable')
  const account = (r: Rule) =>
    r.data.accountId
      ? (references?.records.find((a) => a.id === r.data.accountId)?.data.name ?? 'Unavailable')
      : 'Any'
  const columns: Column<Rule>[] = [{ label: singular[kind], value: (r) => r.data.name }]
  if (kind === 'coupon')
    columns.push(
      {
        label: 'Discount',
        value: (r) => (r.data.percent ? r.data.percent / 100 + '%' : money(r.data.amount ?? 0)),
      },
      { label: 'From', value: (r) => r.data.starts },
      { label: 'Through', value: (r) => r.data.ends },
    )
  if (kind === 'service')
    columns.push(
      { label: 'Capacity', value: (r) => r.data.capacity },
      { label: 'Default payment', value: (r) => r.data.defaultPayment },
      { label: 'Account required', value: (r) => (r.data.corporate ? 'Yes' : 'No') },
      { label: 'Return trip', value: (r) => (r.data.roundTrip ? 'Yes' : 'No') },
    )
  if (kind === 'group' || kind === 'coupon')
    columns.push(
      { label: 'Service', value: (r) => label(r.data.serviceId, 'Any') },
      { label: 'Account', value: account },
      { label: 'Pickup', value: (r) => label(r.data.pickupZone, 'Anywhere') },
      { label: 'Destination', value: (r) => label(r.data.destinationZone, 'Anywhere') },
    )
  if (kind === 'group') columns.push({ label: 'Priority', value: (r) => r.data.priority ?? 0 })
  if (kind === 'zone')
    columns.push(
      { label: 'Radius', value: (r) => (r.data.radiusMeters ?? 0) / 1000 + ' km' },
      { label: 'Latitude', value: (r) => r.data.center?.latitude },
      { label: 'Longitude', value: (r) => r.data.center?.longitude },
    )
  if (kind === 'service' || kind === 'group')
    columns.push(
      { label: 'Fare type', value: (r) => (r.data.rates?.mode === 'custom' ? 'Distance and time' : 'Flat') },
      {
        label: 'Base',
        value: (r) => money(r.data.rates?.base ?? 0),
        sortValue: (r) => r.data.rates?.base ?? 0,
      },
      { label: 'Surcharges', value: (r) => r.data.fees?.length ?? 0 },
    )
  columns.push({ label: 'Notes', value: (r) => r.data.description })
  const data = rows.filter(
    (r) => r.archived === (tab === 'archived') && match(query, ...columns.map((c) => String(c.value(r) ?? ''))),
  )
  return (
    <>
      <PageHead title={title} count={data.length}>
        <Export file={kind} rows={data} columns={columns} />
        <button className="desk-primary" disabled={!references} onClick={() => open(create(kind))}>
          + Add {singular[kind]}
        </button>
      </PageHead>
      <div className="desk-toolbar">
        <Tabs value={tab} choices={tabs} change={filter} />
        <div className="desk-spacer" />
        <SearchBox label={'Search ' + title.toLowerCase()} value={query} change={search} />
      </div>
      {detail && !leaving && !current && references && (
        <div role="alert">
          No matching {singular[kind].toLowerCase()}.
          <button className="desk-link" onClick={close}>
            Back to {title}
          </button>
        </div>
      )}
      <Table
        label={title}
        rows={data}
        columns={columns}
        selected={current?.id}
        onOpen={open}
        empty={
          !references ? 'Loading pricing…' : !rows.length ? 'No ' + title.toLowerCase() + ' yet.' : undefined
        }
      />
      {current && <RuleEditor key={current.id} rule={current} close={close} />}
    </>
  )
}

function RuleEditor({ rule, close }: { rule: Rule; close: () => void }) {
  const { operations } = useDesk()
  const task = useWrite()
  // Pin the original version while the reference list refreshes in the background.
  const [original] = useState(rule)
  const [data, set] = useState(original.data)
  const [archive, ask] = useState(false)
  const { kind, id, archived } = original
  const name = singular[kind]
  const priced = kind === 'service' || kind === 'group'
  const coupon = kind === 'coupon'
  const dirty = data !== original.data
  const stale = rule.version !== original.version
  const fields = { data, change: (patch: Partial<Detail>) => set((previous) => ({ ...previous, ...patch })) }
  if (archive)
    return (
      <Confirm
        title={'Archive ' + name + '?'}
        close={() => ask(false)}
        done={close}
        action="Archive"
        disabled={stale}
        save={(key) => operations.saveRule(key, { ...original, archived: true })}
        notice={name + ' archived.'}
      >
        {stale && <p role="alert">This rule changed. Reopen it to review the latest version.</p>}
        <p>Remove {original.data.name} from new quotes and bookings? You can restore it from Archived.</p>
      </Confirm>
    )
  return (
    <Editor
      title={(archived ? 'Restore ' : id ? 'Edit ' : 'Add ') + name}
      close={close}
      wide
      task={task}
      dirty={dirty}
      action={archived ? 'Restore' : 'Save'}
      disabled={stale || (!archived && !dirty) || data.fees?.some((f) => f.startMinute >= f.endMinute)}
      submit={() =>
        void task.save(
          (key) => operations.saveRule(key, { ...original, data, archived: false }),
          name + (archived ? ' restored.' : ' saved.'),
          close,
        )
      }
      extra={
        id &&
        !archived && (
          <button
            className="desk-danger desk-left"
            type="button"
            disabled={task.locked || dirty || stale}
            onClick={() => ask(true)}
          >
            Archive
          </button>
        )
      }
    >
      {stale && <p role="alert">This rule has changed. Reopen it to review the latest version.</p>}
      <div className="desk-grid">
        <Input
          label={coupon ? 'Code' : 'Name'}
          value={data.name}
          set={(name) => fields.change({ name })}
          maxLength={coupon ? 60 : 120}
          required
        />
        {kind === 'service' && <ServiceFields {...fields} />}
        {kind === 'zone' && <ZoneFields {...fields} />}
        {coupon && <CouponFields {...fields} />}
        {(kind === 'group' || coupon) && <Conditions group={kind === 'group'} {...fields} />}
        <Note
          label="Notes"
          value={data.description}
          maxLength={500}
          set={(description) => fields.change({ description })}
        />
      </div>
      {priced && <RatesEditor {...fields} />}
    </Editor>
  )
}
