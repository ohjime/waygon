import { useState } from 'react'
import { match } from '../../core/models/display.ts'
import type { Point } from '../../core/models/rides.ts'
import type { Rule } from '../../core/repositories/operations.ts'
import { Problem, useDesk, useWrite } from '../../core/ui/desk.tsx'
import { Field, Input, Modal } from '../../core/ui/Forms.tsx'
import { allowNavigation, useDraftGuard } from '../../core/ui/guard.ts'
import { Confirm } from '../../core/ui/Status.tsx'
import { Plus, PriceSearch } from './PriceSearch.tsx'
import { ZoneFields } from './RuleFields.tsx'
import { type Region, ZoneMap } from './ZoneMap.tsx'

function Eye({ hidden }: { hidden: boolean }) {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <path d="M1 12Q12-4 23 12Q12 28 1 12Z" />
      <circle cx="12" cy="12" r="4" fill="currentColor" />
      {hidden && (
        <>
          <path d="M5 22L21 2" stroke="white" strokeWidth="5" />
          <path d="M4 22L20 2" />
        </>
      )}
    </svg>
  )
}

export function Zones() {
  const { references } = useDesk()
  const [query, search] = useState('')
  const [editing, edit] = useState<Rule>()
  const [hidden, hide] = useState<string[]>([])
  const [deleted, showDeleted] = useState(false)
  const zones = references?.rules.filter((r) => r.kind === 'zone') ?? []
  const list = zones.filter((z) => z.archived === deleted)
  const rows = list.filter((z) =>
    match(query, z.data.name, z.data.description, ...(z.data.regions ?? []).map((a) => a.code)),
  )
  if (editing) return <ZoneEditor original={editing} close={() => edit(undefined)} />
  return (
    <div className="zone-workspace">
      <section className="zone-side">
        <header className="price-header">
          <div className="desk-heading">
            <h2>
              Zones ({rows.length} of {list.length})
            </h2>
            <button
              className="price-button green"
              disabled={!references}
              onClick={() => edit({ kind: 'zone', id: '', archived: false, version: 0, data: { name: '' } })}
            >
              Add Zone <Plus />
            </button>
          </div>
          <PriceSearch label="Search zones" value={query} change={search} />
        </header>
        <div className="zone-list">
          {rows.map((z) => {
            const off = hidden.includes(z.id)
            return (
              <div key={z.id}>
                <button onClick={() => edit(z)}>{z.data.name}</button>
                <button
                  aria-label={(off ? 'Show ' : 'Hide ') + z.data.name + ' on map'}
                  title={off ? 'Show on map' : 'Hide on map'}
                  onClick={() => hide((ids) => (off ? ids.filter((id) => id !== z.id) : [...ids, z.id]))}
                >
                  <Eye hidden={off} />
                </button>
              </div>
            )
          })}
          {!rows.length && (
            <p>
              {!references
                ? 'Loading zones…'
                : query
                  ? 'No matching zones.'
                  : deleted
                    ? 'No deleted zones.'
                    : 'No zones yet.'}
            </p>
          )}
          {(deleted || zones.some((z) => z.archived)) && (
            <button
              className="desk-link"
              onClick={() => {
                showDeleted(!deleted)
                search('')
              }}
            >
              {deleted ? 'View active zones' : 'View deleted zones'}
            </button>
          )}
        </div>
      </section>
      <ZoneMap
        zones={rows.filter((z) => !hidden.includes(z.id)).map((z) => z.data)}
        reset={rows.map((z) => z.id).join(',')}
      />
    </div>
  )
}

