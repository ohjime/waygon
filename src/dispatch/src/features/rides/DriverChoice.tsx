import { useId, useRef, useState } from 'react'
import { match } from '../../core/models/display.ts'
import type { Driver } from '../../core/models/rides.ts'
import { useDesk } from '../../core/ui/desk.tsx'
import { State } from '../../core/ui/Status.tsx'
import { useSuggestionMenu } from '../../core/ui/useSuggestionMenu.ts'
import { Icon } from './Icons.tsx'

type Props = { allowUnassigned: boolean; drivers: Driver[]; driverId: string; assign: (id: string) => void }

export function DriverChoice({ allowUnassigned, drivers, driverId, assign }: Props) {
  const list = useId()
  const input = useRef<HTMLInputElement>(null)
  const [query, search] = useState<string | null>(null)
  const [index, highlight] = useState(-1)
  const permissions = useDesk().references?.settings.permissions
  const available = permissions?.viewJobs
    ? permissions.acceptJobs
      ? 'Eligible drivers can claim'
      : 'Drivers can view only'
    : 'Dispatch only'
  const selected = drivers.find((d) => d.id === driverId)
  const open = query !== null
  const options = drivers
    .filter((d) => match(query ?? '', d.name, d.vehicle))
    .map((d) => ({
      id: d.id,
      text: [d.name, d.vehicle].filter(Boolean).join(' · '),
      status: !d.online ? 'offline' : d.busy ? 'busy' : 'online',
    }))
  if (!query && allowUnassigned) options.unshift({ id: '', text: 'No driver assigned · ' + available, status: '' })
  const menu = useSuggestionMenu(open, options.length)
  function close() {
    search(null)
    highlight(-1)
  }
  function choose(id: string) {
    if (id !== driverId) assign(id)
    close()
    input.current?.blur()
  }
  return (
    <div className="ow-driver-choice">
      <label className="ow-book-field">
        Pick A Driver
        <span>
          <Icon name="search" size={15} />
          <input
            role="combobox"
            aria-label="Driver"
            ref={input}
            autoComplete="off"
            placeholder={open ? 'Search drivers or vehicles' : 'No driver assigned. Search drivers or vehicles'}
            value={query ?? (selected?.name || (driverId ? 'Assigned driver' : ''))}
            aria-controls={open ? list : undefined}
            aria-expanded={open}
            aria-autocomplete="list"
            aria-activedescendant={open && options[index] ? list + '-' + index : undefined}
            onFocus={() => search('')}
            onClick={() => {
              if (!open) search('')
            }}
            onBlur={close}
            onChange={(e) => {
              search(e.target.value)
              highlight(-1)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Escape' && open) {
                e.preventDefault()
                e.stopPropagation()
                close()
              } else if (e.key === 'Enter') {
                e.preventDefault()
                if (open && options[index]) choose(options[index].id)
                else if (!open) search('')
                else if (query && options.length === 1) choose(options[0].id)
              } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                if (!open) search('')
                if (!options.length) return
                const next =
                  e.key === 'ArrowDown'
                    ? (index + 1) % options.length
                    : index <= 0
                      ? options.length - 1
                      : index - 1
                highlight(next)
                requestAnimationFrame(() =>
                  document.getElementById(list + '-' + next)?.scrollIntoView({ block: 'nearest' }),
                )
              }
            }}
          />
        </span>
      </label>
      {open && (
        <div ref={menu} className="ow-matches" role="listbox" id={list} aria-label="Choose a driver">
          {!options.length && <p role="status">No matching drivers.</p>}
          {options.map((d, i) => (
            <button
              key={d.id}
              type="button"
              id={list + '-' + i}
              role="option"
              tabIndex={-1}
              aria-selected={index < 0 ? driverId === d.id : i === index}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(d.id)}
            >
              <span>{d.text}</span>
              {d.status && <State value={d.status} />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
