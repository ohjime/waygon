import { useCallback, useState } from 'react'
import type { Reservation } from '../../core/models/rides.ts'
import type { Delivery, MessageOptions } from '../../core/repositories/operations.ts'
import { historyTime } from './format.ts'
import { useData, useDesk, useWrite } from '../../core/ui/desk.tsx'
import { Editor, Field, Modal, Toggle } from '../../core/ui/Forms.tsx'
import { LoadError, State } from '../../core/ui/Status.tsx'

function DeliveryList({ items }: { items: Delivery[] }) {
  return (
    <>
      {items.map((d) => (
        <div className="ow-delivery" key={d.id}>
          <strong>{d.channel.toUpperCase()}</strong> · {d.purpose.replaceAll('_', ' ')} ·{' '}
          <State value={d.state} /> · {historyTime(d.created)}
          <br />
          <small>
            Version {d.version}
            {d.requestedBy ? ' · Requested by ' + d.requestedBy : ''}
            {' · '}
            {d.attempts} {d.attempts === 1 ? 'attempt' : 'attempts'}
            {d.changedAt && d.changedAt !== d.created && ' · Updated ' + historyTime(d.changedAt)}
          </small>
          {!!d.events?.length && (
            <details>
              <summary>Status history</summary>
              <ol>
                {d.events.map((event, i) => (
                  <li key={i}>
                    {event.state} · {historyTime(event.recordedAt)}
                  </li>
                ))}
              </ol>
            </details>
          )}
        </div>
      ))}
    </>
  )
}

export function useNotificationHistory(id: string) {
  const { operations } = useDesk()
  const read = useCallback(() => operations.deliveries(id), [operations, id])
  return useData(read)
}

export type NotificationHistory = ReturnType<typeof useNotificationHistory>

export function NotificationLog({ history }: { history: NotificationHistory }) {
  const { value, error, retry } = history
  return (
    <>
      {error ? (
        <LoadError error={error} retry={retry} />
      ) : !value ? (
        <p role="status">Loading notifications…</p>
      ) : value.length ? (
        <DeliveryList items={value} />
      ) : (
        <p>No ride notification logs found.</p>
      )}
      {!!value?.length && (
        <small>
          {value.length === 50 && 'Showing the latest 50 notifications. '}
          Accepted means the provider accepted the request. App receipt is recorded separately.
        </small>
      )}
    </>
  )
}

type Props = { blocked?: string; ride: Reservation; close: () => void }
type Channel = MessageOptions['channel']
export function GuestContact({ ride, close, blocked, history }: Props & { history: NotificationHistory }) {
  const [channel, choose] = useState<Channel>(ride.booking.guest.email ? 'email' : 'sms')
  const { references } = useDesk()
  if (ride.progress !== 'scheduled' && (ride.progress !== 'completed' || ride.billing !== 'closed'))
    return (
      <Modal title={'Notifications · ' + ride.id} close={close}>
        <div className="desk-body">
          <p>Confirmations are available for scheduled rides. Receipts require a completed, settled trip.</p>
          <NotificationLog history={history} />
        </div>
      </Modal>
    )
  if (!references)
    return (
      <Modal title="Passenger notification" close={close}>
        <p className="desk-body">Fleet settings unavailable.</p>
      </Modal>
    )
  return (
    <GuestPreview
      key={channel}
      blocked={blocked}
      ride={ride}
      close={close}
      channel={channel}
      choose={choose}
      settingsVersion={references.settings.version}
    />
  )
}

function GuestPreview({
  blocked,
  ride,
  close,
  channel,
  choose,
  settingsVersion,
}: Props & {
  channel: Channel
  choose: (v: Channel) => void
  settingsVersion: number
}) {
  const { operations } = useDesk()
  const { id, version } = ride
  const purpose = ride.progress === 'scheduled' ? 'confirmation' : 'receipt'
  const task = useWrite()
  // Keep the submitted command across live policy refreshes. A new policy
  // requires a new preview and consent, even with the same recipient.
  const [approved, allow] = useState<number>()
  const [riskFor, accept] = useState<string>()
  const consent = approved === settingsVersion
  const read = useCallback(async () => {
    const [connections, deliveries, preview] = await Promise.all([
      operations.connections(),
      operations.deliveries(id),
      operations.previewMessage(id, { version, settingsVersion, channel, purpose }),
    ])
    return { connections, deliveries, preview, settingsVersion }
  }, [channel, purpose, operations, id, version, settingsVersion])
  const { value: result, error, pending } = useData(read)
  const value = result?.settingsVersion === settingsVersion ? result : undefined
  const enabled = !!value?.connections[channel].enabled
  const prior = value?.deliveries.find(
    (d) => d.channel === channel && d.purpose === purpose && d.version === version,
  )
  const uncertain = prior?.state === 'uncertain'
  const failed = prior && ['rejected', 'superseded', 'expired', 'disabled', 'uncertain'].includes(prior.state)
  const submitted = prior && !failed
  const preview = value?.preview
  const risk = !!prior && riskFor === String(prior.id) && consent
  function submit() {
    void task.save(
      (key) =>
        operations.notifyGuest(key, id, {
          channel,
          purpose,
          version,
          settingsVersion,
          consent,
          retryOf: failed ? prior?.id : undefined,
          duplicateRisk: uncertain && risk,
        }),
      'Queued ' + purpose + '. Check Notification Logs for delivery status.',
      close,
    )
  }
  return (
    <Editor
      task={task}
      blocked={blocked}
      title={'Passenger ' + purpose + ' · ' + id}
      close={close}
      action={failed ? 'Retry delivery' : 'Queue delivery'}
      dirty={consent || risk}
      submit={submit}
      disabled={!enabled || !!error || pending || !preview || !!submitted || !consent || (uncertain && !risk)}
    >
      <Field label="Delivery method">
        <select value={channel} onChange={(e) => choose(e.target.value as Channel)}>
          <option value="email">Email</option>
          <option value="sms">SMS</option>
        </select>
      </Field>
      {value && !enabled && <p>Delivery is switched off for this channel. This is a preview only.</p>}
      <LoadError error={error} />
      {pending && !value && <p role="status">Checking the saved reservation…</p>}
      {preview && (
        <>
          <h3>{preview.subject}</h3>
          <p>
            To <b>{preview.to}</b>
          </p>
          <p className="ow-letter">{preview.body}</p>
          {prior && (
            <>
              <h3>Last attempt for this version</h3>
              <DeliveryList items={[prior]} />
            </>
          )}
          {submitted && <p>This message was already submitted.</p>}
          {enabled && !submitted && (
            <>
              <Toggle
                label="I verified this recipient and their consent to receive this message"
                value={consent}
                change={(on) => {
                  allow(on ? settingsVersion : undefined)
                  accept(undefined)
                }}
              />
              {uncertain && (
                <Toggle
                  label="The last result is unknown. I have checked with the provider and understand the risk of a duplicate."
                  value={risk}
                  disabled={!consent}
                  change={(on) => accept(on ? String(prior.id) : undefined)}
                />
              )}
            </>
          )}
        </>
      )}
    </Editor>
  )
}
