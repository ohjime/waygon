import type { Send } from '../clients/http'
import type { components, paths } from '../generated/api'
import { RideFailure } from '../models/rides'
import type { Permissions } from '../models/driver'

type Wire = components['schemas']
export const workPath = '/api/driver/work' satisfies keyof paths
export const presencePath = '/api/driver/presence' satisfies keyof paths
export const validID = (value: string) => typeof value === 'string' && /^RES-OW[0-9]{1,24}$/.test(value)
export function validPermissions(p: Permissions) {
  const flags = [
    'viewJobs',
    'acceptJobs',
    'viewDestination',
    'viewPricing',
    'viewCommission',
    'editPricing',
    'addSurcharges',
    'addTip',
    'markEnRoute',
    'updateDetails',
    'cancel',
    'reject',
    'cash',
    'external',
    'invoice',
    'anyVehicle',
    'requireVehicle',
  ] as const satisfies readonly (keyof Permissions)[]
  return (
    p &&
    flags.every((k) => typeof p[k] === 'boolean') &&
    Number.isSafeInteger(p.radiusKm) &&
    Number.isSafeInteger(p.windowHours)
  )
}

export function driverRequest(send: Send) {
  return async function request<T>(path: string, body?: object, method: 'POST' | 'PUT' = 'POST'): Promise<T> {
    let response
    try {
      response = await send(
        path,
        body === undefined
          ? { method: 'GET' }
          : {
              method,
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
            },
      )
    } catch {
      throw new RideFailure('offline')
    }
    if (response.status === 401) throw new RideFailure('expired')
    if (response.status === 403) {
      // Retain the shift only if Go verified this account and specifically
      // reported an expired heartbeat. Unknown or non-JSON denials sign out.
      if (path !== workPath && path !== presencePath) {
        const problem: Wire['ErrorModel'] | null = await response.json().catch(() => null)
        if (problem?.type === 'urn:waygon:driver-offline') throw new RideFailure('shift')
      }
      throw new RideFailure('expired')
    }
    if (response.status === 409 && path === presencePath) throw new RideFailure('shift')
    if (response.status === 404 && (path === workPath || path === presencePath))
      throw new RideFailure('unsupported')
    if (response.status === 409 || response.status === 404) throw new RideFailure('conflict')
    if (response.status === 422 || response.status === 400) {
      if (response.status === 422 && path.endsWith('/progress')) throw new RideFailure('clock')
      const data: Wire['ErrorModel'] | null = await response.json().catch(() => null)
      const detail = typeof data?.detail === 'string' && data.detail.length <= 240 ? data.detail : ''
      throw new RideFailure('rejected', detail)
    }
    if (!response.ok)
      throw new RideFailure(response.status >= 500 || response.status === 429 ? 'server' : 'rejected')
    try {
      return await response.json()
    } catch {
      throw new RideFailure('invalid')
    }
  }
}
