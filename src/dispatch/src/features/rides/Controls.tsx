import { Dialog } from '../../core/ui/Dialog.tsx'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Driver, Search } from '../../core/models/rides.ts'
import { allRides, logTime } from './format.ts'
import { StatusFilter } from './StatusFilter.tsx'
import { Icon, SidebarIcon } from './Icons.tsx'
import logo from './royal-wagon.png'
import { defaultLayout, maxWidth, minWidth, moved, resized, type ColumnView } from './columns.ts'

import { menus, navigate, ridesPages, type Page } from '../../core/models/navigation.ts'
import { useDesk } from '../../core/ui/desk.tsx'

export const narrowScreen = '(max-width: 720px), (pointer: coarse) and (max-width: 1024px)'

export function Sidebar({
  onBook,
  onCollapse,
  collapsed,
}: {
  onBook: () => void
  onCollapse: () => void
  collapsed: boolean
}) {
  const { page, showRides, references } = useDesk()
  const active = menus.find((group) => group.pages.some(([path]) => path === page))?.name
  const [expanded, setExpanded] = useState<string | undefined>(active)
  useEffect(() => setExpanded(active), [active])
  const [flyout, showFlyout] = useState<{ name: string; button: HTMLButtonElement }>()
  const menu = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!flyout || !collapsed) return
    const anchor = flyout.button
    function place() {
      const panel = menu.current
      if (!panel) return
      const rect = anchor.getBoundingClientRect()
      const height = window.visualViewport?.height ?? innerHeight
      panel.style.left = rect.right + 'px'
      panel.style.top = Math.max(3, Math.min(rect.top + 2, height - panel.offsetHeight - 4)) + 'px'
    }
    function outside(e: Event) {
      const target = e.target as Node
      if (!menu.current?.contains(target) && !anchor.contains(target)) showFlyout(undefined)
    }
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        showFlyout(undefined)
        anchor.focus()
      }
    }
    const rail = anchor.closest('.ow-nav-list')
    place()
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', key)
    window.addEventListener('resize', place)
    window.visualViewport?.addEventListener('resize', place)
    rail?.addEventListener('scroll', place)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', key)
      window.removeEventListener('resize', place)
      window.visualViewport?.removeEventListener('resize', place)
      rail?.removeEventListener('scroll', place)
    }
  }, [flyout, collapsed])
  useEffect(() => showFlyout(undefined), [collapsed])
  const go = (target: Page, closeGroup = true) => {
    if (closeGroup && !collapsed && window.matchMedia(narrowScreen).matches) onCollapse()
    const status = ridesPages[target]
    if (status) showRides({ status })
    else navigate(target)
  }
  return (
    <nav className="ow-sidebar" aria-label="Dispatch">
      <div className="ow-brand">
        <img
          data-custom={!!references?.settings.branding?.logo}
          src={references?.settings.branding?.logo || logo}
          alt={references?.settings.branding?.logo ? references.settings.company : 'Royal Wagon'}
        />
        {!collapsed && 'Waygon'}
      </div>
      <button
        className="ow-new"
        type="button"
        onClick={onBook}
        aria-haspopup="dialog"
        aria-label="New Booking"
        title="New Booking"
      >
        <SidebarIcon name="plus" /> {!collapsed && 'New Booking'}
      </button>
      <div className="ow-nav-list">
        {menus.map(({ name, icon, pages }) => {
          if (name === 'Settings' && references?.settings.dispatchOnly) return null
          const group = pages.length > 1
          const open = group && (collapsed ? flyout?.name === name : expanded === name)
          return (
            <div key={name}>
              <button
                className={open ? 'ow-group' : ''}
                aria-label={name}
                title={name}
                aria-current={(!group || collapsed) && active === name ? 'page' : undefined}
                aria-expanded={group ? open : undefined}
                onClick={(event) => {
                  if (!group) {
                    go(pages[0][0])
                    return
                  }
                  if (collapsed) {
                    showFlyout(open ? undefined : { name, button: event.currentTarget })
                    if (!open && active !== name) go(pages[0][0], false)
                    return
                  }
                  setExpanded(open ? undefined : name)
                  if (!open && active !== name) go(pages[0][0], false)
                }}
              >
                <SidebarIcon name={icon} />
                {!collapsed && name}
              </button>
              {open && (
                <div
                  className={collapsed ? 'ow-flyout' : 'ow-inline-submenu'}
                  ref={collapsed ? menu : undefined}
                  role="group"
                  aria-label={name + ' pages'}
                >
                  {pages.map(([path, title]) => (
                    <button
                      key={path}
                      className="ow-filter"
                      aria-current={page === path ? 'page' : undefined}
                      onClick={() => go(path)}
                    >
                      {title}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
      <button
        className="ow-collapse"
        aria-expanded={!collapsed}
        aria-label={collapsed ? 'Expand' : 'Collapse'}
        onClick={onCollapse}
      >
        {!collapsed && 'Collapse'} <Icon name="collapse" />
      </button>
    </nav>
  )
}

export function Popup({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  return (
    <Dialog className="ow-popup" title={title} close={close}>
      <div className="ow-popup-content">{children}</div>
    </Dialog>
  )
}

export function Roster({
  drivers,
  close,
  filter,
}: {
  drivers: Driver[]
  close: () => void
  filter: (id: string) => void
}) {
  return (
    <Popup title="Drivers" close={close}>
      {!drivers.length && <p>Drivers appear here after they first go online in Waygon Driver.</p>}
      {drivers.map((d) => (
        <button className="ow-driver-row" key={d.id} onClick={() => filter(d.id)}>
          <strong>{d.name}</strong>
          <span className={d.online ? 'ow-online' : ''}>{d.online ? 'Online' : 'Offline'}</span>
          {d.location && (
            <small>
              Last fix · {d.location.latitude.toFixed(5)}, {d.location.longitude.toFixed(5)} ·{' '}
              {logTime(d.location.sampledAt)}
            </small>
          )}
        </button>
      ))}
      {drivers.length > 0 && (
        <small>Choose a driver to filter rides. Location appears only while shared.</small>
      )}
    </Popup>
  )
}

type Options = 'Filters' | 'Customize' | 'Pickup date'
export function Controls({
  value,
  search,
  drivers,
  columnView,
}: {
  value: Search
  search: (patch: Partial<Search>) => void
  drivers: Driver[]
  columnView: ColumnView
}) {
  const [query, setQuery] = useState(value.query)
  const [popup, setPopup] = useState<Options | null>(null)
  useEffect(() => setQuery((previous) => (previous.trim() === value.query ? previous : value.query)), [value])
  useEffect(() => {
    if (query.trim() === value.query) return
    const timer = setTimeout(() => search({ query: query.trim() }), 300)
    return () => clearTimeout(timer)
  }, [query, search, value.query])
  const apply = (patch: Partial<Search>) => search({ query: query.trim(), ...patch })
  const close = () => setPopup(null)
  const list = value.status === 'deleted' || value.status === 'pending' ? value.status : 'rides'
  const filtered = value.billing !== 'all' || value.driverId !== '' || list !== 'rides'
  return (
    <div className="ow-controls">
      <form
        className="ow-search"
        onSubmit={(e) => {
          e.preventDefault()
          search({ query: query.trim() })
        }}
      >
        <input
          placeholder="Search rides..."
          aria-label="Search rides"
          type="search"
          maxLength={160}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button aria-label="Search">
          <Icon name="search" />
        </button>
      </form>
      <StatusFilter value={value.status} change={(status) => apply({ status })} />
      <button onClick={() => setPopup('Pickup date')}>
        <Icon name="calendar" />
        {value.date || 'Any Date'}
      </button>
      <button onClick={() => setPopup('Filters')}>
        <Icon name="filter" />
        Filters{filtered && ' •'}
      </button>
      <button className="ow-customize" onClick={() => setPopup('Customize')}>
        <Icon name="customize" />
        Customize
      </button>
      {popup && (
        <Popup title={popup} close={close}>
          {popup === 'Customize' ? (
            <ColumnChoices {...columnView} close={close} />
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const form = new FormData(e.currentTarget)
                if (popup === 'Pickup date') apply({ date: String(form.get('date')) })
                else {
                  const billing = form.get('billing') as Search['billing']
                  const view = form.get('list')
                  const status = view === 'pending' || view === 'deleted' ? view : 'all'
                  apply({ billing, driverId: String(form.get('driverId')), ...(view !== list && { status }) })
                }
                close()
              }}
            >
              {popup === 'Pickup date' ? (
                <label className="ow-book-field">
                  Pickup date in Edmonton
                  <input type="date" name="date" defaultValue={value.date} />
                </label>
              ) : (
                <>
                  <label className="ow-book-field">
                    Ride list
                    <select name="list" defaultValue={list}>
                      <option value="rides">Rides</option>
                      <option value="pending">Awaiting receipt</option>
                      <option value="deleted">Archived</option>
                    </select>
                  </label>
                  <label className="ow-book-field">
                    Driver
                    <select name="driverId" defaultValue={value.driverId}>
                      <option value="">All drivers</option>
                      {value.driverId && !drivers.some((d) => d.id === value.driverId) && (
                        <option value={value.driverId}>Selected driver</option>
                      )}
                      {drivers.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="ow-book-field">
                    Billing
                    <select name="billing" defaultValue={value.billing}>
                      <option value="all">All billing states</option>
                      <option value="open">Open</option>
                      <option value="closed">Closed</option>
                      <option value="void">Void</option>
                    </select>
                  </label>
                </>
              )}
              <div className="ow-popup-actions">
                <button
                  type="button"
                  onClick={() => {
                    if (popup === 'Pickup date') apply({ date: '' })
                    else {
                      setQuery('')
                      search(allRides)
                    }
                    close()
                  }}
                >
                  {popup === 'Pickup date' ? 'Any Date' : 'Clear filters'}
                </button>
                <button type="submit">Apply</button>
              </div>
            </form>
          )}
        </Popup>
      )}
    </div>
  )
}

function ColumnChoices({ layout, change, width, close }: ColumnView & { close: () => void }) {
  const { order, hidden } = layout
  return (
    <>
      <div className="ow-column-choices">
        <div aria-hidden="true">
          <strong>Show column</strong>
          <strong>Width (px)</strong>
          <strong>Order</strong>
        </div>
        {order.map((name, i) => (
          <div key={name}>
            <label>
              <input
                type="checkbox"
                checked={!hidden.includes(name)}
                disabled={name === 'Reservation'}
                onChange={(e) =>
                  change({
                    ...layout,
                    hidden: e.target.checked ? hidden.filter((k) => k !== name) : [...hidden, name],
                  })
                }
              />
              {name}
            </label>
            <input
              key={width(name)}
              type="number"
              min={minWidth}
              max={maxWidth}
              aria-label={name + ' width in pixels'}
              defaultValue={width(name)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
              onBlur={(e) => {
                const px = e.currentTarget.valueAsNumber
                e.currentTarget.value = String(width(name))
                if (Number.isFinite(px) && px !== width(name)) change(resized(layout, name, px))
              }}
            />
            <span>
              {([-1, 1] as const).map((step) => (
                <button
                  type="button"
                  key={step}
                  disabled={!order[i + step]}
                  aria-label={'Move ' + name + (step < 0 ? ' earlier' : ' later')}
                  onClick={() => change(moved(layout, i, step))}
                >
                  <Icon name="down" />
                </button>
              ))}
            </span>
          </div>
        ))}
      </div>
      <div className="ow-popup-actions">
        <button onClick={() => change(defaultLayout)}>Reset columns</button>
        <button onClick={close}>Done</button>
      </div>
    </>
  )
}
