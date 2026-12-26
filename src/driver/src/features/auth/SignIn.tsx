import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Svg, { Path, Rect } from 'react-native-svg'
import type { Session, User } from '@open-wagon/shared/core/auth'
import { colors, hitTarget, radii } from '../../core/theme'
import { LoginArtwork } from './LoginArtwork'
import { LoginForm } from './LoginForm'

type Props = {
  status: Exclude<Session['status'], 'signedIn'>
  onSuccess: (user: User) => void
  onRetry: () => void
}

export function SignIn({ status, onSuccess, onRetry }: Props) {
  const insets = useSafeAreaInsets()
  const { height: windowHeight } = useWindowDimensions()
  const artworkHeight = Math.min(180, Math.max(90, Math.round(windowHeight * 0.21)))

  return (
    <View style={styles.screen}>
      <View style={[styles.statusCap, { height: insets.top }]} />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          style={styles.flex}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom, 24) },
          ]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
        >
          <View pointerEvents="none" style={styles.overscrollCap} />
          <LoginArtwork height={artworkHeight} />
          <View
            style={[
              styles.panelOuter,
              {
                paddingLeft: Math.max(insets.left, 24),
                paddingRight: Math.max(insets.right, 24),
              },
            ]}
          >
            <View style={styles.panel}>
              <View style={styles.brand}>
                <Svg
                  accessible={false}
                  width={32}
                  height={32}
                  viewBox="0 0 32 32"
                >
                  <Rect width={32} height={32} rx={radii.brand} fill={colors.mint} />
                  <Path
                    d="M8 23L14 9h10l-6 14H8Zm3-7h10"
                    fill="none"
                    stroke={colors.navy}
                    strokeWidth={3}
                    strokeLinejoin="round"
                  />
                </Svg>
                <Text style={styles.brandText}>Open Wagon Driver</Text>
              </View>

              <View>
                <Text accessibilityRole="header" style={styles.title}>
                  Driver sign in
                </Text>
                <Text style={styles.subtitle}>
                  Use your driver account to continue.
                </Text>

                {status === 'checking' && (
                  <Text
                    accessibilityLiveRegion="polite"
                    style={styles.statusText}
                  >
                    Checking your session…
                  </Text>
                )}

                {status === 'signedOut' && <LoginForm onSuccess={onSuccess} />}

                {status === 'unavailable' && (
                  <View>
                    <Text
                      accessibilityRole="alert"
                      accessibilityLiveRegion="assertive"
                      style={styles.alert}
                    >
                      Couldn’t check your session. Check your connection and try again.
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Retry"
                      onPress={onRetry}
                      style={({ pressed }) => [
                        styles.primaryButton,
                        pressed && styles.primaryButtonPressed,
                      ]}
                    >
                      <Text style={styles.primaryButtonText}>Retry</Text>
                    </Pressable>
                  </View>
                )}
              </View>

              <Text style={styles.footer}>Demo account · driver@example.test</Text>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.paper,
  },
  flex: {
    flex: 1,
  },
  statusCap: {
    width: '100%',
    backgroundColor: colors.navy,
  },
  scrollContent: {
    flexGrow: 1,
  },
  overscrollCap: {
    position: 'absolute',
    top: -480,
    left: 0,
    right: 0,
    height: 480,
    backgroundColor: colors.navy,
  },
  panelOuter: {
    flexGrow: 1,
  },
  panel: {
    width: '100%',
    maxWidth: 390,
    alignSelf: 'center',
    flexGrow: 1,
    justifyContent: 'space-between',
    gap: 34,
    paddingTop: 28,
    paddingBottom: 8,
  },
  brand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  brandText: {
    color: colors.navy,
    fontSize: 19,
    lineHeight: 24,
    fontWeight: '700',
    letterSpacing: -0.7,
  },
  title: {
    color: colors.navy,
    fontSize: 31,
    lineHeight: 36,
    fontWeight: '700',
    letterSpacing: -1.4,
  },
  subtitle: {
    marginTop: 12,
    marginBottom: 26,
    color: colors.muted,
    fontSize: 16,
    lineHeight: 24,
  },
  statusText: {
    color: colors.navy,
    fontSize: 16,
    lineHeight: 24,
  },
  alert: {
    color: colors.error,
    fontSize: 14,
    lineHeight: 21,
  },
  primaryButton: {
    width: '100%',
    minHeight: Math.max(48, hitTarget.minSize),
    marginTop: 30,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: radii.control,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonPressed: {
    backgroundColor: colors.hover,
  },
  primaryButtonText: {
    color: colors.field,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
  },
  footer: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 20,
  },
})
