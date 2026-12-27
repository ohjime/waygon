import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { Action } from '../../core/ui/controls'
import type { Shift } from './shift'
import { styles } from '../../core/ui/styles'

export function ShiftControls({
  shift,
  mock,
  foreground,
  pending,
  ending,
  onStop,
}: {
  shift: Shift
  mock: boolean
  foreground: boolean
  pending: boolean
  ending: boolean
  onStop: () => void
}) {
  const [location, setLocation] = useState<'off' | 'asking' | 'on' | 'denied'>('off')
  const [leaving, setLeaving] = useState(false)

  async function toggle() {
    if (location === 'on') {
      setLocation('off')
      return
    }
    setLocation('asking')
    try {
      setLocation((await shift.allowLocation()) ? 'on' : 'denied')
    } catch {
      setLocation('denied')
    }
  }

  // The OS permission sheet may background the app. Only a button press
  // can ask for permission. Returning to the app can only resume the watch.
  useEffect(() => {
    if (location !== 'on' || !foreground || ending) return
    let active = true
    let unsubscribe: (() => void) | undefined
    const failed = () => {
      if (active) setLocation('denied')
    }
    shift
      .watch((position) => {
        if (active) void shift.locate(position)
      }, failed)
      .then((cancel) => {
        if (active) unsubscribe = cancel
        else cancel()
      })
      .catch(failed)
    return () => {
      active = false
      unsubscribe?.()
      void shift.locate()
    }
  }, [location, shift, foreground, ending])

  const label =
    location === 'on'
      ? 'Stop sharing location'
      : location === 'asking'
        ? 'Requesting…'
        : mock
          ? 'Share sample location'
          : 'Share location'
  return (
    <View style={styles.options}>
      <View style={styles.line}>
        {leaving ? (
          <Action label="Stay online" tone="secondary" disabled={ending} onPress={() => setLeaving(false)} />
        ) : (
          <Action
            label={label}
            tone="secondary"
            disabled={ending || location === 'asking'}
            onPress={toggle}
          />
        )}
        <Action
          label={ending ? 'Going offline…' : leaving ? 'Confirm offline' : 'Go offline'}
          tone="secondary"
          disabled={ending}
          onPress={() => {
            if (leaving) onStop()
            else setLeaving(true)
          }}
        />
      </View>
      {leaving ? (
        <Text style={styles.small}>
          Stop sharing availability?{' '}
          {pending && 'Unsent steps will wait for this account to go online again.'}
        </Text>
      ) : (
        <Text style={styles.small}>
          {mock
            ? 'Mock uses a sample location.'
            : 'Location is optional. Sharing pauses in the background. Dispatch keeps your last shared point on the map after you stop sharing or go offline.'}
        </Text>
      )}
      {location === 'denied' && (
        <Text accessibilityRole="alert" style={styles.problem}>
          Location unavailable. You can still use rides.
        </Text>
      )}
    </View>
  )
}
