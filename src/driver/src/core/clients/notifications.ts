import Constants from 'expo-constants'
import { PermissionsAndroid, Platform } from 'react-native'
import type { Mode } from '../models/connection'
import type { Platform as Phone } from '../models/driver'

// Keep the native module out of the Expo Go execution path. Registration
// happens only after a tap or restoration of a previously opted-in session.
export function createNotifications(mode: Mode) {
  const os = Platform.OS
  const platform: Phone | undefined =
    mode === 'production' &&
    Constants.executionEnvironment !== 'storeClient' &&
    (os === 'android' || os === 'ios') &&
    Constants.expoConfig?.extra?.waygonPush?.[os] === true
      ? os
      : undefined

  async function sdk() {
    if (!platform) throw new Error('Use a configured native build.')
    return import('@react-native-firebase/messaging')
  }
  async function token(ask: boolean) {
    const f = await sdk()
    const m = f.getMessaging()
    if (platform === 'android' && Number(Platform.Version) >= 33) {
      const name = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS
      if (
        !(await PermissionsAndroid.check(name)) &&
        (!ask || (await PermissionsAndroid.request(name)) !== PermissionsAndroid.RESULTS.GRANTED)
      )
        return ''
    } else if (platform === 'ios') {
      const permission = ask ? await f.requestPermission(m) : await f.hasPermission(m)
      if (permission !== f.AuthorizationStatus.AUTHORIZED && permission !== f.AuthorizationStatus.PROVISIONAL)
        return ''
      if (!f.isDeviceRegisteredForRemoteMessages(m)) await f.registerDeviceForRemoteMessages(m)
    }
    return f.getToken(m)
  }
  return {
    platform,
    token,
    async listen(refresh: () => void, rotate: (token: string) => void) {
      const f = await sdk(),
        m = f.getMessaging()
      const stop = [
        f.onMessage(m, () => refresh()),
        f.onNotificationOpenedApp(m, () => refresh()),
        f.onTokenRefresh(m, rotate),
      ]
      return () => stop.forEach((fn) => fn())
    },
    async forget() {
      const f = await sdk(),
        m = f.getMessaging()
      await f.deleteToken(m)
      if (platform === 'ios' && f.isDeviceRegisteredForRemoteMessages(m))
        await f.unregisterDeviceForRemoteMessages(m)
    },
  }
}
