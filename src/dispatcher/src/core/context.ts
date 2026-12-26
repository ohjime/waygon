import { createContext, useContext } from 'react'
import type { AuthRepository } from '@open-wagon/shared/core/repositories/auth'
import type { createExamplesRepository } from './repositories/examples.ts'

export type Repositories = {
  auth: AuthRepository
  examples: ReturnType<typeof createExamplesRepository>
}

export const RepositoryContext = createContext<Repositories | null>(null)

export function useRepositories() {
  const value = useContext(RepositoryContext)
  if (!value) throw new Error('Mount the repository provider in App first.')
  return value
}
