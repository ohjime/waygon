import { useState } from 'react'
import { ActionSheetIOS, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import type { Ride } from '../../core/models/rides'
import type { Permissions } from '../../core/models/driver'
import { useTheme } from '../../core/ui/Appearance'
import { Icon, IconButton, type SymbolName } from '../../core/ui/Navigation'
import { allowed, labels, type Kind } from './Changes'

type Option = {
  label: string
  icon: SymbolName
  action: () => void
  disabled?: boolean
  destructive?: boolean
}

export function RideActions({
  ride,
  p,
  disabled,
  edit,
  call,
  refresh,
}: {
  ride: Ride
  p: Permissions
  disabled: boolean
  edit: (kind: Kind) => void
  call?: () => void
  refresh: () => void
}) {
  const [open, show] = useState(false)
  const { dark, palette: c } = useTheme()
  const options: Option[] = [{ label: 'Refresh ride', icon: 'refresh', action: refresh }]
  if (call) options.push({ label: 'Call dispatch', icon: 'dispatch', action: call })
  for (const k of ['update', 'reject', 'cancel'] as const) {
    if (!allowed(ride, p, k)) continue
    options.push({
      label: labels[k],
      icon: ({ update: 'edit', reject: 'release', cancel: 'cancel' } as const)[k],
      action: () => edit(k),
      disabled,
      destructive: k === 'cancel',
    })
  }
  function present() {
    if (Platform.OS !== 'ios') {
      show(true)
      return
    }
    const destructive = options.findIndex((o) => o.destructive)
    ActionSheetIOS.showActionSheetWithOptions(
      {
        options: [...options.map((o) => o.label), 'Close'],
        cancelButtonIndex: options.length,
        destructiveButtonIndex: destructive === -1 ? undefined : destructive,
        disabledButtonIndices: options.flatMap((o, i) => (o.disabled ? [i] : [])),
        tintColor: c.primary,
        userInterfaceStyle: dark ? 'dark' : 'light',
      },
      (index) => options[index]?.action(),
    )
  }
  return (
    <>
      <IconButton name="more" label="Ride options" onPress={present} />
      {open && (
        <Modal
          transparent
          animationType="fade"
          visible
          onRequestClose={() => show(false)}
          statusBarTranslucent
          navigationBarTranslucent
        >
          <View style={[s.overlay, { backgroundColor: c.scrim }]}>
            <Pressable
              accessibilityLabel="Dismiss menu"
              style={StyleSheet.absoluteFill}
              onPress={() => show(false)}
            />
            <SafeAreaView edges={['left', 'right', 'bottom']} style={[s.menu, { backgroundColor: c.field }]}>
              <View style={[s.handle, { backgroundColor: c.border }]} />
              {[...options, { label: 'Close', icon: 'close', action: () => {} } as Option].map((option) => (
                <Pressable
                  key={option.label}
                  disabled={option.disabled}
                  accessibilityState={{ disabled: !!option.disabled }}
                  accessibilityRole="button"
                  android_ripple={{ color: c.soft }}
                  onPress={() => {
                    show(false)
                    option.action()
                  }}
                  style={[s.item, { opacity: option.disabled ? 0.45 : 1 }]}
                >
                  <Icon name={option.icon} color={option.destructive ? c.error : c.primary} />
                  <Text style={[s.label, { color: option.destructive ? c.error : c.navy }]}>
                    {option.label}
                  </Text>
                </Pressable>
              ))}
            </SafeAreaView>
          </View>
        </Modal>
      )}
    </>
  )
}

const s = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end' },
  menu: { borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingBottom: 12 },
  handle: { width: 36, height: 4, borderRadius: 4, alignSelf: 'center', marginVertical: 12 },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    minHeight: 54,
    paddingHorizontal: 24,
    paddingVertical: 10,
  },
  label: { flex: 1, fontSize: 17, fontWeight: '500' },
})
