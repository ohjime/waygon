import { useState, type ReactNode } from 'react'
import { csv } from '../models/csv.ts'

export function download(filename: string, rows: Parameters<typeof csv>[0]) {
  const url = URL.createObjectURL(new Blob(['\ufeff', csv(rows)], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.download = filename + '.csv'
  link.href = url
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

export type Column<T> = {
  label: string
  value: (row: T) => string | number | undefined
  sortValue?: (row: T) => string | number
  show?: (row: T) => ReactNode
  align?: 'right'
}
export function Export<T>({
  file,
  columns,
  rows,
  label = 'CSV',
}: {
  file: string
  columns: Column<T>[]
  rows: T[]
  label?: string
}) {
  return (
    <button
      className="desk-button"
      type="button"
      disabled={!rows.length}
      onClick={() =>
        download(file, [columns.map((c) => c.label), ...rows.map((r) => columns.map((c) => c.value(r)))])
      }
    >
      <svg
        aria-hidden="true"
        width="14"
        height="14"
        viewBox="0 0 18 18"
        stroke="currentColor"
        fill="none"
        strokeWidth="1.7"
      >
        <path d="M9 1v10M5 7l4 4 4-4M2 12v4h14v-4" />
      </svg>{' '}
      {label}
    </button>
  )
}

export function useTableOrder() {
  return useState({ name: '', reverse: false })
}

export function Table<T extends { id: string }>({
  label,
  rows,
  columns,
  onOpen,
  rowLabel,
  empty,
  selected,
  footer,
  orderState,
  sortColumns,
}: {
  label: string
  rows: T[]
  columns: Column<T>[]
  onOpen?: (row: T) => void
  rowLabel?: (row: T) => string
  empty?: ReactNode
  selected?: string
  footer?: ReactNode
  orderState?: ReturnType<typeof useTableOrder>
  sortColumns?: Column<T>[]
}) {
  const defaultOrder = useTableOrder()
  const [order, setOrder] = orderState ?? defaultOrder
  const sort = columns.find((c) => c.label === order.name) ?? sortColumns?.find((c) => c.label === order.name)
  const view = sort
    ? [...rows].sort((a, b) => {
        const x = (sort.sortValue ?? sort.value)(a) ?? '',
          y = (sort.sortValue ?? sort.value)(b) ?? ''
        return (
          (order.reverse ? -1 : 1) *
          (typeof x === 'number' && typeof y === 'number'
            ? x - y
            : String(x).localeCompare(String(y), undefined, { numeric: true }))
        )
      })
    : rows
  return (
    <div className="desk-table-scroll">
      <table className="desk-table" aria-label={label}>
        <thead>
          <tr>
            {columns.map((c) => (
              <th
                key={c.label}
                data-align={c.align}
                aria-sort={sort === c ? (order.reverse ? 'descending' : 'ascending') : undefined}
              >
                <button
                  type="button"
                  onClick={() => setOrder({ name: c.label, reverse: sort === c && !order.reverse })}
                >
                  {c.label}
                  {sort === c && <span aria-hidden="true">{order.reverse ? '↓' : '↑'}</span>}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {view.map((row) => (
            <tr
              key={row.id}
              data-selected={row.id === selected}
              data-open={!!onOpen}
              onClick={(e) => {
                if (!(e.target as Element).closest('button,input,a,select,label')) onOpen?.(row)
              }}
            >
              {columns.map((c, i) => {
                const v = c.value(row)
                const content = c.show ? c.show(row) : v === undefined || v === '' ? '—' : v
                return (
                  <td key={c.label} data-align={c.align} title={String(v ?? '')}>
                    {i === 0 && onOpen ? (
                      <button
                        type="button"
                        className="desk-link"
                        aria-label={rowLabel?.(row)}
                        onClick={() => onOpen(row)}
                      >
                        {content}
                      </button>
                    ) : (
                      content
                    )}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <div className="desk-empty">{empty ?? 'No matching records.'}</div>}
      {footer}
    </div>
  )
}

export function SearchBox({
  label,
  value,
  change,
}: {
  label: string
  value: string
  change: (q: string) => void
}) {
  return (
    <label className="desk-search">
      <svg
        width="14"
        height="14"
        viewBox="0 0 16 16"
        stroke="currentColor"
        fill="none"
        strokeWidth="1.6"
        aria-hidden="true"
      >
        <circle cx="6.5" cy="6.5" r="5" />
        <path d="M10 10l5 5" />
      </svg>
      <input
        type="search"
        value={value}
        aria-label={label}
        placeholder={label}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  )
}
