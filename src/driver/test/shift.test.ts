import AsyncStorage from '@react-native-async-storage/async-storage'
import { createDeviceClient } from '../src/core/clients/device'
import type { Send } from '../src/core/clients/http'
import { createRideProvider } from '../src/core/providers/rides'
import { createRideRepository } from '../src/core/repositories/rides'
import { createShift } from '../src/features/rides/shift'
import { signal, signedIn } from './rideFixtures'

const queueKey = 'waygon.local.progress.v1.mock-driver'

function connect(send: Send) {
  return createShift(createRideRepository(createRideProvider(send, createDeviceClient('local'))))
}

afterEach(async () => {
  await AsyncStorage.clear()
  jest.restoreAllMocks()
  jest.clearAllMocks()
})

test('a dropped connection queues the four ordered steps across restarts, without rider or location data', async () => {
  const server = await signedIn()
  let online = true
  const sent: object[] = []
  const send: Send = async (path, options) => {
    if (!online) throw new Error('Signal lost')
    if (path.endsWith('/progress')) sent.push(JSON.parse(String(options.body)))
    return server(path, options)
  }
  const first = connect(send)
  await first.start()
  online = false
  await first.refresh()
  expect(first.snapshot()).toMatchObject({ connected: false, active: true })
  for (let i = 0; i < 4; i++) await first.advance(first.snapshot().mine[0])
  expect(first.snapshot().mine[0].progress).toBe('completed')
  expect(sent).toHaveLength(0)
  const queue = JSON.parse((await AsyncStorage.getItem(queueKey))!)
  expect(queue).toHaveLength(4)
  expect(queue.map((item: { version: number }) => item.version)).toEqual([1, 2, 3, 4])
  for (const item of queue) {
    expect(Object.keys(item).sort()).toEqual(['id', 'occurredAt', 'progress', 'requestId', 'version'])
  }
  await first.close(first.snapshot().mine[0])
  await first.claim(first.snapshot().available[0])
  expect(first.snapshot().error).toMatch(/No connection/)
  first.reset()
  online = true
  const next = connect(send)
  await next.start()
  expect(sent).toEqual(
    queue.map(({ id: _id, ...body }: { id: string }) => ({ ...body, expectedDriverId: 'mock-driver' })),
  )
  expect(next.snapshot().mine[0]).toMatchObject({ version: 5, progress: 'completed' })
  expect(next.snapshot().queue).toEqual([])
  expect(await AsyncStorage.getItem(queueKey)).toBeNull()
  await next.close(next.snapshot().mine[0])
  expect(next.snapshot().mine).toEqual([])
  await next.stop()
})

test('a lost response replays the original command, and a double tap cannot advance twice', async () => {
  const server = await signedIn()
  const commands: string[] = []
  const shift = connect(async (path, options) => {
    const response = await server(path, options)
    if (path.endsWith('/progress')) {
      commands.push(String(options.body))
      if (commands.length === 1) throw new Error('Response lost after commit')
    }
    return response
  })
  await shift.start()
  const ride = shift.snapshot().mine[0]
  await Promise.all([shift.advance(ride), shift.advance(ride)])
  expect(shift.snapshot().queue).toHaveLength(1)
  await shift.refresh()
  await shift.advance(ride)
  expect(commands).toHaveLength(2)
  expect(commands[1]).toBe(commands[0])
  expect(shift.snapshot().mine[0]).toMatchObject({ progress: 'en_route', version: 2 })
  expect(shift.snapshot().queue).toHaveLength(0)
})

