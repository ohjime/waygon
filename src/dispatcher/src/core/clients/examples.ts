import createClient from 'openapi-fetch'
import type { paths } from '../generated/examples.d.ts'
import type { SocketEvents } from '../models/examples.ts'

export function createExampleClient() {
  const api = createClient<paths>({
    credentials: 'same-origin',
    cache: 'no-store',
    fetch: request => fetch(request, { signal: AbortSignal.timeout(10_000) }),
  })
  return {
    api,
    connect(path: string, events: SocketEvents) {
      const url = new URL(path, window.location.origin)
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
      const ws = new WebSocket(url)
      ws.onopen = () => events.opened()
      ws.onmessage = event => events.received(event.data)
      ws.onclose = event => events.closed(event.code)
      return {
        send(text: string) {
          if (ws.readyState !== WebSocket.OPEN) return false
          ws.send(text)
          return true
        },
        close: () => ws.close(1000),
      }
    },
  }
}
