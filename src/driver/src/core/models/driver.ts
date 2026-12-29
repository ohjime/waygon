import type { Ride } from './rides'

export const maxStops = 8

export type Permissions = {
  viewJobs: boolean
  acceptJobs: boolean
  viewDestination: boolean
  viewPricing: boolean
  viewCommission: boolean
  editPricing: boolean
  addSurcharges: boolean
  addTip: boolean
  markEnRoute: boolean
  updateDetails: boolean
  cancel: boolean
  reject: boolean
  cash: boolean
  external: boolean
  invoice: boolean
  anyVehicle: boolean
  requireVehicle: boolean
  radiusKm: number
  windowHours: number
}

export type Point = { latitude: number; longitude: number }
export type Stop = { address: string; point?: Point; placeId?: string }
export type Navigation = 'system' | 'google' | 'waze'
export type Preferences = {
  navigation: Navigation
  reminders: boolean
  emailAlerts?: boolean
  vehicleId?: string
}
export type Profile = {
  id: string
  version: number
  username: string
  company: string
  companyPhone: string
  reminderMinutes: number
  contact: { name: string; lastName?: string; phone?: string; email?: string }
  permissions: Permissions
  preferences: Preferences
  vehicles: { id: string; name: string; capacity: number }[]
}
export type ChangeTrip =
  | { action: 'reject' | 'cancel' | 'stop' }
  | { action: 'update'; destination: string; stops: Stop[]; notes: string }
export type Charges = {
  subtotal: number
  discount: number
  waiting: number
  surcharges: number
  tax: number
  tolls: number
  tip: number
  total: number
}
export type Adjustment = {
  count?: number
  feeChanges?: { index: number; amount: number }[]
  extra?: { label: string; amount: number; taxable: boolean }
  fareCents?: number
  tipCents?: number
  tolls?: number
  waitingMinutes?: number
}
export type HistoryItem = {
  id: string
  pickupAt: string
  method: string
  progress: string
  service: string
  total?: number
  commission?: number
  rated: boolean
  stars?: number
  comment: string
}
export type History = { more: boolean; rides: HistoryItem[] }
export type Messages = {
  messages: { at: string; fromDriver: boolean; body: string; id: number }[]
  ratings: { at: string; byDriver: boolean; stars: number; comment: string }[]
}
export type PushStatus = { registered: boolean; available: boolean; delivery: boolean }
export type Platform = 'ios' | 'android'

export function allowedToClose(ride: Ride, p: Permissions) {
  if (ride.progress !== 'completed' || ride.reviewFare) return false
  if ((ride.driverMeter && (!p.viewPricing || !p.editPricing)) || (ride.confirmPassengers && !p.viewPricing))
    return false
  if (ride.payment === 'Cash') return p.cash && p.viewPricing
  if (ride.payment === 'Invoice') return p.invoice
  return ride.payment === 'External' && p.external
}

export function money(cents: number) {
  return (cents < 0 ? '−$' : '$') + (Math.abs(cents) / 100).toFixed(2)
}
// Never send passenger metadata or the full itinerary to a navigation app.
export function navigationURL(stop: Stop, preference: Navigation, platform: string) {
  const coords = stop.point ? stop.point.latitude + ',' + stop.point.longitude : ''
  const query = encodeURIComponent(coords || stop.address.trim())
  if (preference === 'waze')
    return 'https://www.waze.com/ul?' + (coords ? 'll=' : 'q=') + query + '&navigate=yes'
  if (preference === 'system' && platform === 'ios')
    return 'https://maps.apple.com/?daddr=' + query + '&dirflg=d'
  const place = stop.placeId ? '&destination_place_id=' + encodeURIComponent(stop.placeId) : ''
  return (
    'https://www.google.com/maps/dir/?api=1&destination=' +
    query +
    place +
    '&travelmode=driving&dir_action=navigate'
  )
}

export function telephone(number: string) {
  const digits = number.replace(/\D/g, '')
  if (digits.length < 7 || digits.length > 15) return undefined
  return 'tel:' + (number.trim().startsWith('+') ? '+' : '') + digits
}
