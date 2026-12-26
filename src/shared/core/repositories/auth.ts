import type { Credentials, Result, Session, User } from '../models/auth.ts'
import type { AuthProvider, IdentityResponse } from '../providers/auth.ts'

export function restoredSession(result: Result): Session {
  if ('user' in result) return { status: 'signedIn', user: result.user }
  return { status: result.error === 'rejected' ? 'signedOut' : 'unavailable' }
}

function accept(identity: IdentityResponse, role: User['role']): Result {
  if (typeof identity === 'string') return { error: identity }
  if (identity.role !== 'Dispatcher Admin' && identity.role !== 'Driver') return { error: 'unavailable' }
  if (identity.role !== role) return { error: 'rejected' }
  return { user: { email: identity.email, role: identity.role } }
}

export function createAuthRepository(provider: AuthProvider, role: User['role'] = 'Dispatcher Admin') {
  return {
    session: async () => accept(await provider.session(), role),
    login: async ({ email, password }: Credentials) =>
      accept(await provider.login({ email: email.trim(), password }), role),
    logout: provider.logout,
  }
}

export type AuthRepository = ReturnType<typeof createAuthRepository>