test.each([
  [409, 'conflict'],
  [422, 'clock'],
])('a %i blocks just that ride until explicitly discarded', async (status, reason) => {
  const server = await signedIn()
  const shift = connect((path, options) =>
    path.endsWith('/RES-OW1001/progress')
      ? Promise.resolve(new Response(null, { status: Number(status) }))
      : server(path, options),
  )
  await shift.start()
  await shift.claim(shift.snapshot().available[0])
  await shift.advance(shift.snapshot().mine[0])
  expect(shift.snapshot().blocked).toEqual([{ id: 'RES-OW1001', reason }])
  await shift.advance(shift.snapshot().mine[0])
  await shift.advance(shift.snapshot().mine[1])
  expect(shift.snapshot().mine[1].progress).toBe('en_route')
  expect(shift.snapshot().queue).toHaveLength(1)
  await shift.discard('RES-OW1002')
  expect(shift.snapshot().queue).toHaveLength(1)
  await shift.discard('RES-OW1001')
  expect(shift.snapshot().queue).toEqual([])
  expect(await AsyncStorage.getItem(queueKey)).toBeNull()
})

test('production and a second driver on the same phone cannot replay another local queue', async () => {
  const server = await signedIn()
  const first = connect(async (path, options) => {
    if (path.endsWith('/progress')) return new Response(null, { status: 401 })
    return server(path, options)
  })
  await first.start()
  await first.advance(first.snapshot().mine[0])
  expect(first.snapshot()).toMatchObject({ expired: true, active: false, mine: [], notices: [] })
  const saved = await AsyncStorage.getItem(queueKey)
  expect(saved).not.toBeNull()
  expect(await createDeviceClient('production').read('mock-driver')).toBeNull()

  const other = await signedIn('second')
  const otherKey = 'waygon.local.progress.v1.second'
  let attempts = 0
  const second = connect(async (path, options) => {
    if (path.endsWith('/progress')) {
      attempts++
      throw new Error('Lost signal on second account')
    }
    return other(path, options)
  })
  await second.start()
  expect(second.snapshot().connected).toBe(true)
  expect(attempts).toBe(0)
  await second.advance(second.snapshot().mine[0])
  expect(attempts).toBe(1)
  const secondSaved = await AsyncStorage.getItem(otherKey)
  expect(secondSaved).not.toBeNull()
  expect(secondSaved).not.toBe(saved)
  expect(await AsyncStorage.getItem(queueKey)).toBe(saved)
  await second.stop()

  const restored = connect(server)
  await restored.start()
  expect(restored.snapshot().mine[0].progress).toBe('en_route')
  expect(await AsyncStorage.getItem(queueKey)).toBeNull()
  expect(await AsyncStorage.getItem(otherKey)).toBe(secondSaved)
  await restored.stop()

  const otherRestored = connect(other)
  await otherRestored.start()
  expect(otherRestored.snapshot().mine[0].progress).toBe('en_route')
  expect(await AsyncStorage.getItem(otherKey)).toBeNull()
})

test('a corrupt queue is preserved, not sent or silently overwritten', async () => {
  const saved = '[{"id":"RES-OW1001","requestId":"bad"}]'
  await AsyncStorage.setItem(queueKey, saved)
  const server = await signedIn()
  const shift = connect(server)
  await shift.start()
  const work = await (await server('/api/driver/work', { method: 'GET' })).json()
  expect(work.online).toBe(false)
  expect(shift.snapshot().error).toMatch(/storage/)
  expect(shift.snapshot().active).toBe(false)
  expect(await AsyncStorage.getItem(queueKey)).toBe(saved)
})

test('a receipt follows delivery, and stopping location clears the position on the next heartbeat', async () => {
  const server = await signedIn()
  const bodies: object[] = []
  const shift = connect(async (path, options) => {
    if (path.endsWith('/presence')) bodies.push(JSON.parse(String(options.body)))
    return server(path, options)
  })
  await shift.start()
  expect(bodies).toEqual([
    { expectedDriverId: 'mock-driver', online: true, presenceVersion: 0, clearLocation: true, receipts: [] },
  ])
  const fix = { latitude: 1, longitude: 2, sampledAt: new Date().toISOString() }
  await shift.locate(fix)
  expect(bodies[1]).toMatchObject({ receipts: ['mock-notice'], location: fix, clearLocation: false })
  await shift.locate()
  expect(bodies[2]).toEqual({
    expectedDriverId: 'mock-driver',
    online: true,
    presenceVersion: 2,
    clearLocation: true,
    receipts: [],
  })
  await shift.stop()
  expect(bodies[3]).toMatchObject({ online: false, clearLocation: true })
  expect(shift.snapshot().active).toBe(false)
})

