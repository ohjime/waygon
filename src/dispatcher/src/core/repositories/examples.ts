import type { GreetingRequest } from '../models/examples.ts'
import type { createExampleProvider } from '../providers/examples.ts'

// The HTTP metadata and actual JSON are part of the lesson.
export function createExamplesRepository(provider: ReturnType<typeof createExampleProvider>) {
  return {
    greetingPath: provider.greetingPath,
    socketPath: provider.socketPath,
    nearbyPath: provider.nearbyPath,
    claimPath: provider.claimPath,
    connect: provider.connect,
    async nearby() {
      const drivers = await provider.nearby()
      if (drivers.some(row => row.meters < 0 || row.meters > 5000)) {
        throw new Error('A result fell outside the search radius.')
      }
      return drivers.map(({ id, meters }) => ({ id, meters }))
    },
    async claim() {
      const { winner, attempts } = await provider.claim()
      const claimed = attempts.filter(row => row.claimed)
      if (attempts.length !== 2 || attempts[0].driver === attempts[1].driver ||
          claimed.length !== 1 || claimed[0].driver !== winner) {
        throw new Error('Expected two drivers and one confirmed winner.')
      }
      return { winner, attempts: attempts.map(({ driver, claimed }) => ({ driver, claimed })) }
    },
    async request(input: GreetingRequest) {
      const { data, status, allow, type } = await provider.request(input)
      return {
        status, type, allow,
        body: data === undefined ? 'No body' : JSON.stringify(data, null, 2),
      }
    },
  }
}
