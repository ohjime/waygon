import { googleClient } from '../core/clients/google.ts'
import { createOperationsProvider } from '../core/providers/operations.ts'
import { createOperationsRepository } from '../core/repositories/operations.ts'
import { createRideClient } from '../core/clients/rides.ts'
import { createRideProvider } from '../core/providers/rides.ts'
import { createRideRepository } from '../core/repositories/rides.ts'
import { createExampleClient } from '../core/clients/examples.ts'
import { createAuthProvider } from '../core/providers/auth.ts'
import { createAuthRepository } from '../core/repositories/auth.ts'
import { browserClient } from '../core/clients/http.ts'
import { createExampleProvider } from '../core/providers/examples.ts'
import { createExamplesRepository } from '../core/repositories/examples.ts'
import type { Repositories } from '../core/context.ts'

export function createRepositories(): Repositories {
  const client = createRideClient()
  return {
    operations: createOperationsRepository(createOperationsProvider(client, googleClient)),
    rides: createRideRepository(createRideProvider(client)),
    auth: createAuthRepository(createAuthProvider(browserClient)),
    examples:
      import.meta.env.DEV || import.meta.env.VITE_EXAMPLES === 'true'
        ? createExamplesRepository(createExampleProvider(createExampleClient()))
        : null,
  }
}
