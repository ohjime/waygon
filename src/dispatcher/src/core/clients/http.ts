import type { HttpClient } from '@open-wagon/shared/core/clients/http'

// The browser manages the HttpOnly cookie for same-origin requests.
export const browserClient: HttpClient = (path, options) =>
  fetch(path, {
    ...options,
    credentials: 'same-origin',
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  })
