import AsyncStorage from '@react-native-async-storage/async-storage'
import { NavigationBar } from 'expo-navigation-bar'
import { isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { AccessibilityInfo, Appearance, Platform, useColorScheme } from 'react-native'
import { colors, darkColors, type Palette } from '../theme'

export const appearances = { auto: 'System', light: 'Light', dark: 'Dark' }
export type AppearanceChoice = keyof typeof appearances
const preferenceKey = 'waygon.appearance.v1'
const Theme = createContext<{
  palette: Palette
  dark: boolean
  glass: boolean
  choice: AppearanceChoice
  choose: (choice: AppearanceChoice) => void
  error: string
}>({ palette: colors, dark: false, glass: false, choice: 'auto', choose: () => {}, error: '' })

export function useTheme() {
  return useContext(Theme)
}

function useGlass() {
  const [enabled, setEnabled] = useState(false)
  useEffect(() => {
    if (Platform.OS !== 'ios' || !isGlassEffectAPIAvailable() || !isLiquidGlassAvailable()) return
    let current = true
    const update = (reduced: boolean) => {
      if (current) setEnabled(!reduced)
    }
    const subscription = AccessibilityInfo.addEventListener('reduceTransparencyChanged', update)
    void AccessibilityInfo.isReduceTransparencyEnabled()
      .then(update)
      .catch(() => {})
    return () => {
      current = false
      subscription.remove()
    }
  }, [])
  return enabled
}

export function ThemeProvider({ mock, children }: { mock: boolean; children: ReactNode }) {
  const [choice, setChoice] = useState<AppearanceChoice>('auto')
  const [error, warn] = useState('')
  const changed = useRef(false)
  const system = useColorScheme()
  const glass = useGlass()
  const dark = (choice === 'auto' ? system : choice) === 'dark'
  useEffect(() => {
    if (mock) return
    let current = true
    AsyncStorage.getItem(preferenceKey)
      .then((stored) => {
        if (current && !changed.current && (stored === 'light' || stored === 'dark')) setChoice(stored)
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [mock])
  useEffect(() => {
    // Keep system action sheets, keyboards and navigation bars in the chosen theme.
    Appearance.setColorScheme(choice)
  }, [choice])

  function choose(next: AppearanceChoice) {
    changed.current = true
    setChoice(next)
    warn('')
    if (!mock) {
      AsyncStorage.setItem(preferenceKey, next).catch(() =>
        warn('This phone could not save the appearance. It will apply until you close Driver.'),
      )
    }
  }

  return (
    <Theme.Provider value={{ palette: dark ? darkColors : colors, dark, glass, choice, choose, error }}>
      <NavigationBar style={dark ? 'light' : 'dark'} />
      {children}
    </Theme.Provider>
  )
}
