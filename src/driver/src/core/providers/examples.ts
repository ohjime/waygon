import type { HttpClient } from '@open-wagon/shared/core/clients/http'

type NearbyDriver = { id: string; meters: number }
type Attempt = { driver: string; claimed: boolean }

export function createExamplesProvider(send: HttpClient) {
  return {
    async nearby(): Promise<NearbyDriver[] | 'expired'> {
      const response = await send('/api/examples/nearby', { method: 'GET' })
      if (response.status === 401) return 'expired'
      if (!response.ok) throw new Error('Nearby request failed')
      const { drivers } = await response.json()
      if (!Array.isArray(drivers) || !drivers.every(d =>
        typeof d?.id === 'string' && Number.isFinite(d.meters) && d.meters >= 0
      )) throw new Error('Invalid nearby drivers')
      return drivers
    },
    async claim(): Promise<{ winner: string; attempts: Attempt[] } | 'expired'> {
      const response = await send('/api/examples/claim', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
      })
      if (response.status === 401) return 'expired'
      if (!response.ok) throw new Error('Claim request failed')
      const { winner, attempts } = await response.json()
      if (typeof winner !== 'string' || !Array.isArray(attempts) || !attempts.every(a =>
        typeof a?.driver === 'string' && typeof a.claimed === 'boolean'
      )) throw new Error('Invalid claim result')
      return { winner, attempts }
    },
  }
}

export type ExamplesProvider = ReturnType<typeof createExamplesProvider>
