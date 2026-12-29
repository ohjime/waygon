import { useRef, useState, type ReactNode } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { labels, type Mode } from '../../core/models/connection'
import { colors, hitTarget, radii } from '../../core/theme'

type Props = {
  mode: Mode
  onSignOut: () => Promise<boolean>
  onInteraction: () => void
  children?: ReactNode
}

export function Home({ mode, onSignOut, onInteraction, children }: Props) {
  const [status, setStatus] = useState<'idle' | 'pending' | 'failed'>('idle')
  const signingOutRef = useRef(false)
  const pending = status === 'pending'

  async function signOut() {
    if (pending || signingOutRef.current) return
    signingOutRef.current = true
    setStatus('pending')
    try {
      if (!(await onSignOut())) setStatus('failed')
    } catch {
      setStatus('failed')
    } finally {
      signingOutRef.current = false
    }
  }

  return (
    <SafeAreaView
      edges={['top', 'left', 'right', 'bottom']}
      onTouchStart={onInteraction}
      style={styles.screen}
    >
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <View>
            <Text style={styles.brand}>Waygon Driver · {labels[mode]}</Text>
            <Text accessibilityRole="header" style={styles.title}>
              Home
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={pending ? 'Signing out…' : 'Sign out'}
            accessibilityState={{ disabled: pending, busy: pending }}
            disabled={pending}
            onPress={signOut}
            style={({ pressed }) => [
              styles.signOutButton,
              pressed && !pending && styles.signOutButtonPressed,
              pending && styles.signOutButtonDisabled,
            ]}
          >
            <Text style={styles.signOutText}>
              {pending ? 'Signing out…' : 'Sign out'}
            </Text>
          </Pressable>
        </View>

        {status === 'failed' && (
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="assertive"
            style={styles.alert}
          >
            Couldn’t sign out. Please try again.
          </Text>
        )}
        {mode === 'production' && <Text style={styles.ready}>Signed in to api.waygon.dev</Text>}
        {pending ? <Text style={styles.ready}>Ending your shift…</Text> : children}
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  ready: { color: colors.muted, marginTop: 20, fontSize: 16 },
  screen: {
    flex: 1,
    backgroundColor: colors.paper,
  },
  content: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingBottom: 24,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
    paddingVertical: 24,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  brand: {
    color: colors.primary,
    fontWeight: '600',
    fontSize: 14,
    marginBottom: 4,
  },
  title: {
    color: colors.navy,
    fontSize: 26,
    lineHeight: 32,
    fontWeight: '700',
    letterSpacing: -0.9,
  },
  signOutButton: {
    minHeight: hitTarget.minSize,
    minWidth: hitTarget.minSize,
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: radii.control,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  signOutButtonPressed: {
    backgroundColor: colors.hover,
  },
  signOutButtonDisabled: {
    opacity: 0.84,
  },
  signOutText: {
    color: colors.field,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
  },
  alert: {
    marginTop: 16,
    color: colors.error,
    fontSize: 14,
    lineHeight: 21,
  },
})
