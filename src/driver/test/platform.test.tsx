import AsyncStorage from '@react-native-async-storage/async-storage'
import { AppState, Linking, Platform, type AppStateStatus } from 'react-native'
import { act, render, fireEvent, screen, renderHook } from '@testing-library/react-native'
import * as Location from 'expo-location'
import { App } from '../src/app/App'
import { createRepositories } from '../src/app/bootstrap'
import { createDeviceClient } from '../src/core/clients/device'
import { createNotifications } from '../src/core/clients/notifications'
import { mockPolicy } from '../src/core/clients/mockRides'
import type { Send } from '../src/core/clients/http'
import { adjustments, initialTerms } from '../src/core/models/billing'
import { money, navigationURL, telephone } from '../src/core/models/driver'
import { createShift } from '../src/features/rides/shift'
import { DeviceLogin } from '../src/features/auth/DeviceLogin'
import { useAlerts } from '../src/features/account/Push'
import { useWrite, useRead } from '../src/core/ui/useRequest'
import { RideFailure } from '../src/core/models/rides'
import { advance, button, back } from './driverUI'
import { signal, signedIn } from './rideFixtures'

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
)
jest.mock('../src/core/clients/approval', () => ({ openApprovalSheet: () => null }))
jest.mock('expo-constants', () => ({
  executionEnvironment: 'storeClient',
  expoConfig: { extra: { waygonPush: { ios: true, android: true } } },
}))

it('validates service-specific close fields and only sends editable surcharge changes', () => {
  const service = {
    passengers: 2,
    driverMeter: true,
    confirmPassengers: true,
    editableFees: [{ index: 1, label: 'Entry', amount: 500 }],
  }
  const terms = { ...initialTerms, fare: '28' }
  expect(() => adjustments(initialTerms, mockPolicy, service)).toThrow('metered')
  expect(() => adjustments(terms, mockPolicy, service, '3')).toThrow('passenger count')
  expect(adjustments(terms, mockPolicy, service, '2', { 0: '99', 1: '4.25' })).toMatchObject({
    count: 2,
    fareCents: 2800,
    feeChanges: [{ index: 1, amount: 425 }],
  })
  expect(
    adjustments(terms, { ...mockPolicy, addSurcharges: false }, service, '2', { 1: '3' }).feeChanges,
  ).toBeUndefined()
})

const press = async (label: string) => fireEvent.press(await screen.findByText(label))
async function app(send: Send) {
  await render(<App startMode="local" connect={(mode) => createRepositories(mode, send)} />)
  await press('Go online')
}
afterEach(async () => {
  jest.useRealTimers()
  jest.restoreAllMocks()
  jest.clearAllMocks()
  await AsyncStorage.clear()
})

test('Driver keeps a device code over a transient failure and respects slow down on foreground', async () => {
  jest.useFakeTimers()
  const states = new Set<(s: AppStateStatus) => void>()
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_kind, listener) => {
    const next = listener as (s: AppStateStatus) => void
    states.add(next)
    return { remove: () => states.delete(next) }
  })
  const auth = createRepositories('production').auth
  const device = {
    code: 'ABCD-1234',
    interval: 1,
    expiresIn: 40,
    verificationURL: 'https://auth.waygon.dev/realms/waygon/device',
  }
  jest.spyOn(auth, 'start').mockResolvedValue(device)
  const poll = jest
    .spyOn(auth, 'poll')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce('slowDown')
    .mockResolvedValueOnce('complete')
  const success = jest.fn()
  await render(<DeviceLogin auth={auth} mode="production" onSuccess={success} />)
  const tick = async (ms: number) =>
    act(async () => {
      await jest.advanceTimersByTimeAsync(ms)
    })
  await fireEvent.press(screen.getByText('Sign in'))
  await tick(1000)
  expect(screen.getByText(/Retrying this code/)).toBeTruthy()
  expect(screen.getByText(device.code)).toBeTruthy()
  await act(async () => {
    states.forEach((f) => f('active'))
  })
  await tick(1999)
  expect(poll).toHaveBeenCalledTimes(1)
  await tick(1)
  await act(async () => {
    states.forEach((f) => f('active'))
  })
  await tick(5999)
  expect(poll).toHaveBeenCalledTimes(2)
  await tick(1)
  expect(success).toHaveBeenCalledTimes(1)
})

