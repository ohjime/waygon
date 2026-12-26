import type { Reservation, Progress } from '../../core/models/rides.ts'
import { useDesk } from '../../core/ui/desk.tsx'
import { Confirm } from '../../core/ui/Status.tsx'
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
import { GuestContact } from './NotifyGuest.tsx'

export function nextStage(ride: Reservation) {
  return ride.driverId && ride.billing === 'open' ? transitions[ride.progress] : undefined
}
export type Action = { type: 'progress' | 'bill' | 'messages' | 'notify' | 'archive'; ride: Reservation }
export function TripActions({ action, close, done }: { action: Action; close: () => void; done: () => void }) {
  const { operations } = useDesk()
  const { type, ride } = action
  if (type === 'notify') return <GuestContact ride={ride} close={close} />
  if (type === 'messages') return <Conversation ride={ride} close={close} />
  if (type === 'bill') return <CloseBill ride={ride} close={close} done={done} />
  if (type === 'archive') {
    const text = ride.archived ? 'Restore' : 'Archive'
    return (
      <Confirm
        title={text + ' ' + ride.id + '?'}
        close={close}
        done={done}
        action={text}
        danger={!ride.archived}
        save={(key) => operations.archive(key, ride, !ride.archived)}
        notice={ride.archived ? 'Canceled ride restored.' : 'Archived. Find it under Restore Rides.'}
      >
        <p>
          {ride.archived
            ? 'Return this ride to Canceled. It remains canceled.'
            : 'Move this canceled ride to Restore Rides.'}{' '}
          History and billing stay intact.
        </p>
      </Confirm>
    )
  }
  const stage = nextStage(ride)
  if (!stage) return null
  return (
    <Confirm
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
