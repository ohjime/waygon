import { render, fireEvent, screen } from '@testing-library/react-native'
import { App } from '../src/app/App'
import { createRepositories } from '../src/app/bootstrap'

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default)

const identity = { user: { email: 'driver@example.test', role: 'Driver' } }

async function show(...responses: (number | object)[]) {
  const client = jest.fn(async (_path: string, _options: RequestInit) => {
    const response = responses.shift()
    if (response === undefined) throw new Error('No response queued')
    if (typeof response === 'object') return new Response(JSON.stringify(response), { status: 200 })
    const status = response
    return new Response(status === 200 ? JSON.stringify(identity) : null, { status })
  })
  await render(<App repositories={createRepositories(client)} />)
  return client
}

test('sign-in uses the shared provider, clears a rejected password and retries logout', async () => {
  const client = await show(401, 401, 200, 200, 503, 204)
  const email = await screen.findByLabelText('Email address')
  const password = screen.getByLabelText('Password')
  const button = screen.getByRole('button', { name: 'Sign in' })
  expect(button).toBeDisabled()
  expect(screen.getByText('Open Wagon Driver')).toBeTruthy()
  expect(screen.getByText('Driver sign in')).toBeTruthy()
  await fireEvent.changeText(email, ' driver@example.test ')
  await fireEvent.changeText(password, 'wrong')
  await fireEvent.press(button)
  expect(await screen.findByText(/incorrect/i)).toBeTruthy()
  expect(password.props.value).toBe('')
  expect(email.props.value).toBe(' driver@example.test ')
  await fireEvent.changeText(password, 'synthetic')
  await fireEvent.press(button)
  expect(await screen.findByText('Home')).toBeTruthy()
  expect(screen.queryByText('Find nearby drivers')).toBeNull()
  expect(JSON.parse(String(client.mock.calls[2][1].body))).toEqual({
    email: identity.user.email, password: 'synthetic',
  })
  await fireEvent.press(screen.getByText('Sign out'))
  expect(await screen.findByText(/try again/i)).toBeTruthy()
  await fireEvent.press(screen.getByText('Sign out'))
  expect(await screen.findByLabelText('Email address')).toBeTruthy()
  expect(client.mock.calls.map(([path]) => path)).toEqual([
    '/api/auth/session', '/api/auth/login', '/api/auth/login', '/api/auth/session', '/api/auth/logout', '/api/auth/logout',
  ])
})

test('a dispatcher cookie leaves the driver sign-in form available', async () => {
  await show({ user: { email: 'dispatcher@example.test', role: 'Dispatcher Admin' } })
  expect(await screen.findByLabelText('Email address')).toBeTruthy()
  expect(screen.queryByText('Home')).toBeNull()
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
  expect(await screen.findByLabelText('Email address')).toBeTruthy()
  expect(screen.queryByText('Home')).toBeNull()
})

test('restore can retry an unavailable server and recover an active session', async () => {
  await show(503, 200)
  await fireEvent.press(await screen.findByText('Retry'))
  expect(await screen.findByText('Home')).toBeTruthy()
})

test('a successful POST without a usable session never opens Home', async () => {
  await show(401, 200, 401)
  await fireEvent.changeText(await screen.findByLabelText('Email address'), identity.user.email)
  await fireEvent.changeText(screen.getByLabelText('Password'), 'synthetic')
  await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }))
  expect(await screen.findByText('Retry')).toBeTruthy()
  expect(screen.queryByText('Home')).toBeNull()
  expect(screen.queryByText('synthetic')).toBeNull()
})
