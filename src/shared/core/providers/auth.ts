import type { HttpClient } from '../clients/http.ts'
import type { Credentials, Failure } from '../models/auth.ts'

export type IdentityResponse = { email: string; role: string } | Failure

function post(body: object): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }
}

export function createAuthProvider(send: HttpClient) {
  async function readIdentity(path: 'login' | 'session', options: RequestInit): Promise<IdentityResponse> {
    try {
      const response = await send('/api/auth/' + path, options)
      if (response.status === 401 || (response.status === 400 && path === 'login')) return 'rejected'
      if (response.status === 429) return 'limited'
      if (!response.ok) return 'unavailable'
      const { user } = await response.json()
      if (typeof user?.email === 'string' && user.email && typeof user.role === 'string') {
        return { email: user.email, role: user.role }
      }
    } catch {
      // Never pass credentials, network errors or raw server messages to a screen.
    }
    return 'unavailable'
  }

  return {
    session: () => readIdentity('session', { method: 'GET' }),
    login: ({ email, password }: Credentials) => readIdentity('login', post({ email, password })),
    async logout(): Promise<boolean> {
      try {
        const response = await send('/api/auth/logout', post({}))
        return response.status === 204 || response.status === 401
      } catch {
        return false
      }
    },
  }
}

export type AuthProvider = ReturnType<typeof createAuthProvider>
