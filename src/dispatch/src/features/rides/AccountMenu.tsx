import { useEffect, useId, useRef, useState } from 'react'
import { useData, useDesk } from '../../core/ui/desk.tsx'
import { Icon } from './Icons.tsx'

const apps = [
  ['Data', '#5baa50', 'M6 24V14h5v10zm9 0V9h5v15zm9 0V4h5v20z'],
  [
    'Dispatch',
    '#0072ae',
    'M17 30S7 20 7 12a10 10 0 0 1 20 0c0 8-10 18-10 18zm0-14a4 4 0 1 0 0-8 4 4 0 1 0 0 8',
  ],
  ['Messages', '#f0a02d', 'M4 4h26v19H16l-9 6v-6H4zM9 10v2h16v-2zm0 5v2h11v-2z'],
  ['Next', '#4876c5', 'M5 7h7l8 9-8 9H5l8-9zm12 0h7l8 9-8 9h-7l8-9z'],
  ['GNet', '#2ba6a4', 'M17 2a14 14 0 1 1 0 28 14 14 0 1 1 0-28M18 9L9 18h6l-1 6 11-12h-7z'],
] as const

export function AccountMenu({ signOut, busy }: { signOut: () => void; busy: boolean }) {
  const { operations } = useDesk()
  const { value, retry: refreshName } = useData(operations.dispatcherName, false)
  const name = value || 'Dispatcher User'
  const [open, show] = useState<'apps' | 'account'>()
  const group = useRef<HTMLDivElement>(null)
  const account = useRef<HTMLButtonElement>(null)
  const grid = useRef<HTMLButtonElement>(null)
  const id = useId()

  useEffect(() => {
    if (!open) return
    function dismiss(event: Event) {
      if (!group.current?.contains(event.target as Node)) show(undefined)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        show(undefined)
        ;(open === 'apps' ? grid : account).current?.focus()
      }
    }
    document.addEventListener('keydown', escape)
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('keydown', escape)
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('focusin', dismiss)
    }
  }, [open])

  return (
    <div className="ow-account" ref={group}>
      <button
        className="ow-apps-button"
        ref={grid}
        type="button"
        aria-label="Apps"
        aria-expanded={open === 'apps'}
        aria-controls={id + '-apps'}
        onClick={() => show(open === 'apps' ? undefined : 'apps')}
      >
        <svg viewBox="0 0 18 18" width="18" height="18" fill="currentColor" aria-hidden="true">
          {Array.from({ length: 9 }, (_, n) => (
            <circle key={n} cx={2 + 7 * (n % 3)} cy={2 + 7 * Math.floor(n / 3)} r={2} />
          ))}
        </svg>
      </button>
      {open === 'apps' && (
        <div className="ow-apps-panel" role="group" aria-label="Apps" id={id + '-apps'}>
          {apps.map(([label, color, path]) => (
            <button key={label} type="button" disabled>
              <svg width={40} height={40} viewBox="0 0 40 40" aria-hidden="true">
                <rect width={40} height={40} rx={7} fill={color} />
                <path fill="white" fillRule="evenodd" d={path} transform="translate(3 4)" />
              </svg>
              {label}
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        className="ow-user-button"
        ref={account}
        aria-label={'Account menu for ' + name}
        aria-expanded={open === 'account'}
        aria-controls={id}
        onClick={() => {
          if (open !== 'account') refreshName()
          show(open === 'account' ? undefined : 'account')
        }}
      >
        <span>{name}</span>
        <Icon name="down" />
      </button>
      {open === 'account' && (
        <div className="ow-account-panel" id={id}>
          {['Profile', 'Subscription', 'Banking', 'Helpdesk'].map((label) => (
            <button type="button" disabled key={label}>
              {label}
              {(label === 'Subscription' || label === 'Helpdesk') && (
                <svg
                  aria-hidden="true"
                  width="13"
                  height="13"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                >
                  <path d="M13 9v5H2V3h5M7 9l7-7M9 2h5v5" />
                </svg>
              )}
            </button>
          ))}
          <button type="button" className="ow-logout" onClick={signOut} disabled={busy}>
            {busy ? 'Logging out…' : 'Log out'}
          </button>
        </div>
      )}
    </div>
  )
}
