import { act, render, fireEvent, screen } from '@testing-library/react-native'
import { AppState, Linking, Platform } from 'react-native'
import { requireOptionalNativeModule } from 'expo'
import * as browser from 'expo-web-browser'
import { button } from './driverUI'
import { mockPolicy } from '../src/core/clients/mockRides'
import { App } from '../src/app/App'
import { createRepositories, initialMode } from '../src/app/bootstrap'
import { createNativeClient } from '../src/core/clients/http'
import { DeviceApproval } from '../src/features/auth/DeviceApproval'

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default)
jest.mock('expo-constants', () => ({ expoConfig: { hostUri: '192.0.2.10:8081' } }))
jest.mock('expo', () => ({ ...jest.requireActual('expo'), requireOptionalNativeModule: jest.fn() }))
jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn(), dismissAuthSession: jest.fn() }))

const profile = {
  id: 'test-driver', version: 1, username: 'driver', company: 'Waygon', companyPhone: '',
  reminderMinutes: 15, contact: { name: 'Test driver' }, preferences: { navigation: 'system', reminders: true },
  permissions: mockPolicy, vehicles: [],
}
const identity = { user: { username: 'driver', role: 'Driver' } }
const device = {
  code: 'ABCD-1234', interval: 1, expiresIn: 180,
  verificationURL: 'https://auth.waygon.dev/realms/waygon/device',
}

const initialAppState = AppState.currentState
afterEach(() => {
  Object.assign(AppState, { currentState: initialAppState })
  jest.useRealTimers()
  jest.clearAllMocks()
  jest.restoreAllMocks()
})

async function show(...responses: (number | object)[]) {
  const client = jest.fn(async (_path: string, _options: RequestInit) => {
    const response = responses.shift()
    if (response === undefined) throw new Error('No response queued')
    if (typeof response === 'object') return new Response(JSON.stringify(response), { status: 200 })
    return new Response(response === 200 ? JSON.stringify(identity) : null, { status: response })
  })
  await render(<App startMode="local" connect={mode => createRepositories(mode, client)} />)
  return client
}

test('mock sign-in and trips work offline, including after a failed Local connection', async () => {
  const network = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Offline'))
  await render(<App startMode="mock" />)
  await fireEvent.press(await screen.findByText('Open mock driver'))
  await button('Settings')
  expect(await screen.findByText('Waygon Driver · Mock')).toBeTruthy()
  await fireEvent.press(screen.getByText('Examples'))
  await fireEvent.press(screen.getByText('Find nearby drivers'))
  expect(await screen.findByText(/D1 · 1.11 km/)).toBeTruthy()
  await fireEvent.press(screen.getByText('Run a claim race'))
  expect(await screen.findByText('D1 claimed the ride. D2 missed it.')).toBeTruthy()
  await fireEvent.press(screen.getByText('Sign out'))
  await fireEvent.press(await screen.findByText('Local'))
  expect(await screen.findByText(/Start the Mac server/)).toBeTruthy()
  await fireEvent.press(screen.getByText('Mock'))
  expect(await screen.findByText('Open mock driver')).toBeTruthy()
  expect(network).toHaveBeenCalledTimes(1)
  expect(network).toHaveBeenCalledWith('http://192.0.2.10:8081/api/auth/session',
    expect.objectContaining({ credentials: 'include', headers: expect.objectContaining({ 'X-Waygon': 'expo-go' }) }))
})

test('production uses the HTTPS API directly and never sends Metro headers', async () => {
  const network = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 401 }))
  await createNativeClient('production')('/api/auth/session', { method: 'GET' })
  expect(network).toHaveBeenCalledWith('https://api.waygon.dev/api/auth/session',
    expect.objectContaining({ credentials: 'include', headers: undefined }))
  const previous = process.env.EXPO_PUBLIC_WAYGON_MODE
  try {
    for (const mode of ['mock', 'local', 'production']) {
      process.env.EXPO_PUBLIC_WAYGON_MODE = mode
      expect(initialMode()).toBe(mode)
    }
  } finally {
    if (previous === undefined) delete process.env.EXPO_PUBLIC_WAYGON_MODE
    else process.env.EXPO_PUBLIC_WAYGON_MODE = previous
  }
})