test('the first online handshake accepts a new driver but rejects malformed work after registration', async () => {
  const policy = (await (await (await signedIn())('/api/driver/work', { method: 'GET' })).json()).permissions
  const empty = {
    permissions: policy,
    forcedOffline: false,
    driverId: '',
    presenceVersion: 0,
    online: false,
    notices: [],
    available: [],
    mine: [],
  }
  const parse = (data: object) =>
    createRideProvider(async () => new Response(JSON.stringify(data)), createDeviceClient('mock')).work()
  await expect(parse(empty)).resolves.toEqual(empty)
  for (const patch of [
    { online: true },
    { presenceVersion: 2 },
    { notices: [null] },
    { presenceVersion: -1 },
  ]) {
    await expect(parse({ ...empty, ...patch })).rejects.toMatchObject({ reason: 'invalid' })
  }
  const job = { id: 'RES-OW5', version: 1, pickup: 'Stop', service: 'Van', passengers: 1 }
  for (const pickupAt of ['2026-12-25', '2026-12-25T12:00:00Z', 'invalid']) {
    await expect(parse({ ...empty, driverId: 'd1', available: [{ ...job, pickupAt }] })).rejects.toMatchObject({
      reason: 'invalid',
    })
  }
})

test('invalid work cannot expose a partially parsed ride or a bad pickup time', async () => {
  const provider = createRideProvider(
    async () =>
      new Response(
        JSON.stringify({
          driverId: 'd',
          presenceVersion: 1,
          online: true,
          notices: [],
          available: [],
          mine: [{ id: 'RES-OW123' }],
        }),
      ),
    createDeviceClient('mock'),
  )
  await expect(provider.work()).rejects.toMatchObject({ reason: 'invalid' })
})

test('a stalled progress upload never prevents a local arrival or drops the next saved step', async () => {
  const server = await signedIn()
  const started = signal()
  const release = signal()
  const sent: string[] = []
  const shift = connect(async (path, options) => {
    if (path.endsWith('/progress')) {
      sent.push(JSON.parse(String(options.body)).progress)
      if (sent.length === 1) {
        started.release()
        await release.promise
      }
    }
    return server(path, options)
  })
  await shift.start()
  const first = shift.advance(shift.snapshot().mine[0])
  await started.promise
  expect(shift.snapshot().busy).toBe(true)
  await shift.advance(shift.snapshot().mine[0])
  expect(shift.snapshot().mine[0].progress).toBe('arrived')
  expect(JSON.parse((await AsyncStorage.getItem(queueKey))!)).toHaveLength(2)
  release.release()
  await first
  expect(sent).toEqual(['en_route', 'arrived'])
  expect(shift.snapshot().mine[0]).toMatchObject({ progress: 'arrived', version: 3 })
  expect(shift.snapshot().queue).toEqual([])
})

test('a partial flush followed by more taps never resurrects an acknowledged step', async () => {
  const server = await signedIn()
  let online = true
  const sent: number[] = []
  let dropSecond = true
  const shift = connect(async (path, options) => {
    if (!online) throw new Error('Offline')
    if (path.endsWith('/progress')) {
      const version = JSON.parse(String(options.body)).version
      if (version === 2 && dropSecond) {
        dropSecond = false
        online = false
        throw new Error('Lost signal')
      }
      sent.push(version)
    }
    return server(path, options)
  })
  await shift.start()
  online = false
  await shift.refresh()
  await shift.advance(shift.snapshot().mine[0])
  await shift.advance(shift.snapshot().mine[0])
  online = true
  await shift.refresh()
  expect(shift.snapshot().queue.map((p) => p.version)).toEqual([2])
  await shift.advance(shift.snapshot().mine[0])
  const saved = JSON.parse((await AsyncStorage.getItem(queueKey))!)
  expect(saved).toEqual(shift.snapshot().queue)
  expect(shift.snapshot().queue.map((p) => p.version)).toEqual([2, 3])
  online = true
  await shift.refresh()
  expect(sent).toEqual([1, 2, 3])
  expect(shift.snapshot().mine[0].progress).toBe('in_progress')
})

