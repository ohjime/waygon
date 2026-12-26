import { Linking, Platform } from 'react-native'
import type { Navigation, Stop } from '../models/driver'
import { navigationURL, telephone } from '../models/driver'

export async function navigate(stop: Stop, preference: Navigation) {
  if (!stop.address.trim() && !stop.point) throw new Error('No destination')
  await Linking.openURL(navigationURL(stop, preference, Platform.OS))
}

export async function dial(phone: string) {
  const url = telephone(phone)
  if (!url) throw new Error('No phone number')
  await Linking.openURL(url)
}
