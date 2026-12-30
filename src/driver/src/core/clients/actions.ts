import { Linking, Platform } from 'react-native'
import type { Navigation, Stop } from '../models/driver'
import { navigationURL, telephone } from '../models/driver'

export async function navigate(stop: Stop, preference: Navigation) {
  if (!stop.address.trim() && !stop.point) throw new Error('No destination')
  await Linking.openURL(navigationURL(stop, preference, Platform.OS))
}

// View the selected pin without requesting directions or sending the itinerary.
export async function viewGooglePin(stop: Stop) {
  if (!stop.placeId || !stop.address.trim()) throw new Error('No linked place')
  const query = encodeURIComponent(stop.address.trim())
  await Linking.openURL(
    'https://www.google.com/maps/search/?api=1&query=' + query + '&query_place_id=' + encodeURIComponent(stop.placeId),
  )
}

export async function dial(phone: string) {
  const url = telephone(phone)
  if (!url) throw new Error('No phone number')
  await Linking.openURL(url)
}
