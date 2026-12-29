import { themed } from '../../core/ui/styles'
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
import { labels, modes, type Mode, type Session } from '../../core/models/connection'
import type { AuthRepository } from '../../core/repositories/auth'
import { colors, hitTarget, radii } from '../../core/theme'
import { LoginArtwork } from './LoginArtwork'
import { DeviceLogin } from './DeviceLogin'

type Props = {
  status: Exclude<Session, 'signedIn'>
  mode: Mode
  onMode: (mode: Mode) => void
  auth: AuthRepository
  onSuccess: () => void
  onRetry: () => void
}

export function SignIn({ mode, onMode, auth, status, onSuccess, onRetry }: Props) {
  const styles = useScreenStyles()
  const insets = useSafeAreaInsets()
  const { height: windowHeight } = useWindowDimensions()
  const artworkHeight = Math.min(180, Math.max(90, Math.round(windowHeight * 0.21)))

  return (
    <View style={styles.screen}>
      <View style={[styles.statusCap, { height: insets.top }]} />
      <KeyboardAvoidingView
        style={[styles.flex, { paddingBottom: insets.bottom }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          style={styles.flex}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(0, 24 - insets.bottom) },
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
                <Text style={styles.brandText}>Waygon Driver</Text>
              </View>

              <View>
                <Text accessibilityRole="header" style={styles.title}>
                  Driver sign in
                </Text>
                <Text style={styles.subtitle}>
                  {__DEV__ && mode === 'mock' ? 'Explore sample trips offline.' : __DEV__ && mode === 'local' ? 'Connect to the development server on your Mac.' : 'Connect to api.waygon.dev with your Driver account.'}
                </Text>

                {__DEV__ && (
                  <View style={styles.switcher} accessibilityRole="radiogroup" accessibilityLabel="Connection">
                    {modes.map(option => (
                      <Pressable key={option} accessibilityRole="radio" accessibilityState={{ checked: mode === option }}
                        onPress={() => onMode(option)} style={[styles.mode, option === mode && styles.selected]}>
                        <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.modeLabel, option === mode && styles.selectedLabel]}>{labels[option]}</Text>
                      </Pressable>
                    ))}
                  </View>
                )}

                {status === 'checking' && (
                  <Text
                    accessibilityLiveRegion="polite"
                    style={styles.statusText}
                  >
                    Checking your session…
                  </Text>
                )}

                {status === 'localLogout' && <Text accessibilityRole="alert" style={styles.alert}>Driver signed out. Your browser session may still be active.</Text>}
                {status === 'expired' && <Text accessibilityRole="alert" style={styles.alert}>Your session ended. Sign in again to continue.</Text>}
                {(status === 'signedOut' || status === 'localLogout' || status === 'expired') && <DeviceLogin auth={auth} mode={mode} onSuccess={onSuccess} />}

                {status === 'unavailable' && (
                  <View>
                    <Text
                      accessibilityRole="alert"
                      accessibilityLiveRegion="assertive"
                      style={styles.alert}
                    >
                      {__DEV__ && mode === 'local' ? 'Start the Mac server with make server, then retry on the same Wi-Fi.' : 'Couldn’t check your session. Check your connection and try again.'}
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

              <Text style={styles.footer}>{!__DEV__ || mode === 'production' ? 'Production · api.waygon.dev' : mode === 'local' ? 'Local · Mac server' : 'Mock · No server connection'}</Text>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  )
}

const useScreenStyles = themed((palette) => StyleSheet.create({
  switcher: { flexDirection: 'row', backgroundColor: palette.soft, padding: 4, borderRadius: 13, marginBottom: 24 },
  mode: { minHeight: 44, flex: 1, justifyContent: 'center', alignItems: 'center', borderRadius: 10 },
  selected: { backgroundColor: palette.navy },
  modeLabel: { fontWeight: '600', color: palette.navy, fontSize: 14 },
  selectedLabel: { color: palette.field },
  screen: {
    flex: 1,
    backgroundColor: palette.paper,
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
    color: palette.navy,
    fontSize: 19,
    lineHeight: 24,
    fontWeight: '700',
    letterSpacing: -0.7,
  },
  title: {
    color: palette.navy,
    fontSize: 31,
    lineHeight: 36,
    fontWeight: '700',
    letterSpacing: -1.4,
  },
  subtitle: {
    marginTop: 12,
    marginBottom: 26,
    color: palette.muted,
    fontSize: 16,
    lineHeight: 24,
  },
  statusText: {
    color: palette.navy,
    fontSize: 16,
    lineHeight: 24,
  },
  alert: {
    color: palette.error,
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
    backgroundColor: palette.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonPressed: {
    backgroundColor: palette.hover,
  },
  primaryButtonText: {
    color: palette.onPrimary,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
  },
  footer: {
    color: palette.muted,
    fontSize: 13,
    lineHeight: 20,
  },
}))
