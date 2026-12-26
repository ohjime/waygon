// The browser handles the HttpOnly cookie. React only receives the user identity.
export type User = { email: string; role: 'Dispatcher Admin' }
export type Credentials = { email: string; password: string }
export type Session =
  | { status: 'checking' | 'signedOut' | 'unavailable' }
  | { status: 'signedIn'; user: User }

export type Failure = 'rejected' | 'limited' | 'unavailable'
export type Result = { user: User } | { error: Failure }

export function restoredSession(result: Result): Session {
  if ('user' in result) return { status: 'signedIn', user: result.user }
  return { status: result.error === 'rejected' ? 'signedOut' : 'unavailable' }
}

async function request(path: string, options: RequestInit): Promise<Result> {
  try {
    const response = await fetch(path, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
      ...options,
    })
    if (response.status === 401 || (response.status === 400 && options.method === 'POST')) return { error: 'rejected' }
    if (response.status === 429) return { error: 'limited' }
    if (response.ok) {
      const { user } = await response.json()
      if (user?.role === 'Dispatcher Admin' && typeof user.email === 'string' && user.email) {
        return { user: { email: user.email, role: user.role } }
      }
    }
  } catch {
    // Neither server messages nor credentials should be echoed to the screen.
  }
  return { error: 'unavailable' }
}

export const authRepository = {
  session: () => request('/api/auth/session', {}),
  login: ({ email, password }: Credentials) =>
    request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim(), password }),
    }),
  async logout(): Promise<boolean> {
    try {
      const response = await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        signal: AbortSignal.timeout(10_000),
      })
      return response.status === 204 || response.status === 401
    } catch {
      return false
    }
  },
}
