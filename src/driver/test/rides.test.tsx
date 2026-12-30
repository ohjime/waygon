import AsyncStorage from '@react-native-async-storage/async-storage'
import { AppState, type AppStateStatus } from 'react-native'
import { act, render, fireEvent, screen } from '@testing-library/react-native'
import * as Location from 'expo-location'
import { App } from '../src/app/App'
import { createRepositories } from '../src/app/bootstrap'
import type { Send } from '../src/core/clients/http'
import { pickupLabel } from '../src/core/models/pickup'
import { advance, back, button, layoutMap } from './driverUI'
import { signal, signedIn } from './rideFixtures'

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
)
jest.mock('expo-constants', () => ({ expoConfig: { hostUri: '192.0.2.10:8081' } }))

afterEach(async () => {
  await AsyncStorage.clear()
  jest.restoreAllMocks()
  jest.clearAllMocks()
})

const press = async (label: string) => fireEvent.press(await screen.findByText(label))

function appState() {
  const listeners = new Set<(state: AppStateStatus) => void>()
  jest.spyOn(AppState, 'addEventListener').mockImplementation((event, callback) => {
    const change = callback as (state: AppStateStatus) => void
    if (event === 'change') listeners.add(change)
    return {
      remove() {
        listeners.delete(change)
      },
    }
  })
  return (value: AppStateStatus) => act(async () => listeners.forEach((listener) => listener(value)))
}

test('Mock uses no network, disk or real GPS during a full ride, a claim, and going offline', async () => {
  const network = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Offline'))
  await render(<App startMode="mock" />)
  await press('Open mock driver')
  await press('Go online')
  expect(await screen.findByText('Assigned to you · RES-OW1001')).toBeTruthy()
  await button('Dismiss updates')
  await button('Location sharing')
  await press('Share sample location')
  await button('Location sharing on')
  await press('Stop sharing location')
  await press('Northview Centre')
  for (const label of [
    'Mark en route',
    'Mark arrived',
    'Start trip',
    'Complete trip',
  ]) {
    await advance(label)
  }
  await press('Close External billing')
  expect(await screen.findByText(/No payment is taken/)).toBeTruthy()
  await press('Go back')
  await press('Close External billing')
  await press('Confirm external close')
  expect(await screen.findByText('Ready to drive')).toBeTruthy()
  await press('Available')
  await press('Orchard Plaza')
  expect(screen.queryByText('Westlake Clinic')).toBeNull()
  expect(screen.queryByText('555-0100')).toBeNull()
  await fireEvent.press(screen.getAllByText('Claim job')[0])
  await press('Confirm claim')
  await back()
  expect(await screen.findByText('1 RIDE')).toBeTruthy()
  expect(await screen.findByText('Riley Park')).toBeTruthy()
  await press('Go offline')
  await press('Confirm offline')
  expect(await screen.findByText('Go online')).toBeTruthy()
  expect(screen.queryByText('Riley Park')).toBeNull()
  expect(network).not.toHaveBeenCalled()
  expect(AsyncStorage.setItem).not.toHaveBeenCalled()
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled()
})

test('a denied location request is optional and never starts tracking', async () => {
  const server = await signedIn()
  await render(<App startMode="local" connect={(mode) => createRepositories(mode, server)} />)
  await press('Go online')
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled()
  await button('Location sharing')
  await press('Share location')
  expect(await screen.findByText(/Location unavailable/)).toBeTruthy()
  expect(Location.watchPositionAsync).not.toHaveBeenCalled()
  await press('Close')
  await press('Northview Centre')
  await advance('Mark en route')
  expect(await screen.findByLabelText('Mark arrived')).toBeTruthy()
})

test('pickup labels preserve Edmonton midnight and noon', () => {
  expect(pickupLabel('2026-12-25T00:05:00-07:00')).toMatch(/25.*12:05 AM/)
  expect(pickupLabel('2026-12-25T12:05:00-07:00')).toMatch(/25.*12:05 PM/)
})

