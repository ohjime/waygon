import { createMockRides } from './mockRides'
import type { Send } from './http'

// Each environment switch gets a new in-memory account. No fetch or device cookies.
export function createMockClient(driverId?: string): Send {
  const rides = createMockRides(driverId)
  let signedIn = false
  let round = 0
  const json = (value: object) => new Response(JSON.stringify(value), { status: 200 })
  const identity = { user: { username: 'sample', role: 'Driver' } }
  return async (path, options) => {
    const action = options.method + ' ' + path
    if (action === 'POST /api/auth/device') {
      signedIn = true
      return json(identity)
    }
    if (!signedIn) return new Response(null, { status: 401 })
    if (path.startsWith('/api/driver/')) return rides(path, options)
    switch (action) {
      case 'GET /api/auth/session': return json(identity)
      case 'POST /api/auth/logout':
        signedIn = false
        return new Response(null, { status: 204 })
      case 'GET /api/examples/nearby':
        return json({ drivers: [{ id: 'D1', meters: 1113 }, { id: 'D2', meters: 3340 }] })
      case 'POST /api/examples/claim': {
        const winner = round++ % 2 ? 'D2' : 'D1'
        return json({ winner, attempts: ['D1', 'D2'].map(driver => ({ driver, claimed: winner === driver })) })
      }
      default: return new Response(null, { status: 404 })
    }
  }
}
