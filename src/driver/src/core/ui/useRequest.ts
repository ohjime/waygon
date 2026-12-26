import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { describe } from '../models/failure'
import { RideFailure } from '../models/rides'

// Cache data only for the same logical record. A request may change when a
// new message arrives without changing the thread or the current driver.
export function useRead<T>(
  load: () => Promise<T>,
  expire: () => void,
  active = true,
  scope: string | typeof load = load,
) {
  const [record, store] = useState<{ scope: typeof scope; value: T }>()
  const set = useCallback((value: T) => store({ scope, value }), [scope])
  const [issue, fail] = useState<{ scope: typeof scope; message: string }>()
  const [counter, increment] = useState(0)
  const request = useMemo(() => ({ load, active, scope, counter }), [load, active, scope, counter])
  const [finished, finish] = useState<typeof request>()
  const refresh = useCallback(() => increment((n) => n + 1), [])
  useEffect(() => {
    if (!active) return
    let current = true
    load()
      .then((v) => {
        if (current) {
          set(v)
          fail(undefined)
        }
      })
      .catch((error) => {
        if (!current) return
        if (error instanceof RideFailure && error.reason === 'expired') expire()
        else fail({ scope, message: describe(error) })
      })
      .finally(() => {
        if (current) finish(request)
      })
    return () => {
      current = false
    }
  }, [load, expire, active, counter, scope, set, request])
  return {
    value: record?.scope === scope ? record.value : undefined,
    error: issue?.scope === scope ? issue.message : '',
    busy: active && finished !== request,
    refresh,
    set,
  }
}

// Keep the key and immutable command in memory while trying to confirm an
// uncertain write. Do not persist messages, phone numbers or fare details.
export function useWrite<T>(key: () => string, expire: () => void) {
  type Task = { work: (requestId: string) => Promise<T>; done: (value: T) => void; id: string }
  const active = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const [retry, hold] = useState<Task>()
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  async function submit(task: Task) {
    if (active.current || !mounted.current) return
    active.current = true
    wait(true)
    fail('')
    try {
      const result = await task.work(task.id)
      if (!mounted.current) return
      hold(undefined)
      task.done(result)
    } catch (error) {
      if (!mounted.current) return
      if (error instanceof RideFailure && error.reason === 'expired') {
        expire()
        return
      }
      if (
        error instanceof RideFailure &&
        (['conflict', 'rejected'].includes(error.reason) ||
          (!retry && ['shift', 'forced', 'clock', 'busy', 'unsupported'].includes(error.reason)))
      ) {
        hold(undefined)
        fail(describe(error))
      } else {
        hold(task)
        fail('Update unconfirmed. Retry the same request here or check the latest record before trying again.')
      }
    } finally {
      active.current = false
      if (mounted.current) wait(false)
    }
  }
  return {
    busy,
    error,
    locked: busy || !!retry,
    retry: retry ? () => submit(retry) : undefined,
    save: (work: Task['work'], done: Task['done']) => {
      if (!retry) return submit({ work, done, id: key() })
    },
  }
}
