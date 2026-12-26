import Constants from 'expo-constants'

const production = 'https://api.waygon.dev'

function localOrigin() {
  const host = Constants.expoConfig?.hostUri
  if (!__DEV__ || !host || !/^[a-zA-Z0-9.-]+:\d+$/.test(host)) {
    throw new Error('Start the local app with Expo Go on the same Wi-Fi.')
  }
  return 'http://' + host
}

export function createNativeClient(mode: 'local' | 'production') {
  return async (path: string, options: RequestInit): Promise<Response> => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 10_000)
    try {
      const local = __DEV__ && mode === 'local'
      const origin = local ? localOrigin() : production
      return await fetch(origin + path, {
        ...options,
        credentials: 'include',
        headers: local ? { ...options.headers, 'X-Waygon': 'expo-go' } : options.headers,
        signal: controller.signal,
      })
    } finally {
      clearTimeout(timeout)
    }
  }
}

export type Send = ReturnType<typeof createNativeClient>
