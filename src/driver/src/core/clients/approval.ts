import { requireOptionalNativeModule } from 'expo'
import * as WebBrowser from 'expo-web-browser'
import { Platform } from 'react-native'
import type { Device } from '../models/connection'

type AndroidSignIn = {
  open(code: string): Promise<boolean>
  dismiss(): Promise<void>
  wakeAfter(milliseconds: number): Promise<void>
}

export type ApprovalSheet = {
  // A closed sheet only tells us that the browser was shown. Go verifies approval.
  closed: Promise<boolean>
  dismiss(): void
  wakeAfter?(milliseconds: number): Promise<void>
}

export function openApprovalSheet(device: Device): ApprovalSheet | null {
  if (device.verificationURL !== 'https://auth.waygon.dev/realms/waygon/device' ||
      !/^[a-zA-Z0-9-]{4,32}$/.test(device.code)) return null
  if (Platform.OS === 'android') {
    // Expo Go does not include this module. Never fall back to shared cookies.
    const native = requireOptionalNativeModule<AndroidSignIn>('WaygonSignIn')
    if (!native) return null
    return {
      closed: native.open(device.code),
      dismiss: () => { void native.dismiss().catch(() => {}) },
      wakeAfter: (milliseconds) => native.wakeAfter(milliseconds),
    }
  }
  if (Platform.OS === 'ios') {
    const url = device.verificationURL + '?user_code=' + encodeURIComponent(device.code)
    return {
      closed: WebBrowser.openAuthSessionAsync(url, null, { preferEphemeralSession: true }).then(() => true),
      dismiss: () => WebBrowser.dismissAuthSession(),
    }
  }
  return null
}
