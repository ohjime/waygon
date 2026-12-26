import { useEffect, useId, useRef, useState } from 'react'
import { useData, useDesk } from '../../core/ui/desk.tsx'
import { Icon } from './Icons.tsx'
import logo from './royal-wagon.png'

export function AccountMenu({ signOut, busy }: { signOut: () => void; busy: boolean }) {
  const { operations } = useDesk()
  const { value, retry: refreshName } = useData(operations.dispatcherName, false)
  const name = value || 'Dispatcher'
  const [open, setOpen] = useState(false)
  const account = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()

  useEffect(() => {
    if (!open) return
    function dismiss(event: Event) {
      if (!account.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
    }
  }, [open])

  return (
    <div
      className="ow-account"
      ref={account}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          setOpen(false)
          trigger.current?.focus()
        }
      }}
    >
      <button
        type="button"
        ref={trigger}
        aria-label={'Account menu for ' + name}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          if (!open) refreshName()
          setOpen(!open)
        }}
      >
        <span>{name}</span>
        <Icon name="down" />
      </button>
      <div className="ow-account-panel" id={id} hidden={!open}>
        <div>
          <img src={logo} alt="Royal Wagon" />
          <div>
            {value && <strong>{value}</strong>}
            <span>Dispatcher Admin</span>
          </div>
        </div>
        <button type="button" onClick={signOut} disabled={busy}>
          <svg
            width="16"
            height="16"
            viewBox="0 0 20 20"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
          >
            <path d="M8 3H3v14h5M7 10h11m-4-4 4 4-4 4" />
          </svg>
          {busy ? 'Logging out…' : 'Log out'}
        </button>
      </div>
    </div>
  )
}
