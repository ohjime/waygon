import type { Reservation } from '../../core/models/rides.ts'
import { Popup } from './Controls.tsx'
import { NotificationLog, type NotificationHistory } from './NotifyGuest.tsx'
import { historyTime } from './format.ts'

export function AuditLog({
  ride,
  history,
  close,
}: {
  ride: Reservation
  history: NotificationHistory
  close: () => void
}) {
  return (
    <Popup title={'Audit Log · ' + ride.id} close={close}>
      <div className="ow-audit">
        <p>
          Booked by <strong>{ride.bookedBy}</strong>
          {ride.source && ' · ' + ride.source}
          <br />
          Times are shown in Edmonton time.
        </p>
        <h3>Ride history</h3>
        {!ride.events.length && <p>No ride changes recorded.</p>}
        <ol className="ow-ride-history">
          {ride.events.map((event) => (
            <li key={event.version}>
              <strong>{event.action.replaceAll('_', ' ')}</strong>
              <small> · Version {event.version}</small>
              <div>{[event.author, event.role].filter(Boolean).join(' · ') || 'Author unavailable'}</div>
              {!!event.fields?.length && <div>Changed {event.fields.join(', ')}</div>}
              <small>
                Occurred {historyTime(event.occurredAt)}
                <br />
                Recorded {historyTime(event.recordedAt)}
              </small>
            </li>
          ))}
        </ol>
        <h3>Driver app receipts</h3>
        {!ride.deliveries.length && <p>No driver receipts yet.</p>}
        {ride.deliveries.map((d) => (
          <p key={d.id}>
            <strong>{d.driver}</strong> · {d.kind} · {historyTime(d.createdAt)}
            <br />
            {d.receivedAt ? 'App received · ' + historyTime(d.receivedAt) : 'Awaiting driver app receipt'}
          </p>
        ))}
        <h3>Ride Notification Logs</h3>
        <NotificationLog history={history} />
      </div>
      <div className="ow-popup-actions">
        <button type="button" onClick={close}>
          Done
        </button>
      </div>
    </Popup>
  )
}
