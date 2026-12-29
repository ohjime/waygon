import type { ReactNode } from 'react'
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useStyles } from './styles'
import { useTheme } from './Appearance'

export function Action({
  label,
  onPress,
  tone = 'primary',
  disabled = false,
}: {
  label: string
  onPress: () => void
  tone?: 'primary' | 'secondary' | 'danger'
  disabled?: boolean
}) {
  const styles = useStyles()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      accessibilityState={{ disabled }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        tone !== 'primary' && styles[tone],
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      <Text style={[styles.actionText, tone === 'secondary' && styles.dark]}>{label}</Text>
    </Pressable>
  )
}

export function Link({
  label,
  onPress,
  disabled = false,
}: {
  label: string
  onPress: () => void
  disabled?: boolean
}) {
  const styles = useStyles()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.tap, disabled && styles.disabled, pressed && styles.pressed]}
    >
      <Text style={styles.link}>{label}</Text>
    </Pressable>
  )
}

export function Field({ label, ...rest }: TextInputProps & { label: string }) {
  const styles = useStyles()
  const { palette: colors } = useTheme()
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCorrect={false}
        placeholderTextColor={colors.muted}
        selectionColor={colors.primary}
        {...rest}
        style={[
          styles.field,
          rest.multiline && { minHeight: 92, textAlignVertical: 'top' },
          rest.editable === false && styles.disabled,
          rest.style,
        ]}
      />
    </View>
  )
}
export function Toggle({
  label,
  checked,
  onChange,
  disabled = false,
}: {
  label: string
  checked: boolean
  disabled?: boolean
  onChange: (value: boolean) => void
}) {
  const styles = useStyles()
  const { palette: colors } = useTheme()
  return (
    <View style={styles.line}>
      <Text style={[styles.text, styles.grow]}>{label}</Text>
      <Switch
        accessibilityLabel={label}
        value={checked}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ true: colors.primary }}
      />
    </View>
  )
}
export function Choices<T extends string>({
  label,
  choices,
  value,
  onChange,
  disabled = false,
}: {
  label: string
  choices: readonly (readonly [T, string])[]
  value: T
  onChange: (value: T) => void
  disabled?: boolean
}) {
  const styles = useStyles()
  const { palette: colors } = useTheme()
  return (
    <View style={styles.options}>
      <Text style={styles.label}>{label}</Text>
      {choices.map(([id, title]) => (
        <Pressable
          key={id}
          accessibilityRole="radio"
          accessibilityState={{ checked: value === id, disabled }}
          disabled={disabled}
          onPress={() => onChange(id)}
          style={[
            styles.field,
            styles.line,
            disabled && styles.disabled,
            value === id && { borderColor: colors.primary, backgroundColor: colors.tint },
          ]}
        >
          <View style={[styles.pin, value === id && { backgroundColor: colors.primary }]} />
          <Text style={[styles.text, styles.grow]}>{title}</Text>
        </Pressable>
      ))}
    </View>
  )
}

export function Problem({ message }: { message?: string }) {
  const styles = useStyles()
  return message ? (
    <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.problem}>
      {message}
    </Text>
  ) : null
}

export function Sheet({
  title,
  children,
  onClose,
  busy = false,
}: {
  title: string
  children: ReactNode
  onClose: () => void
  busy?: boolean
}) {
  const styles = useStyles()
  return (
    <Modal
      animationType="slide"
      visible
      onRequestClose={() => {
        if (!busy) onClose()
      }}
      presentationStyle="pageSheet"
    >
      <SafeAreaView
        edges={Platform.OS === 'ios' ? ['left', 'right', 'bottom'] : ['top', 'left', 'right', 'bottom']}
        style={styles.sheet}
      >
        <KeyboardAvoidingView behavior="padding" style={styles.grow}>
          <View style={[styles.line, styles.sheetHeader]}>
            <Text style={[styles.title, styles.grow]} accessibilityRole="header">
              {title}
            </Text>
            <Link label="Close" onPress={onClose} disabled={busy} />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetBody}>
            {children}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  )
}
