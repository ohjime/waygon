import { useCallback, useRef, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { Device, Mode } from '../../core/models/connection'
import type { AuthRepository } from '../../core/repositories/auth'
import { DeviceApproval } from './DeviceApproval'
import { useActionStyles } from './signInActions'

type Props = { mode: Mode; auth: AuthRepository; onSuccess: () => void }

export function DeviceLogin({ mode, auth, onSuccess }: Props) {
  const styles = useActionStyles()
  const [challenge, setChallenge] = useState<Device | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const starting = useRef(false)

  async function start() {
    if (starting.current) return
    starting.current = true
    setBusy(true)
    setError('')
    try {
      const device = await auth.start()
      if (device) setChallenge(device)
      else onSuccess()
    } catch {
      setError('Couldn’t start sign-in. Check your connection and try again.')
    } finally {
      setBusy(false)
      starting.current = false
    }
  }

  const finish = useCallback((message: string) => {
    setChallenge(null)
    setError(message)
  }, [])

  return (
    <View style={styles.actions}>
      {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      {challenge ? (
        <DeviceApproval device={challenge} mode={mode} auth={auth} onSuccess={onSuccess} finish={finish} />
      ) : (
        <Pressable accessibilityRole="button" disabled={busy} onPress={start} style={styles.primary}>
          <Text style={styles.label}>
            {busy ? 'Connecting…' : __DEV__ && mode === 'mock' ? 'Open mock driver' : 'Sign in'}
          </Text>
        </Pressable>
      )}
    </View>
  )
}
