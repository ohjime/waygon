import { useCallback, useEffect, useRef, useState } from 'react'
import { Text, View } from 'react-native'
import type { DriverRepository } from '../../core/repositories/driver'
import { RideFailure } from '../../core/models/rides'
import { describe } from '../../core/models/failure'
import { Action, Problem } from '../../core/ui/controls'
import { useRead } from '../../core/ui/useRequest'
import { useStyles } from '../../core/ui/styles'

type Props = { repository: DriverRepository; driverId?: string; expire: () => void; refresh: () => void }

export function useAlerts({ repository, driverId, expire, refresh }: Props) {
  const { notifications: client } = repository
  const platform = client.platform
  const load = useCallback(() => repository.push(), [repository])
  const {
    value,
    set,
    error,
    busy,
    refresh: check,
  } = useRead(load, expire, !!platform && !!driverId, driverId ?? '')
  const [pending, wait] = useState(false)
  const [issue, warn] = useState('')
  const [notice, notify] = useState(false)
  const chain = useRef(Promise.resolve())
  const changing = useRef(false)
  const [attempt, retry] = useState(0)
  const enabled = !!value?.registered
  // Serialise token rotations and removals so a late refresh can’t undo a
  // successful unlink on this phone. A new session gets a fresh component.
  const register = useCallback(
    (token: string) => {
      if (!platform || !driverId) throw new RideFailure('invalid')
      const request = chain.current.then(() => repository.register(driverId, platform, token))
      chain.current = request.then(
        () => {},
        () => {},
      )
      return request
    },
    [driverId, platform, repository],
  )

  useEffect(() => {
    if (!platform || !driverId || !enabled || pending || busy) return
    let active = true
    let stop: (() => void) | undefined
    function onError(e: unknown) {
      if (!active) return
      if (e instanceof RideFailure && e.reason === 'expired') expire()
      else warn('Push unavailable. Refresh to check for updates.')
    }
    function rotate(token: string) {
      if (!active || changing.current) return
      register(token)
        .then((next) => {
          if (active) set(next)
        })
        .catch(onError)
    }
    async function restore() {
      const token = await client.token(false)
      if (!active) return
      rotate(token)
      if (!token) return
      const cleanup = await client.listen(() => {
        if (active) {
          notify(true)
          refresh()
        }
      }, rotate)
      if (!active) cleanup()
      else stop = cleanup
    }
    restore().catch(onError)
    return () => {
      active = false
      stop?.()
    }
  }, [client, platform, driverId, enabled, pending, busy, attempt, register, expire, set, refresh])
  async function toggle() {
    if (!platform || !driverId || changing.current) return
    changing.current = true
    wait(true)
    warn('')
    try {
      const token = enabled ? '' : await client.token(true)
      if (!enabled && !token) {
        warn('Allow notifications in phone settings, then try again.')
        return
      }
      const saved = await register(token)
      set(saved)
      if (enabled)
        await client.forget().catch(() => warn('Unlinked. This phone could not clear its local token.'))
    } catch (e) {
      if (e instanceof RideFailure && e.reason === 'expired') expire()
      else {
        warn(e instanceof RideFailure ? describe(e) : 'Notifications could not be configured on this phone.')
        check()
      }
    } finally {
      changing.current = false
      wait(false)
    }
  }
  return {
    platform,
    value,
    error: error || issue,
    busy: busy || pending,
    check: () => {
      warn('')
      retry((n) => n + 1)
      check()
    },
    toggle,
    notice,
    dismiss: () => notify(false),
  }
}

export function Push({ alerts: a }: { alerts: ReturnType<typeof useAlerts> }) {
  const styles = useStyles()
  return (
    <View style={styles.options}>
      <Text style={styles.title}>Push notifications</Text>
      <Text style={styles.small}>
        {!a.platform
          ? 'Available in a configured native production build. While online, keep this app open to receive updates.'
          : !a.value
            ? 'Checking notification availability…'
            : !a.value.available
              ? 'Push is unavailable on this server.'
              : !a.value.delivery
                ? 'The server has push delivery turned off.'
                : a.value.registered
                  ? 'This phone can receive updates.'
                  : 'Link this phone to receive alerts without passenger details.'}
      </Text>
      <Problem message={a.error} />
      {!!a.platform && !!a.error && <LinkRetry refresh={a.check} busy={a.busy} />}
      {!!a.platform && (a.value?.available || a.value?.registered) && (
        <Action
          label={a.value?.registered ? 'Unlink this phone' : 'Link this phone'}
          tone="secondary"
          onPress={a.toggle}
          disabled={a.busy}
        />
      )}
    </View>
  )
}
function LinkRetry({ refresh, busy }: { refresh: () => void; busy: boolean }) {
  return <Action label="Check notifications" tone="secondary" onPress={refresh} disabled={busy} />
}
