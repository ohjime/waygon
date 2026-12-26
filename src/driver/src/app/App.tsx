import { StatusBar } from 'expo-status-bar'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context'
import type { Mode, Session } from '../core/models/connection'
import { Examples } from '../examples/Examples'
import { SignIn } from '../features/auth/SignIn'
import { Home } from '../features/home/Home'
import { createRepositories, initialMode } from './bootstrap'

type Props = { startMode?: Mode; connect?: typeof createRepositories }

export function App({ startMode = initialMode(), connect = createRepositories }: Props) {
  const [mode, setMode] = useState(startMode)
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <SessionGate key={mode} mode={mode} onMode={setMode} connect={connect} />
    </SafeAreaProvider>
  )
}

// Remount on a mode change so a late response from one environment cannot open another.
function SessionGate({ mode, onMode, connect }: {
  mode: Mode
  onMode: (mode: Mode) => void
  connect: typeof createRepositories
}) {
  const [{ auth, examples }] = useState(() => connect(mode))
  const [session, setSession] = useState<Session>('checking')
  const confirming = useRef(false)

  useEffect(() => {
    if (session !== 'signedIn') return
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') setSession(current => current === 'signedIn' ? 'checking' : current)
    })
    return () => listener.remove()
  }, [session])

  useEffect(() => {
    if (session !== 'checking') return
    let active = true
    auth.session().then(next => {
      if (!active) return
      const missing = confirming.current && next === 'signedOut'
      confirming.current = false
      setSession(missing ? 'unavailable' : next)
    })
    return () => { active = false }
  }, [session, auth])

  const confirm = useCallback(() => {
    confirming.current = true
    setSession('checking')
  }, [])

  async function signOut() {
    try {
      setSession(await auth.logout())
      return true
    } catch {
      return false
    }
  }

  if (session === 'signedIn') {
    return (
      <>
        <StatusBar style="dark" />
        <Home mode={mode} onSignOut={signOut}>
          {examples && <Examples repository={examples} onExpired={() => setSession('signedOut')} />}
        </Home>
      </>
    )
  }

  return (
    <>
      <StatusBar style="light" />
      <SignIn mode={mode} onMode={onMode} auth={auth} status={session}
        onSuccess={confirm}
        onRetry={() => setSession('checking')}
      />
    </>
  )
}
