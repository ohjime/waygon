export type User = { email: string; role: 'Dispatcher Admin' | 'Driver' }
export type Credentials = { email: string; password: string }
export type Session =
  | { status: 'checking' | 'signedOut' | 'unavailable' }
  | { status: 'signedIn'; user: User }

export type Failure = 'rejected' | 'limited' | 'unavailable'
export type Result = { user: User } | { error: Failure }
