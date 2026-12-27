import { useEffect, useState } from 'react'
import { match } from '../../core/models/display.ts'
import { navigate } from '../../core/models/navigation.ts'
import type { Rule } from '../../core/repositories/operations.ts'
import { Problem, useDesk, useWrite } from '../../core/ui/desk.tsx'
import { allowNavigation } from '../../core/ui/guard.ts'
import { Coupons } from './Coupons.tsx'
import { Plus, PriceSearch } from './PriceSearch.tsx'
import { NameDialog, ToggleArchive } from './PriceDialogs.tsx'
import { RateGroups } from './RateGroups.tsx'
import { ServiceEditor } from './ServiceEditor.tsx'
import { Zones } from './Zones.tsx'
import './pricing.css'

export function PricingPage() {
  const { page } = useDesk()
  if (page === 'pricing/zones') return <Zones />
  if (page === 'pricing/coupons') return <Coupons />
  return <Catalog key={page} service={page === 'pricing/serviceLevels'} />
}

function Catalog({ service }: { service: boolean }) {
  const { page, detail, references, operations, visitPage } = useDesk()
  const [query, search] = useState('')
  const [deleted, archive] = useState(false)
  const [creating, create] = useState(false)
  const [createdId, openCreated] = useState('')
  // Navigate only once the successful modal and its busy guard have unmounted.
  useEffect(() => {
    if (!createdId) return
    navigate(page, createdId)
    openCreated('')
  }, [page, createdId])
  const [drag, grab] = useState(-1)
  const [restoring, restore] = useState(false)
  const task = useWrite()
  const kind = service ? 'service' : 'group'
  const label = service ? 'Service Level' : 'Rate Group'
  const title = label + 's'
  const all = references?.rules.filter((r) => r.kind === kind) ?? []
  const selected = all.find((r) => r.id === detail)
  useEffect(() => {
    if (selected) archive(selected.archived)
  }, [selected?.id, selected?.archived])
  const rows = all.filter((r) => r.archived === deleted)
  const visible = rows.filter((r) => match(query, r.data.name, r.data.description))
  const sortable = service && !deleted && !query.trim() && rows.length > 1 && !task.locked
  function move(from: number, to: number) {
    if (!sortable || from === to || from < 0 || to < 0 || to >= rows.length) return
    if (detail && !visitPage(page)) return
    const levels = rows.slice()
    levels.splice(to, 0, ...levels.splice(from, 1))
    void task.save((key) => operations.order(key, levels), 'Service order saved.')
  }
  function back() {
    navigate(page)
  }
  function add() {
    if (detail ? !visitPage(page) : !allowNavigation()) return
    create(true)
  }
  function created(saved: Rule) {
    create(false)
    archive(false)
    search('')
    openCreated(saved.id)
  }
  function chooseTab(next: boolean) {
    if (next === deleted) return
    if (detail && !visitPage(page)) return
    archive(next)
    search('')
  }
  return (
    <div className={'price-layout ' + kind} data-open={!!detail}>
      <aside className="price-side">
        <header className="price-header">
          <div className="desk-heading">
            <h2>
              {title} ({rows.length})
            </h2>
            <button className="price-button green" disabled={!references || task.locked} onClick={add}>
              New <Plus />
            </button>
          </div>
          <div className="price-tabs">
            <button aria-pressed={!deleted} onClick={() => chooseTab(false)}>
              {title}
            </button>
            <button aria-pressed={deleted} onClick={() => chooseTab(true)}>
              Deleted {title}
            </button>
          </div>
          <PriceSearch value={query} change={search} label={'Search ' + title.toLowerCase()} />
        </header>
        <Problem task={task} review={back} />
        <div className="price-rows">
          {visible.map((r, i) => (
            <div
              key={r.id}
              data-selected={r.id === detail}
              onDragOver={(e) => {
                if (drag >= 0) e.preventDefault()
              }}
              onDrop={(e) => {
                e.preventDefault()
                move(drag, i)
                grab(-1)
              }}
            >
              {service && !deleted && (
                <button
                  className="price-grip"
                  disabled={!sortable}
                  draggable={sortable}
                  aria-label={'Reorder ' + r.data.name}
                  title="Drag or use the Up and Down arrows to reorder"
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', r.id)
                    grab(i)
                  }}
                  onDragEnd={() => grab(-1)}
                  onKeyDown={(e) => {
                    if (['ArrowUp', 'ArrowDown'].includes(e.key)) {
                      e.preventDefault()
                      move(i, i + (e.key === 'ArrowDown' ? 1 : -1))
                    }
                  }}
                >
                  ≡
                </button>
              )}
              <button
                className="price-row"
                aria-current={r.id === detail ? 'page' : undefined}
                onClick={() => navigate(page, r.id)}
              >
                {r.data.name}
                {r.data.description && <small>{r.data.description}</small>}
              </button>
            </div>
          ))}
          {!visible.length && (
            <p className="desk-empty">
              {!references
                ? 'Loading…'
                : query
                  ? 'No matches.'
                  : 'No ' + (deleted ? 'deleted ' : '') + title.toLowerCase() + ' yet.'}
            </p>
          )}
        </div>
      </aside>
      <section className="price-content">
        {!creating && selected ? (
          selected.archived ? (
            <div className="price-empty">
              <h2>{selected.data.name}</h2>
              <p>{selected.data.description}</p>
              <button className="price-button white" onClick={back}>
                Back
              </button>{' '}
              <button className="price-button green" onClick={() => restore(true)}>
                Restore {label}
              </button>
              {restoring && (
                <ToggleArchive
                  rule={selected}
                  close={() => restore(false)}
                  done={() => {
                    restore(false)
                    archive(false)
                    back()
                  }}
                />
              )}
            </div>
          ) : service ? (
            <ServiceEditor key={selected.id} rule={selected} back={back} />
          ) : (
            <RateGroups key={selected.id} rule={selected} back={back} />
          )
        ) : (
          <div className="price-empty">
            {detail ? (
              <>
                <p>{references ? 'No matching ' + label.toLowerCase() + '.' : 'Loading…'}</p>
                <button className="desk-link" onClick={back}>
                  Back to {title}
                </button>
              </>
            ) : (
              <>
                <p>Get started by adding a {label.toLowerCase()}.</p>
                <button className="price-button green" disabled={!references} onClick={add}>
                  Create a New {label}
                </button>
              </>
            )}
          </div>
        )}
      </section>
      {creating && <NameDialog service={service} close={() => create(false)} done={created} />}
    </div>
  )
}
