import type { Send } from '../clients/http'
import type { Device, Mode } from '../models/connection'

const post = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }

export function createAuthProvider(send: Send, mode: Mode) {
  return {
    async identity(foreground = false) {
      const response = await send('/api/auth/session', {
        method: 'GET',
        headers: foreground ? { 'Waygon-Driver-Activity': 'foreground' } : undefined,
      })
      if (response.status === 401 || response.status === 403) return null
      if (!response.ok) throw new Error('Session unavailable')
      const { user } = await response.json()
      if (!user?.username || typeof user.username !== 'string' || typeof user.role !== 'string') {
        throw new Error('Invalid session')
      }
      return { username: String(user.username), role: String(user.role) }
    },
    async start(): Promise<Device | null> {
      const response = await send('/api/auth/device', post)
      if (response.status !== 200) throw new Error('Sign-in unavailable')
      if (__DEV__ && mode === 'mock') return null
      const { code, verificationURL, interval, expiresIn } = await response.json()
      const allowed = !__DEV__ || mode === 'production'
        ? verificationURL === 'https://auth.waygon.dev/realms/waygon/device'
        : typeof verificationURL === 'string' && /^http:\/\/127\.0\.0\.1:\d+\/realms\/waygon\/device$/.test(verificationURL)
      if (!allowed || typeof code !== 'string' || !/^[a-zA-Z0-9-]{4,32}$/.test(code) ||
          !Number.isSafeInteger(interval) || interval < 1 || interval > 60 ||
          !Number.isSafeInteger(expiresIn) || expiresIn < 1 || expiresIn > 3600) {
        throw new Error('Invalid sign-in details')
      }
      return { code, verificationURL, interval, expiresIn }
    },
    async poll() {
      const response = await send('/api/auth/device/poll', post)
      switch (response.status) {
        case 200: return 'complete' as const
        case 202: return 'waiting' as const
        case 429: return 'slowDown' as const
        case 403: return 'wrongRole' as const
        case 401: return 'expired' as const
        default: throw new Error('Could not verify sign-in')
      }
    },
    async logout() {
      const response = await send('/api/auth/logout', post)
      if (response.status === 204 || response.status === 401) return 'signedOut' as const
      if (response.status === 200 && (await response.json()).ssoEnded === false) return 'localLogout' as const
      throw new Error('Logout not confirmed')
    },
  }
}