test('backgrounding the permission sheet never causes a second request after denial', async () => {
  const move = appState()
  const release = signal()
  const server = await signedIn()
  const ask = jest.mocked(Location.requestForegroundPermissionsAsync)
  ask.mockImplementationOnce(async () => {
    await release.promise
    return { granted: false } as Location.LocationPermissionResponse
  })
  await render(<App startMode="local" connect={(mode) => createRepositories(mode, server)} />)
  await press('Go online')
  await button('Location sharing')
  const request = fireEvent.press(await screen.findByText('Share location'))
  await screen.findByText('Requesting…')
  await move('background')
  await act(async () => {
    release.release()
    await request
  })
  await move('active')
  expect(await screen.findByText(/Location unavailable/)).toBeTruthy()
  expect(ask).toHaveBeenCalledTimes(1)
  expect(Location.watchPositionAsync).not.toHaveBeenCalled()
})

test('resuming an active shift counts as foreground use while work and presence reads stay passive', async () => {
  const move = appState()
  const server = await signedIn()
  const send = jest.fn(async (path: string, options: RequestInit) => server(path, options))
  await render(<App startMode="local" connect={(mode) => createRepositories(mode, send)} />)
  await press('Go online')
  await screen.findByText('Northview Centre')
  await move('background')
  await move('active')
  const sessions = send.mock.calls.filter(([path]) => path === '/api/auth/session')
  expect(sessions).toHaveLength(2)
  expect(sessions[1][1].headers).toEqual({ 'Waygon-Driver-Activity': 'foreground' })
  const work = send.mock.calls.filter(([path]) => path.startsWith('/api/driver/'))
  expect(work.length).toBeGreaterThan(0)
  for (const [, options] of work) expect(options.headers ?? {}).not.toHaveProperty('Waygon-Driver-Activity')
})

test('returning to the foreground during startup does not mount another session gate', async () => {
  const move = appState()
  const release = signal()
  const server = await signedIn()
  const send = jest.fn(async (path: string, options: RequestInit) => {
    if (path.endsWith('/presence')) await release.promise
    return server(path, options)
  })
  await render(<App startMode="local" connect={(mode) => createRepositories(mode, send)} />)
  const request = fireEvent.press(await screen.findByText('Go online'))
  await screen.findByText('Connecting…')
  await move('background')
  await move('active')
  await act(async () => {
    release.release()
    await request
  })
  await press('Northview Centre')
  expect(await screen.findByLabelText('Mark en route')).toBeTruthy()
  expect(send.mock.calls.filter(([path]) => path === '/api/auth/session')).toHaveLength(1)
})

test('a late local session cannot open a production shift after switching environments', async () => {
  const release = signal()
  const server = await signedIn()
  await render(
    <App
      startMode="local"
      connect={(mode) =>
        createRepositories(mode, async (path, options) => {
          if (mode !== 'local') return new Response(null, { status: 401 })
          await release.promise
          return server(path, options)
        })
      }
    />,
  )
  await press('Production')
  await act(async () => release.release())
  expect(await screen.findByText('Sign in')).toBeTruthy()
  expect(screen.queryByText('Go online')).toBeNull()
})

test('an approved watch pauses in the background, clears its fix and resumes without a second prompt', async () => {
  const move = appState()
  const server = await signedIn()
  const bodies: { clearLocation: boolean; rememberLocation?: boolean }[] = []
  const remove = jest.fn()
  const permission = { granted: true } as Location.LocationPermissionResponse
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValueOnce(permission)
  jest
    .mocked(Location.getForegroundPermissionsAsync)
    .mockResolvedValueOnce(permission)
    .mockResolvedValueOnce(permission)
  const subscribe = jest.mocked(Location.watchPositionAsync)
  subscribe.mockImplementation(async (_opts, onPosition) => {
    onPosition({ coords: { latitude: 1, longitude: 2 }, timestamp: Date.now() } as Location.LocationObject)
    return { remove }
  })
  const send: Send = async (path, options) => {
    if (path.endsWith('/presence')) bodies.push(JSON.parse(String(options.body)))
    return server(path, options)
  }
  await render(<App startMode="local" connect={(mode) => createRepositories(mode, send)} />)
  await press('Go online')
  await button('Location sharing')
  await press('Share location')
  await screen.findByLabelText('Location sharing on')
  expect(bodies.at(-1)?.clearLocation).toBe(false)
  expect(bodies.at(-1)?.rememberLocation).toBe(true)
  await move('background')
  expect(remove).toHaveBeenCalledTimes(1)
  expect(bodies.at(-1)?.clearLocation).toBe(true)
  expect(bodies.at(-1)?.rememberLocation).toBeUndefined()
  await move('active')
  expect(subscribe).toHaveBeenCalledTimes(2)
  expect(Location.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1)
  expect(bodies.at(-1)?.clearLocation).toBe(false)
  expect(bodies.at(-1)?.rememberLocation).toBe(true)
  await button('Location sharing on')
  await press('Stop sharing location')
  expect(remove).toHaveBeenCalledTimes(2)
  expect(bodies.at(-1)?.clearLocation).toBe(true)
  expect(bodies.at(-1)?.rememberLocation).toBeUndefined()
})

