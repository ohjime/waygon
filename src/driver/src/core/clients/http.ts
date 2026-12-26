import Constants from 'expo-constants'
import type { HttpClient } from '@open-wagon/shared/core/clients/http'

// Expo Go knows the Mac's LAN address from the QR code. Never bake it into a build.
function origin() {
  const host = Constants.expoConfig?.hostUri
  if (!__DEV__ || !host) throw new Error('Start the local demo from Expo Go.')
  return 'http://' + host
}

export const nativeClient: HttpClient = async (path, options) => {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10_000)
  try {
    return await fetch(origin() + path, {
      ...options,
      credentials: 'include',
      headers: { ...options.headers, 'X-Open-Wagon': 'expo-go' },
      signal: controller.signal,
    })
  } finally {
    clearTimeout(timeout)
  }
}
