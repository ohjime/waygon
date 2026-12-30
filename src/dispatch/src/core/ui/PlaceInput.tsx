import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react'
import { matchedParts, partialPlace, placeFallback, type CityLookup, type PlaceText } from '../models/places.ts'
import logo from './google-maps.svg'
import type { Stop } from '../models/rides.ts'
import type { Routing } from '../repositories/operations.ts'
import { useDesk } from './desk.tsx'
import { useSuggestionMenu } from './useSuggestionMenu.ts'

type Suggestion = {
  label: string
  main: PlaceText
  secondary?: PlaceText
  stop: Stop
  landmark?: boolean
  choose?: (lookup: CityLookup) => void
}
type Search = ReturnType<Routing['autocomplete']>
function Highlight({ part, query }: { part: PlaceText; query: string }) {
  return matchedParts(part, query).map(({ text, bold }, i) => (bold ? <strong key={i}>{text}</strong> : text))
}

export function usePlaceLabel(maps: Routing | undefined, id?: string) {
  const [result, set] = useState<{ maps: Routing; id: string; label?: string }>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (!maps || !id) return
    let current = true
    void maps.landmark(id).then((label) => {
      if (current) set({ maps, id, label })
    })
    return () => {
      current = false
    }
  }, [maps, id, attempt])
  const data = result && result.maps === maps && result.id === id ? result : undefined
  const label = id && maps ? (maps.label(id) ?? data?.label) : undefined
  return {
    label,
    failed: !!data && !label,
    retry() {
      set(undefined)
      retry((n) => n + 1)
    },
  }
}
type Lookup = { query: string; maps?: Routing; result: 'searching' | 'failed' | Suggestion[] }

export function PlaceInput({
  label,
  stop,
  change,
  resolved,
  placeholder,
  required,
  compact = false,
  plain = false,
  landmarkIds,
  maps,
}: {
  label: string
  stop: Stop
  change: (stop: Stop, landmark?: string) => void
  resolved?: (id: string, address: string) => void
  placeholder?: string
  required?: boolean
  compact?: boolean
  plain?: boolean
  landmarkIds?: string[]
  maps?: Routing
}) {
  const { operations, localMaps } = useDesk()
  const list = useId()
  const [query, search] = useState('')
  const [index, select] = useState(-1)
  const inputRef = useRef<HTMLInputElement>(null)
  const [lookup, setLookup] = useState<Lookup>()
  const [attempt, retry] = useState(0)
  const session = useRef<{ maps: Routing; run: Search } | null>(null)
  const id = stop.placeId && landmarkIds?.includes(stop.placeId) ? stop.placeId : undefined
  const place = usePlaceLabel(maps, id)
  const display = place.label || (id ? placeFallback(stop.address) : stop.address)
  const pending = id ? maps?.driverAddress(id) : undefined
  const [unmatched, setUnmatched] = useState<typeof pending>()
  const checking = !!pending && pending !== unmatched && !stop.address
  const apply = useEffectEvent((key: string, address: string) => resolved?.(key, address))
  useEffect(() => {
    if (!id || !pending || !checking) return
    let active = true
    void pending.then(address => {
      if (!active) return
      if (address) apply(id, address)
      else setUnmatched(pending)
    })
    return () => { active = false }
  }, [id, pending, checking])
  useLayoutEffect(() => {
    const field = inputRef.current
    if (stop.placeId && field && field === document.activeElement) {
      field.setSelectionRange(field.value.length, field.value.length)
      field.scrollLeft = 0
    }
  }, [stop.placeId, display])
  const [composing, compose] = useState(false)
  function clear() {
    session.current = null
    search('')
    select(-1)
    setLookup(undefined)
  }
  // Only typing starts a search. Loading landmark details uses just the ID.
  const active = (!!maps || localMaps) && !composing && query.trim().length >= 3 && query === stop.address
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
          let rows: Suggestion[]
          if (maps) {
            if (session.current?.maps !== maps) session.current = { maps, run: maps.autocomplete() }
            rows = await session.current.run(input)
          } else {
            rows = (await operations.places(input)).map((stop) => ({
              label: stop.address,
              main: { text: stop.address },
              stop,
            }))
          }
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
    s.choose?.(operations.driverAddresses)
    change(s.stop, s.landmark ? s.stop.placeId : undefined)
    clear()
  }
  // Discard results from a previous provider or query.
  const result = active && lookup?.query === query && lookup.maps === maps ? lookup.result : undefined
  const menu = useSuggestionMenu(compact, result)
  const places = Array.isArray(result) ? result : []
  const open = places.length > 0
  return (
    <div
      className="ow-guest-search ow-place"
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
        {!plain && stop.placeId && <span className="ow-reader">Linked</span>}
        {!plain && stop.point && (
          <span aria-hidden="true" className="ow-pinned" title="Pin selected">
            ●
          </span>
        )}
        <input
          ref={inputRef}
          type="text"
          maxLength={300}
          value={display}
          title={stop.placeId ? display : undefined}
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
            select(-1)
            setLookup(undefined)
            if (!e.target.value) session.current = null
            search(e.target.value)
            change({ address: e.target.value })
          }}
        />
      </label>
      {place.failed && (
        <button className="desk-link" type="button" onClick={place.retry}>
          Couldn’t load the full address. Retry
        </button>
      )}
      {checking && <small role="status" className="ow-driver-address" data-address-pending>Checking the address for the driver…</small>}
      {id && !checking && (
        plain && !pending && partialPlace(stop.address) ? (
          <small className="ow-driver-address">Only part of the address was saved. Select the place again or type the full address.</small>
        ) : (!plain || pending || !stop.address) && (
          <label className="ow-book-field ow-driver-address">
            Address for the driver *
            <input
              required
              aria-label={label.replace(' *', '') + ' address for the driver'}
              maxLength={300}
              autoComplete="off"
              placeholder="Enter the full address"
              value={partialPlace(stop.address) ? '' : stop.address}
              onChange={e => change({ ...stop, address: e.target.value }, id)}
            />
            <small>The map pin stays linked. The driver will see this address.</small>
          </label>
        )
      )}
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
                {maps && !plain
                  ? 'Google search unavailable. Retry or enter an address.'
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
                  aria-label={p.label}
                  title={p.label}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(p)}
                >
                  <svg width="11" height="16" viewBox="0 0 12 18" aria-hidden="true" fill="currentColor">
                    <path
                      fillRule="evenodd"
                      d="M6 0a5.5 5.5 0 0 0-5.5 5.5C.5 9 5 12 5.5 17a.5.5 0 0 0 1 0c.5-5 5-8 5-11.5A5.5 5.5 0 0 0 6 0Zm0 3.8a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5Z"
                    />
                  </svg>
                  <span>
                    <Highlight part={p.main} query={query} />
                    {p.secondary?.text && (
                      <>
                        {' '}
                        <small>
                          <Highlight part={p.secondary} query={query} />
                        </small>
                      </>
                    )}
                  </span>
                </button>
              ))}
            </div>
          )}
          {maps && open && (
            <div translate="no" className="ow-place-source">
              powered by <img src={logo} alt="Google Maps" />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
