import { useEffect, useState, type ReactNode } from 'react'
import { AppState, Text, View } from 'react-native'
import type { Mode } from '../../core/models/connection'
import type { Profile as Data } from '../../core/models/driver'
import type { DriverRepository } from '../../core/repositories/driver'
import { Link } from '../../core/ui/controls'
import { useStyles } from '../../core/ui/styles'
import { useRead } from '../../core/ui/useRequest'
import { History } from './History'
import { Profile } from './Profile'
import { useAlerts } from './Push'
import { Settings, type Destination } from './Settings'

type Props = {
  repository: DriverRepository
  online: boolean
  mode: Mode
  connected: boolean
  expectedId?: string
  expire: () => void
  refresh: () => void
  signOut: () => void
  examples: ReactNode
  children: (profile: Data | undefined, settings: () => void, updates?: ReactNode) => ReactNode
}
export function Account({
  repository,
  online,
  mode,
  connected,
  expectedId,
  expire,
  refresh,
  signOut,
  examples,
  children,
}: Props) {
  const styles = useStyles()
  const [settings, display] = useState(false)
  const [panel, open] = useState<Destination>()
  const [notice, show] = useState('')
  const native = !!repository.notifications.platform
  const profile = useRead(repository.profile, expire, settings || online || native)
  const { value } = profile
  const mismatch = !!(expectedId && value && value.id !== expectedId)
  useEffect(() => {
    if (mismatch) expire()
  }, [mismatch, expire])
  const alerts = useAlerts({ repository, driverId: mismatch ? undefined : value?.id, expire, refresh })
  const close = () => open(undefined)
  const reload = profile.refresh
  useEffect(() => {
    if (!settings && connected && !value) reload()
  }, [connected, value, settings, reload])
  useEffect(() => {
    if (value || settings || (!online && !native)) return
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') reload()
    })
    return () => listener.remove()
  }, [value, online, settings, native, reload])

  if (mismatch) return null
  const updates = alerts.notice && (
    <View style={[styles.notice, { margin: 12 }]}>
      <Text style={styles.text}>New dispatch update. Check your rides.</Text>
      <Link label="Dismiss" onPress={alerts.dismiss} />
    </View>
  )
  return (
    <>
      {children(
        value,
        () => {
          show('')
          display(true)
          reload()
        },
        updates,
      )}
      {settings && (
        <Settings
          mode={mode}
          profile={value}
          signOut={signOut}
          status={notice}
          error={profile.error}
          close={() => display(false)}
          open={(next) => {
            show('')
            open(next)
          }}
          reload={reload}
          examples={examples}
        >
          {panel &&
            value &&
            (panel === 'history' || panel === 'ratings' ? (
              <History
                repository={repository}
                driverId={value.id}
                expire={expire}
                close={close}
                ratings={panel === 'ratings'}
              />
            ) : (
              <Profile
                section={panel}
                repository={repository}
                profile={value}
                mock={__DEV__ && mode === 'mock'}
                expire={expire}
                alerts={alerts}
                online={online}
                close={close}
                reload={() => {
                  close()
                  reload()
                }}
                saved={(data) => {
                  profile.set(data)
                  show(panel === 'profile' ? 'Profile saved' : 'Preferences saved')
                  close()
                }}
              />
            ))}
        </Settings>
      )}
    </>
  )
}
