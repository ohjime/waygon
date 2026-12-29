import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { Board, Draft, Search } from '../models/rides.ts'
import { useDraftGuard } from './guard.ts'
import { unconfirmed, RideError } from '../models/rides.ts'
import type { Page } from '../models/navigation.ts'
import type { Operations, References, Routing } from '../repositories/operations.ts'
import { useLiveRead } from './useLiveRead.ts'

export type Desk = {
  page: Page
  detail?: string
  operations: Operations
  references: References | null
  routing: Routing | null
  localMaps: boolean
  retryMaps?: () => void
  board: Board | null
  revision: number
  refresh: () => void
  reload: () => void
  describe: (error: unknown) => string
  visitPage: (page: Page) => boolean
  showRides: (filters: Partial<Search>) => void
  book: (draft?: Draft) => void
  newBooking: () => Draft | undefined
  open: (id: string) => void
  notify: (message: string) => void
}

export const DeskContext = createContext<Desk | null>(null)
export function useDesk() {
  const value = useContext(DeskContext)
  if (!value) throw new Error('The Dispatch workspace is missing.')
  return value
}
export function useData<T>(load: () => Promise<T>, watch = true) {
  const { revision, describe } = useDesk()
  return useLiveRead(load, watch ? revision : 0, describe)
}

// Retain exactly the submitted closure and key if the connection was lost.
// A retry cannot accidentally submit the current, possibly edited form.
type Attempt = { execute: () => Promise<unknown>; success: (value: unknown) => void }
export function useCommand(describe: (e: unknown) => string, onConflict?: () => void) {
  const lock = useRef(false)
  const mounted = useRef(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState<Attempt | null>(null)
  useDraftGuard(false, busy, !!retry)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  async function run(attempt: Attempt) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    let result: unknown
    try {
      result = await attempt.execute()
    } catch (e) {
      if (mounted.current) {
        setRetry(unconfirmed(e) ? attempt : null)
        if (e instanceof RideError && e.status === 409) onConflict?.()
        setError(describe(e))
      }
      return
    } finally {
      lock.current = false
      if (mounted.current) setBusy(false)
    }
    if (mounted.current) {
      setRetry(null)
      attempt.success(result)
    }
  }
  function submit<T>(execute: (key: string) => Promise<T>, success: (value: T) => void) {
    // Only the dedicated retry control can replay an outstanding request.
    if (retry || lock.current) return Promise.resolve()
    const key = crypto.randomUUID()
    return run({ execute: () => execute(key), success: (value) => success(value as T) })
  }
  return {
    busy,
    error,
    submit,
    uncertain: !!retry,
    locked: busy || !!retry,
    clear: () => {
      if (!retry) setError('')
    },
    retry: retry ? () => void run(retry) : undefined,
    stopRetrying: () => {
      if (lock.current || !retry) return false
      setRetry(null)
      setError('')
      return true
    },
  }
}
export function useWrite() {
  const { describe, reload, notify } = useDesk()
  const command = useCommand(describe, reload)
  function save<T>(execute: (key: string) => Promise<T>, notice: string, done?: (value: T) => void) {
    return command.submit(execute, (value) => {
      reload()
      if (notice) notify(notice)
      done?.(value)
    })
  }
  return { ...command, save }
}
export type Task = ReturnType<typeof useCommand>
export function Problem({ task, review }: { task: Task; review?: () => void }) {
  if (!task.error) return null
  return (
    <div className="desk-problem" role="alert">
      {task.error}
      {task.retry && (
        <button type="button" disabled={task.busy} onClick={task.retry}>
          Retry same request
        </button>
      )}
      {task.retry && review && (
        <button
          type="button"
          disabled={task.busy}
          onClick={() => {
            if (
              window.confirm(
                'This request may already have succeeded. Stop retrying, discard this draft and check the latest saved records?',
              ) &&
              task.stopRetrying()
            )
              review()
          }}
        >
          Check saved records
        </button>
      )}
    </div>
  )
}