type Sketch = { index: number; points: Point[] }
function ZoneEditor({ original, close }: { original: Rule; close: () => void }) {
  const { operations, references } = useDesk()
  const task = useWrite()
  const [data, set] = useState(original.data)
  const [sketch, draw] = useState<Sketch>()
  const [postal, enter] = useState(false)
  const [remove, ask] = useState(false)
  const [revision, reset] = useState(0)
  const { id, archived } = original
  const regions = data.regions ?? []
  const dirty = data !== original.data || !!sketch
  useDraftGuard(dirty, task.busy, task.uncertain)
  const stale =
    !!id && !!references && references.rules.find((r) => r.id === id)?.version !== original.version
  function change(patch: Partial<Rule['data']>) {
    task.clear()
    set((d) => ({ ...d, ...patch }))
  }
  function finish() {
    if (!sketch || sketch.points.length < 3) return
    const next = regions.slice()
    next[sketch.index] = { points: sketch.points }
    change({ regions: next })
    draw(undefined)
    reset((n) => n + 1)
  }
  const remaining = Math.min(
    500,
    2500 - regions.reduce((n, r, i) => n + (i === sketch?.index ? 0 : (r.points?.length ?? 0)), 0),
  )
  const ready =
    !stale &&
    !task.locked &&
    !sketch &&
    (archived || (dirty && !!data.name.trim() && (!!data.center || !!regions.length)))
  return (
    <div className="zone-workspace" data-sketching={!!sketch}>
      <section className="zone-side">
        <div className="price-header">
          <div className="desk-heading">
            <h2>Zone Editor</h2>
            <button
              className="price-button white"
              disabled={task.busy}
              onClick={() => {
                if (allowNavigation()) close()
              }}
            >
              <b aria-hidden="true">‹</b> Back
            </button>
          </div>
        </div>
        <form
          className="zone-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready)
              void task.save(
                (key) => operations.saveRule(key, { ...original, archived: false, data }),
                archived ? 'Zone restored.' : 'Zone saved.',
                close,
              )
          }}
        >
          <fieldset disabled={task.locked || archived || stale}>
            <Input
              label="Name"
              placeholder="e.g. Local Coverage"
              value={data.name}
              set={(name) => change({ name })}
              maxLength={120}
              required
            />
            {!data.center && !regions.length && !sketch && (
              <p>Add shapes to the map by drawing or entering a postal code.</p>
            )}
            {data.center && (
              <details className="zone-radius">
                <summary>Circle · {(data.radiusMeters ?? 0) / 1000} km</summary>
                <ZoneFields data={data} change={change} />
                <button
                  className="price-remove"
                  type="button"
                  onClick={() => change({ center: undefined, radiusMeters: undefined })}
                >
                  Remove circle
                </button>
              </details>
            )}
            {!!regions.length && (
              <div className="zone-parts">
                {regions.map((region, i) => {
                  const title = region.code ? region.country + ' ' + region.code : 'Shape ' + (i + 1)
                  return (
                    <div key={i}>
                      {region.points ? (
                        <button
                          type="button"
                          disabled={!!sketch}
                          aria-label={'Edit ' + title}
                          onClick={() => draw({ index: i, points: region.points! })}
                        >
                          {title}
                        </button>
                      ) : (
                        <span>{title}</span>
                      )}
                      <button
                        type="button"
                        disabled={!!sketch}
                        aria-label={'Remove ' + title}
                        onClick={() => change({ regions: regions.filter((_, j) => j !== i) })}
                      >
                        ×
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
            {sketch ? (
              <div className="zone-drawing-actions">
                <button
                  type="button"
                  className="price-button blue"
                  disabled={sketch.points.length < 3}
                  onClick={finish}
                >
                  Done Drawing
                </button>
                <div>
                  <button
                    type="button"
                    className="desk-link"
                    disabled={!sketch.points.length}
                    onClick={() => draw({ ...sketch, points: sketch.points.slice(0, -1) })}
                  >
                    Undo point
                  </button>
                  <span aria-live="polite">
                    {sketch.points.length} / {remaining}
                  </span>
                  <button type="button" className="desk-link" onClick={() => draw(undefined)}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <>
                <button
                  className="price-button blue"
                  type="button"
                  disabled={regions.length >= 50 || remaining < 3}
                  onClick={() => draw({ index: regions.length, points: [] })}
                >
                  <b aria-hidden="true">+</b> Draw New Shape
                </button>
                <button
                  className="price-button blue"
                  type="button"
                  disabled={regions.length >= 50}
                  onClick={() => enter(true)}
                >
                  <svg aria-hidden="true" width="11" height="15" viewBox="0 0 14 20" fill="currentColor">
                    <path
                      fillRule="evenodd"
                      d="M7 20C6 18 0 11 0 7a7 7 0 0 1 14 0c0 4-6 11-7 13ZM7 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"
                    />
                  </svg>{' '}
                  Enter Postal Code
                </button>
                {regions.length >= 50 && <small>Maximum of 50 shapes and postal areas per zone.</small>}
              </>
            )}
          </fieldset>
          {stale && <p role="alert">This zone changed. Reopen it to review the latest version.</p>}
          <Problem task={task} review={close} />
          <button className="price-button green" type="submit" disabled={!ready}>
            {task.busy ? 'Saving…' : archived ? 'Restore Zone' : 'Save'}
          </button>
          {id && !archived && (
            <button
              type="button"
              className="price-remove"
              disabled={task.locked || dirty || stale}
              onClick={() => ask(true)}
            >
              Delete Zone
            </button>
          )}
        </form>
      </section>
      <ZoneMap
        zones={[data]}
        reset={id + ':' + revision}
        editing={sketch?.index}
        drawing={
          sketch
            ? {
                points: sketch.points,
                finish,
                add: (p) => {
                  if (sketch.points.length < remaining) draw({ ...sketch, points: [...sketch.points, p] })
                },
                move: (index, p) =>
                  draw({ ...sketch, points: sketch.points.map((v, i) => (i === index ? p : v)) }),
              }
            : undefined
        }
      />
      {postal && (
        <Postal
          regions={regions}
          close={() => enter(false)}
          add={(area) => {
            change({ regions: [...regions, area] })
            enter(false)
          }}
        />
      )}
      {remove && (
        <Confirm
          title="Delete Zone?"
          action="Delete"
          close={() => ask(false)}
          done={close}
          notice="Zone deleted."
          disabled={stale}
          save={(key) => operations.saveRule(key, { ...original, archived: true })}
        >
          <p>Remove {data.name} from new pricing? You can restore it from Deleted Zones.</p>
        </Confirm>
      )}
    </div>
  )
}

function Postal({
  regions,
  close,
  add,
}: {
  regions: Region[]
  close: () => void
  add: (area: Region) => void
}) {
  const { operations, describe } = useDesk()
  const [country, choose] = useState<'CA' | 'US'>('CA')
  const [code, type] = useState('')
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const value = code.toUpperCase().replaceAll(' ', '')
  const ca = country === 'CA'
  const valid = ca
    ? /^[ABCEGHJKLMNPRSTVXY]\d[ABCEGHJKLMNPRSTVWXYZ](\d[ABCEGHJKLMNPRSTVWXYZ]\d)?$/.test(value)
    : /^\d{5}$/.test(value)
  const duplicate = regions.some((r) => r.country === country && r.code === (ca ? value.slice(0, 3) : value))
  async function lookup() {
    if (!valid || duplicate || busy) return
    wait(true)
    try {
      const area = await operations.postal(country, value)
      add({ country, code: area.code })
    } catch (e) {
      fail(describe(e))
    } finally {
      wait(false)
    }
  }
  return (
    <Modal title="Enter Postal Code" close={close} busy={busy}>
      <form
        className="price-dialog"
        onSubmit={(e) => {
          e.preventDefault()
          void lookup()
        }}
      >
        <fieldset className="desk-body" disabled={busy}>
          <p className="price-warning">
            {ca
              ? 'Canadian zones cover the first three characters of a postal code. Enter T5J or a full code such as T5J 0N3. Both add the entire T5J area.'
              : 'Enter a five-digit ZIP code. Some delivery-only ZIP codes have no mapped area.'}{' '}
            Census boundaries are approximate. Draw a shape if you need a different boundary.
          </p>
          <Field label="Country">
            <select
              value={country}
              onChange={(e) => {
                choose(e.target.value === 'US' ? 'US' : 'CA')
                type('')
                fail('')
              }}
            >
              <option value="CA">Canada</option>
              <option value="US">United States</option>
            </select>
          </Field>
          <Input
            label="Postal Code"
            value={code}
            set={(text) => {
              type(text)
              fail('')
            }}
            maxLength={ca ? 7 : 5}
            placeholder={ca ? 'T5J' : '10001'}
            required
          />
          {(error || duplicate) && (
            <div role="alert">{duplicate ? 'This postal area is already on the map.' : error}</div>
          )}
        </fieldset>
        <footer className="desk-actions">
          <button className="price-button orange" type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button className="price-button green" disabled={!valid || duplicate || busy}>
            {busy ? 'Looking up…' : 'Add to Map'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
