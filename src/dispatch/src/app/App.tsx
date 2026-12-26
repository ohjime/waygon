import { useEffect, useState } from 'react'
import '../core/theme.css'
import { RepositoryContext, type Repositories } from '../core/context.ts'
import type { Session } from '../core/models/auth.ts'
import { Playground } from '../examples/Playground.tsx'
import { SignIn } from '../features/auth/SignIn.tsx'
import { Home } from '../features/home/Home.tsx'
import { Rides } from '../features/rides/Rides.tsx'

const examples = import.meta.env.DEV || import.meta.env.VITE_EXAMPLES === 'true'
const tabs = new BroadcastChannel('waygon-dispatch')

export function App({ repositories }: { repositories: Repositories }) {
  const { auth } = repositories
  const [session, setSession] = useState<Session>('checking')
  const [route, setRoute] = useState(location.hash)

  useEffect(() => {
    const navigate = () => setRoute(location.hash)
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [])

  useEffect(() => {
    if (session !== 'checking' && session !== 'signedIn') return
    let active = true
    async function check() {
      const next = await auth.session()
      if (active) setSession(next)
    }
    if (session === 'checking') void check()
    const foreground = () => { if (!document.hidden) void check() }
    const timer = window.setInterval(foreground, 60_000)
    document.addEventListener('visibilitychange', foreground)
    window.addEventListener('pageshow', foreground)
    return () => {
      active = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', foreground)
      window.removeEventListener('pageshow', foreground)
    }
  }, [session, auth])

  useEffect(() => {
    tabs.onmessage = () => setSession('signedOut')
    return () => { tabs.onmessage = null }
  }, [])

  async function signOut() {
    const result = await auth.logout()
    if (result === 'failed') return false
    history.replaceState(null, '', '/')
    setSession(result === 'done' ? 'signedOut' : 'localLogout')
    tabs.postMessage('signedOut')
    return true
  }

  if (session !== 'signedIn') {
    return <SignIn status={session} onRetry={() => setSession('checking')} />
  }
  if (examples && route === '#/examples') {
    return (
      <RepositoryContext.Provider value={repositories}>
        <Home onSignOut={signOut}>
          <a className="rides-link" href="/">Back to rides</a>
          <Playground />
        </Home>
      </RepositoryContext.Provider>
    )
  }
  return <Rides onSignOut={signOut} />
}
