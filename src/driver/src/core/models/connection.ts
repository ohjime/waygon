export const modes = ['mock', 'local', 'production'] as const
export type Mode = typeof modes[number]
export const labels = {
  mock: 'Mock',
  local: 'Local',
  production: 'Production',
} as const

export type Session = 'checking' | 'signedOut' | 'signedIn' | 'unavailable' | 'localLogout' | 'expired'
export type Device = { code: string; verificationURL: string; interval: number; expiresIn: number }
