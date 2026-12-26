// The HTTP playground deliberately lets the user choose an operation.
export type GreetingRequest =
  | { method: 'GET' | 'HEAD' | 'DELETE' | 'OPTIONS' }
  | { method: 'POST' | 'PATCH'; body: { name: string } }
  | { method: 'PUT'; body: { word: string; name: string } }

export type SocketEvents = {
  opened(): void
  received(message: string): void
  closed(code: number): void
}
