import { useLayoutEffect, useRef, useState } from 'react'
import { unconfirmed,RideError, type Draft, type Driver, type Revision } from '../../core/models/rides.ts'
import type { RideRepository } from '../../core/repositories/rides.ts'

export type NextStep = 'copy' | 'return' | 'edit'
export type Guard = 'dirty' | 'uncertain' | null
export type DrawerProps = {
  repository: RideRepository
  drivers: Driver[]
  saved: (ride: Revision, action: 'booked' | 'updated' | 'canceled', next?: NextStep, draft?: Draft) => void
  saving: boolean
  setSaving: (saving: boolean) => void
  setGuard: (guard: Guard) => void
  close: () => void
  handleError: (e: unknown) => string
}

type Operation =
  | { kind: 'save'; id: string; draft: Draft; current?: Revision; next?: NextStep }
  | { kind: 'cancel'; id: string; current: Revision }

export function useSave(props: DrawerProps, dirty: boolean, refresh?: () => void) {
  const { repository, saved, setSaving, handleError, setGuard } = props
  const busy = useRef(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState<Operation | null>(null)
  useLayoutEffect(() => {
    setGuard(retry ? 'uncertain' : dirty ? 'dirty' : null)
  }, [dirty, retry, setGuard])

  async function submit(operation: Operation) {
    if (busy.current || (retry && retry !== operation)) return
    busy.current = true
    setSaving(true)
    setError('')
    try {
      if (operation.kind === 'cancel') {
        saved(await repository.cancel(operation.id, operation.current), 'canceled')
      } else {
        const response = await repository.save(operation.id, operation.draft, operation.current)
        saved(response, operation.current ? 'updated' : 'booked', operation.next, operation.draft)
      }
    } catch (e) {
      const uncertain = unconfirmed(e)
      setRetry(uncertain ? operation : null)
      setError(handleError(e))
      if (e instanceof RideError && e.status === 409) refresh?.()
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  return {
    save(draft: Draft, current?: Revision, next?: NextStep) {
      if (retry?.kind === 'cancel') return
      return submit(retry ?? { kind: 'save', id: crypto.randomUUID(), draft, current, next })
    },
    cancel(current: Revision) {
      if (retry?.kind === 'save') return
      return submit(retry ?? { kind: 'cancel', id: crypto.randomUUID(), current })
    },
    error,
    uncertain: retry?.kind,
    clearError: () => {
      if (!retry) setError('')
    },
  }
}
