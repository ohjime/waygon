import { createContext, useContext } from 'react'
import type { AuthRepository } from '@open-wagon/shared/core/repositories/auth'

export type Repositories = {
  auth: AuthRepository
}

export const RepositoryContext = createContext<Repositories | null>(null)

export function useRepositories(): Repositories {
  const value = useContext(RepositoryContext)
  if (!value) throw new Error('Mount the repository provider in App first.')
  return value
}
