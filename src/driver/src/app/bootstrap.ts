import { createAuthProvider, createAuthRepository } from '@open-wagon/shared/core/auth'
import type { HttpClient } from '@open-wagon/shared/core/clients/http'
import { nativeClient } from '../core/clients/http'
import { createExamplesProvider } from '../core/providers/examples'
import { createExamplesRepository } from '../core/repositories/examples'

export function createRepositories(client: HttpClient = nativeClient) {
  return {
    auth: createAuthRepository(createAuthProvider(client), 'Driver'),
    examples: createExamplesRepository(createExamplesProvider(client)),
  }
}
