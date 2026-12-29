import { GlassView } from 'expo-glass-effect'
import { SymbolView, type SFSymbol, type AndroidSymbol } from 'expo-symbols'
import { StatusBar } from 'expo-status-bar'
import type { ReactNode } from 'react'
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ViewStyle,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTheme } from './Appearance'

const icons = {
  back: ['chevron.left', 'arrow_back'],
  next: ['chevron.right', 'chevron_right'],
  close: ['xmark', 'close'],
  check: ['checkmark', 'check'],
  settings: ['gearshape.fill', 'settings'],
  location: ['location.circle', 'my_location'],
  sharing: ['location.fill', 'near_me'],
  refresh: ['arrow.clockwise', 'refresh'],
  clock: ['clock.fill', 'schedule'],
  history: ['clock.arrow.circlepath', 'history'],
  car: ['car.fill', 'directions_car'],
  hail: ['figure.wave', 'hail'],
  calendar: ['calendar', 'calendar_month'],
  route: ['point.topleft.down.curvedto.point.bottomright.up', 'route'],
  pin: ['mappin.and.ellipse', 'location_on'],
  destination: ['flag.checkered', 'flag'],
  people: ['person.2.fill', 'group'],
  price: ['dollarsign.circle.fill', 'paid'],
  number: ['number', 'tag'],
  notes: ['note.text', 'description'],
  directions: ['arrow.triangle.turn.up.right.diamond.fill', 'directions'],
  star: ['star.fill', 'star'],
  contrast: ['circle.lefthalf.filled', 'contrast'],
  sun: ['sun.max.fill', 'light_mode'],
  moon: ['moon.fill', 'dark_mode'],
  system: ['iphone', 'smartphone'],
  bell: ['bell.fill', 'notifications'],
  exit: ['rectangle.portrait.and.arrow.right', 'logout'],
  info: ['info.circle.fill', 'info'],
  phone: ['phone.fill', 'call'],
  messages: ['bubble.left.fill', 'chat_bubble'],
  send: ['arrow.up', 'arrow_upward'],
  slide: ['chevron.right.2', 'keyboard_double_arrow_right'],
  more: ['ellipsis', 'more_vert'],
  dispatch: ['headphones', 'support_agent'],
  edit: ['pencil', 'edit'],
  cancel: ['xmark.circle', 'cancel'],
  release: ['arrow.uturn.backward', 'undo'],
  expand: ['chevron.up', 'expand_less'],
  collapse: ['chevron.down', 'expand_more'],
  plus: ['plus', 'add'],
  minus: ['minus', 'remove'],
} as const satisfies Record<string, readonly [SFSymbol, AndroidSymbol]>
export type SymbolName = keyof typeof icons

export function Icon({ name, size = 22, color }: { name: SymbolName; size?: number; color?: string }) {
  const { palette: c } = useTheme()
  const [ios, android] = icons[name]
  // Material Symbols are rendered as text in Expo. Counter the system text
  // zoom inside fixed-size glyph boxes so the corners remain visible.
  const { fontScale } = useWindowDimensions()
  const glyph = Platform.OS === 'android' ? size / fontScale : size
  return (
    <SymbolView
      name={{ ios, android }}
      tintColor={color ?? c.navy}
      weight="semibold"
      size={glyph}
      aria-hidden
      style={{ width: size, height: size }}
    />
  )
}

export function IconButton({
  name,
  label,
  onPress,
  disabled,
  color,
  size = 22,
  filled,
  badge,
}: {
  name: SymbolName
  label: string
  onPress: () => void
  disabled?: boolean
  color?: string
  size?: number
  filled?: boolean
  badge?: number
}) {
  const { palette: c } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      android_ripple={{ color: c.line, radius: 23 }}
      style={({ pressed }) => [s.button, { opacity: disabled ? 0.45 : pressed ? 0.65 : 1 }]}
    >
      <View style={[s.round, filled && { backgroundColor: c.soft }]}>
        <Icon name={name} color={color} size={size} />
      </View>
      {!!badge && (
        <View style={[s.badge, { backgroundColor: c.primary }]}>
          <Text maxFontSizeMultiplier={1.25} style={{ color: c.onPrimary, fontSize: 11, fontWeight: '700' }}>
            {badge > 99 ? '99+' : badge}
          </Text>
        </View>
      )}
    </Pressable>
  )
}

