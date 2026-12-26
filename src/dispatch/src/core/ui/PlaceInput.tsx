import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { Stop } from '../models/rides.ts'
import type { Routing } from '../repositories/operations.ts'
import { useDesk } from './desk.tsx'

type Suggestion = { label: string; stop: Stop }
type Lookup = { query: string; maps?: Routing; result: 'searching' | 'failed' | Suggestion[] }

// The drawer scrolls separately from its footer. A phone keyboard can also
// cover part of the drawer without changing the layout viewport.
function usePlaceMenu(compact: boolean, result?: Lookup['result']) {
  const menu = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const panel = menu.current
    const form = panel?.closest('form')
    if (!compact || !panel || !form) return
    const viewport = window.visualViewport
    const reveal = () => {
      const bounds = form.getBoundingClientRect()
      const top = Math.max(bounds.top, viewport?.offsetTop ?? 0)
      const bottom = Math.min(bounds.bottom, viewport ? viewport.offsetTop + viewport.height : innerHeight)
      // Leave room for the label and input above the scrollable choices.
      const limit = Math.max(80, Math.min(235, bottom - top - 64))
      panel.style.bottom = ''
      panel.style.maxHeight = limit + 'px'
      const overflow = panel.getBoundingClientRect().bottom + 6 - bottom
      if (overflow <= 0) return
      form.scrollTop += Math.ceil(overflow)
      // A wide form may have no more scroll range above a soft keyboard.
      const rect = panel.getBoundingClientRect()
      if (rect.bottom <= bottom) return
      const below = bottom - rect.top - 6
      const above = panel.parentElement!.getBoundingClientRect().top - top - 6
      if (above > below) panel.style.bottom = '100%'
      panel.style.maxHeight = Math.max(80, Math.min(limit, Math.max(above, below))) + 'px'
    }
    reveal()
    viewport?.addEventListener('resize', reveal)
    viewport?.addEventListener('scroll', reveal)
    return () => {
      viewport?.removeEventListener('resize', reveal)
      viewport?.removeEventListener('scroll', reveal)
    }
  }, [compact, result])
  return menu
}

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
  const inputRef = useRef<HTMLInputElement>(null)
  const [lookup, setLookup] = useState<Lookup>()
  const [attempt, retry] = useState(0)
  const [linked, link] = useState<{ id: string; label: string }>()
  const [composing, compose] = useState(false)
  function clear() {
    search('')
    select(-1)
    setLookup(undefined)
  }
  // A reload, opening a reservation or merely focusing a saved address
  // must never send that address to the provider.
  const active = !composing && query.trim().length >= 3 && query === stop.address
  useEffect(() => {
    if (!active) return
    let valid = true
    let deadline: ReturnType<typeof setTimeout>
    function finish(result: Suggestion[] | 'failed') {
      if (!valid) return
      valid = false
      clearTimeout(deadline)
      setLookup({ query, maps, result })
    }
    const timer = setTimeout(
      async () => {
        select(-1)
        setLookup({ query, maps, result: 'searching' })
        deadline = setTimeout(() => finish('failed'), 10_000)
        try {
          const input = query.trim()
          const rows: Suggestion[] = maps
            ? (await maps.suggest(input)).map(({ placeId, label, address }) => ({
                label,
                stop: { address: address && address.length <= 300 ? address : input, placeId },
              }))
            : (await operations.places(input)).map((stop) => ({ label: stop.address, stop }))
          finish(rows)
        } catch {
          finish('failed')
        }
      },
      maps ? 350 : 220,
    )
    return () => {
      valid = false
      clearTimeout(timer)
      clearTimeout(deadline)
    }
  }, [active, query, maps, operations, attempt])
  useEffect(() => {
    if (index >= 0) document.getElementById(list + '-' + index)?.scrollIntoView({ block: 'nearest' })
  }, [index, list])
  function choose(s: Suggestion) {
    const { placeId, address } = s.stop
    link(placeId && address !== s.label ? { id: placeId, label: s.label } : undefined)
    change(s.stop)
    clear()
  }
  // Maps configuration can arrive after the first local search.
  const result = active && lookup?.query === query && lookup.maps === maps ? lookup.result : undefined
  const menu = usePlaceMenu(compact, result)
  const places = Array.isArray(result) ? result : []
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
          ref={inputRef}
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
              else if (result && result !== 'searching') clear()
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
      {result && (
        <div ref={menu} className="ow-matches ow-place-results">
          {result === 'searching' ? (
            <p role="status">{maps ? 'Searching Google Maps…' : 'Searching local addresses…'}</p>
          ) : result === 'failed' ? (
            <>
              <p role="status">
                {maps
                  ? 'Google search unavailable. Use the local map or enter an address.'
                  : 'Search unavailable. You can still enter an address.'}
              </p>
              <button
                type="button"
                className="desk-link"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  inputRef.current?.focus({ preventScroll: true })
                  setLookup(undefined)
                  retry((n) => n + 1)
                }}
              >
                Retry search
              </button>
            </>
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
