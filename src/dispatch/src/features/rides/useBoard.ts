import { useCallback, useEffect, useState } from 'react'
import { RideError } from '../../core/models/rides.ts'
import type { RideRepository } from '../../core/repositories/rides.ts'
import { useLiveRead } from '../../core/ui/useLiveRead.ts'
import { allRides, mergeSearch } from './format.ts'

export function useBoard(repository: RideRepository, onExpired: () => void) {
  const [filters, setFilters] = useState(allRides)
  const [pages, setPages] = useState(1)
  const [live, setLive] = useState(false)
  const [revision, setRevision] = useState(0)
  const [background,tick]=useState(0)
  const refresh = useCallback(() => setRevision((r) => r + 1), [])
  const handleError = useCallback(
    (e: unknown) => {
      if (e instanceof RideError && [401, 403].includes(e.status)) onExpired()
      return e instanceof RideError ? e.message : 'Could not load ride data. Please retry.'
    },
    [onExpired],
  )

  useEffect(() => {
    // One invalidation per burst. Always reconcile on reconnect and on focus,
    // including driver presence expiration without any subsequent write.
    let scheduled: ReturnType<typeof setTimeout> | undefined
    const onChange = () => {
      if (scheduled) return
      scheduled = setTimeout(() => {
        scheduled = undefined
        if(document.hidden)tick(n=>n+1)
        else refresh()
      }, 150)
    }
    const stop = repository.watch(onChange, setLive)
    const timer = setInterval(onChange, 20_000)
    document.addEventListener('visibilitychange', onChange)
    return () => {
      clearTimeout(scheduled)
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onChange)
      stop()
    }
  }, [repository, refresh])

  const read = useCallback(
    async () => ({
      filters,
      data: await repository.list(filters, pages),
    }),
    [repository, filters, pages],
  )
  const { value, pending, error } = useLiveRead(read, revision, handleError)
  const current = value?.filters === filters
  const board = !value ? null : current ? value.data : { ...value.data, rows: [], more: false }

  const search = useCallback((patch: Partial<typeof filters>) => {
    setFilters((previous) => mergeSearch(previous, patch))
    setPages(1)
  }, [])

  const more = useCallback(() => setPages((count) => count + 1), [])
  return {
    board,
    filters,
    search,
    pending: pending || !current,
    more,
    live,
    error: !!error,
    refresh,
    revision,
    activityRevision:revision+background,
    handleError,
  }
}
