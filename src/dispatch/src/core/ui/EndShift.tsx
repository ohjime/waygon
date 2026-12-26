import type { Driver } from '../models/rides.ts'
import { useDesk } from './desk.tsx'
import { Confirm } from './Status.tsx'

export function EndShift({ driver, close }: { driver: Driver; close: () => void }) {
  const { operations } = useDesk()
  return (
    <Confirm
      title="End driver shift?"
      action="Take offline"
      close={close}
      save={(key) => operations.offline(key, driver)}
      notice="Driver taken offline."
    >
      <p>
        {driver.name} will stop sharing their position and receiving live updates until they explicitly go
        online. Existing rides stay assigned.
      </p>
      {driver.busy && (
        <p role="alert">This driver is on a trip. Check in with them before ending their shift.</p>
      )}
    </Confirm>
  )
}
