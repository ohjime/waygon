import { useEffect, useState, type ReactNode } from 'react'
import { AppState, Text, View } from 'react-native'
import type { Profile as Data } from '../../core/models/driver'
import type { DriverRepository } from '../../core/repositories/driver'
import { Action, Link, Problem, Sheet } from '../../core/ui/controls'
import { styles } from '../../core/ui/styles'
import { useRead } from '../../core/ui/useRequest'
import { History } from './History'
import { Profile } from './Profile'
import { useAlerts } from './Push'

type Props = {
  repository: DriverRepository
  online: boolean
  mock: boolean
  connected: boolean
  expectedId?: string
  expire: () => void
  refresh: () => void
  children: (profile: Data | undefined) => ReactNode
}
export function Account({ repository, online, mock, connected, expectedId, expire, refresh, children }: Props) {
  const [panel, open] = useState<'history' | 'profile'>()
  const [notice, show] = useState('')
  const native = !!repository.notifications.platform
  const profile = useRead(repository.profile, expire, !!panel || online || native)
  const { value } = profile
  const mismatch = !!(expectedId && value && value.id !== expectedId)
  useEffect(() => {
    if (mismatch) expire()
  }, [mismatch, expire])
  const alerts = useAlerts({ repository, driverId: mismatch ? undefined : value?.id, expire, refresh })
  const close = () => open(undefined)
  const reload = profile.refresh
  // Preserve the last valid profile for navigation and native notifications.
  // Retry failed initial reads when the shift regains its connection.
  useEffect(() => {
    if (!panel && connected && !value) reload()
  }, [connected, value, panel, reload])
  useEffect(() => {
    if (value || panel || (!online && !native)) return
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') reload()
    })
    return () => listener.remove()
  }, [value, online, panel, native, reload])
  const select = (next: 'profile' | 'history') => {
    show('')
    open(next)
    reload()
  }
  if (mismatch) return null
  return (
    <>
      <View style={[styles.line, { justifyContent: 'space-between', marginTop: 8 }]}>
        <Link label="My profile" onPress={() => select('profile')} />
        <Link label="Ride history" onPress={() => select('history')} />
      </View>
      {!!notice && (
        <Text style={styles.tag} accessibilityLiveRegion="polite">
          {notice}
        </Text>
      )}
      {alerts.notice && (
        <View style={styles.notice}>
          <Text style={styles.text}>New dispatch update. Check your rides.</Text>
          <Link label="Dismiss" onPress={alerts.dismiss} />
        </View>
      )}
      {!!panel &&
        (!value || profile.busy || !!profile.error ? (
          <Sheet title={panel === 'profile' ? 'My profile' : 'Ride history'} onClose={close}>
            {profile.busy && <Text style={styles.text}>Loading…</Text>}
            <Problem message={profile.error} />
            {!!profile.error && <Action label="Retry" onPress={reload} />}
          </Sheet>
        ) : panel === 'history' ? (
          <History repository={repository} driverId={value.id} expire={expire} close={close} />
        ) : (
          <Profile
            repository={repository}
            profile={value}
            mock={mock}
            expire={expire}
            alerts={alerts}
            online={online}
            close={close}
            reload={reload}
            saved={(data) => {
              profile.set(data)
              show('Profile saved')
              close()
            }}
          />
        ))}
      {children(value)}
    </>
  )
}
