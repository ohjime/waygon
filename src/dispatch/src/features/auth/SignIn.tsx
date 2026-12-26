import { LoginArtwork } from './LoginArtwork.tsx'
import type { Session } from '../../core/models/auth.ts'
import './sign-in.css'

type Props = {
  status: Exclude<Session, 'signedIn'>
  onRetry: () => void
}

export function SignIn({ status, onRetry }: Props) {
  const error = new URLSearchParams(location.search).get('login')
  return (
    <main className="sign-in">
      <section className="panel" aria-labelledby="title">
        <div className="brand">
          <svg width="38" height="38" viewBox="0 0 32 32" aria-hidden="true">
            <rect width="32" height="32" rx="9" fill="var(--mint)" />
            <path d="M8 23L14 9h10l-6 14H8Zm3-7h10" stroke="var(--navy)" strokeWidth="3" />
          </svg>
          Waygon
        </div>
        <div className="content">
          <h1 id="title">Dispatch</h1>
          <p className="subtitle">Sign in with your Waygon account to view rides.</p>
          {status === 'checking' && <p role="status">Checking your session…</p>}
          {status === 'unavailable' && <>
            <p role="alert">Couldn’t check your session. Check your connection and try again.</p>
            <button className="primary" onClick={onRetry}>Retry</button>
          </>}
          {(status === 'signedOut' || status === 'localLogout') && <>
            {status === 'localLogout' && <p role="alert">Dispatch signed out. Your single sign-on session may still be active. Close this browser before leaving a shared device.</p>}
            {error === 'denied' && <p role="alert">This account does not have Dispatch access. Use a Dispatcher Admin account.</p>}
            {error === 'failed' && <p role="alert">Sign-in could not be completed. Try again.</p>}
            <a className="primary" href="/auth/login">Sign in
              <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 12h16m-6-6 6 6-6 6" />
              </svg>
            </a>
          </>}
        </div>
        <footer>Waygon Dispatch</footer>
      </section>
      <LoginArtwork />
    </main>
  )
}