test('a revoked work session signs out, removes private data and stops refreshing', async () => {
  const server = await signedIn()
  let revoked = false
  const send: Send = (path, options) =>
    revoked ? Promise.resolve(new Response(null, { status: 401 })) : server(path, options)
  await render(<App startMode="local" connect={(mode) => createRepositories(mode, send)} />)
  await press('Go online')
  await screen.findByText('Casey Ellis')
  revoked = true
  await button('Refresh')
  expect(await screen.findByText('Sign in')).toBeTruthy()
  expect(screen.queryByText('Casey Ellis')).toBeNull()
  expect(screen.queryByLabelText('Refresh')).toBeNull()
})

test('the shift cannot restart while sign-out is still awaiting a server response', async () => {
  const release = signal()
  const server = await signedIn()
  const send: Send = async (path, options) => {
    if (path.endsWith('/logout')) await release.promise
    return server(path, options)
  }
  await render(<App startMode="local" connect={(mode) => createRepositories(mode, send)} />)
  await press('Go online')
  await button('Settings')
  const logout = fireEvent.press(await screen.findByText('Sign out'))
  await screen.findByText('Ending your shift…')
  expect(screen.queryByText('Go online')).toBeNull()
  expect(screen.queryByText('Casey Ellis')).toBeNull()
  await act(async () => {
    release.release()
    await logout
  })
  expect(await screen.findByText('Sign in')).toBeTruthy()
})

test('showing my car resumes a private watch in the foreground and clears it on Back', async () => {
  const move = appState()
  const permission = { granted: true } as Location.LocationPermissionResponse
  jest.mocked(Location.getForegroundPermissionsAsync)
    .mockResolvedValueOnce({ granted: false } as Location.LocationPermissionResponse)
    .mockResolvedValueOnce(permission)
    .mockResolvedValueOnce(permission)
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValueOnce(permission)
  const remove = jest.fn()
  const watch = jest.mocked(Location.watchPositionAsync)
  watch.mockImplementation(async (_opts, onPosition) => {
    onPosition({ coords: { latitude: 53.53, longitude: -113.5 }, timestamp: Date.now() } as Location.LocationObject)
    return { remove }
  })
  const server = await signedIn()
  const presence: { clearLocation: boolean; location?: unknown; rememberLocation?: boolean }[] = []
  const send: Send = async (path, options) => {
    if (path.endsWith('/presence')) presence.push(JSON.parse(String(options.body)))
    return server(path, options)
  }
  await render(<App startMode="local" connect={(mode) => createRepositories(mode, send)} />)
  await press('Go online')
  await press('Northview Centre')
  await layoutMap()
  await button('Show my location')
  expect(await screen.findByLabelText('Your location')).toBeTruthy()
  expect(watch).toHaveBeenCalledTimes(1)
  await move('background')
  expect(remove).toHaveBeenCalledTimes(1)
  expect(screen.queryByLabelText('Your location')).toBeNull()
  await move('active')
  expect(await screen.findByLabelText('Your location')).toBeTruthy()
  expect(watch).toHaveBeenCalledTimes(2)
  expect(Location.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1)
  await back()
  expect(remove).toHaveBeenCalledTimes(2)
  expect(screen.queryByLabelText('Location sharing on')).toBeNull()
  expect(presence.length).toBeGreaterThan(1)
  expect(presence.every((p) => p.clearLocation && !p.location && !p.rememberLocation)).toBe(true)
})
