import { useCallback, useEffect, useRef, useState } from 'react'

// Keep one active read and coalesce changes that arrived while it ran.
// A new filter, page range or reservation invalidates the previous reader.
export function useLiveRead<T>(read: () => Promise<T>, revision: number, describe: (error: unknown) => string) {
  const [value, setValue] = useState<T | null>(null)
  const [pending, setPending] = useState(true)
  const [error, setError] = useState('')
  const request = useRef<() => void>(() => {})

  useEffect(() => {
    let active = true
    let running = false
    let queued = false
    request.current = async () => {
      if (running) {
        queued = true
        return
      }
      running = true
      setPending(true)
      do {
        queued = false
        try {
          const response = await read()
          if (active) {
            setValue(response)
            setError('')
          }
        } catch (e) {
          if (active) setError(describe(e))
        }
      } while (active && queued)
      if (active) setPending(false)
      running = false
    }
    return () => {
      active = false
    }
  }, [read, describe])

  useEffect(() => {
    request.current()
  }, [read, revision, describe])
  const retry = useCallback(() => {
    setError('')
    request.current()
  }, [])
  return { value, pending, error, retry }
}
