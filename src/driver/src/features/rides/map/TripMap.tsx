import Constants from 'expo-constants'
import { useState } from 'react'
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native'
import type { Point, Stop } from '../../../core/models/driver'
import type { Ride } from '../../../core/models/rides'
import { pickupTime } from '../../../core/models/pickup'
import { useTheme } from '../../../core/ui/Appearance'
import { Floating, Icon, IconButton } from '../../../core/ui/Navigation'
import { Sheet } from '../../../core/ui/controls'
import { useStyles } from '../../../core/ui/styles'
import { LocalMap, covered } from './LocalMap'
import { NativeMap } from './NativeMap'
import type { MapPosition } from './usePosition'

export function mapProvider(
  mock: boolean,
  platform = Platform.OS,
  expoGo = __DEV__ && Constants.executionEnvironment === 'storeClient',
  keys: Partial<Record<typeof Platform.OS, boolean>> | undefined = Constants.expoConfig?.extra?.waygonMaps,
) {
  if (mock) return 'offline'
  if (expoGo) return platform === 'ios' ? 'apple' : 'google'
  if (keys?.[platform] === true) return 'google'
  return platform === 'ios' ? 'apple' : 'offline'
}

export function hasMap(point: Point | undefined, mock: boolean) {
  return !!point && (mapProvider(mock) !== 'offline' || covered(point))
}

function MyLocation({ position, compact }: { position: MapPosition; compact: boolean }) {
  const { palette: c } = useTheme()
  const styles = useStyles()
  const waiting = position.status === 'locating' || position.status === 'asking'
  const denied = position.status === 'denied'
  return (
    <Floating interactive>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={denied ? 'Location settings' : 'Show my location'}
        accessibilityHint="Use this phone’s position on this map. This does not turn on sharing with Dispatch."
        disabled={waiting}
        onPress={denied ? () => Linking.openSettings().catch(position.request) : position.request}
        style={s.button}
      >
        {waiting ? (
          <ActivityIndicator color={c.primary} />
        ) : (
          <Icon name={denied ? 'settings' : 'sharing'} size={18} color={c.primary} />
        )}
        {!compact && (
          <Text style={styles.tag}>{waiting ? 'Locating…' : denied ? 'Location settings' : 'Show me'}</Text>
        )}
      </Pressable>
    </Floating>
  )
}

type Props = {
  ride: Ride
  position: MapPosition
  station?: Stop
  target: string
  mock: boolean
  navigate: () => void
}

