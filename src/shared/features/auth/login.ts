import type { Credentials, Failure } from '../../core/models/auth.ts'

export type Login = Credentials & {
  status: 'idle' | 'submitting' | 'failed'
  error?: Failure
}

type Event =
  | { type: 'changed'; field: keyof Credentials; value: string }
  | { type: 'submitted' }
  | { type: 'failed'; error: Failure }

export const emptyLogin: Login = { email: '', password: '', status: 'idle' }

export function canSubmit(form: Login) {
  return form.status !== 'submitting' && form.email.trim() !== '' && form.password !== ''
}

export function loginReducer(form: Login, event: Event): Login {
  switch (event.type) {
    case 'changed':
      if (form.status === 'submitting') return form
      return { ...form, [event.field]: event.value, status: 'idle', error: undefined }
    case 'submitted':
      if (!canSubmit(form)) return form
      return { ...form, status: 'submitting', error: undefined }
    case 'failed':
      return { ...form, status: 'failed', error: event.error, password: '' }
  }
}
