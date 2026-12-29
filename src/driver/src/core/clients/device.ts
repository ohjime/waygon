import AsyncStorage from '@react-native-async-storage/async-storage'
import { randomUUID } from 'expo-crypto'
import * as Location from 'expo-location'
import type { Fix } from '../models/rides'
import type { Mode } from '../models/connection'

export function createDeviceClient(mode: Mode) {
  const memory = new Map<string, string>()
  const mock = __DEV__ && mode === 'mock'
  const prefix = 'waygon.' + mode + '.progress.v1.'
  return {
    requestId: () => randomUUID(),
    read: async (driverId: string) =>
      mock ? (memory.get(driverId) ?? null) : AsyncStorage.getItem(prefix + driverId),
    async write(driverId: string, value: string) {
      if (mock) memory.set(driverId, value)
      else if (value === '[]') await AsyncStorage.removeItem(prefix + driverId)
      else await AsyncStorage.setItem(prefix + driverId, value)
    },
    async quarantine(driverId: string, expected: string) {
      if (mock) {
        if (memory.get(driverId) !== expected) throw new Error('Updates changed')
        memory.set(driverId + '.unreadable.' + randomUUID(), expected)
        memory.delete(driverId)
        return
      }
      const current = prefix + driverId
      const backup = current + '.unreadable.' + randomUUID()
      await AsyncStorage.setItem(backup, expected)
      if (
        (await AsyncStorage.getItem(backup)) !== expected ||
        (await AsyncStorage.getItem(current)) !== expected
      )
        throw new Error('Updates changed')
      await AsyncStorage.removeItem(current)
    },
    async allowLocation() {
      return mock || (await Location.requestForegroundPermissionsAsync()).granted
    },
    async watch(onPosition: (fix: Fix) => void, failed: () => void, mapOnly = false) {
      if (mock) {
        const sample = () =>
          onPosition({ latitude: 53.5376, longitude: -113.5042, sampledAt: new Date().toISOString() })
        sample()
        const refresh = setInterval(sample, 60_000)
        return () => clearInterval(refresh)
      }
      const permission = await Location.getForegroundPermissionsAsync()
      if (!permission.granted) throw new Error('No location permission')
      const accuracy = mapOnly ? Location.Accuracy.High : Location.Accuracy.Balanced
      let active = true
      let checking = false
      let latest = 0
      const start = Date.now()
      function deliver({ coords, timestamp }: Location.LocationObject) {
        const { latitude, longitude } = coords
        const age = Date.now() - timestamp
        if (
          !active ||
          timestamp <= latest ||
          !Number.isFinite(timestamp) ||
          age > 120_000 ||
          age < -30_000 ||
          !Number.isFinite(latitude) ||
          Math.abs(latitude) > 90 ||
          !Number.isFinite(longitude) ||
          Math.abs(longitude) > 180
        )
          return
        latest = timestamp
        onPosition({ latitude, longitude, sampledAt: new Date(timestamp).toISOString() })
      }
      const subscription = await Location.watchPositionAsync(
        { accuracy, distanceInterval: mapOnly ? 15 : 100, timeInterval: mapOnly ? 5_000 : 15_000 },
        deliver,
        () => {
          if (active) failed()
        },
      )
      // Distance-based watches may go quiet at a pickup. A heartbeat must
      // never pass off old coordinates as a new measurement.
      const refresh = setInterval(async () => {
        if (!active) return
        if (Date.now() - (latest || start) >= 120_000) return failed()
        if (checking || Date.now() - (latest || start) < 60_000) return
        checking = true
        try {
          const permission = await Location.getForegroundPermissionsAsync()
          if (!active) return
          if (!permission.granted) return failed()
          deliver(await Location.getCurrentPositionAsync({ accuracy }))
        } catch {
          if (active) failed()
        } finally {
          checking = false
        }
      }, 30_000)
      return () => {
        active = false
        clearInterval(refresh)
        subscription.remove()
      }
    },
  }
}
