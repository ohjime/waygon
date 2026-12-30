import { useState, type ReactNode } from 'react'
import {
  Animated,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useAnimatedValue,
  useWindowDimensions,
  View,
} from 'react-native'
import type { Ride } from '../../core/models/rides'
import { useTheme } from '../../core/ui/Appearance'
import { Avatar, Icon, IconButton } from '../../core/ui/Navigation'
import { useStyles } from '../../core/ui/styles'

type Props = {
  ride: Ride
  messages: () => void
  call?: () => void
  connected: boolean
  nativeMap: boolean
  background: (partial: boolean) => ReactNode
  children: ReactNode
}

// Translate only the sheet. The action bar lives outside this viewport and
// stays reachable at all three positions, including with larger system type.
export function RideDrawer({ ride, messages, call, connected, nativeMap, background, children }: Props) {
  const { palette: c } = useTheme()
  const styles = useStyles()
  const window = useWindowDimensions()
  const compact = window.height / window.fontScale < 480
  const [height, measure] = useState(0)
  const [head, measureHead] = useState(88)
  const [position, setPosition] = useState(1)
  const progress = useAnimatedValue(1)
  const range = Math.max(0, height - head)
  const offset = progress.interpolate({ inputRange: [0, 1], outputRange: [0, range] })
  const down = position === 1
  // Keep the native map's attribution above the resting sheet, including
  // the middle detent. The fully opened sheet covers the same mounted view.
  const partial = nativeMap && position === 0.32
  const bottom = nativeMap ? (partial ? height - range * position : head) : Math.max(0, head - 20)
  function snap(next: number) {
    setPosition(next)
    Animated.spring(progress, {
      toValue: next,
      useNativeDriver: true,
      overshootClamping: true,
      speed: 22,
      bounciness: 0,
    }).start()
  }
  const pan = PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, { dy, dx }) => Math.abs(dy) > 6 && Math.abs(dy) > Math.abs(dx),
    onPanResponderMove: (_, { dy }) =>
      progress.setValue(Math.max(0, Math.min(1, position + dy / Math.max(range, 1)))),
    onPanResponderRelease: (_, { dy, vy }) => {
      if ((position === 1 && dy >= 0) || (position === 0 && dy <= 0)) snap(position)
      else if (Math.abs(vy) > 0.7 || Math.abs(dy) > range * 0.65) snap(dy < 0 ? 0 : 1)
      else if (Math.abs(dy) > 35) snap(position === 0.32 ? (dy < 0 ? 0 : 1) : 0.32)
      else snap(position)
    },
    onPanResponderTerminate: () => snap(position),
  })
  const toggle = () => snap(down ? 0 : 1)
  return (
    <View testID="ride-viewport" style={s.viewport} onLayout={(e) => measure(e.nativeEvent.layout.height)}>
      <View
        style={[s.canvas, { bottom }]}
        accessibilityElementsHidden={position === 0}
        importantForAccessibility={position === 0 ? 'no-hide-descendants' : 'auto'}
      >
        {background(partial)}
      </View>
      <Animated.View
        style={[
          s.drawer,
          { backgroundColor: c.field },
          height ? { transform: [{ translateY: offset }] } : { top: 'auto' },
        ]}
      >
        <View
          collapsable={false}
          {...pan.panHandlers}
          onLayout={(e) => measureHead(e.nativeEvent.layout.height)}
        >
          <Pressable accessible={false} onPress={toggle} style={s.gripHit}>
            <View style={[s.grip, { backgroundColor: c.border }]} />
          </Pressable>
          <View style={[s.rider, { borderColor: c.line }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={down ? 'Show ride details' : 'Hide ride details'}
              accessibilityState={{ expanded: !down }}
              accessibilityValue={{ text: ride.passenger }}
              onPress={toggle}
              style={s.riderName}
            >
              <Avatar size={compact ? 34 : 42} name={ride.passenger} />
              <View style={styles.grow}>
                {!compact && <Text style={styles.label}>Rider</Text>}
                <Text numberOfLines={2} style={[styles.title, { fontSize: compact ? 16 : 17 }]}>
                  {ride.passenger}
                </Text>
              </View>
              <Icon name={down ? 'expand' : 'collapse'} size={16} color={c.muted} />
            </Pressable>
            <IconButton
              name="messages"
              label="Message dispatch"
              badge={ride.messages}
              onPress={messages}
              disabled={!connected}
              filled
              size={20}
            />
            {call && <IconButton name="phone" label="Call rider" onPress={call} filled size={20} />}
          </View>
        </View>
        <ScrollView
          style={height ? undefined : { display: 'none' }}
          accessible={false}
          accessibilityElementsHidden={down}
          importantForAccessibility={down ? 'no-hide-descendants' : 'auto'}
          contentContainerStyle={{ paddingBottom: 14 + (down ? 0 : position * range) }}
          showsVerticalScrollIndicator
        >
          {children}
        </ScrollView>
      </Animated.View>
    </View>
  )
}

const s = StyleSheet.create({
  viewport: { flex: 1, overflow: 'hidden' },
  canvas: { position: 'absolute', top: 0, right: 0, left: 0 },
  drawer: {
    ...StyleSheet.absoluteFill,
    elevation: 6,
    boxShadow: '0 -2px 12px #00132722',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    overflow: 'hidden',
  },
  gripHit: { height: 24, alignItems: 'center', justifyContent: 'center' },
  grip: { width: 40, height: 5, borderRadius: 3 },
  rider: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 16,
    paddingRight: 10,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  riderName: { flexDirection: 'row', gap: 12, flex: 1, alignItems: 'center', minHeight: 48, marginRight: 6 },
})
