import { Boundary } from './Boundary.tsx'
import { allowNavigation, rememberInterrupted } from '../core/ui/guard.ts'
import { useCallback, useEffect, useState } from 'react'
import '../core/theme.css'
import { RepositoryContext, type Repositories } from '../core/context.ts'
import type { Page } from '../core/models/navigation.ts'
import type { Search } from '../core/models/rides.ts'
import type { Session } from '../core/models/auth.ts'
import { Playground } from '../examples/Playground.tsx'
import { SignIn } from '../features/auth/SignIn.tsx'
import { Home } from '../features/home/Home.tsx'
import { Schedule } from '../features/intake/Schedule.tsx'
import { DispatchPage } from './DispatchPage.tsx'
import { Rides } from '../features/rides/Rides.tsx'

const examples = import.meta.env.DEV || import.meta.env.VITE_EXAMPLES === 'true'
const tabs = new BroadcastChannel('waygon-dispatch')

export function App({ repositories }: { repositories: Repositories }) {
  const path = location.pathname
  if (path === '/schedule/customer' || path === '/schedule/concierge')
    return (
      <Schedule
        channel={path === '/schedule/concierge' ? 'concierge' : 'customer'}
        operations={repositories.operations}
      />
    )
  return (
    <Boundary>
      <Staff repositories={repositories} />
    </Boundary>
  )
}
function Staff({ repositories }: { repositories: Repositories }) {
  const { auth } = repositories
  const [session, setSession] = useState<Session>('checking')
  const [{ route, boardSearch }, setRoute] = useState<{ route: string; boardSearch?: Search }>({
    route: location.hash,
  })

  // Keep passenger search text out of URLs and browser history. Commit the
  // filter and route only after the current editor permits navigation.
  const visitBoard = useCallback((page: Page, boardSearch?: Search) => {
    if (!allowNavigation()) return false
    const route = '#/' + page
    history.pushState(null, '', route)
    setRoute({ route, boardSearch })
    return true
  }, [])

  useEffect(() => {
    const navigate = () => {
      if (location.hash === route) return
      if (!allowNavigation()) {
        history.replaceState(null, '', location.pathname + location.search + route)
        return
      }
      setRoute({ route: location.hash })
    }
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [route])

  useEffect(() => {
    if (session !== 'checking' && session !== 'signedIn') return
    let active = true
    async function check() {
      const next = await auth.session()
      // A transient check failure must not destroy an in-memory reservation
      // draft. Every API request still checks authorization on the server.
      if (active && !(session === 'signedIn' && next === 'unavailable')) {
        if (session === 'signedIn' && next !== 'signedIn') rememberInterrupted()
        setSession(next)
      }
    }
    if (session === 'checking') void check()
    const foreground = () => {
      if (!document.hidden) void check()
    }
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
    tabs.onmessage = (event) => {
      rememberInterrupted()
      setSession(event.data === 'localLogout' ? 'localLogout' : 'signedOut')
    }
    return () => {
      tabs.onmessage = null
    }
  }, [])

  const expire = useCallback(() => {
    rememberInterrupted()
    setSession('signedOut')
  }, [])

  async function signOut() {
    const result = await auth.logout()
    if (result === 'failed') return false
    history.replaceState(null, '', '/')
    setSession(result === 'done' ? 'signedOut' : 'localLogout')
    tabs.postMessage(result === 'done' ? 'signedOut' : 'localLogout')
    return true
  }

  if (session !== 'signedIn') {
    return <SignIn status={session} onRetry={() => setSession('checking')} />
  }
  if (examples && route === '#/examples') {
    return (
      <RepositoryContext.Provider value={repositories}>
        <Home onSignOut={signOut}>
          <a className="rides-link" href="/">
            Back to rides
          </a>
          <Playground />
        </Home>
      </RepositoryContext.Provider>
    )
  }
  return (
    <Rides
      route={route}
      boardSearch={boardSearch}
      visitBoard={visitBoard}
      operations={repositories.operations}
      repository={repositories.rides}
      onExpired={expire}
      onSignOut={signOut}
    >
      <DispatchPage />
    </Rides>
  )
}