export function TripMap({ ride, station, target, mock, navigate, position }: Props) {
  const { palette: c } = useTheme()
  const styles = useStyles()
  const { width, height, fontScale } = useWindowDimensions()
  const [dismissed, dismiss] = useState('')
  const [reading, read] = useState(false)
  const [inset, measure] = useState(76)
  const point = station?.point
  const provider = mapProvider(mock)
  const native = provider !== 'offline'
  const mapped = point && hasMap(point, mock)
  const short = height / fontScale < 500
  const compact = width / fontScale < 365
  const notes = ride.driverNotes.trim()
  return (
    <View style={[styles.grow, { backgroundColor: c.soft }]}>
      {notes !== '' && dismissed !== notes && !short && (
        <Pressable
          style={[s.notes, { backgroundColor: c.field }]}
          onPress={() => dismiss(notes)}
          accessibilityRole="button"
          accessibilityHint="Dismiss. The full note stays in ride details."
        >
          <View style={styles.line}>
            <Text style={[styles.text, styles.grow, { fontWeight: '700' }]}>Notes from Dispatch</Text>
            <Icon name="close" size={15} color={c.muted} />
          </View>
          <Text style={styles.text} numberOfLines={fontScale > 1.2 ? 2 : 3}>
            {notes}
          </Text>
          <Text style={styles.tag}>Tap to dismiss</Text>
        </Pressable>
      )}
      {mapped ? (
        <View style={styles.grow}>
          {native ? (
            <NativeMap
              key={point.latitude + '/' + point.longitude}
              point={point}
              driver={position.fix}
              target={target}
              bottom={inset}
              google={provider === 'google'}
            />
          ) : (
            <LocalMap point={point} driver={position.fix} target={target} bottom={inset} />
          )}
          <View style={[s.navigate, short && { flexDirection: 'row' }]} pointerEvents="box-none">
            <Floating interactive>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Navigate"
                onPress={navigate}
                style={s.button}
              >
                <Icon name="directions" size={21} color={c.primary} />
                {!short && <Text style={styles.tag}>Navigate</Text>}
              </Pressable>
            </Floating>
            {short && !!notes && (
              <Floating interactive>
                <IconButton
                  name="notes"
                  label="Notes from Dispatch"
                  onPress={() => read(true)}
                  color={c.primary}
                />
              </Floating>
            )}
            {!position.fix && <MyLocation position={position} compact={short} />}
            {!!position.fix && !native && !covered(position.fix) && (
              <Text style={[s.outside, { backgroundColor: c.field, color: c.muted }]}>
                You’re outside the offline map
              </Text>
            )}
          </View>
        </View>
      ) : (
        <ScrollView contentContainerStyle={s.address}>
          <Icon name={ride.progress === 'completed' ? 'check' : 'pin'} size={32} color={c.primary} />
          <Text style={styles.label}>{ride.progress === 'completed' ? 'Trip completed' : target}</Text>
          <Text style={[styles.title, { textAlign: 'center' }]} selectable>
            {station?.address || ride.destination || 'Check with Dispatch'}
          </Text>
          {!!point && <Text style={styles.small}>Outside the offline map</Text>}
          {station && (
            <Floating interactive>
              <Pressable
                style={s.button}
                accessibilityRole="button"
                accessibilityLabel="Navigate"
                onPress={navigate}
              >
                <Icon name="directions" size={22} color={c.primary} />
                <Text style={styles.tag}>Navigate</Text>
              </Pressable>
            </Floating>
          )}
        </ScrollView>
      )}
      <View
        pointerEvents="none"
        style={[mapped && s.overlay, { paddingBottom: 30 }]}
        onLayout={(event) => measure(Math.ceil(event.nativeEvent.layout.height) + 5)}
      >
        {mapped && !native && (
          <Text maxFontSizeMultiplier={1.15} style={[s.credit, { color: c.muted, backgroundColor: c.field }]}>
            City of Edmonton · Statistics Canada
          </Text>
        )}
        <View style={s.chips}>
          <Floating>
            <View style={[s.metric, short && { paddingVertical: 6, paddingHorizontal: 10 }]}>
              <Icon name="clock" size={15} color={c.primary} />
              {width / fontScale > 250 && <Text style={styles.label}>Pickup</Text>}
              <Text style={styles.tag}>{pickupTime(ride.pickupAt)}</Text>
            </View>
          </Floating>
          {ride.distanceMeters > 0 && (
            <Floating>
              <View style={[s.metric, short && { paddingVertical: 6, paddingHorizontal: 10 }]}>
                <Icon name="route" size={16} color={c.muted} />
                <Text style={styles.tag}>{(ride.distanceMeters / 1000).toFixed(1)} km</Text>
                {!compact && ride.durationMinutes > 0 && (
                  <Text style={styles.label}>{ride.durationMinutes} min</Text>
                )}
              </View>
            </Floating>
          )}
        </View>
      </View>
      {reading && (
        <Sheet title="Notes from Dispatch" onClose={() => read(false)}>
          <Text selectable style={styles.text}>
            {notes}
          </Text>
        </Sheet>
      )}
    </View>
  )
}

const s = StyleSheet.create({
  notes: {
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 14,
    gap: 5,
    borderBottomLeftRadius: 18,
    borderBottomRightRadius: 18,
  },
  outside: { maxWidth: 180, borderRadius: 12, padding: 10, fontSize: 13 },
  address: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 30,
    paddingVertical: 16,
  },
  navigate: { position: 'absolute', left: 12, top: 14, alignItems: 'flex-start', gap: 8 },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 48,
    paddingHorizontal: 15,
  },
  overlay: { position: 'absolute', bottom: 0, left: 0, right: 0 },
  credit: {
    alignSelf: 'flex-start',
    marginLeft: 12,
    marginBottom: 6,
    borderRadius: 4,
    fontSize: 10,
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  chips: {
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
  },
  metric: { flexDirection: 'row', gap: 6, alignItems: 'center', paddingHorizontal: 12, paddingVertical: 9 },
})