test('private iOS approval opens once, dismisses on API confirmation and allows logout retry', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios')
  const external = jest.spyOn(Linking, 'openURL')
  jest.mocked(browser.openAuthSessionAsync).mockReturnValueOnce(new Promise(() => {}))
  const client = await show(401, 401, device, 200, 200, profile, 503, profile, 204)
  await fireEvent.press(await screen.findByText('Production'))
  await fireEvent.press(await screen.findByText('Sign in'))
  expect(await screen.findByText(/Waiting for approval/)).toBeTruthy()
  expect(screen.queryByText(device.code)).toBeNull()
  expect(browser.openAuthSessionAsync).toHaveBeenCalledWith(
    device.verificationURL + '?user_code=' + device.code, null, { preferEphemeralSession: true },
  )
  expect(external).not.toHaveBeenCalled()
  expect(await screen.findByText('Go online', {}, { timeout: 3000 })).toBeTruthy()
  expect(browser.dismissAuthSession).toHaveBeenCalledTimes(1)
  await button('Settings')
  expect(screen.getByText('Signed in to api.waygon.dev')).toBeTruthy()
  expect(screen.queryByText('Examples')).toBeNull()
  await fireEvent.press(screen.getByText('Sign out'))
  expect(await screen.findByText(/try again/i)).toBeTruthy()
  await button('Settings')
  await fireEvent.press(screen.getByText('Sign out'))
  expect(await screen.findByText('Sign in')).toBeTruthy()
  expect(client.mock.calls.map(([path]) => path)).toEqual([
    '/api/auth/session', '/api/auth/session', '/api/auth/device', '/api/auth/device/poll',
    '/api/auth/session', '/api/driver/profile', '/api/auth/logout', '/api/driver/profile', '/api/auth/logout',
  ])
  expect(client.mock.calls[2][1].body).toEqual('{}')
})

test('Android approval dismisses the sheet before the success handler even if the screen stays mounted', async () => {
  jest.useFakeTimers()
  jest.replaceProperty(Platform, 'OS', 'android')
  const order: string[] = []
  const native = {
    open: jest.fn(() => new Promise<boolean>(() => {})),
    dismiss: jest.fn(async () => { order.push('dismiss') }),
    wakeAfter: jest.fn(() => new Promise<void>(() => {})),
  }
  jest.mocked(requireOptionalNativeModule).mockReturnValue(native)
  const send = jest.fn().mockResolvedValueOnce(new Response(null, { status: 202 }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(JSON.stringify(identity), { status: 200 }))
  const { auth } = createRepositories('production', send)
  const finish = jest.fn()
  const mounted = await render(<DeviceApproval mode="production" auth={auth} device={device}
    onSuccess={() => order.push('confirmed')} finish={finish} />)
  await act(async () => { await jest.advanceTimersByTimeAsync(2000) })
  expect(send).toHaveBeenCalledTimes(2)
  expect(order).toEqual([])
  await act(async () => { await jest.advanceTimersByTimeAsync(10000) })
  expect(order).toEqual(['dismiss', 'confirmed'])
  expect(finish).not.toHaveBeenCalled()
  expect(send).toHaveBeenCalledTimes(3)
  await mounted.unmount()
  expect(native.dismiss).toHaveBeenCalledTimes(1)
})

test('Android private tab can finish while the activity timer is paused, without duplicate polls', async () => {
  jest.useFakeTimers()
  jest.replaceProperty(Platform, 'OS', 'android')
  const wake: (() => void)[] = []
  const native = {
    open: jest.fn(() => new Promise<boolean>(() => {})),
    dismiss: jest.fn(async () => {}),
    wakeAfter: jest.fn(() => new Promise<void>(resolve => { wake.push(resolve) })),
  }
  jest.mocked(requireOptionalNativeModule).mockReturnValue(native)
  const client = await show(401, 401, device, 429, 200, 200)
  await fireEvent.press(await screen.findByText('Production'))
  await fireEvent.press(await screen.findByText('Sign in'))
  expect(native.open).toHaveBeenCalledWith(device.code)
  expect(native.wakeAfter).toHaveBeenCalledWith(1000)
  expect(browser.openAuthSessionAsync).not.toHaveBeenCalled()
  const polls = () => client.mock.calls.filter(([path]) => path.endsWith('/poll')).length
  jest.setSystemTime(Date.now() + 1000)
  await act(async () => { wake[0]() })
  expect(polls()).toBe(1)
  expect(native.dismiss).not.toHaveBeenCalled()
  expect(native.wakeAfter).toHaveBeenLastCalledWith(6000)
  await act(async () => { await jest.advanceTimersByTimeAsync(5999) })
  expect(polls()).toBe(1)
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1)
    wake[1]()
  })
  expect(polls()).toBe(2)
  expect(native.dismiss).toHaveBeenCalledTimes(1)
  expect(await screen.findByText('Go online')).toBeTruthy()
})

