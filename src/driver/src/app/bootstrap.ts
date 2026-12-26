import { createNativeClient, type Send } from '../core/clients/http'
import { createMockClient } from '../core/clients/mock'
import type { Mode } from '../core/models/connection'
import { createAuthProvider } from '../core/providers/auth'
import { createAuthRepository } from '../core/repositories/auth'
import { createExamplesProvider } from '../core/providers/examples'
import { createExamplesRepository } from '../core/repositories/examples'

export function initialMode(): Mode {
  if (!__DEV__) return 'production'
  const mode = process.env.EXPO_PUBLIC_WAYGON_MODE
  return mode === 'production' || mode === 'local' ? mode : 'mock'
}

export function createRepositories(mode: Mode, transport?: Send) {
  const send = transport ?? (mode === 'mock' ? createMockClient() : createNativeClient(mode))
  return {
    auth: createAuthRepository(createAuthProvider(send, mode)),
    examples: mode === 'production' ? null : createExamplesRepository(createExamplesProvider(send)),
  }
}