test.each([
  [400, 'rejected'],
  [500, 'retry'],
])('one failing command (%i) does not block another ride', async (status, reason) => {
  const server = await signedIn()
  let fail = true
  const shift = connect((path, options) =>
    fail && path.endsWith('/RES-OW1001/progress')
      ? Promise.resolve(new Response(null, { status: Number(status) }))
      : server(path, options),
  )
  await shift.start()
  await shift.claim(shift.snapshot().available[0])
  await shift.advance(shift.snapshot().mine[0])
  await shift.advance(shift.snapshot().mine[1])
  expect(shift.snapshot().connected).toBe(true)
  expect(shift.snapshot().blocked).toEqual([{ id: 'RES-OW1001', reason }])
  expect(shift.snapshot().mine[1].progress).toBe('en_route')
  expect(shift.snapshot().queue).toHaveLength(1)
  if (reason === 'retry') {
    await shift.discard('RES-OW1001')
    expect(shift.snapshot().queue).toHaveLength(1)
    fail = false
    await shift.refresh()
    expect(shift.snapshot().mine[0].progress).toBe('en_route')
    expect(shift.snapshot().queue).toHaveLength(0)
  }
})

test('an incomplete start stays recoverable and two stop requests wait for the same offline update', async () => {
  const server = await signedIn()
  const started = signal()
  const release = signal()
  let reads = 0
  let stops = 0
  const shift = connect(async (path, options) => {
    if (path.endsWith('/work') && ++reads === 2) throw new Error('Network')
    if (path.endsWith('/presence') && !JSON.parse(String(options.body)).online) {
      stops++
      started.release()
      await release.promise
    }
    return server(path, options)
  })
  await shift.start()
  expect(shift.snapshot()).toMatchObject({ active: true, connected: false })
  const first = shift.stop()
  await started.promise
  const second = shift.stop()
  expect(first).toBe(second)
  expect(shift.snapshot().ending).toBe(true)
  release.release()
  await Promise.all([first, second])
  expect(stops).toBe(1)
  expect(shift.snapshot()).toMatchObject({ active: false, ending: false, busy: false })
  expect((await (await server('/api/driver/work', { method: 'GET' })).json()).online).toBe(false)
})

test('a clear during an in-flight position update is sent as soon as that update returns', async () => {
  const server = await signedIn()
  const started = signal()
  const release = signal()
  const bodies: object[] = []
  const shift = connect(async (path, options) => {
    if (path.endsWith('/presence')) {
      const body = JSON.parse(String(options.body))
      bodies.push(body)
      if (body.location) {
        started.release()
        await release.promise
      }
    }
    return server(path, options)
  })
  await shift.start()
  const locating = shift.locate({ latitude: 1, longitude: 2, sampledAt: new Date().toISOString() })
  await started.promise
  const clearing = shift.locate()
  release.release()
  await Promise.all([locating, clearing])
  expect(bodies).toHaveLength(3)
  expect(bodies[2]).toEqual({
    expectedDriverId: 'mock-driver',
    online: true,
    presenceVersion: 2,
    receipts: [],
    clearLocation: true,
  })
  await shift.locate({ latitude: 1, longitude: 2, sampledAt: new Date(Date.now() - 180_000).toISOString() })
  expect(bodies[3]).not.toHaveProperty('location')
})

