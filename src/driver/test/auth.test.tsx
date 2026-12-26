import { render, fireEvent, screen } from '@testing-library/react-native'
import { Linking } from 'react-native'
import { App } from '../src/app/App'
import { createRepositories, initialMode } from '../src/app/bootstrap'
import { createNativeClient } from '../src/core/clients/http'

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default)
jest.mock('expo-constants', () => ({ expoConfig: { hostUri: '192.0.2.10:8081' } }))

const identity = { user: { username: 'driver', role: 'Driver' } }
const device = {
  code: 'ABCD-1234', interval: 1, expiresIn: 180,
  verificationURL: 'https://auth.waygon.dev/realms/waygon/device',
}

afterEach(() => { jest.restoreAllMocks() })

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
    expect.objectContaining({ credentials: 'include', headers: { 'X-Waygon': 'expo-go' } }))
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

test('approval opens only the Waygon browser, checks the API session and allows logout retry', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined)
  const client = await show(401, 401, device, 200, 200, 503, 204)
  await fireEvent.press(await screen.findByText('Production'))
  await fireEvent.press(await screen.findByText('Sign in'))
  expect(await screen.findByText(device.code)).toBeTruthy()
  await fireEvent.press(screen.getByText('Open browser'))
  expect(open).toHaveBeenCalledWith(device.verificationURL + '?user_code=ABCD-1234')
  expect(await screen.findByText('Home', {}, { timeout: 3000 })).toBeTruthy()
  expect(screen.getByText('Signed in to api.waygon.dev')).toBeTruthy()
  expect(screen.queryByText('Examples')).toBeNull()
  await fireEvent.press(screen.getByText('Sign out'))
  expect(await screen.findByText(/try again/i)).toBeTruthy()
  await fireEvent.press(screen.getByText('Sign out'))
  expect(await screen.findByText('Sign in')).toBeTruthy()
  expect(client.mock.calls.map(([path]) => path)).toEqual([
    '/api/auth/session', '/api/auth/session', '/api/auth/device', '/api/auth/device/poll',
    '/api/auth/session', '/api/auth/logout', '/api/auth/logout',
  ])
  expect(client.mock.calls[2][1].body).toEqual('{}')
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
  expect(screen.queryByText('Home')).toBeNull()
  expect(screen.queryByText(device.code)).toBeNull()
})

test('examples only run when chosen and each claim reads a fresh result', async () => {
  const race = (winner: string) => ({
    winner, attempts: ['D1', 'D2'].map(driver => ({ driver, claimed: driver === winner })),
  })
  const client = await show(200, {
    drivers: [{ id: 'D1', meters: 1113 }, { id: 'D2', meters: 3340 }],
  }, race('D2'), race('D1'))
  await fireEvent.press(await screen.findByText('Examples'))
  expect(client).toHaveBeenCalledTimes(1)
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
  expect(client.mock.calls.slice(1)).toEqual([['/api/examples/nearby', { method: 'GET' }], claim, claim])
})

test('invalid example data can be retried and an expired session returns to sign-in', async () => {
  await show(200, { winner: 'D1', attempts: [
    { driver: 'D1', claimed: true }, { driver: 'D2', claimed: true },
  ] }, 401)
  await fireEvent.press(await screen.findByText('Examples'))
  await fireEvent.press(screen.getByText('Run a claim race'))
  expect(await screen.findByText(/Couldn’t run this example/)).toBeTruthy()
  await fireEvent.press(screen.getByText('Run a claim race'))
  expect(await screen.findByText('Sign in')).toBeTruthy()
  expect(screen.queryByText('Home')).toBeNull()
})

test('restore can retry an unavailable server and recover an active session', async () => {
  await show(503, 200)
  await fireEvent.press(await screen.findByText('Retry'))
  expect(await screen.findByText('Home')).toBeTruthy()
})

test('device approval without a usable session never opens Home', async () => {
  await show(401, { ...device, verificationURL: 'http://127.0.0.1:8191/realms/waygon/device' }, 200, 401)
  await fireEvent.press(await screen.findByText('Sign in'))
  expect(await screen.findByText('Retry', {}, { timeout: 3000 })).toBeTruthy()
  expect(screen.queryByText('Home')).toBeNull()
})
