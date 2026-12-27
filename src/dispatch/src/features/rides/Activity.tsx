import { useEffect, useRef } from 'react'
import { when } from '../../core/models/display.ts'
import { navigate } from '../../core/models/navigation.ts'
import type { Activity, Settings } from '../../core/repositories/operations.ts'
import { useDesk } from '../../core/ui/desk.tsx'
import { LoadError } from '../../core/ui/Status.tsx'
import { Popup } from './Controls.tsx'

type Counts = { incoming: number; overdue: number; unassigned: number; message: number }

// Only alert on increases after the first successful snapshot. A browser
// requires a real user gesture before audio can play.
export function useActivitySound(
  alerts: Settings['alerts'] | undefined,
  activity: Activity | null,
  overdue: number | undefined,
) {
  const audio = useRef<AudioContext | null>(null)
  const last = useRef<Counts | null>(null)
  useEffect(() => {
    if ((!alerts?.audio && !alerts?.requestSound) || typeof AudioContext === 'undefined') return
    function enable() {
      try {
        const ctx = audio.current ?? new AudioContext()
        audio.current = ctx
        if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
      } catch {
        /* A blocked sound must not interrupt dispatch. */
      }
    }
    document.addEventListener('pointerdown', enable)
    document.addEventListener('keydown', enable)
    return () => {
      document.removeEventListener('pointerdown', enable)
      document.removeEventListener('keydown', enable)
      void audio.current?.close().catch(() => {})
      audio.current = null
    }
  }, [alerts?.audio, alerts?.requestSound])
  useEffect(() => {
    if (!activity || overdue == null || !alerts) return
    const previous = last.current
    last.current = {
      incoming: activity.incoming,
      overdue,
      unassigned: activity.unassigned,
      message: activity.latestMessage,
    }
    const ctx = audio.current
    if (!previous || ctx?.state !== 'running') return
    if (
      !(
        (alerts.requestSound && activity.incoming > previous.incoming) ||
        (alerts.audio &&
          ((alerts.messages && activity.latestMessage > previous.message) ||
            (alerts.unassigned && activity.unassigned > previous.unassigned) ||
            (alerts.overdue && overdue > previous.overdue)))
      )
    )
      return
    const wave = ctx.createOscillator()
    const gain = ctx.createGain()
    wave.frequency.value = 780
    gain.gain.setValueAtTime(0, ctx.currentTime)
    gain.gain.linearRampToValueAtTime(0.09, ctx.currentTime + 0.008)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18)
    wave.connect(gain).connect(ctx.destination)
    wave.start()
    wave.stop(ctx.currentTime + 0.2)
  }, [activity, overdue, alerts])
}

export function ActivityLinks({ activity }: { activity: Activity | null }) {
  const { references, showRides } = useDesk()
  if (!activity) return null
  return (
    <>
      {references?.settings.alerts.unassigned && activity.unassigned > 0 && (
        <button className="ow-warning" onClick={() => showRides({ status: 'unassigned' })}>
          {activity.unassigned} unassigned
        </button>
      )}
      {activity.incoming > 0 && (
        <button
          className={references?.settings.alerts.highlightRequests ? 'ow-warning' : undefined}
          onClick={() => navigate('rides/uploads')}
        >
          {activity.incoming} booking request{activity.incoming === 1 ? '' : 's'}
        </button>
      )}
    </>
  )
}

export function Threads({
  activity,
  error,
  close,
  open,
}: {
  activity: Activity | null
  error: string
  close: () => void
  open: (id: string) => void
}) {
  return (
    <Popup title="Driver messages" close={close}>
      <LoadError error={error} />
      <p>Active assignments and recent conversations across the fleet</p>
      <div className="ow-thread-list">
        {activity?.threads.map((r) => (
          <button
            type="button"
            className="ow-driver-row"
            key={r.rideId}
            onClick={() => {
              close()
              open(r.rideId)
            }}
          >
            <strong>{r.driver}</strong>
            <span>{r.rideId}</span>
            <small>
              {!r.open ? 'Closed' : !r.at ? 'Pickup' : r.fromDriver ? 'Driver replied' : 'Sent'} ·{' '}
              {when(r.at ?? r.pickupAt)}
            </small>
          </button>
        ))}
        {!activity && !error && <p>Loading conversations…</p>}
        {activity && !activity.threads.length && <p>No current conversations.</p>}
        {activity?.threads.length === 100 && (
          <small>Showing 100 conversations. Open earlier ones from the reservation.</small>
        )}
      </div>
    </Popup>
  )
}
