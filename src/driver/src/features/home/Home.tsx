import { StatusBar } from 'expo-status-bar'
import { useState, type ReactNode } from 'react'
import { Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useTheme } from '../../core/ui/Appearance'
import { Problem } from '../../core/ui/controls'
import { useStyles } from '../../core/ui/styles'

type Props = {
  onSignOut: () => Promise<boolean>
  onInteraction: () => void
  children: (signOut: () => void) => ReactNode
}

export function Home({ onSignOut, onInteraction, children }: Props) {
  const { dark, palette: c } = useTheme()
  const s = useStyles()
  const [status, setStatus] = useState<'idle' | 'pending' | 'failed'>('idle')

  async function signOut() {
    if (status === 'pending') return
    setStatus('pending')
    try {
      if (!(await onSignOut())) setStatus('failed')
    } catch {
      setStatus('failed')
    }
  }

  return (
    <SafeAreaView
      onTouchStart={onInteraction}
      style={{ flex: 1, backgroundColor: c.field }}
      edges={['top', 'left', 'right']}
    >
      <StatusBar style={dark ? 'light' : 'dark'} />
      <SafeAreaView style={s.sheet} edges={['bottom']}>
        {status === 'failed' && (
          <View style={s.notice}>
            <Problem message="Couldn’t sign out. Please try again." />
          </View>
        )}
        {status === 'pending' ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <Text accessibilityLiveRegion="polite" style={s.text}>
              Ending your shift…
            </Text>
          </View>
        ) : (
          children(signOut)
        )}
      </SafeAreaView>
    </SafeAreaView>
  )
}
