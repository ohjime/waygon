import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { useTheme } from '../../core/ui/Appearance'
import { Action, Problem, Sheet } from '../../core/ui/controls'
import { IconButton } from '../../core/ui/Navigation'
import { useStyles } from '../../core/ui/styles'
import type { usePosition } from './map/usePosition'
import type { Shift, ShiftState } from './shift'

type Props = {
  shift: Shift
  state: ShiftState
  location: ReturnType<typeof usePosition>
  settings: () => void
  mock: boolean
  onStop: () => void
}

function LocationControl({
  shift,
  location: tracking,
  mock,
  ending,
}: Pick<Props, 'shift' | 'location' | 'mock'> & { ending: boolean }) {
  const { palette: c } = useTheme()
  const styles = useStyles()
  const [asking, ask] = useState(false)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const { sharing: location, setSharing: setLocation } = tracking
  const [panel, show] = useState(false)
  async function toggle() {
    if (location === 'on') {
      setLocation('off')
      show(false)
      return
    }
    ask(true)
    try {
      const allowed = await shift.allowLocation()
      if (!mounted.current || !shift.snapshot().active || shift.snapshot().ending) return
      if (allowed) {
        setLocation('on')
        show(false)
      } else setLocation('denied')
    } catch {
      if (mounted.current) setLocation('denied')
    } finally {
      ask(false)
    }
  }

  const sharing = location === 'on'
  const label = sharing
    ? 'Stop sharing location'
    : asking
      ? 'Requesting…'
      : mock
        ? 'Share sample location'
        : 'Share location'
  return (
    <>
      <IconButton
        name={sharing ? 'sharing' : 'location'}
        color={sharing ? c.primary : location === 'denied' ? c.error : c.muted}
        label={sharing ? 'Location sharing on' : 'Location sharing'}
        onPress={() => show(true)}
        disabled={ending}
      />
      {panel && (
        <Sheet title="Location sharing" onClose={() => show(false)} busy={asking}>
          <Text style={styles.text}>
            {mock
              ? 'Mock uses a sample location.'
              : 'You can see your car on the ride map without sharing. Sharing pauses in the background. Dispatch keeps your last shared point after you stop sharing or go offline.'}
          </Text>
          {location === 'denied' && <Problem message="Location unavailable. You can still use rides." />}
          <Action label={label} disabled={ending || asking} onPress={toggle} />
        </Sheet>
      )}
    </>
  )
}

export function ShiftControls({ shift, state, mock, location, settings, onStop }: Props) {
  const { palette: c } = useTheme()
  const styles = useStyles()
  const { active, busy, ending, queue } = state
  const [leaving, ask] = useState(false)
  const disabled = ending || (!active && busy)
  const label = ending ? 'Going offline…' : active ? 'Go offline' : busy ? 'Connecting…' : 'Go online'
  return (
    <View style={s.bar}>
      <View style={s.buttons}>
        <IconButton name="settings" label="Settings" onPress={settings} size={24} />
        {active && (
          <>
            <LocationControl shift={shift} mock={mock} location={location} ending={ending} />
            <IconButton
              name="refresh"
              label="Refresh"
              color={c.muted}
              size={21}
              disabled={busy}
              onPress={shift.refresh}
            />
          </>
        )}
      </View>
      <Pressable
        onPress={active ? () => ask(true) : shift.start}
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        style={({ pressed }) => [s.target, { opacity: pressed || disabled ? 0.6 : 1 }]}
      >
        <View
          style={[
            s.pill,
            {
              borderColor: active ? c.warning : c.primary,
              backgroundColor: active ? c.field : c.primary,
            },
          ]}
        >
          {disabled && <ActivityIndicator size="small" color={active ? c.warning : c.onPrimary} />}
          <Text style={[s.label, { color: active ? c.warning : c.onPrimary }]}>{label}</Text>
        </View>
      </Pressable>
      {leaving && active && (
        <Sheet title="Go offline?" onClose={() => ask(false)} busy={ending}>
          <Text style={styles.text}>
            This ends your shift and stops location sharing.
            {queue.length > 0 && ' Unsent steps will wait for this account to go online again.'}
          </Text>
          <Action
            label="Confirm offline"
            disabled={ending}
            onPress={() => {
              ask(false)
              onStop()
            }}
          />
          <Action label="Stay online" tone="secondary" disabled={ending} onPress={() => ask(false)} />
        </Sheet>
      )}
    </View>
  )
}

const s = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingLeft: 5,
    paddingRight: 16,
    paddingVertical: 4,
  },
  buttons: { flexDirection: 'row', alignItems: 'center' },
  target: { minHeight: 48, justifyContent: 'center', marginLeft: 'auto' },
  pill: {
    flexDirection: 'row',
    gap: 7,
    alignItems: 'center',
    borderWidth: 1.3,
    borderRadius: 28,
    paddingHorizontal: 16,
    paddingVertical: 7,
  },
  label: { fontWeight: '600', fontSize: 15 },
})
