import { useId,useEffect, useState } from 'react'
import type { Stop } from '../models/rides.ts'
import type { Place } from '../repositories/operations.ts'
import { useDesk } from './desk.tsx'

export function PlaceInput({
  label,
  stop,
  change,
  placeholder,
  required,
  compact = false,
}: {
  label: string
  stop: Stop
  change: (stop: Stop) => void
  placeholder?: string
  required?: boolean
  compact?: boolean
}) {
  const { operations, describe } = useDesk()
  const list=useId()
  const [active, activate] = useState(false)
  const [index, select] = useState(-1)
  const [places, set] = useState<Place[]>([])
  const [error, fail] = useState('')
  const [search, setSearch] = useState('')
  function clear() {
    activate(false)
    select(-1)
    set([])
    fail('')
  }
  useEffect(() => {
    if (!active || search.length < 3) return
    let valid = true
    const timer = setTimeout(() => {
      operations
        .places(search)
        .then((rows) => {
          if (valid) set(rows)
        })
        .catch((e) => {
          if (valid) fail(describe(e))
        })
    }, 220)
    return () => {
      valid = false
      clearTimeout(timer)
    }
  }, [active, search, operations, describe])
  useEffect(()=>{
   if(index>=0)document.getElementById(list+'-'+index)?.scrollIntoView({block:'nearest'})
  },[index,list])
  function choose(p: Place) {
    change(p)
    clear()
  }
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
          aria-expanded={active&&places.length>0}
          aria-controls={active&&places.length?list:undefined}
          aria-activedescendant={active&&places[index]?list+'-'+index:undefined}
          aria-autocomplete="list"
          placeholder={placeholder ?? 'Start typing a civic address'}
          onFocus={() => {
            if (!stop.point && !stop.placeId) {
              activate(true)
              setSearch(stop.address)
            }
          }}
          onKeyDown={(e) => {
            if (!places.length) return
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              select(
                e.key === 'ArrowDown'
                  ? (index + 1) % places.length
                  : index <= 0
                    ? places.length - 1
                    : index - 1,
              )
            } else if (e.key === 'Enter'&&index>=0) {
              e.preventDefault()
              if (index >= 0 && places[index]) choose(places[index])
            }
          }}
          onChange={(e) => {
            clear()
            activate(true)
            setSearch(e.target.value)
            change({ address: e.target.value })
          }}
        />
      </label>
      <span className="ow-reader" role="status">{active&&places.length>0?places.length+' addresses available. Use arrow keys to select.':''}</span>
      {active && (places.length > 0 || error) && (
        <div className="ow-matches" id={list} role="listbox" aria-label={label+' suggestions'}>
          {error && <p role="status">Address search unavailable. You can still enter an address.</p>}
          {places.map((p, i) => (
            <button
              key={p.address + i}
              type="button"
              id={list+'-'+i} role="option" aria-selected={i===index} tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(p)}
            >
              {p.address}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
