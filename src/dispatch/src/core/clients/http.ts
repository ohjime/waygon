// Go exchanges credentials with Keycloak. Dispatch only sends same-origin cookies.
export function browserClient(path: string, options: RequestInit) {
  return fetch(path, {
    ...options,
    credentials: 'same-origin',
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  })
}
