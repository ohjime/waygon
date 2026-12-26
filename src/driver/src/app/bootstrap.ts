import { createNotifications } from '../core/clients/notifications'
import { createDriverProvider } from '../core/providers/driver'
import { createDriverRepository } from '../core/repositories/driver'
import { createDeviceClient } from '../core/clients/device'
import { createRideProvider } from '../core/providers/rides'
import { createRideRepository } from '../core/repositories/rides'
import { createNativeClient, type Send } from '../core/clients/http'

import type { Mode } from '../core/models/connection'
import { createAuthProvider } from '../core/providers/auth'
import { createAuthRepository } from '../core/repositories/auth'
// A static import would include the sample client and all example screens in the APK.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro erases this entire branch in release mode.
const dev = __DEV__ ? (require('./development') as typeof import('./development')) : null
export const Examples = dev?.Examples

export function initialMode(): Mode {
  if (!__DEV__) return 'production'
  const mode = process.env.EXPO_PUBLIC_WAYGON_MODE
  return mode === 'production' || mode === 'local' ? mode : 'mock'
}

export function createRepositories(mode: Mode, transport?: Send) {
  if (!__DEV__) mode = 'production'
  const send = transport ?? (mode === 'mock' ? dev!.createMockClient() : createNativeClient(mode))
  const device = createDeviceClient(mode)
  return {
    rides: createRideRepository(createRideProvider(send, device)),
    driver: createDriverRepository(createDriverProvider(send, device.requestId, createNotifications(mode))),
    auth: createAuthRepository(createAuthProvider(send, mode)),
    examples: mode === 'production' || !dev ? null : dev.examples(send),
  }
}
