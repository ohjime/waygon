import { useEffect, useRef, useState } from 'react'
import { AppState, Linking, Pressable, StyleSheet, Text, View } from 'react-native'
import type { Device, Mode } from '../../core/models/connection'
import type { AuthRepository } from '../../core/repositories/auth'
import { colors, radii } from '../../core/theme'

type Props = { mode: Mode; auth: AuthRepository; onSuccess: () => void }

export function DeviceLogin({ mode, auth, onSuccess }: Props) {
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

  useEffect(() => {
    if (!challenge) return
    let active = true
    let delay = challenge.interval * 1000
    const deadline = Date.now() + challenge.expiresIn * 1000
    let failures = 0
    let polling = false
    let next = Math.min(Date.now() + delay, deadline)
    let timer = setTimeout(check, next - Date.now())
    function schedule(wait: number) {
      next = Math.min(Date.now() + wait, deadline)
      clearTimeout(timer)
      timer = setTimeout(check, Math.max(next - Date.now(), 0))
    }
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active' && active && !polling) {
        clearTimeout(timer)
        timer = setTimeout(check, Math.max(next - Date.now(), 0))
      }
    })
    async function check() {
      if (!active || polling) return
      polling = true
      try {
        const result = Date.now() >= deadline ? 'expired' : await auth.poll()
        if (!active) return
        if (result === 'complete') return onSuccess()
        if (result === 'waiting' || result === 'slowDown') {
          if (result === 'slowDown') delay += 5000
          if (failures) setError('')
          failures = 0
          schedule(delay)
          return
        }
        setError(
          result === 'wrongRole'
            ? 'Use a Driver account to sign in.'
            : 'Sign-in expired or was declined. Try again.',
        )
      } catch {
        if (!active) return
        setError('Connection interrupted. Retrying this code…')
        failures++
        schedule(Math.max(delay, Math.min(30_000, 1000 * 2 ** failures)))
        return
      } finally {
        polling = false
      }
      setChallenge(null)
    }
    return () => {
      active = false
      clearTimeout(timer)
      listener.remove()
    }
  }, [auth, challenge, onSuccess])

  function openBrowser(device: Device) {
    setError('')
    const url = device.verificationURL + '?user_code=' + encodeURIComponent(device.code)
    Linking.openURL(url).catch(() =>
      setError('Couldn’t open the browser. Enter the code at the address below.'),
    )
  }

  return (
    <View style={styles.actions}>
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {!challenge ? (
        <Pressable accessibilityRole="button" disabled={busy} onPress={start} style={styles.primary}>
          <Text style={styles.label}>
            {busy ? 'Connecting…' : __DEV__ && mode === 'mock' ? 'Open mock driver' : 'Sign in'}
          </Text>
        </Pressable>
      ) : (
        <>
          <Text style={styles.body}>
            {__DEV__ && mode === 'local'
              ? 'On the Mac, open this address and enter the code below.'
              : 'Approve this code in your browser, then return to Waygon.'}
          </Text>
          <Text selectable style={styles.address}>
            {challenge.verificationURL}
          </Text>
          <Text selectable style={styles.code}>
            {challenge.code}
          </Text>
          {mode === 'production' && (
            <Pressable accessibilityRole="button" onPress={() => openBrowser(challenge)} style={styles.primary}>
              <Text style={styles.label}>Open browser</Text>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            style={styles.cancel}
            onPress={() => {
              setChallenge(null)
              setError('')
            }}
          >
            <Text style={styles.address}>Cancel</Text>
          </Pressable>
        </>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  actions: { gap: 12 },
  primary: {
    minHeight: 50,
    borderRadius: radii.control,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { color: colors.field, fontWeight: '600', fontSize: 16 },
  code: { color: colors.navy, textAlign: 'center', fontSize: 25, fontWeight: '700', letterSpacing: 2 },
  address: { color: colors.primary, fontWeight: '600', textAlign: 'center' },
  body: { color: colors.muted, lineHeight: 22, fontSize: 15 },
  error: { color: colors.error, fontSize: 15 },
  cancel: { minHeight: 44, justifyContent: 'center' },
})
