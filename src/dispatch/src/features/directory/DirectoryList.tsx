import { useState, type ReactNode } from 'react'
import { Export, Table, useTableOrder, type Column } from '../../core/ui/Table.tsx'
import './list.css'

type Kind = 'Customer' | 'Account' | 'Vehicle' | 'Driver'
type Status = 'active' | 'pending' | 'suspended'
export type ListFilter = 'all' | Status | 'archived'

function statusName(kind: Kind, status: string) {
  if (status === 'archived') return 'Deleted'
  if (status === 'suspended') return 'Suspended'
  if (status === 'pending') return 'Pending'
  if (status !== 'active') return status
  return kind === 'Driver' ? 'Activated' : kind === 'Vehicle' ? 'Approved' : 'Active'
}

export function ListStatus({ kind, value }: { kind: Kind; value: string }) {
  return (
    <span className="directory-status" data-status={value}>
      {statusName(kind, value)}
    </span>
  )
}

const colors = ['#096ba4', '#8b2794', '#b62766', '#377b32', '#247b83', '#623a9a', '#be5b23']
export function Initial({ name }: { name: string }) {
  const letter = Array.from(name.trim())[0]?.toUpperCase() || '–'
  const color = colors[letter.charCodeAt(0) % colors.length]
  return (
    <span className="directory-initial" aria-hidden="true" style={{ backgroundColor: color }}>
      {letter}
    </span>
  )
}

// Keep the silhouette visible until a driver image is available.
export function Photo({ vehicle = false, src }: { vehicle?: boolean; src?: string }) {
  const [loaded, ready] = useState('')
  return (
    <span className="directory-photo" aria-hidden="true">
      {src && (
        <img
          key={src}
          src={src}
          loading="lazy"
          alt=""
          className={loaded === src ? 'loaded' : ''}
          onLoad={() => ready(src)}
        />
      )}
      <svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor">
        {vehicle ? (
          <path
            fillRule="evenodd"
            d="M5 5q.3-1 1.5-1h11Q18.7 4 19 5l2 6v8a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1v-1H6v1a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-8zm1.5 1L5 10h14l-1.5-4zm0 6.5a1.5 1.5 0 1 0 .01 3 1.5 1.5 0 0 0-.01-3zm11 0a1.5 1.5 0 1 0 .01 3 1.5 1.5 0 0 0-.01-3z"
          />
        ) : (
          <path d="M12 2a5 5 0 1 0 0 10 5 5 0 1 0 0-10M2 22v-2c0-4 5-6.5 10-6.5S22 16 22 20v2Z" />
        )}
      </svg>
    </span>
  )
}

type Props<T> = {
  kind: Kind
  count: number
  query: string
  search: (query: string) => void
  filter: ListFilter
  change: (filter: ListFilter) => void
  file: string
  rows: T[]
  columns: Column<T>[]
  exportColumns: Column<T>[]
  selected?: string
  name: (row: T) => string
  open: (row: T) => void
  create?: () => void
  empty?: ReactNode
}
export function DirectoryList<T extends { id: string }>({
  kind,
  count,
  query,
  search,
  filter,
  change,
  file,
  rows,
  columns,
  exportColumns,
  selected,
  name,
  open,
  create,
  empty,
}: Props<T>) {
  const title = kind + 's'
  const contacts = kind === 'Customer' || kind === 'Account'
  const deleted = filter === 'archived'
  const orderState = useTableOrder()
  const [order, setOrder] = orderState
  const sortable = [...new Set([...columns, ...exportColumns].map((c) => c.label))].filter(
    (label) => !['Initial', 'Photo', 'Rides'].includes(label),
  )
  return (
    <div
      className={contacts ? 'directory-list directory-contacts' : 'directory-list directory-fleet'}
      data-kind={kind}
    >
      <div className="desk-heading directory-bar">
        <h2 className="ow-reader">{title}</h2>
        <div className="directory-search">
          <label>
            <input
              type="search"
              value={query}
              aria-label={'Search ' + title.toLowerCase()}
              placeholder={'Search ' + (contacts ? '' : count + ' ') + title.toLowerCase() + '...'}
              onChange={(e) => search(e.target.value)}
            />
            <span aria-hidden="true">
              <svg
                width="15"
                height="15"
                viewBox="0 0 16 16"
                stroke="currentColor"
                fill="none"
                strokeWidth="2.3"
              >
                <circle cx="6.5" cy="6.5" r="4.8" />
                <path d="M10 10l4.5 4.5" />
              </svg>
            </span>
          </label>
          <label className="directory-sort" data-sorted={!!order.name} title={order.name || 'Sort by'}>
            <svg
              width="18"
              height="18"
              viewBox="0 0 18 18"
              stroke="currentColor"
              fill="none"
              strokeWidth="1.6"
              aria-hidden="true"
            >
              <path d="M1 4h10M1 8h7M1 12h4M14 2v13m-3-3 3 3 3-3" />
            </svg>
            <select
              aria-label={'Sort ' + title.toLowerCase()}
              value={(order.reverse ? '-' : '') + order.name}
              onChange={(e) =>
                setOrder({ name: e.target.value.replace(/^-/, ''), reverse: e.target.value.startsWith('-') })
              }
            >
              <option value="">Default order</option>
              {sortable.map((label) => (
                <optgroup key={label} label={label}>
                  <option value={label}>{label} ↑</option>
                  <option value={'-' + label}>{label} ↓</option>
                </optgroup>
              ))}
            </select>
          </label>
        </div>
        <div className="directory-filters">
          {!deleted && (
            <select
              aria-label={kind + ' status filter'}
              value={filter}
              onChange={(e) => change(e.target.value as ListFilter)}
            >
              <option value="all">All</option>
              {['active', 'pending', 'suspended'].map((value) => (
                <option key={value} value={value}>
                  {statusName(kind, value)}
                </option>
              ))}
            </select>
          )}
          {kind !== 'Driver' && (
            <div className="directory-list-tabs" role="group" aria-label={title}>
              <button type="button" aria-pressed={!deleted} onClick={() => change('all')}>
                Active
              </button>
              <button type="button" aria-pressed={deleted} onClick={() => change('archived')}>
                Deleted
              </button>
            </div>
          )}
        </div>
        <div className="directory-tools">
          <Export label="Download CSV" file={file} columns={exportColumns} rows={rows} />
          {create && (
            <button className="desk-primary" type="button" onClick={create}>
              <b>+</b> {kind === 'Account' ? 'New' : 'Add'} {kind}
            </button>
          )}
        </div>
      </div>
      <Table
        label={title}
        rows={rows}
        columns={columns}
        orderState={orderState}
        sortColumns={exportColumns}
        onOpen={open}
        rowLabel={name}
        selected={selected}
        empty={empty}
      />
    </div>
  )
}
