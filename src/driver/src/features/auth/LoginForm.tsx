import { type ComponentRef, useReducer, useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import Svg, { Circle, Path } from 'react-native-svg'
import type { Failure, User } from '@open-wagon/shared/core/auth'
import { canSubmit, emptyLogin, loginReducer } from '@open-wagon/shared/features/auth/login'
import { useRepositories } from '../../core/context'
import { colors, hitTarget, radii } from '../../core/theme'

const messages: Record<Failure, string> = {
  rejected: 'The email or password is incorrect. Try again.',
  limited: 'Too many sign-in attempts. Wait a moment before trying again.',
  unavailable: 'Sign-in is unavailable. Check your connection and try again.',
}

export function LoginForm({ onSuccess }: { onSuccess: (user: User) => void }) {
  const { auth } = useRepositories()
  const [form, dispatch] = useReducer(loginReducer, emptyLogin)
  const [visible, setVisible] = useState(false)
  const [focusedField, setFocusedField] = useState<'email' | 'password' | null>(null)
  const passwordInputRef = useRef<ComponentRef<typeof TextInput>>(null)
  const submittingRef = useRef(false)

  const busy = form.status === 'submitting'
  const submittable = canSubmit(form)

  async function submit() {
    if (!canSubmit(form) || submittingRef.current) return
    submittingRef.current = true
    dispatch({ type: 'submitted' })
    try {
      const result = await auth.login({ email: form.email, password: form.password })
      if ('user' in result) {
        onSuccess(result.user)
      } else {
        setVisible(false)
        dispatch({ type: 'failed', error: result.error })
      }
    } catch {
      setVisible(false)
      dispatch({ type: 'failed', error: 'unavailable' })
    } finally {
      submittingRef.current = false
    }
  }

  return (
    <View accessibilityState={{ busy }}>
      <Text nativeID="email-label" style={[styles.label, styles.firstLabel]}>
        Email address
      </Text>
      <TextInput
        accessibilityLabel="Email address"
        accessibilityLabelledBy="email-label"
        value={form.email}
        onChangeText={value => dispatch({ type: 'changed', field: 'email', value })}
        onFocus={() => setFocusedField('email')}
        onBlur={() => setFocusedField(current => (current === 'email' ? null : current))}
        editable={!busy}
        keyboardType="email-address"
        textContentType="username"
        autoComplete="username"
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        maxLength={254}
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => passwordInputRef.current?.focus()}
        style={[styles.input, focusedField === 'email' && styles.inputFocused]}
      />

      <Text nativeID="password-label" style={styles.label}>
        Password
      </Text>
      <View style={styles.passwordField}>
        <TextInput
          ref={passwordInputRef}
          accessibilityLabel="Password"
          accessibilityLabelledBy="password-label"
          value={form.password}
          onChangeText={value => dispatch({ type: 'changed', field: 'password', value })}
          onFocus={() => setFocusedField('password')}
          onBlur={() => setFocusedField(current => (current === 'password' ? null : current))}
          editable={!busy}
          secureTextEntry={!visible}
          textContentType="password"
          autoComplete="current-password"
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          maxLength={512}
          returnKeyType="go"
          onSubmitEditing={submit}
          style={[
            styles.input,
            styles.passwordInput,
            focusedField === 'password' && styles.inputFocused,
          ]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={visible ? 'Hide password' : 'Show password'}
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          hitSlop={4}
          onPress={() => setVisible(current => !current)}
          style={styles.revealButton}
        >
          {({ pressed }) => {
            const strokeColor = pressed ? colors.primary : colors.muted
            return (
              <Svg accessible={false} viewBox="0 0 24 24" width={21} height={21}>
                <Path
                  d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={1.8}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <Circle
                  cx={12}
                  cy={12}
                  r={3}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={1.8}
                />
                {visible && (
                  <Path
                    d="M3 3l18 18"
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={1.8}
                    strokeLinecap="round"
                  />
                )}
              </Svg>
            )
          }}
        </Pressable>
      </View>

      {form.error && (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
          style={styles.alert}
        >
          {messages[form.error]}
        </Text>
      )}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={busy ? 'Signing in…' : 'Sign in'}
        accessibilityState={{ disabled: !submittable, busy }}
        disabled={!submittable}
        onPress={submit}
        style={({ pressed }) => [
          styles.primaryButton,
          pressed && submittable && styles.primaryButtonPressed,
          !submittable && styles.primaryButtonDisabled,
        ]}
      >
        <Text style={styles.primaryButtonText}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Text>
        <Svg accessible={false} width={20} height={20} viewBox="0 0 24 24">
          <Path
            d="M4 12h16m-6-6 6 6-6 6"
            fill="none"
            stroke={colors.field}
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  label: {
    marginTop: 22,
    marginBottom: 7,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.navy,
  },
  firstLabel: {
    marginTop: 0,
  },
  input: {
    width: '100%',
    minHeight: 48,
    paddingVertical: 13,
    paddingHorizontal: 15,
    backgroundColor: colors.field,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.control,
    fontSize: 16,
    color: colors.navy,
  },
  inputFocused: {
    borderColor: colors.primary,
  },
  passwordField: {
    position: 'relative',
    justifyContent: 'center',
  },
  passwordInput: {
    paddingRight: 54,
  },
  revealButton: {
    position: 'absolute',
    right: 4,
    top: 0,
    bottom: 0,
    minWidth: hitTarget.minSize,
    minHeight: hitTarget.minSize,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.control,
  },
  alert: {
    marginTop: 16,
    color: colors.error,
    fontSize: 14,
    lineHeight: 21,
  },
  primaryButton: {
    width: '100%',
    minHeight: 48,
    marginTop: 30,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: radii.control,
    backgroundColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  primaryButtonPressed: {
    backgroundColor: colors.hover,
  },
  primaryButtonDisabled: {
    opacity: 0.84,
  },
  primaryButtonText: {
    color: colors.field,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
  },
})