test('a parked driver gets a new sample, never a fresh timestamp attached to a cached fix', async () => {
  jest.useFakeTimers()
  const permission = { granted: true } as Location.LocationPermissionResponse
  jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValueOnce(permission).mockResolvedValueOnce(permission).mockResolvedValueOnce(permission)
  const fix = (time: number) =>
    ({ coords: { latitude: 53.5, longitude: -113.5 }, timestamp: time }) as Location.LocationObject
  const start = Date.now()
  const remove = jest.fn()
  jest.mocked(Location.watchPositionAsync).mockImplementationOnce(async (_, deliver) => {
    deliver(fix(start))
    return { remove }
  })
  const request = jest
    .mocked(Location.getCurrentPositionAsync)
    .mockResolvedValueOnce(fix(start))
    .mockImplementationOnce(async () => fix(Date.now()))
  const deliver = jest.fn(),
    failed = jest.fn()
  const stop = await createDeviceClient('local').watch(deliver, failed)
  await jest.advanceTimersByTimeAsync(60_000)
  expect(deliver).toHaveBeenCalledTimes(1)
  expect(request).toHaveBeenCalledTimes(1)
  await jest.advanceTimersByTimeAsync(30_000)
  expect(deliver).toHaveBeenCalledTimes(2)
  expect(deliver.mock.calls[1][0].sampledAt).toBe(new Date(start + 90_000).toISOString())
  jest
    .mocked(Location.getForegroundPermissionsAsync)
    .mockResolvedValueOnce({ granted: false } as Location.LocationPermissionResponse)
  await jest.advanceTimersByTimeAsync(60_000)
  expect(failed).toHaveBeenCalledTimes(1)
  stop()
  await jest.advanceTimersByTimeAsync(120_000)
  expect(request).toHaveBeenCalledTimes(2)
  expect(remove).toHaveBeenCalledTimes(1)
})
test('amounts and navigation use only the permitted fields, coordinates and sanitized phone digits', () => {
  const terms = {
    ...initialTerms,
    fare: '0,07',
    tip: '3.25',
    waiting: '14',
    tolls: '.99',
    label: ' Extra ',
    extra: '1.50',
    taxable: true,
  }
  expect(adjustments(terms, mockPolicy)).toEqual({
    fareCents: 7,
    tipCents: 325,
    waitingMinutes: 14,
    tolls: 99,
    extra: { label: 'Extra', amount: 150, taxable: true },
  })
  expect(adjustments(terms, { ...mockPolicy, viewPricing: false })).toEqual({})
  expect(adjustments(terms, { ...mockPolicy, addSurcharges: false, editPricing: false })).toEqual({
    tipCents: 325,
  })
  for (const fare of ['-1', '0.009', '1e6', '-0', '1.', '100000'])
    expect(() => adjustments({ ...terms, fare }, mockPolicy)).toThrow()
  expect(money(-125)).toBe('−$1.25')
  expect(telephone('+1 (555) 555-0100')).toBe('tel:+15555550100')
  expect(telephone('911')).toBeUndefined()
  const point = {
    address: 'Private description',
    point: { latitude: 53, longitude: -113 },
    placeId: 'Place &ID',
  }
  const google = navigationURL(point, 'google', 'ios')
  expect(google).toContain('destination=53%2C-113&destination_place_id=Place%20%26ID')
  expect(google).not.toContain('Private')
  expect(navigationURL(point, 'waze', 'android')).toBe('https://www.waze.com/ul?ll=53%2C-113&navigate=yes')
  expect(navigationURL({ address: 'Main & First' }, 'system', 'ios')).toContain(
    'maps.apple.com/?daddr=Main%20%26%20First',
  )
})
test('mock profile selects a vehicle offline, never opens other apps and records a rating', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined)
  await render(<App startMode="mock" />)
  await press('Open mock driver')
  await button('Settings')
  await press('Ride reminders')
  const emailLabel = 'Email me assignments and pickup reminders'
  const valueProp = Platform.OS === 'android' ? 'on' : 'value'
  expect(screen.getByLabelText(emailLabel).props[valueProp]).toBe(false)
  await fireEvent(screen.getByLabelText(emailLabel), 'change', { nativeEvent: { value: true } })
  await press('Save preferences')
  await press('Directions')
  await press('Waze')
  await press('Save preferences')
  await button('My profile')
  await press('Van 01 · 5 seats')
  await fireEvent.changeText(screen.getByLabelText('First name'), 'D2')
  await press('Save profile')
  expect(await screen.findByText('Profile saved')).toBeTruthy()
  await back()
  await press('Go online')
  await button('Settings')
  await press('Ride reminders')
  expect(screen.getByLabelText(emailLabel).props[valueProp]).toBe(true)
  await press('Close')
  await button('My profile')
  expect(await screen.findByDisplayValue('D2')).toBeTruthy()
  expect(screen.getByText('Go offline before switching vehicles.')).toBeTruthy()
  await press('Close')
  await back()
  await press('Northview Centre')
  await button('Go to Google Maps')
  await button('Call rider')
  expect(screen.getByText(/Mock keeps calls/)).toBeTruthy()
  expect(open).not.toHaveBeenCalled()
  await back()
  await button('Settings')
  await press('Ride history')
  await press('CA$21.00')
  await press('Rate ride')
  await fireEvent.press(screen.getByLabelText('4 stars'))
  await fireEvent.changeText(screen.getByLabelText('Feedback (optional)'), 'On time')
  await press('Submit rating')
  expect(await screen.findByText('Rating submitted')).toBeTruthy()
  await back()
  await press('Ride history')
  await press('CA$21.00')
  expect(await screen.findByText('Rating submitted')).toBeTruthy()
})
test('an in-progress message keeps its text and request ID through a ride revision and lost acknowledgement', async () => {
  const server = await signedIn()
  const writes: string[] = []
  let revised = false
  await app(async (path, options) => {
    const r = await server(path, options)
    if (path.endsWith('/work') && revised) {
      const data = await r.json()
      data.mine[0].version++
      return new Response(JSON.stringify(data))
    }
    if (path.endsWith('/messages')) {
      writes.push(String(options.body))
      if (writes.length === 1) {
        revised = true
        throw new Error('Reply lost')
      }
    }
    return r
  })
  await press('Northview Centre')
  await button('Message dispatch')
  await fireEvent.changeText(screen.getByLabelText('Message to dispatch'), 'Ready')
  await button('Send to dispatch')
  await button('Refresh')
  expect(await screen.findByDisplayValue('Ready')).toBeTruthy()
  await button('Retry message')
  expect(await screen.findByText('Message sent')).toBeTruthy()
  expect(writes).toHaveLength(2)
  expect(writes[0]).toBe(writes[1])
  expect(screen.getAllByText('Ready')).toHaveLength(1)
})
test('a changed assignment leaves an open draft for reading but blocks saving it against the new record', async () => {
  const server = await signedIn()
  let rev = 0
  const edits = jest.fn()
  await app(async (path, options) => {
    const r = await server(path, options)
    if (path.endsWith('/work') && rev > 0) {
      const data = await r.json()
      data.mine[0].version += rev
      return new Response(JSON.stringify(data))
    }
    if (path.endsWith('/actions')) edits()
    return r
  })
  await press('Northview Centre')
  jest.replaceProperty(Platform, 'OS', 'android')
  await button('Ride options')
  await press('Edit ride')
  await fireEvent.changeText(screen.getByLabelText('Driver notes'), 'A draft')
  rev = 1
  await button('Refresh')
  expect(await screen.findByText(/This ride changed/)).toBeTruthy()
  expect(screen.getByDisplayValue('A draft')).toBeTruthy()
  await press('Review changes')
  expect(screen.queryByText('Save changes')).toBeNull()
  expect(edits).not.toHaveBeenCalled()
})
test('a lost update reuses the confirmed payload after an explicit reconnect', async () => {
  const server = await signedIn()
  const writes: string[] = []
  await app(async (path, options) => {
    if (path.endsWith('/actions')) {
      writes.push(String(options.body))
      if (writes.length === 1) throw new Error('Timeout')
    }
    return server(path, options)
  })
  await press('Northview Centre')
  jest.replaceProperty(Platform, 'OS', 'android')
  await button('Ride options')
  await press('Edit ride')
  await fireEvent.changeText(screen.getByLabelText('Driver notes'), 'Test note')
  await press('Review changes')
  await press('Save changes')
  await press('Reconnect')
  await press('Retry same change')
  expect(await screen.findByText('Test note')).toBeTruthy()
  expect(writes).toHaveLength(2)
  expect(writes[0]).toBe(writes[1])
})
test('read snapshots are scoped and late write completions do not change a replacement screen', async () => {
  const expire = jest.fn(),
    done = jest.fn()
  const key = jest.fn(() => 'one')
  const read = jest.fn(async () => 'cached')
  const state = await renderHook(
    ({ active, id }: { active: boolean; id: string }) => useRead(read, expire, active, id),
    { initialProps: { active: true, id: 'first' } },
  )
  expect(state.result.current.value).toBe('cached')
  await state.rerender({ active: false, id: 'second' })
  expect(state.result.current.value).toBeUndefined()
  const gate = signal()
  read.mockImplementationOnce(async () => {
    await gate.promise
    return 'next'
  })
  await state.rerender({ active: true, id: 'second' })
  expect(state.result.current.busy).toBe(true)
  await act(async () => {
    gate.release()
  })
  expect(state.result.current.value).toBe('next')
  const write = await renderHook(() => useWrite<void>(key, expire))
  const reply = signal()
  let saving: Promise<void> | undefined
  await act(async () => {
    saving = write.result.current.save(() => reply.promise, done)
  })
  await write.unmount()
  reply.release()
  await saving
  expect(done).not.toHaveBeenCalled()
})
test('an uncertain message keeps its original ID across a second failure for a timed-out shift', async () => {
  const key = jest.fn(() => 'same'),
    expire = jest.fn(),
    done = jest.fn()
  const action = jest
    .fn(async (_id: string) => {})
    .mockRejectedValueOnce(new RideFailure('offline'))
    .mockRejectedValueOnce(new RideFailure('shift'))
  const w = await renderHook(() => useWrite<void>(key, expire))
  await act(async () => {
    await w.result.current.save(action, done)
  })
  await act(async () => {
    await w.result.current.retry?.()
  })
  expect(w.result.current.locked).toBe(true)
  await act(async () => {
    await w.result.current.retry?.()
  })
  expect(action.mock.calls.map(([id]) => id)).toEqual(['same', 'same', 'same'])
  expect(key).toHaveBeenCalledTimes(1)
  expect(done).toHaveBeenCalledTimes(1)
})
test('Expo Go never starts native FCM and native unlink wins over a concurrent late token', async () => {
  for (const mode of ['mock', 'local', 'production'] as const)
    expect(createNotifications(mode).platform).toBeUndefined()
  const repository = createRepositories('mock').driver
  const active = { available: true, registered: true, delivery: false }
  const stop = jest.fn()
  const gate = signal()
  let rotate: (token: string) => void = () => {}
  const register = jest.fn(async (_id: string, _platform: string, token: string) => {
    if (!token) await gate.promise
    return { ...active, registered: !!token }
  })
  const token = jest.fn(async () => 'first').mockRejectedValueOnce(new Error('offline'))
  const forget = jest.fn(async () => {})
  const driver = {
    ...repository,
    push: async () => active,
    register,
    notifications: {
      platform: 'ios' as const,
      token,
      listen: async (_refresh: () => void, fn: (token: string) => void) => {
        rotate = fn
        return stop
      },
      forget,
    },
  }
  const expire = jest.fn(),
    refresh = jest.fn()
  const alerts = await renderHook(() => useAlerts({ repository: driver, driverId: 'D1', expire, refresh }))
  expect(alerts.result.current.error).toMatch(/Push unavailable/)
  await act(async () => alerts.result.current.check())
  expect(alerts.result.current.error).toBe('')
  expect(register.mock.calls[0][2]).toBe('first')
  let unlink: Promise<void>
  await act(async () => {
    unlink = alerts.result.current.toggle()
    rotate('late')
  })
  await act(async () => {
    gate.release()
    await unlink
  })
  expect(stop).toHaveBeenCalled()
  expect(forget).toHaveBeenCalledTimes(1)
  expect(register.mock.calls.map((x) => x[2])).toEqual(['first', ''])
  expect(alerts.result.current.value?.registered).toBe(false)
})

