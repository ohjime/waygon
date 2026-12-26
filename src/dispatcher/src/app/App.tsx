import { useEffect, useState } from 'react'
import '../core/theme.css'
import { authRepository, restoredSession, type Session } from '../features/auth/repository.ts'
import { SignIn } from '../features/auth/SignIn.tsx'
import { Home } from '../features/home/Home.tsx'

const tabs = new BroadcastChannel('dispatcher-session')

export function App() {
  const [session, setSession] = useState<Session>({ status: 'checking' })

  useEffect(() => {
    if (session.status !== 'checking') return
    let active = true
    authRepository.session().then(result => {
      if (active) setSession(restoredSession(result))
    })
    return () => { active = false }
  }, [session.status])

  useEffect(() => {
    tabs.onmessage = () => setSession({ status: 'signedOut' })
    return () => { tabs.onmessage = null }
  }, [])

  async function signOut() {
    if (!(await authRepository.logout())) return false
    setSession({ status: 'signedOut' })
    tabs.postMessage('signedOut')
    return true
  }

  if (session.status === 'signedIn') return <Home onSignOut={signOut} />

  return (
    <SignIn
      status={session.status}
      onSuccess={user => setSession({ status: 'signedIn', user })}
      onRetry={() => setSession({ status: 'checking' })}
    />
  )
}