test('losing a claim refreshes the list and shows no private details for the lost job', async () => {
  const server = await signedIn()
  let lost = ''
  const shift = connect(async (path, options) => {
    if (path.endsWith('/claim')) {
      lost = path.split('/')[4]
      return new Response(null, { status: 409 })
    }
    const response = await server(path, options)
    if (!lost || !path.endsWith('/work')) return response
    const data = await response.json()
    return new Response(
      JSON.stringify({ ...data, available: data.available.filter((r: { id: string }) => r.id !== lost) }),
    )
  })
  await shift.start()
  await shift.claim(shift.snapshot().available[0])
  expect(shift.snapshot().error).toMatch(/changed/)
  expect(JSON.stringify(shift.snapshot())).not.toContain(lost)
  expect(shift.snapshot().available).toHaveLength(1)
})

test('a stale presence version reloads the driver session before reconnecting', async () => {
  const server = await signedIn()
  const shift = connect(server)
  await shift.start()
  await server('/api/driver/presence', {
    method: 'POST',
    body: JSON.stringify({ online: true, presenceVersion: 1 }),
  })
  await shift.refresh()
  expect(shift.snapshot()).toMatchObject({ active: true, connected: false })
  await shift.refresh()
  expect(shift.snapshot()).toMatchObject({ active: true, connected: true })
})

test('a change of signed-in driver rejects the old fix and clears cached personal data immediately', async () => {
  const server = await signedIn()
  let switched = false
  let owner: string | undefined
  const shift = connect(async (path, options) => {
    if (switched && path.endsWith('/presence')) {
      owner = JSON.parse(String(options.body)).expectedDriverId
      return new Response(null, { status: 403 })
    }
    return server(path, options)
  })
  await shift.start()
  expect(shift.snapshot().mine).toHaveLength(1)
  switched = true
  await shift.locate({ latitude: 1, longitude: 2, sampledAt: new Date().toISOString() })
  expect(owner).toBe('mock-driver')
  expect(shift.snapshot()).toMatchObject({ expired: true, active: false, mine: [], available: [], notices: [] })
})

test('denied progress clears personal data immediately but keeps the original account’s unsent step', async () => {
  const server = await signedIn()
  const shift = connect(async (path, options) => {
    if (path.endsWith('/progress'))
      return new Response(JSON.stringify({ status: 403, detail: 'Account changed.' }), { status: 403 })
    return server(path, options)
  })
  await shift.start()
  await shift.advance(shift.snapshot().mine[0])
  expect(shift.snapshot()).toMatchObject({
    expired: true,
    active: false,
    mine: [],
    available: [],
    notices: [],
    queue: [],
  })
  expect(JSON.parse((await AsyncStorage.getItem(queueKey))!)).toHaveLength(1)
  const original = connect(server)
  await original.start()
  expect(original.snapshot().mine[0].progress).toBe('en_route')
  expect(await AsyncStorage.getItem(queueKey)).toBeNull()
})

test('a plain permission denial during a claim also clears the current shift', async () => {
  const server = await signedIn()
  const shift = connect(async (path, options) =>
    path.endsWith('/claim') ? new Response('wrong role', { status: 403 }) : server(path, options),
  )
  await shift.start()
  await shift.claim(shift.snapshot().available[0])
  expect(shift.snapshot()).toMatchObject({ expired: true, active: false, mine: [], available: [], notices: [] })
})

test('a temporary presence outage does not sign out a working driver', async () => {
  const server = await signedIn()
  let unavailable = false
  const shift = connect((path, options) =>
    unavailable && path.endsWith('/presence')
      ? Promise.resolve(new Response(null, { status: 503 }))
      : server(path, options),
  )
  await shift.start()
  const owner = shift.snapshot().driverId
  unavailable = true
  await shift.refresh()
  expect(shift.snapshot()).toMatchObject({ driverId: owner, expired: false, active: true, connected: false })
  unavailable = false
  await shift.refresh()
  expect(shift.snapshot()).toMatchObject({ driverId: owner, expired: false, active: true, connected: true })
})

