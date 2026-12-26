import { useEffect, useId, useState } from 'react'
import type { Stop } from '../models/rides.ts'
import type { Routing } from '../repositories/operations.ts'
import { useDesk } from './desk.tsx'

type Suggestion = { label: string; stop: Stop }

export function PlaceInput({
  label,
  stop,
  change,
  placeholder,
  required,
  compact = false,
  maps,
}: {
  label: string
  stop: Stop
  change: (stop: Stop) => void
  placeholder?: string
  required?: boolean
  compact?: boolean
  maps?: Routing
}) {
  const { operations } = useDesk()
  const list = useId()
  const [query, search] = useState('')
  const [index, select] = useState(-1)
  const [results, set] = useState<Suggestion[] | null>(null)
  const [failed, fail] = useState(false)
  const [linked, link] = useState<{ id: string; label: string }>()
  const [composing, compose] = useState(false)
  function clear() {
    search('')
    select(-1)
    set(null)
    fail(false)
  }
  // A reload, opening a reservation or merely focusing a saved address
  // must never send that address to the provider.
  const active = !composing && query.trim().length >= 3 && query === stop.address
  useEffect(() => {
    if (!active) return
    let valid = true
    const timer = setTimeout(
      async () => {
        try {
          const input = query.trim()
          const rows: Suggestion[] = maps
            ? (await maps.suggest(input)).map(({ placeId, label, address }) => ({
                label,
                stop: { address: address && address.length <= 300 ? address : input, placeId },
              }))
            : (await operations.places(input)).map((stop) => ({ label: stop.address, stop }))
          if (valid) set(rows)
        } catch {
          if (valid) fail(true)
        }
      },
      maps ? 350 : 220,
    )
    return () => {
      valid = false
      clearTimeout(timer)
    }
  }, [active, query, maps, operations])
  useEffect(() => {
    if (index >= 0) document.getElementById(list + '-' + index)?.scrollIntoView({ block: 'nearest' })
  }, [index, list])
  function choose(s: Suggestion) {
    const { placeId, address } = s.stop
    link(placeId && address !== s.label ? { id: placeId, label: s.label } : undefined)
    change(s.stop)
    clear()
  }
  const places = active && results ? results : []
  const open = places.length > 0
  const hint = maps && linked && linked.id === stop.placeId ? linked.label : ''
  return (
    <div
      className="ow-guest-search"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) clear()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && active) {
          e.preventDefault()
          e.stopPropagation()
          clear()
        }
      }}
    >
      <label className={compact ? 'ow-book-field' : 'desk-field'}>
        {label}
        {stop.placeId && <span className="ow-pinned">Linked</span>}
        {stop.point && (
          <span aria-hidden="true" className="ow-pinned" title="Pin selected">
            ●
          </span>
        )}
        <input
          type="text"
          maxLength={300}
          value={stop.address}
          required={required}
          aria-label={label}
          role="combobox"
          autoComplete="off"
          aria-expanded={open}
          aria-controls={open ? list : undefined}
          aria-activedescendant={places[index] ? list + '-' + index : undefined}
          aria-autocomplete="list"
          placeholder={placeholder ?? (maps ? 'Search Google Maps' : 'Start typing a civic address')}
          onCompositionStart={() => compose(true)}
          onCompositionEnd={() => compose(false)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter' && active) {
              e.preventDefault()
              if (places[index]) choose(places[index])
              else clear()
            } else if (open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              e.preventDefault()
              select(
                e.key === 'ArrowDown'
                  ? (index + 1) % places.length
                  : index <= 0
                    ? places.length - 1
                    : index - 1,
              )
            }
          }}
          onChange={(e) => {
            clear()
            link(undefined)
            search(e.target.value)
            change({ address: e.target.value })
          }}
        />
      </label>
      {hint && <div className="ow-place-label">Google Maps · {hint}</div>}
      <span className="ow-reader" role="status">
        {open ? places.length + ' addresses available. Use arrow keys to select.' : ''}
      </span>
      {active && (results || failed) && (
        <div className="ow-matches ow-place-results">
          {failed ? (
            <p role="status">
              {maps
                ? 'Google search unavailable. Use the local map or enter an address.'
                : 'Search unavailable. You can still enter an address.'}
            </p>
          ) : !open ? (
            <p role="status">No matches. You can still enter an address.</p>
          ) : (
            <div id={list} role="listbox" aria-label={label + ' suggestions'}>
              {places.map((p, i) => (
                <button
                  key={p.stop.placeId ?? p.label + i}
                  type="button"
                  id={list + '-' + i}
                  role="option"
                  aria-selected={i === index}
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(p)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          )}
          {maps && open && (
            <div translate="no" className="ow-place-source">
              Google Maps
            </div>
          )}
        </div>
      )}
    </div>
  )
}
