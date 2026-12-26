import { keepOpen } from '../../core/ui/guard.ts'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Driver, Filter, Search } from '../../core/models/rides.ts'
import { allRides, filters, logTime } from './format.ts'
import { Icon, SidebarIcon } from './Icons.tsx'
import logo from './royal-wagon.png'
import { columns } from './RideTable.tsx'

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
  const { page, showRides } = useDesk()
  const active = menus.find((group) => group.pages.some(([path]) => path === page))?.name
  const [expanded, setExpanded] = useState<string | undefined>(active)
  useEffect(() => setExpanded(active), [active])
  const go = (target: Page, closeGroup = true) => {
    if (closeGroup && !collapsed && window.matchMedia(narrowScreen).matches) onCollapse()
    const status = ridesPages[target]
    if (status) showRides({ status })
    else navigate(target)
  }
  return (
    <nav className="ow-sidebar" aria-label="Dispatch">
      <div className="ow-brand">
        <img src={logo} alt="Royal Wagon" />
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
          const group = pages.length > 1
          const open = !collapsed && expanded === name && group
          return (
            <div key={name}>
              <button
                className={open ? 'ow-group' : ''}
                aria-label={name}
                title={name}
                aria-current={(!group || collapsed) && active === name ? 'page' : undefined}
                aria-expanded={group ? open : undefined}
                onClick={() => {
                  if (!group) {
                    go(pages[0][0])
                    return
                  }
                  if (collapsed) onCollapse()
                  setExpanded(open ? undefined : name)
                  if (!open && active !== name) go(pages[0][0], false)
                }}
              >
                <SidebarIcon name={icon} />
                {!collapsed && name}
              </button>
              {open &&
                pages.map(([path, title]) => (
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
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      onClose={keepOpen}
      className="ow-popup"
      aria-label={title}
      ref={ref}
      onCancel={(event) => {
        event.preventDefault()
        event.stopPropagation()
        close()
      }}
    >
      <header className="ow-book-head">
        <h2>{title}</h2>
        <button aria-label="Close" type="button" onClick={close}>
          ×
        </button>
      </header>
      <div className="ow-popup-content">{children}</div>
    </dialog>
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
  hidden,
  changeHidden,
}: {
  value: Search
  search: (patch: Partial<Search>) => void
  drivers: Driver[]
  hidden: string[]
  changeHidden: (names: string[]) => void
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
  const filtered = value.billing !== 'all' || value.driverId !== ''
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
          placeholder="Search Rides"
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
      <select
        className="ow-status"
        aria-label="Status"
        value={value.status}
        onChange={(e) => apply({ status: e.target.value as Filter })}
      >
        {Object.entries(filters).map(([key, label]) => (
          <option key={key} value={key}>
            {key === 'all' ? 'Status' : label}
          </option>
        ))}
      </select>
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
            <>
              <div className="ow-column-choices">
                {columns.map(([name]) => (
                  <label key={name}>
                    <input
                      type="checkbox"
                      checked={!hidden.includes(name)}
                      disabled={name === 'Reservation'}
                      onChange={(e) =>
                        changeHidden(e.target.checked ? hidden.filter((k) => k !== name) : [...hidden, name])
                      }
                    />
                    {name}
                  </label>
                ))}
              </div>
              <div className="ow-popup-actions">
                <button onClick={() => changeHidden(['Timezone'])}>Reset columns</button>
                <button onClick={close}>Done</button>
              </div>
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const form = new FormData(e.currentTarget)
                if (popup === 'Pickup date') apply({ date: String(form.get('date')) })
                else {
                  const billing = form.get('billing') as Search['billing']
                  apply({ billing, driverId: String(form.get('driverId')) })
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
