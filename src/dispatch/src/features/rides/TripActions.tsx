import type { Reservation, Progress } from '../../core/models/rides.ts'
import { useDesk } from '../../core/ui/desk.tsx'
import { Confirm } from '../../core/ui/Status.tsx'
import { GuestContact, type NotificationHistory } from './NotifyGuest.tsx'
import { CloseBill } from './CloseBill.tsx'
import { Conversation } from './Conversation.tsx'
import { progressLabel } from './format.ts'

type Stage = Exclude<Progress, 'scheduled' | 'canceled'>
const transitions: Partial<Record<Progress, Stage>> = {
  scheduled: 'en_route',
  en_route: 'arrived',
  arrived: 'in_progress',
  in_progress: 'completed',
}

export function nextStage(ride: Reservation) {
  return ride.driverId && ride.billing === 'open' ? transitions[ride.progress] : undefined
}
export type Action = { type: 'progress' | 'bill' | 'messages' | 'notify' | 'archive'; ride: Reservation }
export function TripActions({
  action,
  history,
  blocked,
  close,
  done,
}: {
  action: Action
  history: NotificationHistory
  blocked?: string
  close: () => void
  done: () => void
}) {
  const { operations } = useDesk()
  const { type, ride } = action
  if (type === 'notify') return <GuestContact ride={ride} history={history} blocked={blocked} close={close} />
  if (type === 'messages') return <Conversation ride={ride} blocked={blocked} close={close} />
  if (type === 'bill') return <CloseBill ride={ride} blocked={blocked} close={close} done={done} />
  if (type === 'archive') {
    const text = ride.archived ? 'Restore' : 'Archive'
    return (
      <Confirm
        blocked={blocked}
        title={text + ' ' + ride.id + '?'}
        close={close}
        done={done}
        action={text}
        danger={!ride.archived}
        save={(key) => operations.archive(key, ride, !ride.archived)}
        notice={
          ride.archived ? 'Canceled ride restored.' : 'Archived. Choose Archived under Filters to find it.'
        }
      >
        <p>
          {ride.archived
            ? 'Return this ride to Canceled. It remains canceled.'
            : 'Archive this canceled ride.'}{' '}
          History and billing stay intact.
        </p>
      </Confirm>
    )
  }
  const stage = nextStage(ride)
  if (!stage) return null
  return (
    <Confirm
      blocked={blocked}
      title={ride.id + ' · ' + progressLabel(stage) + '?'}
      action={'Mark ' + progressLabel(stage)}
      danger={false}
      close={close}
      done={done}
      save={(key) => operations.progress(key, ride, stage)}
      notice={ride.id + ' · ' + progressLabel(stage)}
    >
      <p>
        Advance this trip on the driver’s behalf. The driver will see the new status on refresh. Confirm their
        current progress first.
      </p>
    </Confirm>
  )
}