test('a confirmed presence timeout preserves work and can reconnect without discarding pending steps', async () => {
  const server = await signedIn()
  let expired = false
  const shift = connect(async (path, options) => {
    if (!expired && path.endsWith('/progress')) {
      expired = true
      return new Response(JSON.stringify({ type: 'urn:waygon:driver-offline' }), { status: 403 })
    }
    return server(path, options)
  })
  await shift.start()
  await shift.advance(shift.snapshot().mine[0])
  expect(shift.snapshot()).toMatchObject({ expired: false, active: true, connected: false })
  expect(shift.snapshot().mine).toHaveLength(1)
  expect(shift.snapshot().queue).toHaveLength(1)
  await shift.refresh()
  expect(shift.snapshot()).toMatchObject({ expired: false, active: true, connected: true, queue: [] })
  expect(shift.snapshot().mine[0].progress).toBe('en_route')
  expect(await AsyncStorage.getItem(queueKey)).toBeNull()
})

test('only an explicit same-account recovery saves a verified copy before removing corrupt bytes', async () => {
  const server = await signedIn()
  const shift = connect(server)
  const original = '[{"incomplete":'
  await AsyncStorage.setItem(queueKey, original)
  await shift.start()
  expect(shift.snapshot()).toMatchObject({ corrupt: true, active: false })
  expect(await AsyncStorage.getItem(queueKey)).toBe(original)
  await shift.quarantine()
  const keys = (await AsyncStorage.getAllKeys()).filter((s) => s.startsWith(queueKey + '.unreadable.'))
  expect(keys).toHaveLength(1)
  expect(await AsyncStorage.getItem(keys[0])).toBe(original)
  expect(await AsyncStorage.getItem(queueKey)).toBeNull()
  await shift.start()
  expect(shift.snapshot()).toMatchObject({ corrupt: false, active: true, connected: true })
})
test('recovery never removes a changed queue or backs up data for a different account', async () => {
  let server = await signedIn()
  const shift = connect((p, o) => server(p, o))
  await AsyncStorage.setItem(queueKey, '[')
  await shift.start()
  server = await signedIn('other-driver')
  await shift.quarantine()
  expect(shift.snapshot().expired).toBe(true)
  expect(await AsyncStorage.getAllKeys()).toEqual([queueKey])
  server = await signedIn()
  const again = connect(server)
  await again.start()
  await AsyncStorage.setItem(queueKey, '[]')
  await again.quarantine()
  expect(await AsyncStorage.getItem(queueKey)).toBe('[]')
})
test('confirmed changes survive a lost refresh and the next offline step carries the right version', async () => {
  const server = await signedIn()
  let offline = false
  const shift = connect(async (path, options) => {
    if (offline) throw new Error('Signal lost')
    const r = await server(path, options)
    if (path.endsWith('/actions')) offline = true
    return r
  })
  await shift.start()
  const current = shift.snapshot().mine[0]
  const change = { action: 'update' as const, destination: 'South entrance', notes: 'Side ramp', stops: [] }
  expect(await shift.change(current, change, shift.requestId())).toBe(true)
  expect(shift.snapshot().connected).toBe(false)
  expect(shift.snapshot().mine[0]).toMatchObject({
    version: 2,
    driverNotes: 'Side ramp',
    destination: 'South entrance',
    distanceMeters: 0,
    durationMinutes: 0,
    reviewFare: true,
  })
  await shift.advance(shift.snapshot().mine[0])
  expect(shift.snapshot().queue[0].version).toBe(2)
  offline = false
  await shift.refresh()
  expect(shift.snapshot().mine[0]).toMatchObject({ version: 3, progress: 'en_route' })
  expect(shift.snapshot().queue).toEqual([])
})
test('unconfirmed writes prevent a stale offline step and the same request can safely resume', async () => {
  const server = await signedIn()
  let lose = true
  const writes: string[] = []
  const shift = connect(async (path, options) => {
    if (path.endsWith('/actions')) {
      writes.push(String(options.body))
      if (lose) {
        lose = false
        throw new Error('No response')
      }
    }
    return server(path, options)
  })
  await shift.start()
  const ride = shift.snapshot().mine[0]
  const change = { action: 'update' as const, destination: ride.destination, notes: 'Meet here', stops: [] }
  const key = shift.requestId()
  expect(await shift.change(ride, change, key)).toBe(false)
  expect(shift.snapshot().needsRefresh).toEqual([ride.id])
  await shift.advance(ride)
  expect(shift.snapshot().queue).toEqual([])
  await shift.refresh()
  expect(await shift.change(ride, change, key)).toBe(true)
  expect(writes).toHaveLength(2)
  expect(writes[0]).toBe(writes[1])
  expect(shift.snapshot().mine[0].reviewFare).toBe(false)
})
test('an edit queues behind a heartbeat, rejects cleanly and retains the reason through a concurrent GPS clear', async () => {
  const server = await signedIn()
  const started = signal(),
    ready = signal(),
    edit = signal(),
    finish = signal()
  let slow = false
  const shift = connect(async (path, options) => {
    if (slow && path.endsWith('/presence')) {
      started.release()
      await ready.promise
    }
    if (path.endsWith('/actions')) {
      edit.release()
      await finish.promise
      return new Response(JSON.stringify({ detail: 'Only Dispatch can edit this trip.' }), { status: 422 })
    }
    return server(path, options)
  })
  await shift.start()
  slow = true
  const r = shift.refresh()
  await started.promise
  const write = shift.change(shift.snapshot().mine[0], { action: 'cancel' }, shift.requestId())
  ready.release()
  await edit.promise
  const move = shift.locate()
  finish.release()
  await Promise.all([r, move, write])
  expect(shift.snapshot()).toMatchObject({
    connected: true,
    busy: false,
    error: 'Only Dispatch can edit this trip.',
  })
})
test('a ride command detecting an enforced shift end clears the passenger immediately', async () => {
  const server = await signedIn()
  let forced = false
  const shift = connect(async (path, options) => {
    if (path.endsWith('/progress')) {
      forced = true
      return new Response(JSON.stringify({ type: 'urn:waygon:driver-offline' }), { status: 403 })
    }
    const response = await server(path, options)
    if (path.endsWith('/work') && forced)
      return new Response(
        JSON.stringify({ ...(await response.json()), online: false, forcedOffline: true, mine: [] }),
      )
    return response
  })
  await shift.start()
  await shift.advance(shift.snapshot().mine[0])
  expect(shift.snapshot()).toMatchObject({ active: false, mine: [], queue: [] })
  expect(shift.snapshot().error).toMatch(/Dispatch ended/)
  expect(JSON.parse((await AsyncStorage.getItem(queueKey))!)).toHaveLength(1)
})
test('a discarded conflict cannot leave a false optimistic stage when the next request fails', async () => {
  const server = await signedIn()
  let drop = false
  const shift = connect(async (path, options) => {
    if (path.endsWith('/progress')) return new Response(null, { status: 409 })
    if (drop) throw new Error('Network')
    return server(path, options)
  })
  await shift.start()
  const ride = shift.snapshot().mine[0]
  drop = true
  await shift.refresh()
  await shift.advance(ride)
  expect(shift.snapshot().mine[0].progress).toBe('en_route')
  drop = false
  await shift.refresh()
  drop = true
  await shift.discard(ride.id)
  expect(shift.snapshot().mine[0].progress).toBe('scheduled')
  expect(shift.snapshot().needsRefresh).toEqual([ride.id])
  expect(shift.snapshot().queue).toEqual([])
})

