import { useEffect, useState } from 'react'
import '../core/theme.css'
import { restoredSession, type Session } from '@open-wagon/shared/core/auth'
import { RepositoryContext, useRepositories, type Repositories } from '../core/context.ts'
import { Playground } from '../examples/Playground.tsx'
import { SignIn } from '../features/auth/SignIn.tsx'
import { Home } from '../features/home/Home.tsx'
import { Rides } from '../features/rides/Rides.tsx'

const tabs = new BroadcastChannel('dispatcher-session')

export function App({ repositories }: { repositories: Repositories }) {
  return (
    <RepositoryContext.Provider value={repositories}>
      <SessionGate />
    </RepositoryContext.Provider>
  )
}

function SessionGate() {
  const { auth } = useRepositories()
  const [session, setSession] = useState<Session>({ status: 'checking' })
  const [route, setRoute] = useState(location.hash)

  useEffect(() => {
    const navigate = () => setRoute(location.hash)
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [])

  useEffect(() => {
    if (session.status !== 'checking') return
    let active = true
    auth.session().then(result => {
      if (active) setSession(restoredSession(result))
    })
    return () => { active = false }
  }, [session.status, auth])

  useEffect(() => {
    tabs.onmessage = () => setSession({ status: 'signedOut' })
    return () => { tabs.onmessage = null }
  }, [])

  async function signOut() {
    if (!(await auth.logout())) return false
    setSession({ status: 'signedOut' })
    tabs.postMessage('signedOut')
    return true
  }

  if (session.status === 'signedIn') {
    if (route === '#/rides/all') return <Rides />
    return (
      <Home onSignOut={signOut}>
        <a className="rides-link" href="#/rides/all">Open rides preview <span aria-hidden="true">→</span></a>
        <Playground />
      </Home>
    )
  }

  return (
    <SignIn
      status={session.status}
      onSuccess={user => setSession({ status: 'signedIn', user })}
      onRetry={() => setSession({ status: 'checking' })}
    />
  )
}
