import { LoginForm } from './LoginForm.tsx'
import { LoginArtwork } from './LoginArtwork.tsx'
import type { Session, User } from '@open-wagon/shared/core/auth'
import './sign-in.css'

type Props = {
  status: Exclude<Session['status'], 'signedIn'>
  onSuccess: (user: User) => void
  onRetry: () => void
}

export function SignIn({ status, onSuccess, onRetry }: Props) {
  return (
    <main className="sign-in">
      <section className="panel" aria-labelledby="title">
        <div className="brand">
          <svg width="38" height="38" viewBox="0 0 32 32" aria-hidden="true">
            <rect width="32" height="32" rx="9" fill="var(--mint)" />
            <path d="M8 23L14 9h10l-6 14H8Zm3-7h10" stroke="var(--navy)" strokeWidth="3" />
          </svg>
          Royal Wagon
        </div>
        <div className="content">
          <h1 id="title">Dispatcher sign in</h1>
          <p className="subtitle">Use your dispatcher account to continue.</p>
          {status === 'checking' && <p role="status">Checking your session…</p>}
          {status === 'signedOut' &&
            <LoginForm onSuccess={onSuccess} />}
          {status === 'unavailable' && <>
            <p role="alert">Couldn’t check your session. Check your connection and try again.</p>
            <button className="primary" onClick={onRetry}>Retry</button>
          </>}
        </div>
        <footer>Royal Wagon Accessible Inc.</footer>
      </section>
      <LoginArtwork />
    </main>
  )
}
