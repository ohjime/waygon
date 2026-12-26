import createClient from 'openapi-fetch'
import type { paths } from '../generated/examples.d.ts'

export function createRideClient() {
  return {
    api: createClient<paths>({
      credentials: 'same-origin',
      cache: 'no-store',
      fetch: (request) => fetch(request, { signal: AbortSignal.timeout(10_000) }),
    }),
    watch(path: keyof paths, refresh: () => void, connected: (value: boolean) => void) {
      let events: EventSource
      let timer: ReturnType<typeof setTimeout> | undefined
      let delay = 1000
      let stopped = false
      function open() {
        if (stopped) return
        timer = undefined
        const stream = new EventSource(path)
        const active = () => !stopped && stream === events && !timer
        events = stream
        stream.onopen = () => {
          if (!active()) return
          connected(true)
          delay = 1000
          refresh()
        }
        stream.onmessage = () => {
          if (active()) refresh()
        }
        stream.onerror = () => {
          if (!active()) return
          connected(false)
          if (stream.readyState !== EventSource.CLOSED) return
          timer = setTimeout(open, delay)
          delay = Math.min(30_000, delay * 2)
        }
      }
      open()
      return () => {
        stopped = true
        clearTimeout(timer)
        events.close()
      }
    },
  }
}
