import type { browserClient } from '../clients/http.ts'
import type { Logout } from '../models/auth.ts'

export function createAuthProvider(send: typeof browserClient) {
  return {
    async session() {
      try {
        const response = await send('/api/auth/session', { method: 'GET' })
        if (response.status === 401 || response.status === 403) return null
        if (!response.ok) return undefined
        const { user } = await response.json()
        if (typeof user?.username === 'string' && user.username && typeof user.role === 'string') {
          return { username: String(user.username), role: String(user.role) }
        }
      } catch {
        // Avoid leaking response text or network errors to the screen.
      }
      return undefined
    },
    async logout(): Promise<Logout> {
      try {
        const response = await send('/api/auth/logout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        })
        if (response.status === 204 || response.status === 401) return 'done'
        if (response.status === 200 && (await response.json()).ssoEnded === false) return 'localOnly'
      } catch {
        // A connection failure is not confirmation of logout.
      }
      return 'failed'
    },
  }
}
