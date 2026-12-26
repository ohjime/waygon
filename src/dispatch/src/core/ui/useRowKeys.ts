import { useState } from 'react'

// Form rows have no database IDs. Immutable edits replace one object,
// while moves and removals keep the objects of the other rows intact.
// Never include these component keys in the booking or pricing payload.
export function useRowKeys<T extends object>(rows: readonly T[]) {
  const [previous, remember] = useState(() => ({
    rows,
    keys: rows.map((_, index) => index),
    next: rows.length,
  }))
  if (rows.length === previous.rows.length && rows.every((row, i) => row === previous.rows[i]))
    return previous.keys

  const existing = new Map(previous.rows.map((row, i) => [row, previous.keys[i]]))
  let next = previous.next
  const keys = rows.map((row, i) => {
    const current = existing.get(row)
    if (current !== undefined) return current
    if (rows.length === previous.rows.length && !rows.includes(previous.rows[i])) return previous.keys[i]
    return next++
  })
  remember({ rows, keys, next })
  return keys
}