test.each([
  null,
  { open: (): never => { throw new Error('Missing bridge') } },
  { open: async (): Promise<boolean> => false, wakeAfter: () => new Promise<void>(() => {}) },
])(
  'a phone without ephemeral support leaves a manual option and never launches a shared browser',
  async native => {
    jest.replaceProperty(Platform, 'OS', 'android')
    jest.mocked(requireOptionalNativeModule).mockReturnValue(native)
    const external = jest.spyOn(Linking, 'openURL')
    await show(401, 401, device)
    await fireEvent.press(await screen.findByText('Production'))
    await fireEvent.press(await screen.findByText('Sign in'))
    expect(await screen.findByText(/Private sign-in is unavailable/)).toBeTruthy()
    expect(screen.getByText(device.code)).toBeTruthy()
    expect(external).not.toHaveBeenCalled()
    expect(browser.openAuthSessionAsync).not.toHaveBeenCalled()
    await fireEvent.press(screen.getByText('Cancel'))
    expect(screen.queryByText(device.code)).toBeNull()
  },
)

test('closing the sheet does not authenticate, and retry and cancellation reuse one challenge', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios')
  jest.useFakeTimers()
  jest.mocked(browser.openAuthSessionAsync)
    .mockResolvedValueOnce({ type: 'cancel' } as Awaited<ReturnType<typeof browser.openAuthSessionAsync>>)
    .mockReturnValueOnce(new Promise(() => {}))
  const client = await show(401, 401, device)
  await fireEvent.press(await screen.findByText('Production'))
  await fireEvent.press(await screen.findByText('Sign in'))
  await fireEvent.press(await screen.findByText('Continue sign-in'))
  expect(browser.openAuthSessionAsync).toHaveBeenCalledTimes(2)
  await fireEvent.press(screen.getByText('Cancel'))
  await act(async () => { await jest.advanceTimersByTimeAsync(60_000) })
  expect(client).toHaveBeenCalledTimes(3)
  expect(browser.dismissAuthSession).toHaveBeenCalledTimes(1)
  expect(screen.queryByText('Go online')).toBeNull()
})

test('local uses a Mac verification address and cancels polling when switching environments', async () => {
  const client = await show(401, { ...device, verificationURL: 'http://127.0.0.1:8191/realms/waygon/device' }, 401)
  await fireEvent.press(await screen.findByText('Sign in'))
  expect(await screen.findByText(device.code)).toBeTruthy()
  expect(screen.queryByText('Open browser')).toBeNull()
  await fireEvent.press(screen.getByText('Production'))
  expect(await screen.findByText('Sign in')).toBeTruthy()
  expect(screen.queryByText(device.code)).toBeNull()
  expect(client).toHaveBeenCalledTimes(3)
})

test('a foreign verification address is rejected and a wrong role cannot open Home', async () => {
  await show({ user: { username: 'dispatch', role: 'Dispatcher Admin' } },
    { ...device, verificationURL: 'https://unrelated.example/realms/waygon/device' })
  await fireEvent.press(await screen.findByText('Sign in'))
  expect(await screen.findByText(/Couldn’t start sign-in/)).toBeTruthy()
  expect(screen.queryByText('Go online')).toBeNull()
  expect(screen.queryByText(device.code)).toBeNull()
})

test('examples only run when chosen and each claim reads a fresh result', async () => {
  const race = (winner: string) => ({
    winner, attempts: ['D1', 'D2'].map(driver => ({ driver, claimed: driver === winner })),
  })
  const client = await show(200, profile, {
    drivers: [{ id: 'D1', meters: 1113 }, { id: 'D2', meters: 3340 }],
  }, race('D2'), race('D1'))
  await button('Settings')
  await fireEvent.press(await screen.findByText('Examples'))
  expect(client).toHaveBeenCalledTimes(2)
  expect(client.mock.calls[1][0]).toBe('/api/driver/profile')
  await fireEvent.press(screen.getByText('Find nearby drivers'))
  expect(await screen.findByText(/D1 · 1.11 km/)).toBeTruthy()
  expect(screen.getByText(/D2 · 3.34 km/)).toBeTruthy()
  expect(screen.queryByText(/D3/)).toBeNull()
  await fireEvent.press(screen.getByText('Run a claim race'))
  expect(await screen.findByText('D2 claimed the ride. D1 missed it.')).toBeTruthy()
  await fireEvent.press(screen.getByText('Run a claim race'))
  expect(await screen.findByText('D1 claimed the ride. D2 missed it.')).toBeTruthy()
  await fireEvent.press(screen.getByText('Examples'))
  expect(screen.queryByText(/claimed the ride/)).toBeNull()
  const claim = ['/api/examples/claim', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  }]
  expect(client.mock.calls.slice(2)).toEqual([['/api/examples/nearby', { method: 'GET' }], claim, claim])
})