test('temporary positions expire while offline and stay out of the queue on reconnect', async () => {
  jest.useFakeTimers()
  const server = await signedIn()
  const fetchedAt = new Date(Date.now() - 28 * 86_400_000 + 1000).toISOString()
  let online = true
  const shift = connect(async (path, options) => {
    if (!online) throw new Error('Signal lost')
    const reply = await server(path, options)
    if (!path.endsWith('/work')) return reply
    const data = await reply.json()
    if (data.online) {
      data.mine[0].pickupPlaceId = 'pickup'
      data.mine[0].googlePlacePoints = [
        { placeId: 'pickup', fetchedAt, latitude: 53.4733, longitude: -113.5 },
      ]
    }
    return new Response(JSON.stringify(data))
  })
  try {
    await shift.start()
    expect(shift.snapshot().mine[0].googlePlacePoints).toHaveLength(1)
    online = false
    await shift.refresh()
    await shift.advance(shift.snapshot().mine[0])
    expect(shift.snapshot().mine[0].progress).toBe('en_route')
    expect(await AsyncStorage.getItem(queueKey)).not.toMatch(/53\.4733|googlePlacePoints|pickup|fetchedAt/)
    jest.advanceTimersByTime(999)
    expect(shift.snapshot().mine[0].googlePlacePoints).toHaveLength(1)
    jest.advanceTimersByTime(1)
    expect(shift.snapshot().mine[0].googlePlacePoints).toBeUndefined()
    expect(shift.snapshot().mine[0].pickupPlaceId).toBe('pickup')
    expect(shift.snapshot().mine[0].progress).toBe('en_route')
    online = true
    await shift.refresh()
    expect(shift.snapshot().queue).toEqual([])
    expect(shift.snapshot().mine[0].googlePlacePoints).toBeUndefined()
  } finally {
    shift.reset()
    jest.useRealTimers()
  }
})

