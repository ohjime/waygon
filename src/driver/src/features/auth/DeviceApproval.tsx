import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Pressable, Text } from 'react-native'
import { openApprovalSheet, type ApprovalSheet } from '../../core/clients/approval'
import type { Device, Mode } from '../../core/models/connection'
import type { AuthRepository } from '../../core/repositories/auth'
import { useActionStyles } from './signInActions'

type Props = {
  mode: Mode
  auth: AuthRepository
  device: Device
  onSuccess: () => void
  finish: (error: string) => void
}

export function DeviceApproval({ mode, auth, device, onSuccess, finish }: Props) {
  const styles = useActionStyles()
  const [view, setView] = useState<'opening' | 'closed' | 'manual' | 'unavailable'>(
    mode === 'production' ? 'opening' : 'manual',
  )
  const [interrupted, setInterrupted] = useState(false)
  const browser = useRef<ApprovalSheet | null>(null)
  const arm = useRef<(() => void) | null>(null)

  const present = useCallback(() => {
    if (mode !== 'production' || browser.current) return
    let sheet: ApprovalSheet | null
    try {
      sheet = openApprovalSheet(device)
    } catch {
      // A missing or incompatible native browser should leave manual approval usable.
      sheet = null
    }
    if (!sheet) {
      setView('unavailable')
      return
    }
    browser.current = sheet
    setView('opening')
    arm.current?.()
    function closed(shown: boolean) {
      if (browser.current !== sheet) return
      browser.current = null
      setView(shown ? 'closed' : 'unavailable')
    }
    void sheet.closed.then(closed, () => closed(false))
  }, [mode, device])

  useEffect(() => {
    let active = true
    let delay = device.interval * 1000
    const deadline = Date.now() + device.expiresIn * 1000
    let next = Math.min(Date.now() + delay, deadline)
    let failures = 0
    let polling = false
    let timer: ReturnType<typeof setTimeout>
    let generation = 0

    function stop() {
      active = false
      clearTimeout(timer)
      arm.current = null
      const sheet = browser.current
      browser.current = null
      try {
        sheet?.dismiss()
      } catch {
        // The OS may already have closed the window. Approval comes from Go.
      }
    }

    // A native wake and a resumed JS timer can arrive together. Only one of
    // them may consume a polling slot, including after a slow-down response.
    function schedule() {
      if (!active || polling) return
      const slot = ++generation
      const wait = Math.max(0, next - Date.now())
      const due = () => {
        if (!active || slot !== generation) return
        clearTimeout(timer)
        if (Date.now() < next) return schedule()
        generation++
        void check()
      }
      clearTimeout(timer)
      timer = setTimeout(due, wait)
      void browser.current?.wakeAfter?.(wait).then(due, () => {})
    }

    async function check() {
      polling = true
      try {
        const result = Date.now() >= deadline ? 'expired' : await auth.poll()
        if (!active) return
        if (result === 'complete') {
          // A Custom Tab can pause the host's next render. Close it now,
          // before waiting for Home to mount or the challenge to unmount.
          stop()
          return onSuccess()
        }
        if (result !== 'waiting' && result !== 'slowDown') {
          finish(result === 'wrongRole'
            ? 'Use a Driver account to sign in.'
            : 'Sign-in expired or was declined. Try again.')
          return
        }
        if (result === 'slowDown') delay += 5_000
        if (failures) setInterrupted(false)
        failures = 0
        next = Math.min(Date.now() + delay, deadline)
      } catch {
        if (!active) return
        setInterrupted(true)
        failures++
        next = Math.min(Date.now() + Math.max(delay, Math.min(30_000, 1000 * 2 ** failures)), deadline)
      } finally {
        polling = false
      }
      schedule()
    }

    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') schedule()
    })
    arm.current = schedule
    schedule()
    // Defer the native launch until after the challenge screen is mounted.
    // A Strict Mode cleanup or mode change must not open a stale session.
    void Promise.resolve().then(() => {
      if (active) present()
    })
    return () => {
      stop()
      listener.remove()
    }
  }, [auth, device, finish, onSuccess, present])

  return (
    <>
      {interrupted && <Text accessibilityRole="alert" style={styles.error}>Connection interrupted. Retrying this code…</Text>}
      {view === 'opening' && (
        <Text style={styles.body} accessibilityLiveRegion="polite">Waiting for approval in the private sign-in window…</Text>
      )}
      {view === 'closed' && (
        <>
          <Text style={styles.body}>If you approved sign-in, Waygon will open in a moment.</Text>
          <Pressable accessibilityRole="button" onPress={present} style={styles.primary}>
            <Text style={styles.label}>Continue sign-in</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => setView('manual')} style={styles.cancel}>
            <Text style={styles.address}>Use a code instead</Text>
          </Pressable>
        </>
      )}
      {(view === 'manual' || view === 'unavailable') && (
        <>
          <Text style={styles.body}>
            {__DEV__ && mode === 'local'
              ? 'On the Mac, open this address and enter the code below.'
              : (view === 'unavailable' ? 'Private sign-in is unavailable here. ' : '') +
                'Open this address in a private tab or on another device. Only approve a sign-in you started.'}
          </Text>
          <Text selectable style={styles.address}>{device.verificationURL}</Text>
          <Text selectable style={styles.code}>{device.code}</Text>
        </>
      )}
      <Pressable accessibilityRole="button" style={styles.cancel} onPress={() => finish('')}>
        <Text style={styles.address}>Cancel</Text>
      </Pressable>
    </>
  )
}
