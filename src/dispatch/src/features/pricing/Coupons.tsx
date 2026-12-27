import { useState } from 'react'
import { match } from '../../core/models/display.ts'
import type { Rule } from '../../core/repositories/operations.ts'
import { Problem, useDesk, useWrite } from '../../core/ui/desk.tsx'
import { Field, Input, NumberInput, Toggle } from '../../core/ui/Forms.tsx'
import { allowNavigation, useDraftGuard } from '../../core/ui/guard.ts'
import { Plus, PriceSearch } from './PriceSearch.tsx'
import { ToggleArchive } from './PriceDialogs.tsx'
import { Conditions } from './RuleFields.tsx'

const blank: Rule = { id: '', version: 0, archived: false, kind: 'coupon', data: { name: '' } }
export function Coupons() {
  const { references } = useDesk()
  const [query, search] = useState('')
  const [selected, select] = useState<Rule>()
  const [deleted, show] = useState(false)
  const [version, fresh] = useState(0)
  const rows = references?.rules.filter((r) => r.kind === 'coupon') ?? []
  const visible = rows.filter((r) => r.archived === deleted && match(query, r.data.name, r.data.description))
  function open(r?: Rule) {
    select(r)
    fresh((n) => n + 1)
  }
  return (
    <div className="price-layout coupon" data-open={!!selected}>
      <aside className="price-side">
        <header className="price-header">
          <div className="desk-heading">
            <h2>Coupon Codes</h2>
            <button
              className="price-button green"
              disabled={!references}
              onClick={() => {
                if (allowNavigation()) {
                  open(blank)
                  show(false)
                }
              }}
            >
              New Coupon <Plus />
            </button>
          </div>
          <PriceSearch label="Search coupon codes" value={query} change={search} />
        </header>
        <div className="price-rows">
          {visible.map((r) => (
            <div key={r.id} data-selected={selected?.id === r.id}>
              <button
                className="price-row"
                onClick={() => {
                  if (allowNavigation()) open(r)
                }}
              >
                {r.data.name}
                <small>
                  Redeemed: {r.redeemed ?? 0}
                  {r.data.maxRedemptions ? ' / ' + r.data.maxRedemptions : ''}
                </small>
              </button>
            </div>
          ))}
          {!visible.length && <p className="desk-empty">{!references ? 'Loading…' : 'No coupon codes.'}</p>}
          {(deleted || rows.some((r) => r.archived)) && (
            <button
              className="desk-link"
              onClick={() => {
                if (allowNavigation()) {
                  show(!deleted)
                  open()
                }
              }}
            >
              {deleted ? 'Active coupons' : 'Deleted coupons'}
            </button>
          )}
        </div>
      </aside>
      <Coupon key={version} original={selected ?? blank} close={() => open()} />
    </div>
  )
}

function Coupon({ original, close }: { original: Rule; close: () => void }) {
  const { references, operations } = useDesk()
  const task = useWrite()
  const [d, set] = useState(original.data)
  const [percent, mode] = useState(!d.amount)
  const [remove, ask] = useState(false)
  const { archived, id } = original
  const stale =
    !!id && !!references && references.rules.find((r) => r.id === id)?.version !== original.version
  const dirty = d !== original.data
  useDraftGuard(dirty, task.busy, task.uncertain)
  function change(patch: Partial<Rule['data']>) {
    set((prev) => ({ ...prev, ...patch }))
    task.clear()
  }
  function limit(key: 'maxPerUser' | 'maxRedemptions', label: string) {
    return (
      <div className="price-limit">
        <Field label={label}>
          {d[key] ? (
            <NumberInput min={1} max={1000000} value={d[key]} set={(n) => change({ [key]: n })} />
          ) : (
            <input disabled placeholder="Unlimited" />
          )}
        </Field>
        <Toggle label="Unlimited" value={!d[key]} change={(yes) => change({ [key]: yes ? undefined : 1 })} />
      </div>
    )
  }
  const valid =
    !!references &&
    !task.locked &&
    !stale &&
    !!d.name.trim() &&
    (!!d.amount || !!d.percent) &&
    (dirty || archived)
  return (
    <>
      <form
        className="price-content coupon-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (valid)
            void task.save(
              (key) => operations.saveRule(key, { ...original, data: d, archived: false }),
              'Coupon saved.',
              close,
            )
        }}
      >
        <div className="price-body">
          <h2>{id ? 'Editing “' + original.data.name + '”' : 'New Coupon Code'}</h2>
          <fieldset className="desk-stack" disabled={archived || task.locked || stale}>
            <Input
              label="Code *"
              placeholder="e.g. PROMO123"
              value={d.name}
              maxLength={60}
              required
              set={(name) => change({ name: name.toUpperCase() })}
            />
            <div className="price-discount">
              <Field label="Discount *">
                <NumberInput
                  key={String(percent)}
                  min={1}
                  max={percent ? 10000 : 9999999}
                  value={percent ? d.percent : d.amount}
                  scale={100}
                  set={(n) => change(percent ? { percent: n } : { amount: n })}
                />
              </Field>
              {[true, false].map((p) => (
                <button
                  key={String(p)}
                  type="button"
                  aria-label={p ? 'Percentage' : 'Fixed amount'}
                  aria-pressed={percent === p}
                  onClick={() => {
                    if (p !== percent) {
                      mode(p)
                      change({ amount: undefined, percent: undefined })
                    }
                  }}
                >
                  {p ? '%' : '$'}
                </button>
              ))}
            </div>
            {limit('maxPerUser', 'Maximum Redemptions Per User')}
            {limit('maxRedemptions', 'Maximum Total Redemptions')}
            <small>
              Each booking counts once, including canceled rides. Limits use the customer or the guest phone
              number.
            </small>
            <div className="desk-grid">
              <Input
                label="Start Date"
                type="date"
                value={d.starts}
                set={(starts) => change({ starts: starts || undefined })}
              />
              <Input
                label="Expiration Date"
                type="date"
                min={d.starts}
                value={d.ends}
                set={(ends) => change({ ends: ends || undefined })}
              />
            </div>
            <small>
              Applies through the last pickup date in Edmonton. Leave dates blank for no time limit.
            </small>
            <Field label="Internal Description">
              <textarea
                rows={3}
                maxLength={500}
                value={d.description ?? ''}
                onChange={(e) => change({ description: e.target.value })}
              />
            </Field>
            <div className="desk-grid">
              <Conditions data={d} change={change} group={false} />
            </div>
          </fieldset>
        </div>
        {stale && <p role="alert">This coupon changed. Reopen it to review the latest version.</p>}
        <Problem task={task} review={close} />
        <footer className="price-footer">
          <button className="price-button green" disabled={!valid}>
            {archived ? 'Restore' : 'Save'}
          </button>
          <button
            type="button"
            className="price-button orange"
            disabled={task.busy}
            onClick={() => {
              if (allowNavigation()) close()
            }}
          >
            Cancel
          </button>
          {id && !archived && (
            <button
              type="button"
              disabled={dirty || stale || task.locked}
              className="price-remove"
              onClick={() => ask(true)}
            >
              Delete
            </button>
          )}
        </footer>
      </form>
      {remove && <ToggleArchive rule={original} close={() => ask(false)} done={close} />}
    </>
  )
}