test('malformed, duplicate, detached and future positions cannot replace the assigned stop or leak to jobs', async () => {
  const server = await signedIn()
  const pin = { placeId: 'picked', latitude: 53.45, longitude: -113.49, fetchedAt: new Date().toISOString() }
  let points: unknown = [pin]
  const shift = connect(async (path, options) => {
    const reply = await server(path, options)
    if (!path.endsWith('/work')) return reply
    const data = await reply.json()
    if (data.online) {
      Object.assign(data.mine[0], { pickupPlaceId: pin.placeId, googlePlacePoints: points })
      data.available[0].googlePlacePoints = [pin]
    }
    return new Response(JSON.stringify(data))
  })
  try {
    await shift.start()
    expect(shift.snapshot().mine[0].googlePlacePoints).toEqual([pin])
    expect(shift.snapshot().available[0]).not.toHaveProperty('googlePlacePoints')
    for (points of [
      null, {}, [null], [pin, pin], [{ ...pin, latitude: 91 }], [{ ...pin, longitude: -181 }],
      [{ ...pin, placeId: 'detached' }], [{ ...pin, fetchedAt: 'not a timestamp' }],
      [{ ...pin, fetchedAt: new Date(Date.now() + 3600_000).toISOString() }],
    ]) {
      await shift.refresh()
      expect(shift.snapshot().connected).toBe(true)
      expect(shift.snapshot().mine[0].googlePlacePoints).toBeUndefined()
    }
  } finally {
    shift.reset()
  }
})

test('an accepted edit drops the old linked destination even if the following read fails', async () => {
  const server = await signedIn()
  let lost = false
  const shift = connect(async (path, options) => {
    if (lost) throw new Error('Signal lost')
    const reply = await server(path, options)
    if (path.endsWith('/actions')) {
      expect(String(options.body)).not.toMatch(/googlePlacePoints|latitude|longitude|fetchedAt/)
      lost = true
    }
    if (!path.endsWith('/work')) return reply
    const work = await reply.json()
    if (work.online) {
      Object.assign(work.mine[0], {
        destinationPlaceId: 'before',
        googlePlacePoints: [
          { placeId: 'before', latitude: 53.48, longitude: -113.5, fetchedAt: new Date().toISOString() },
        ],
      })
    }
    return new Response(JSON.stringify(work))
  })
  await shift.start()
  const ride = shift.snapshot().mine[0]
  expect(ride.googlePlacePoints).toHaveLength(1)
  await shift.change(ride, { action: 'update', destination: 'New address', notes: '', stops: [] }, shift.requestId())
  expect(shift.snapshot().connected).toBe(false)
  expect(shift.snapshot().mine[0]).toMatchObject({ destination: 'New address', destinationPlaceId: undefined })
  expect(shift.snapshot().mine[0].googlePlacePoints).toBeUndefined()
  shift.reset()
})
