import { StatusBar } from 'expo-status-bar'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context'
import type { Mode, Session } from '../core/models/connection'

import { ThemeProvider } from '../core/ui/Appearance'
import { SignIn } from '../features/auth/SignIn'
import { Account } from '../features/account/Account'
import { Rides } from '../features/rides/Rides'
import { createShift } from '../features/rides/shift'
import { Home } from '../features/home/Home'
import { createRepositories, initialMode, Examples } from './bootstrap'

type Props = { startMode?: Mode; connect?: typeof createRepositories }

export function App({ startMode = initialMode(), connect = createRepositories }: Props) {
  const [mode, setMode] = useState<Mode>(__DEV__ ? startMode : 'production')
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <ThemeProvider key={mode} mock={__DEV__ && mode === 'mock'}>
        <SessionGate mode={mode} onMode={setMode} connect={connect} />
      </ThemeProvider>
    </SafeAreaProvider>
  )
}

// Remount on a mode change so a late response from one environment cannot open another.
function SessionGate({
  mode,
  onMode,
  connect,
}: {
  mode: Mode
  onMode: (mode: Mode) => void
  connect: typeof createRepositories
}) {
  const [{ auth, examples, rides, driver }] = useState(() => connect(mode))
  const [shift] = useState(() => createShift(rides))
  const work = useSyncExternalStore(shift.subscribe, shift.snapshot)
  useEffect(() => () => shift.reset(), [shift])
  const [session, setSession] = useState<Session>('checking')
  const confirming = useRef(false)
  const signingOut = useRef(false)

  useEffect(() => {
    if (session !== 'checking') return
    let active = true
    auth.session().then((next) => {
      if (!active) return
      if (next !== 'signedIn') shift.reset()
      const missing = confirming.current && next === 'signedOut'
      confirming.current = false
      setSession(missing ? 'unavailable' : next)
    })
    return () => {
      active = false
    }
  }, [session, auth, shift])

  const confirm = useCallback(() => {
    confirming.current = true
    setSession('checking')
  }, [])

  const expire = useCallback(() => {
    shift.reset()
    setSession('expired')
  }, [shift])

  // An online shift already revalidates its session with every refresh. When
  // off shift, recheck on use so an active driver isn't counted as idle. No
  // timer keeps an unattended phone signed in.
  const interaction = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (session !== 'signedIn') return
    let active = true
    let foreground = AppState.currentState !== 'background' && AppState.currentState !== 'inactive'
    let checking = false
    const interval = 5 * 60_000
    let next = Date.now() + interval
    async function verify() {
      const state = shift.snapshot()
      if (!foreground || signingOut.current || state.active || state.busy || checking) return
      checking = true
      const result = await auth.session()
      checking = false
      if (!active || signingOut.current) return
      if (result === 'signedOut') expire()
      next = Date.now() + (result === 'unavailable' ? 30_000 : interval)
    }
    interaction.current = () => {
      if (Date.now() >= next) void verify()
    }
    const listener = AppState.addEventListener('change', (state) => {
      foreground = state === 'active'
      if (foreground) void verify()
    })
    return () => {
      active = false
      interaction.current = null
      listener.remove()
    }
  }, [session, shift, auth, expire])

  async function signOut() {
    if (signingOut.current) return true
    signingOut.current = true
    try {
      await shift.stop()
      setSession(await auth.logout())
      return true
    } catch {
      return false
    } finally {
      signingOut.current = false
    }
  }

  if (session === 'signedIn') {
    const mock = __DEV__ && mode === 'mock'
    return (
      <Home onSignOut={signOut} onInteraction={() => interaction.current?.()}>
        {(logout) => (
          <Account
            mode={mode}
            repository={driver}
            expectedId={work.driverId}
            online={work.active}
            connected={work.connected}
            expire={expire}
            refresh={shift.refresh}
            signOut={logout}
            examples={Examples && examples && <Examples repository={examples} onExpired={expire} />}
          >
            {(profile, settings, updates) => (
              <Rides
                shift={shift}
                mock={mock}
                onExpired={expire}
                repository={driver}
                profile={profile}
                settings={settings}
                updates={updates}
              />
            )}
          </Account>
        )}
      </Home>
    )
  }

  return (
    <>
      <StatusBar style="light" />
      <SignIn
        mode={mode}
        onMode={onMode}
        auth={auth}
        status={session}
        onSuccess={confirm}
        onRetry={() => setSession('checking')}
      />
    </>
  )
}
