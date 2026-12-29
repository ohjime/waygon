import { useEffect, useState } from 'react'
import type { Fix } from '../../../core/models/rides'
import type { Shift } from '../shift'

type Sharing = 'off' | 'on' | 'denied'
type Status = 'locating' | 'unavailable' | 'asking' | 'denied'

export type MapPosition = {
  fix?: Fix
  status: Status
  request: () => Promise<void>
}

// One foreground watch, with two distinct purposes. A driver can see the
// car on a ride without ever opting in to share a location with Dispatch.
export function usePosition(shift: Shift, online: boolean, foreground: boolean, onMap: boolean) {
  const [sharing, setSharing] = useState<Sharing>('off')
  const [fix, locate] = useState<Fix>()
  const [status, report] = useState<Status>('locating')
  const [attempt, retry] = useState(0)
  const publish = sharing === 'on'
  const watching = online && foreground && (publish || onMap)
  if (!online && sharing !== 'off') setSharing('off')

  useEffect(() => {
    if (!watching) return
    let active = true
    let unsubscribe: (() => void) | undefined
    let expiry: ReturnType<typeof setTimeout>
    function stop() {
      active = false
      clearTimeout(expiry)
      unsubscribe?.()
      locate(undefined)
      report('locating')
      if (publish) void shift.locate()
    }
    function failed() {
      if (!active) return
      stop()
      if (publish) setSharing('denied')
      report('unavailable')
    }
    // watch() only reads current permission. A prompt requires an explicit
    // tap on "Show my location" or the separate sharing control.
    expiry = setTimeout(failed, 30_000)
    shift
      .watch(
        (next) => {
          if (!active) return
          clearTimeout(expiry)
          expiry = setTimeout(failed, 120_000 - Math.max(0, Date.now() - Date.parse(next.sampledAt)))
          locate(next)
          if (publish) void shift.locate(next)
        },
        failed,
        !publish,
      )
      .then((cancel) => {
        if (active) unsubscribe = cancel
        else cancel()
      })
      .catch(failed)
    return () => {
      if (active) stop()
    }
  }, [watching, shift, publish, attempt])

  async function request() {
    report('asking')
    try {
      if (await shift.allowLocation()) {
        report('locating')
        retry((n) => n + 1)
        return
      }
    } catch {
      // The pickup and the directions action stay available without GPS.
    }
    report('denied')
  }

  const position: MapPosition = { fix: watching ? fix : undefined, status, request }
  return { sharing, setSharing, position }
}
