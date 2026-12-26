import { StatusBar } from 'expo-status-bar'
import { useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import {
  SafeAreaProvider,
  initialWindowMetrics,
} from 'react-native-safe-area-context'
import { restoredSession, type Session } from '@open-wagon/shared/core/auth'
import { RepositoryContext, useRepositories } from '../core/context'
import { Examples } from '../examples/Examples'
import type { ExamplesRepository } from '../core/repositories/examples'
import { SignIn } from '../features/auth/SignIn'
import { Home } from '../features/home/Home'
import type { createRepositories } from './bootstrap'

export function App({ repositories }: { repositories: ReturnType<typeof createRepositories> }) {
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <RepositoryContext.Provider value={{ auth: repositories.auth }}>
        <SessionGate examples={repositories.examples} />
      </RepositoryContext.Provider>
    </SafeAreaProvider>
  )
}

function SessionGate({ examples }: { examples: ExamplesRepository }) {
  const { auth } = useRepositories()
  const [session, setSession] = useState<Session>({ status: 'checking' })

  const confirmingLogin = useRef(false)

  // Check the phone's cookie jar before showing Home, and recheck after backgrounding.
  useEffect(() => {
    if (session.status !== 'signedIn') return
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') setSession(current =>
        current.status === 'signedIn' ? { status: 'checking' } : current)
    })
    return () => listener.remove()
  }, [session.status])

  useEffect(() => {
    if (session.status !== 'checking') return
    let active = true
    auth
      .session()
      .then(result => {
        if (!active) return
        const next = restoredSession(result)
        const cookieMissing = confirmingLogin.current && next.status === 'signedOut'
        confirmingLogin.current = false
        setSession(cookieMissing ? { status: 'unavailable' } : next)
      })
      .catch(() => {
        if (active) setSession({ status: 'unavailable' })
      })
    return () => {
      active = false
    }
  }, [session.status, auth])

  async function signOut(): Promise<boolean> {
    try {
      if (!(await auth.logout())) return false
      setSession({ status: 'signedOut' })
      return true
    } catch {
      return false
    }
  }

  if (session.status === 'signedIn') {
    return (
      <>
        <StatusBar style="dark" />
        <Home onSignOut={signOut}>
          <Examples repository={examples} onExpired={() => setSession({ status: 'signedOut' })} />
        </Home>
      </>
    )
  }

  return (
    <>
      <StatusBar style="light" />
      <SignIn
        status={session.status}
        onSuccess={() => {
          confirmingLogin.current = true
          setSession({ status: 'checking' })
        }}
        onRetry={() => setSession({ status: 'checking' })}
      />
    </>
  )
}
