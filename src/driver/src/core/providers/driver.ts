import type { createNotifications } from '../clients/notifications'
import type { Send } from '../clients/http'
import type { components, paths } from '../generated/api'
import { RideFailure } from '../models/rides'
import { driverRequest, validID, validPermissions } from './request'

type Wire = components['schemas']
const endpoints = {
  profile: '/api/driver/profile',
  history: '/api/driver/history',
  push: '/api/driver/push',
  thread: '/api/driver/rides/{id}/thread',
  messages: '/api/driver/rides/{id}/messages',
  rating: '/api/driver/rides/{id}/rating',
} as const satisfies Record<string, keyof paths>

function ride(path: string, id: string) {
  if (!validID(id)) throw new RideFailure('invalid')
  return path.replace('{id}', id)
}

export function createDriverProvider(
  send: Send,
  requestId: () => string,
  notifications: ReturnType<typeof createNotifications>,
) {
  const request = driverRequest(send)
  async function save(
    path: string,
    body: Wire['PostMessage'] | Wire['PostRating'] | Wire['UpdateProfile'],
    method: 'PUT' | 'POST',
  ) {
    const saved: Wire['Saved'] = await request(path, body, method)
    if (!saved?.id || !Number.isSafeInteger(saved.version)) throw new RideFailure('invalid')
    return saved
  }
  async function push(body?: Wire['DeviceRegistration']) {
    const result: Wire['Registration'] = await request(endpoints.push, body, 'PUT')
    if (!result || ![result.delivery, result.registered, result.available].every((v) => typeof v === 'boolean'))
      throw new RideFailure('invalid')
    return result
  }
  return {
    requestId,
    notifications,
    async profile() {
      const data: Wire['DriverProfile'] = await request(endpoints.profile)
      if (
        !data?.id ||
        !Number.isSafeInteger(data.version) ||
        !data.contact?.name ||
        !['system', 'google', 'waze'].includes(data.preferences?.navigation) ||
        !validPermissions(data.permissions) ||
        !Array.isArray(data.vehicles) ||
        data.vehicles.some((v) => !v?.id || !v.name)
      )
        throw new RideFailure('invalid')
      return data
    },
    update: (body: Wire['UpdateProfile']) => save(endpoints.profile, body, 'PUT'),
    async history(offset: number) {
      if (!Number.isSafeInteger(offset) || offset < 0) throw new RideFailure('invalid')
      const data: Wire['History'] = await request(endpoints.history + '?offset=' + offset)
      if (
        !Array.isArray(data?.rides) ||
        typeof data.more !== 'boolean' ||
        data.rides.some((r) => !r || !validID(r.id) || !Number.isFinite(Date.parse(r.pickupAt)) ||
          (r.stars !== undefined && (!Number.isInteger(r.stars) || r.stars < 1 || r.stars > 5)))
      )
        throw new RideFailure('invalid')
      return data
    },
    async thread(id: string) {
      const data: Wire['Thread'] = await request(ride(endpoints.thread, id))
      if (
        !Array.isArray(data?.messages) ||
        !Array.isArray(data.ratings) ||
        data.messages.some((m) => !m || typeof m.body !== 'string' || !Number.isSafeInteger(m.id))
      )
        throw new RideFailure('invalid')
      return data
    },
    message: (id: string, body: Wire['PostMessage']) => save(ride(endpoints.messages, id), body, 'POST'),
    rate: (id: string, body: Wire['PostRating']) => save(ride(endpoints.rating, id), body, 'POST'),
    push,
  }
}

export type DriverProvider = ReturnType<typeof createDriverProvider>
