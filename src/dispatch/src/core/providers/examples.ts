import type { createExampleClient } from '../clients/examples.ts'
import type { GreetingRequest, SocketEvents } from '../models/examples.ts'

const greetingPath = '/api/examples/greeting'
const socketPath = '/api/examples/socket'
const nearbyPath = '/api/examples/nearby'
const claimPath = '/api/examples/claim'

export function createExampleProvider(client: ReturnType<typeof createExampleClient>) {
  function send(request: GreetingRequest) {
    const { api } = client
    switch (request.method) {
      case 'GET': return api.GET(greetingPath)
      case 'HEAD': return api.HEAD(greetingPath)
      case 'POST': return api.POST(greetingPath, { body: request.body })
      case 'PUT': return api.PUT(greetingPath, { body: request.body })
      case 'PATCH': return api.PATCH(greetingPath, { body: request.body })
      case 'DELETE': return api.DELETE(greetingPath)
      case 'OPTIONS': return api.OPTIONS(greetingPath)
    }
  }
  return {
    greetingPath,
    socketPath,
    nearbyPath,
    claimPath,
    connect: (events: SocketEvents) => client.connect(socketPath, events),
    async nearby() {
      const { response, data } = await client.api.GET(nearbyPath)
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      if (!Array.isArray(data?.drivers) ||
          !data.drivers.every(row => typeof row?.id === 'string' && Number.isFinite(row.meters))) {
        throw new Error('Unexpected nearby driver response')
      }
      return data.drivers
    },
    async claim() {
      const { response, data } = await client.api.POST(claimPath, { body: {} })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      if (typeof data?.winner !== 'string' || !Array.isArray(data.attempts) ||
          !data.attempts.every(row => typeof row?.driver === 'string' && typeof row.claimed === 'boolean')) {
        throw new Error('Unexpected claim response')
      }
      return { winner: data.winner, attempts: data.attempts }
    },
    async request(input: GreetingRequest) {
      const { response, data } = await send(input)
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      if (data !== undefined && typeof data?.message !== 'string') {
        throw new Error('Unexpected greeting response')
      }
      return {
        status: response.status,
        type: response.headers.get('Content-Type'),
        allow: response.headers.get('Allow'),
        data,
      }
    },
  }
}
