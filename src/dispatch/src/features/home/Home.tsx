import { useState, type ReactNode } from 'react'
import './home.css'

export function Home({ onSignOut, children }: { onSignOut: () => Promise<boolean>; children?: ReactNode }) {
  const [status, setStatus] = useState<'idle' | 'pending' | 'failed'>('idle')

  async function signOut() {
    setStatus('pending')
    if (!(await onSignOut())) setStatus('failed')
  }

  return (
    <main className="home">
      <header>
        <h1>Home</h1>
        <button onClick={signOut} disabled={status === 'pending'}>
          {status === 'pending' ? 'Signing out…' : 'Sign out'}
        </button>
      </header>
      {status === 'failed' && <p role="alert">Couldn’t sign out. Please try again.</p>}
      {children}
    </main>
  )
}