test('invalid example data can be retried and an expired session returns to sign-in', async () => {
  await show(200, profile, { winner: 'D1', attempts: [
    { driver: 'D1', claimed: true }, { driver: 'D2', claimed: true },
  ] }, 401)
  await button('Settings')
  await fireEvent.press(await screen.findByText('Examples'))
  await fireEvent.press(screen.getByText('Run a claim race'))
  expect(await screen.findByText(/Couldn’t run this example/)).toBeTruthy()
  await fireEvent.press(screen.getByText('Run a claim race'))
  expect(await screen.findByText('Sign in')).toBeTruthy()
  expect(screen.queryByText('Go online')).toBeNull()
})

test('restore can retry an unavailable server and recover an active session', async () => {
  await show(503, 200)
  await fireEvent.press(await screen.findByText('Retry'))
  expect(await screen.findByText('Go online')).toBeTruthy()
})

test('device approval without a usable session never opens Home', async () => {
  await show(401, { ...device, verificationURL: 'http://127.0.0.1:8191/realms/waygon/device' }, 200, 401)
  await fireEvent.press(await screen.findByText('Sign in'))
  expect(await screen.findByText('Retry', {}, { timeout: 3000 })).toBeTruthy()
  expect(screen.queryByText('Go online')).toBeNull()
})

test.each([
  [403, /Use a Driver account/],
  [401, /expired or was declined/],
] as const)('a rejected approval (%s) dismisses the browser and never opens Home', async (status, message) => {
  jest.replaceProperty(Platform, 'OS', 'ios')
  jest.useFakeTimers()
  jest.mocked(browser.openAuthSessionAsync).mockReturnValueOnce(new Promise(() => {}))
  const client = await show(401, 401, device, status)
  await fireEvent.press(await screen.findByText('Production'))
  await fireEvent.press(await screen.findByText('Sign in'))
  await act(async () => { await jest.advanceTimersByTimeAsync(1000) })
  expect(screen.getByText(message)).toBeTruthy()
  expect(browser.dismissAuthSession).toHaveBeenCalledTimes(1)
  expect(screen.queryByText('Go online')).toBeNull()
  await act(async () => { await jest.advanceTimersByTimeAsync(5000) })
  expect(client).toHaveBeenCalledTimes(4)
})

test('challenge deadline closes the sheet without polling an expired request', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios')
  jest.useFakeTimers()
  jest.mocked(browser.openAuthSessionAsync).mockReturnValueOnce(new Promise(() => {}))
  const client = await show(401, 401, { ...device, interval: 15, expiresIn: 10 })
  await fireEvent.press(await screen.findByText('Production'))
  await fireEvent.press(await screen.findByText('Sign in'))
  await act(async () => { await jest.advanceTimersByTimeAsync(10_000) })
  expect(screen.getByText(/expired or was declined/)).toBeTruthy()
  expect(browser.dismissAuthSession).toHaveBeenCalledTimes(1)
  expect(client).toHaveBeenCalledTimes(3)
})

test('off-shift use periodically validates the session, without any idle polling or logout on an outage', async () => {
  jest.useFakeTimers()
  Object.assign(AppState, { currentState: 'active' })
  const client = await show(200, 200, 503, 403)
  const useHome = () => fireEvent(screen.getByText('Go online'), 'touchStart')
  await screen.findByText('Go online')
  await useHome()
  expect(client).toHaveBeenCalledTimes(1)
  expect(client.mock.calls[0][1].headers).toEqual({ 'Waygon-Driver-Activity': 'foreground' })
  await act(async () => { await jest.advanceTimersByTimeAsync(6 * 60_000) })
  expect(client).toHaveBeenCalledTimes(1)
  await useHome()
  await useHome()
  expect(client).toHaveBeenCalledTimes(2)
  expect(client.mock.calls[1][1].headers).toEqual({ 'Waygon-Driver-Activity': 'foreground' })
  await act(async () => { await jest.advanceTimersByTimeAsync(5 * 60_000) })
  await useHome()
  expect(client).toHaveBeenCalledTimes(3)
  expect(screen.getByText('Go online')).toBeTruthy()
  await act(async () => { await jest.advanceTimersByTimeAsync(30_000) })
  await useHome()
  expect(client).toHaveBeenCalledTimes(4)
  expect(screen.queryByText('Go online')).toBeNull()
  expect(screen.getByText(/Your session ended/)).toBeTruthy()
  expect(screen.getByText('Sign in')).toBeTruthy()
})

test('a background launch and idle timers do not renew the driver session', async () => {
  jest.useFakeTimers()
  Object.assign(AppState, { currentState: 'background' })
  const client = await show(200)
  await screen.findByText('Go online')
  expect(client.mock.calls[0][1].headers).toBeUndefined()
  await act(async () => { await jest.advanceTimersByTimeAsync(6 * 60_000) })
  await fireEvent(screen.getByText('Go online'), 'touchStart')
  expect(client).toHaveBeenCalledTimes(1)
})
