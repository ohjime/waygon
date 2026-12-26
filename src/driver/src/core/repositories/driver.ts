import type { DriverProvider } from '../providers/driver'
import type { Profile, History, Messages, Platform, PushStatus } from '../models/driver'
import { RideFailure } from '../models/rides'

export function createDriverRepository(provider: DriverProvider) {
  return {
    requestId: provider.requestId,
    notifications: provider.notifications,
    profile: (): Promise<Profile> => provider.profile(),
    async update(profile: Profile, requestId: string) {
      const { id, version, preferences, contact } = profile
      const saved = await provider.update({
        id,
        version,
        requestId,
        preferences,
        firstName: contact.name.trim(),
        lastName: contact.lastName?.trim(),
        phone: contact.phone?.trim(),
      })
      if (saved.id !== id || saved.version !== version + 1) throw new RideFailure('invalid')
      return { ...profile, version: saved.version }
    },
    history: (offset: number): Promise<History> => provider.history(offset),
    async messages(id: string, driverId: string): Promise<Messages> {
      const { messages, ratings } = await provider.thread(id)
      if (messages.some((m) => m.driverId !== driverId)) throw new RideFailure('expired')
      return {
        messages: messages.map(({ at, fromDriver, body, id }) => ({ at, fromDriver, body, id })).reverse(),
        ratings,
      }
    },
    async message(id: string, driverId: string, text: string, requestId: string) {
      await provider.message(id, { driverId, body: text.trim(), requestId })
    },
    async rate(id: string, driverId: string, stars: number, comment: string, requestId: string) {
      await provider.rate(id, { driverId, stars, comment: comment.trim(), requestId })
    },
    push: (): Promise<PushStatus> => provider.push(),
    register: (driverId: string, platform: Platform, token: string): Promise<PushStatus> =>
      provider.push({ driverId, platform, token }),
  }
}
export type DriverRepository = ReturnType<typeof createDriverRepository>
