import type { Operations } from './repositories/operations.ts'
import type { RideRepository } from './repositories/rides.ts'
import { createContext, useContext } from 'react'
import type { createAuthRepository } from './repositories/auth.ts'
import type { createExamplesRepository } from './repositories/examples.ts'

export type Repositories = {
  rides: RideRepository
  operations: Operations
  auth: ReturnType<typeof createAuthRepository>
  examples: ReturnType<typeof createExamplesRepository> | null
}

export const RepositoryContext = createContext<Repositories | null>(null)

export function useRepositories() {
  const value = useContext(RepositoryContext)
  if (!value?.examples) throw new Error('Mount the repository provider in App first.')
  return { examples: value.examples }
}