export function Avatar({ name, size = 42 }: { name: string; size?: number }) {
  const { palette: c } = useTheme()
  const words = name.trim().split(/\s+/)
  const initials = [words[0], words.length > 1 ? words[words.length - 1] : '']
    .map((word) => Array.from(word)[0] ?? '')
    .join('')
    .toUpperCase()
  return (
    <View
      accessible={false}
      aria-hidden
      style={[s.round, { backgroundColor: c.avatar, width: size, height: size, borderRadius: size / 2 }]}
    >
      <Text
        allowFontScaling={false}
        style={{ color: c.initials, fontSize: Math.round(size * 0.39), fontWeight: '700' }}
      >
        {initials || '?'}
      </Text>
    </View>
  )
}

// Use glass only for controls floating above the map, never behind long passages of text.
export function Floating({
  children,
  style,
  interactive = false,
}: {
  children: ReactNode
  style?: ViewStyle
  interactive?: boolean
}) {
  const { palette: c, dark, glass } = useTheme()
  if (glass) {
    return (
      <GlassView
        isInteractive={interactive}
        colorScheme={dark ? 'dark' : 'light'}
        style={[s.floating, style]}
      >
        {children}
      </GlassView>
    )
  }
  return (
    <View
      style={[
        s.floating,
        { backgroundColor: c.field, elevation: 3, boxShadow: '0 2px 6px #001a2822' },
        style,
      ]}
    >
      {children}
    </View>
  )
}

export function Header({
  title,
  back,
  right,
  busy,
  children,
}: {
  title: string
  back: () => void
  right?: ReactNode
  busy?: boolean
  children?: ReactNode
}) {
  const { palette: c } = useTheme()
  const { width, fontScale } = useWindowDimensions()
  const iosLabel = Platform.OS === 'ios' && width / fontScale >= 345 && !children
  return (
    <View style={[s.header, { backgroundColor: c.field, borderColor: c.line }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back"
        onPress={back}
        disabled={busy}
        accessibilityState={{ disabled: !!busy }}
        style={({ pressed }) => [
          s.back,
          { minWidth: iosLabel ? 72 : 48, opacity: busy || pressed ? 0.5 : 1 },
        ]}
      >
        <Icon name="back" size={22} color={c.primary} />
        {iosLabel && <Text style={{ color: c.primary, fontSize: 16 }}>Back</Text>}
      </Pressable>
      <View style={{ flex: 1 }}>
        {children ?? (
          <Text accessibilityRole="header" style={[s.title, { color: c.navy }]}>
            {title}
          </Text>
        )}
      </View>
      <View style={{ minWidth: iosLabel ? 72 : 48, alignItems: 'flex-end' }}>{right}</View>
    </View>
  )
}

export function Page({ children, close, busy }: { children: ReactNode; close: () => void; busy?: boolean }) {
  const { palette: c, dark } = useTheme()
  // The modal covers the same full screen. Reuse the measured insets so the
  // header and swipe control stay clear of the system bars from frame one.
  const insets = useSafeAreaInsets()
  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={() => {
        if (!busy) close()
      }}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <StatusBar style={dark ? 'light' : 'dark'} />
      <View
        style={{
          flex: 1,
          backgroundColor: c.field,
          paddingTop: insets.top,
          paddingRight: insets.right,
          paddingBottom: insets.bottom,
          paddingLeft: insets.left,
        }}
      >
        <View style={{ flex: 1, backgroundColor: c.paper }}>{children}</View>
      </View>
    </Modal>
  )
}

const s = StyleSheet.create({
  button: { width: 48, height: 48, justifyContent: 'center', alignItems: 'center', borderRadius: 24 },
  round: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute',
    right: 0,
    top: 1,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  floating: { borderRadius: 26, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  header: {
    paddingHorizontal: 6,
    minHeight: 54,
    borderBottomWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    flexDirection: 'row',
  },
  back: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 2 },
  title: { fontWeight: '700', fontSize: 20, letterSpacing: -0.45, textAlign: 'center', paddingVertical: 8 },
})
