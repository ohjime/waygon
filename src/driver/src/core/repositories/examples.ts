import type { ExamplesProvider } from '../providers/examples'

export function createExamplesRepository(provider: ExamplesProvider) {
  return {
    async nearby() {
      const drivers = await provider.nearby()
      if (drivers === 'expired') return drivers
      return drivers.map(({ id, meters }) => ({ driver: id, kilometers: meters / 1000 }))
    },
    async claim() {
      const result = await provider.claim()
      if (result === 'expired') return result
      const { winner, attempts } = result
      const won = attempts.find(a => a.claimed)
      const missed = attempts.find(a => !a.claimed)
      if (attempts.length !== 2 || won?.driver !== winner || !missed || missed.driver === winner) {
        throw new Error('Expected a single successful claim')
      }
      return { winner, other: missed.driver }
    },
  }
}

export type ExamplesRepository = ReturnType<typeof createExamplesRepository>
