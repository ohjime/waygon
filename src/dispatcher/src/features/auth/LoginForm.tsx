import { useReducer, useState, type FormEvent } from 'react'
import { useRepositories } from '../../core/context.ts'
import type { User } from '@open-wagon/shared/core/auth'
import { canSubmit, emptyLogin, loginReducer } from '@open-wagon/shared/features/auth/login'

const messages = {
  rejected: 'The email or password is incorrect. Try again.',
  limited: 'Too many sign-in attempts. Wait a moment before trying again.',
  unavailable: 'Sign-in is unavailable. Check your connection and try again.',
}

export function LoginForm({ onSuccess }: { onSuccess: (user: User) => void }) {
  const { auth } = useRepositories()
  const [form, dispatch] = useReducer(loginReducer, emptyLogin)
  const [visible, setVisible] = useState(false)
  const busy = form.status === 'submitting'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSubmit(form)) return
    dispatch({ type: 'submitted' })
    const result = await auth.login(form)
    if ('user' in result) onSuccess(result.user)
    else {
      setVisible(false)
      dispatch({ type: 'failed', error: result.error })
    }
  }

  return (
    <form onSubmit={submit} method="post" aria-busy={busy}>
      <label htmlFor="email">Email address</label>
      <input id="email" name="email" type="email" autoComplete="username" required
        readOnly={busy} value={form.email} maxLength={254} autoCapitalize="none"
        onChange={e => dispatch({ type: 'changed', field: 'email', value: e.target.value })} />
      <label htmlFor="password">Password</label>
      <div className="password">
        <input id="password" name="password" type={visible ? 'text' : 'password'}
          autoComplete="current-password" maxLength={512} required readOnly={busy} value={form.password}
          onChange={e => dispatch({ type: 'changed', field: 'password', value: e.target.value })} />
        <button type="button" className="reveal" aria-label={visible ? 'Hide password' : 'Show password'}
          onClick={() => setVisible(!visible)}>
          <svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true">
            <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
            <circle cx="12" cy="12" r="3" />
            {visible && <path d="M3 3l18 18" />}
          </svg>
        </button>
      </div>
      {form.error && <p role="alert">{messages[form.error]}</p>}
      <button className="primary" disabled={!canSubmit(form)}>
        {busy ? 'Signing in…' : 'Sign in'}
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 12h16m-6-6 6 6-6 6" />
        </svg>
      </button>
    </form>
  )
}
