// Bundle only Driver's non-native logic for the disposable Chrome check.
// Playwright supplies the phone cookie jar. No Expo runtime is imported.
import { randomUUID } from 'node:crypto'
import { createDriverProvider } from '../../src/driver/src/core/providers/driver.ts'
import { createDriverRepository } from '../../src/driver/src/core/repositories/driver.ts'
import { createRideProvider } from '../../src/driver/src/core/providers/rides.ts'
import { createRideRepository } from '../../src/driver/src/core/repositories/rides.ts'
import { createShift } from '../../src/driver/src/features/rides/shift.ts'

export function driverFlow(get, post, put) {
  const storage = new Map()
  let lose = false
  const send = async (path, options) => {
    const response = options.method === 'GET' ? await get(path) : await (options.method === 'PUT' ? put : post)(path, JSON.parse(options.body))
    if (lose && path.endsWith('/progress') && response.ok()) {
      lose = false
      throw new Error('Phone lost the response after the server committed')
    }
    return new Response(await response.body(), { status: response.status() })
  }
  const device = {
    requestId: randomUUID,
    read: async id => storage.get(id) ?? null,
    write: async (id, data) => storage.set(id, data),
    allowLocation: async () => false,
    watch: async () => { throw new Error('A desktop check cannot access device location') },
  }
  const provider = createRideProvider(send, device)
  const driver = createDriverRepository(createDriverProvider(send, randomUUID, {}))
  return { driver, shift: createShift(createRideRepository(provider)), dropNextReply() { lose = true } }
}
