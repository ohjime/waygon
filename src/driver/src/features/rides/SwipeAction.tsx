import * as Haptics from 'expo-haptics'
import { useState } from 'react'
import { Animated, PanResponder, Pressable, StyleSheet, Text, useAnimatedValue, View } from 'react-native'
import { useTheme } from '../../core/ui/Appearance'
import { Action, Sheet } from '../../core/ui/controls'
import { Icon } from '../../core/ui/Navigation'
import { useStyles } from '../../core/ui/styles'

const thumb = 48
const inset = 4

// A tap, switch or screen-reader activation gets a separate confirmation.
// Only a deliberate drag of the handle can commit in one gesture.
export function SwipeAction({
  label,
  disabled,
  submit,
}: {
  label: string
  disabled: boolean
  submit: () => void
}) {
  const { palette: c } = useTheme()
  const s = useStyles()
  const drag = useAnimatedValue(0)
  const [travel, setTravel] = useState(0)
  const [review, ask] = useState(false)

  function reset() {
    Animated.spring(drag, { toValue: 0, useNativeDriver: true, overshootClamping: true, speed: 24 }).start()
  }
  function commit() {
    if (disabled) return
    ask(false)
    submit()
    void Haptics.selectionAsync().catch(() => {})
  }
  const gesture = PanResponder.create({
    onStartShouldSetPanResponder: () => !disabled && travel > 0,
    onPanResponderGrant: () => drag.setValue(0),
    onPanResponderTerminationRequest: () => false,
    onPanResponderMove: (_, { dx }) => {
      drag.setValue(Math.min(1, Math.max(0, dx / travel)))
    },
    onPanResponderRelease: (_, { dx, dy, numberActiveTouches }) => {
      if (!disabled && travel > 0 && dx >= travel * 0.82 && Math.abs(dy) < 80 && !numberActiveTouches) {
        drag.setValue(0)
        commit()
      } else {
        reset()
        if (Math.abs(dx) < 5 && Math.abs(dy) < 5) ask(true)
      }
    },
    onPanResponderTerminate: reset,
  })

  return (
    <View>
      <View
        style={[styles.track, { backgroundColor: c.track }, disabled && s.disabled]}
        onLayout={({ nativeEvent }) => setTravel(Math.max(0, nativeEvent.layout.width - thumb - 2 * inset))}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityHint="Double tap to review this trip step before confirming."
          disabled={disabled}
          accessibilityState={{ disabled }}
          onPress={() => ask(true)}
          style={styles.labelArea}
        >
          <Animated.Text
            maxFontSizeMultiplier={1.65}
            style={[
              styles.text,
              {
                color: c.trackText,
                opacity: drag.interpolate({ inputRange: [0, 0.42, 1], outputRange: [1, 0.35, 0.2] }),
              },
            ]}
          >
            Swipe to {label.toLowerCase()}
          </Animated.Text>
        </Pressable>
        <Animated.View
          {...gesture.panHandlers}
          accessible={false}
          aria-hidden
          style={[
            styles.thumb,
            {
              backgroundColor: c.thumb,
              transform: [{ translateX: Animated.multiply(drag, travel) }],
            },
          ]}
        >
          <Icon name="slide" size={27} color={c.onPrimary} />
        </Animated.View>
      </View>
      {review && (
        <Sheet title={label + '?'} onClose={() => ask(false)}>
          <Text style={s.text}>This records the trip step and its time for Dispatch.</Text>
          <Action label={'Confirm ' + label.toLowerCase()} onPress={commit} disabled={disabled} />
          <Action label="Go back" tone="secondary" onPress={() => ask(false)} />
        </Sheet>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  track: { justifyContent: 'center', borderRadius: 28, overflow: 'hidden', padding: inset },
  thumb: {
    position: 'absolute',
    left: inset,
    width: thumb,
    height: thumb,
    borderRadius: thumb / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  labelArea: {
    minHeight: thumb,
    paddingLeft: thumb + 6,
    paddingRight: 16,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { fontSize: 17, fontWeight: '700', textAlign: 'center', letterSpacing: -0.25 },
})
