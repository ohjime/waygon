import type { Session } from '../models/auth.ts'
import type { createAuthProvider } from '../providers/auth.ts'

export function createAuthRepository(provider: ReturnType<typeof createAuthProvider>) {
  return {
    async session(): Promise<Session> {
      const user = await provider.session()
      if (user === undefined) return 'unavailable'
      return user?.role === 'Dispatcher Admin' ? 'signedIn' : 'signedOut'
    },
    logout: provider.logout,
  }
}
