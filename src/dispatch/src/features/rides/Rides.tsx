import { useLayoutEffect, useRef, useState } from 'react'
import { Booking } from './Booking.tsx'
import { Icon, type IconName } from './Icons.tsx'
import { MockTable } from './MockTable.tsx'
import { Reservation } from './Reservation.tsx'
import './rides.css'

const sections: [IconName, string][] = [
  ['card', 'Billing'], ['map', 'Map'], ['user', 'Customers'], ['case', 'Accounts'],
  ['globe', 'Affiliates'], ['wheel', 'Drivers'], ['car', 'Vehicles'],
  ['bars', 'Reports'], ['tag', 'Pricing'], ['gear', 'Settings'],
]
const filters = ['All', 'Unassigned', 'Assigned', 'In Progress', 'Canceled', 'Uploads', 'Restore Rides']

function Sidebar({ onBook }: { onBook: () => void }) {
  return (
    <nav className="ow-sidebar" aria-label="Dispatch">
      <div className="ow-brand">Waygon</div>
      <button className="ow-new" type="button" onClick={onBook} aria-haspopup="dialog">
        <Icon name="plus" /> New Booking
      </button>
      <div className="ow-nav-list">
        <button className="ow-group" disabled><Icon name="pin" /> Rides</button>
        {filters.map(name => (
          <button key={name} className="ow-filter" aria-current={name === 'All' ? 'page' : undefined} disabled>
            {name}
          </button>
        ))}
        {sections.map(([icon, label]) => <button disabled key={icon}><Icon name={icon} />{label}</button>)}
      </div>
      <button className="ow-collapse" disabled>Collapse <Icon name="collapse" /></button>
    </nav>
  )
}

function Controls() {
  return (
    <div className="ow-controls">
      <div className="ow-search">
        <input placeholder="Search Rides" aria-label="Search rides" disabled />
        <button disabled aria-label="Search"><Icon name="search" /></button>
      </div>
      <button className="ow-status" disabled>Status <Icon name="down" /></button>
      <button disabled><Icon name="calendar" />Any Date</button>
      <button disabled><Icon name="filter" />Filters</button>
      <button disabled><Icon name="customize" />Customize</button>
    </div>
  )
}

type Panel = { kind: 'booking' } | { kind: 'trip'; id: string }

function Drawer({ panel, onClose }: { panel: Panel; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const booking = panel.kind === 'booking'

  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  return (
    <dialog ref={dialog} className="ow-drawer" data-side={booking ? 'left' : 'right'}
      aria-label={booking ? 'New Booking' : 'Reservation'}
      onCancel={onClose} onClick={event => {
        if (event.target !== event.currentTarget) return
        const { left, right } = event.currentTarget.getBoundingClientRect()
        if (event.clientX < left || event.clientX >= right) onClose()
      }}>
      {booking ? <Booking onClose={onClose} /> : <Reservation onClose={onClose} />}
    </dialog>
  )
}

export function Rides({ onSignOut }: { onSignOut: () => Promise<boolean> }) {
  const [logout, setLogout] = useState<'ready' | 'busy' | 'failed'>('ready')
  async function signOut() {
    if (logout === 'busy') return
    setLogout('busy')
    if (!(await onSignOut())) setLogout('failed')
  }
  const [panel, setPanel] = useState<Panel | null>(null)
  return (
    <main className="ow-rides" aria-label="Rides preview">
      <div className="ow-notice">
        {logout === 'failed'
          ? <span role="alert">Couldn’t log out. Please try again.</span>
          : <><span aria-hidden="true">★</span> Demo fleet · Sample rides only</>}
      </div>
      <Sidebar onBook={() => setPanel({ kind: 'booking' })} />
      <header className="ow-bar">
        <h1>Waygon / Demo Fleet</h1>
        <span className="ow-role">Dispatcher Admin</span>
        <button className="ow-logout" type="button" onClick={signOut} disabled={logout === 'busy'}>
          <svg width="15" height="15" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7">
            <path d="M8 3H3v14h5M7 10h11m-4-4 4 4-4 4" />
          </svg>
          {logout === 'busy' ? 'Logging out…' : 'Log out'}
        </button>
      </header>
      <Controls />
      <MockTable selected={panel?.kind === 'trip' ? panel.id : null} onOpen={id => setPanel({ kind: 'trip', id })} />
      <button className="ow-chat" disabled aria-label="Messages">
        <svg viewBox="0 0 24 24" width="23" height="23" aria-hidden="true">
          <path fill="currentColor" d="M4 2h16q2 0 2 3v17l-5-2H4q-2 0-2-2V4q0-2 2-2" />
          <path d="M6 14q6 4 12 0" fill="none" stroke="#117e83" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </button>
      {panel && <Drawer panel={panel} onClose={() => setPanel(null)} />}
    </main>
  )
}
