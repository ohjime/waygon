import { useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { Search } from '../../core/models/rides.ts'
import { filters, rideStatuses, selectedStatuses, statusSelection } from './format.ts'

type Status = Search['status']

export function StatusFilter({ value, change }: { value: Status; change: (status: Status) => void }) {
  const [open, setOpen] = useState(false)
  const host = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const list = useId()
  const selected = selectedStatuses(value)
  const special = value === 'pending' || value === 'deleted'
  const label = special ? filters[value] : selected.length === 1 ? filters[selected[0]] : 'Status'
  const description = special
    ? label
    : selected.map((key) => filters[key]).join(', ') || 'No statuses selected'

  useEffect(() => {
    if (!open) return
    function outside(e: Event) {
      if (!host.current?.contains(e.target as Node)) setOpen(false)
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false)
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  return (
    <div
      className="ow-status"
      ref={host}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
        e.preventDefault()
        if (!open) flushSync(() => setOpen(true))
        const options = Array.from(e.currentTarget.querySelectorAll('input'))
        const index = options.indexOf(e.target as HTMLInputElement)
        const next = e.key === 'ArrowDown' ? index + 1 : (index < 0 ? 0 : index) - 1
        options[(next + options.length) % options.length].focus()
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-label="Status"
        title={description}
        aria-description={description}
        aria-expanded={open}
        aria-controls={list}
        onClick={() => setOpen(!open)}
      >
        <span>{label}</span>
      </button>
      <button
        type="button"
        aria-label="Clear status selection"
        title="Clear status selection"
        onClick={() => {
          change([])
          setOpen(true)
        }}
      >
        <svg aria-hidden="true" viewBox="0 0 12 12" width="12" height="12">
          <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="3.2" />
        </svg>
      </button>
      <div id={list} className="ow-status-list" role="group" aria-label="Ride statuses" hidden={!open}>
        {rideStatuses.map((key) => (
          <label key={key} data-status={key}>
            <input
              type="checkbox"
              checked={selected.includes(key)}
              onChange={(e) =>
                change(
                  statusSelection(
                    e.target.checked ? [...selected, key] : selected.filter((item) => item !== key),
                  ),
                )
              }
            />
            {filters[key]}
          </label>
        ))}
      </div>
    </div>
  )
}
