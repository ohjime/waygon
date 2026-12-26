import { createMockClient } from '../src/core/clients/mock'

export async function signedIn(driverId?: string) {
  const send = createMockClient(driverId)
  await send('/api/auth/device', { method: 'POST' })
  return send
}

export function signal() {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { release, promise }
}