test('a cash total is reviewed with the exact terms sent and a lost reply never records a second cash close', async () => {
  const server = await signedIn()
  const seen: string[] = []
  const gate = signal()
  let preview = ''
  await app(async (path, options) => {
    if (path.endsWith('/bill-preview')) {
      preview = String(options.body)
      await gate.promise
    }
    if (path.endsWith('/close')) {
      seen.push(String(options.body))
      if (seen.length === 1) throw new Error('No signal')
    }
    return server(path, options)
  })
  await press('Available')
  await press('Orchard Plaza')
  await press('Claim job')
  await press('Confirm claim')
  for (const step of ['Mark en route', 'Mark arrived', 'Start trip', 'Complete trip']) await advance(step)
  await press('Close Cash billing')
  await fireEvent.changeText(screen.getByLabelText('Tip'), '1.25')
  const previewRequest = fireEvent.press(await screen.findByText('Preview total'))
  await screen.findByText('Checking total…')
  expect(screen.getByLabelText('Tip').props.editable).toBe(false)
  await act(async () => {
    gate.release()
    await previewRequest
  })
  expect(await screen.findByText(/receiving \$22.25 in cash/)).toBeTruthy()
  await press('Confirm cash received')
  expect(screen.queryByText('Adjust fare')).toBeNull()
  await press('Reconnect')
  await press('Retry same billing request')
  expect(await screen.findByText(/RES-OW1002 · Billing closed/)).toBeTruthy()
  expect(seen).toHaveLength(2)
  expect(seen[1]).toBe(seen[0])
  expect(JSON.parse(seen[0]).adjustments).toEqual(JSON.parse(preview).adjustments)
  await button('Settings')
  await press('Ride history')
  expect(await screen.findByText('CA$22.25')).toBeTruthy()
})
test('a driver completes intermediate stops in order and Dispatch must review fare after a route edit', async () => {
  const server = await signedIn()
  const { rides } = createRepositories('local', server)

  const shift = createShift(rides)
  await shift.start()
  await shift.claim(shift.snapshot().available[1])
  const ride = () => shift.snapshot().mine[1]
  expect(ride().stops?.[0].address).toBe('Meadow Centre')
  for (let i = 0; i < 3; i++) await shift.advance(ride())
  expect(ride().progress).toBe('in_progress')
  expect(await shift.change(ride(), { action: 'stop' }, shift.requestId())).toBe(true)
  expect(ride().stopsDone).toBe(1)
  expect(
    await shift.change(
      ride(),
      { action: 'update', destination: 'Second entrance', stops: ride().stops ?? [], notes: 'New address' },
      shift.requestId(),
    ),
  ).toBe(true)
  expect(ride().reviewFare).toBe(true)
  await shift.advance(ride())
  expect(ride().progress).toBe('completed')
})
test('the driver only sees authorized fields and rejects corrupt money or navigation data', async () => {
  const server = await signedIn()
  const { rides } = createRepositories('local', server)
  const session = await rides.presence(null, true, [])
  const data = await (await server('/api/driver/work', { method: 'GET' })).json()
  data.permissions = { ...data.permissions, viewJobs: false, viewPricing: false, viewCommission: false }
  const load = () =>
    createRepositories('local', async () => new Response(JSON.stringify(data))).rides.work(session.driverId)
  const filtered = await load()
  expect(filtered.mine[0].charges).toBeUndefined()
  expect(filtered.mine[0].commission).toBeUndefined()
  expect(filtered.available).toEqual([])
  data.permissions.viewPricing = true
  data.mine[0].pickupPoint = { latitude: 999, longitude: 2 }
  await expect(load()).rejects.toMatchObject({ reason: 'invalid' })
  delete data.mine[0].pickupPoint
  data.mine[0].charges.total = '1000'
  await expect(load()).rejects.toMatchObject({ reason: 'invalid' })
})
