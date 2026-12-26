import { useCallback, useEffect, useRef, useState } from 'react'
import type { Reservation } from '../../core/models/rides.ts'
import { when } from '../../core/models/display.ts'
import { useData, useDesk, useWrite } from '../../core/ui/desk.tsx'
import { Editor, Note } from '../../core/ui/Forms.tsx'
import { LoadError } from '../../core/ui/Status.tsx'

export function Conversation({
  ride,
  close,
  blocked,
}: {
  blocked?: string
  ride: Reservation
  close: () => void
}) {
  const { operations, board } = useDesk()
  const load = useCallback(() => operations.thread(ride.id), [operations, ride.id])
  const { value, error } = useData(load)
  const [body, type] = useState('')
  const [stars, choose] = useState(0)
  const [comment, write] = useState('')
  const cmd = useWrite()
  const end = useRef<HTMLDivElement>(null)
  const driver = (id: string) => board?.drivers.find((d) => d.id === id)?.name || 'Driver'
  const messages = value?.messages ?? []
  const latest = messages.at(-1)?.id
  useEffect(() => {
    if (latest) end.current?.scrollIntoView({ block: 'nearest' })
  }, [latest])
  const canRate =
    !!value && ride.progress === 'completed' && !!ride.driverId && !value.ratings.some((r) => !r.byDriver)
  const canSend = ride.billing === 'open' && !!ride.driverId
  const [rating, rate] = useState(ride.billing === 'closed')
  const reviewing = rating && canRate
  function submit() {
    if (reviewing)
      void cmd.save(
        (key) => operations.rate(key, ride.id, ride.driverId, stars, comment),
        'Driver rating saved.',
        close,
      )
    else if (canSend)
      void cmd.save(
        (key) => operations.message(key, ride.id, ride.driverId, body.trim()),
        '',
        () => type(''),
      )
    else close()
  }
  return (
    <Editor
      title={ride.id + ' · ' + (ride.driverId ? driver(ride.driverId) : 'Conversation')}
      task={cmd}
      blocked={blocked}
      close={close}
      action={reviewing ? 'Save rating' : canSend ? 'Send message' : 'Done'}
      submit={submit}
      disabled={!value || !!error || (reviewing ? !stars : canSend && !body.trim())}
      dirty={!!(body || comment || stars)}
      extra={
        canRate &&
        canSend && (
          <button
            type="button"
            className="desk-link desk-left"
            disabled={cmd.locked || !!blocked || !!body || !!stars || !!comment}
            onClick={() => rate(!rating)}
          >
            {rating ? 'Messages' : 'Rate driver'}
          </button>
        )
      }
    >
      <LoadError error={error} />
      <div className="ow-thread" aria-label="Ride messages">
        {value && !messages.length && <p>No messages for this ride.</p>}
        {messages.map((m) => (
          <article key={m.id} data-sent={!m.fromDriver}>
            <small>
              {m.fromDriver ? driver(m.driverId) : 'Dispatch → ' + driver(m.driverId)} · {when(m.at)}
            </small>
            <div>{m.body}</div>
          </article>
        ))}
        <div ref={end} />
      </div>
      {value?.ratings.map((r) => (
        <p key={String(r.byDriver)}>
          {r.byDriver ? 'Passenger' : 'Driver'} · {r.stars} / 5 {r.comment}
        </p>
      ))}
      {reviewing ? (
        <>
          <div className="desk-choices">
            {[1, 2, 3, 4, 5].map((i) => (
              <button
                type="button"
                className="desk-button"
                key={i}
                aria-pressed={stars === i}
                aria-label={i + ' stars'}
                onClick={() => choose(i)}
              >
                {i <= stars ? '★' : '☆'}
              </button>
            ))}
          </div>
          <Note label="Feedback for the driver" value={comment} set={write} maxLength={500} />
        </>
      ) : (
        canSend && (
          <Note label={'Message ' + driver(ride.driverId) + ' in Waygon Driver'} value={body} set={type} />
        )
      )}
    </Editor>
  )
}
