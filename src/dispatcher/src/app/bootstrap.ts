import { createExampleClient } from '../core/clients/examples.ts'
import { createAuthProvider, createAuthRepository } from '@open-wagon/shared/core/auth'
import { browserClient } from '../core/clients/http.ts'
import { createExampleProvider } from '../core/providers/examples.ts'
import { createExamplesRepository } from '../core/repositories/examples.ts'
import type { Repositories } from '../core/context.ts'

export function createRepositories(): Repositories {
  return {
    auth: createAuthRepository(createAuthProvider(browserClient)),
    examples: createExamplesRepository(createExampleProvider(createExampleClient())),
  }
}
