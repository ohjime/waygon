import type { Session } from '../models/connection'
import type { createAuthProvider } from '../providers/auth'

export function createAuthRepository(provider: ReturnType<typeof createAuthProvider>) {
  return {
    async session(foreground = false): Promise<Session> {
      try {
        const user = await provider.identity(foreground)
        return user?.role === 'Driver' ? 'signedIn' : 'signedOut'
      } catch {
        return 'unavailable'
      }
    },
    start: provider.start,
    poll: provider.poll,
    logout: provider.logout,
  }
}

export type AuthRepository = ReturnType<typeof createAuthRepository>
