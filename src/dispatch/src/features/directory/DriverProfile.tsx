import type { ReactNode } from 'react'
import { nameOf, when } from '../../core/models/display.ts'
import { driverPin } from '../../core/models/map.ts'
import type { Driver } from '../../core/models/rides.ts'
import type { Member } from '../../core/repositories/operations.ts'
import { useDesk } from '../../core/ui/desk.tsx'
import { Identity, RecordProfile } from './RecordProfile.tsx'
import { State } from '../../core/ui/Status.tsx'
import { StreetMap } from '../../core/ui/StreetMap.tsx'

function DriverLocation({ driver }: { driver?: Driver }) {
  const pin = driver && driverPin(driver)
  const last = pin?.vehicle === 'last'
  const sample = driver?.location ?? driver?.lastLocation
  return (
    <section className="driver-location" aria-label="Shift and location">
      <div className="driver-position">
        {pin ? (
          <StreetMap compact label="Driver location" pins={[pin]} />
        ) : (
          <span className="desk-muted">No GPS shared</span>
        )}
        <State value={!driver?.online ? 'offline' : driver.busy ? 'busy' : 'available'} />
      </div>
      {sample && <small>{last ? 'Last known' : 'GPS'} · {when(sample.sampledAt)}</small>}
    </section>
  )
}

function VehicleSummary({ driver }: { driver?: Driver }) {
  const { references } = useDesk()
  const candidates = references?.records.filter(
    (v) => v.kind === 'vehicle' && !v.archived && v.data.driverId === driver?.id && v.data.name === driver?.vehicle,
  )
  const car = candidates?.length === 1 ? candidates[0].data : undefined
  return (
    <section>
      <h3>Vehicle</h3>
      <div className="driver-vehicle">{driver?.vehicle || 'No vehicle selected'}</div>
      {car && (
        <dl className="directory-facts">
          <dt>License plate</dt><dd>{car.plate || '—'}</dd>
          <dt>Vehicle type</dt><dd>{car.vehicleType || '—'}</dd>
          <dt>Vehicle specifications</dt><dd>{car.features?.join(', ') || 'None'}</dd>
        </dl>
      )}
    </section>
  )
}

type Props = {
  member: Member
  contact: ReactNode
  access: ReactNode
  pending: Member[]
}
export function DriverProfile({ member, contact, access, pending }: Props) {
  const { board } = useDesk()
  const driver = board?.drivers.find((d) => d.id === member.id)
  if (!member.id) {
    return (
      <div className="directory-driver">
        <div className="desk-grid">{contact}{access}</div>
        <h3>Pending drivers ({pending.length})</h3>
        <p>Pending profiles are linked when the driver first signs in.</p>
        {pending.length > 0 && (
          <table className="driver-pending">
            <thead><tr><th>Name</th><th>Email</th></tr></thead>
            <tbody>
              {pending.map((person) => (
                <tr key={person.id}><td>{nameOf(person.profile)}</td><td>{person.profile.email}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    )
  }
  const profile = (
    <div className="driver-overview">
      <Identity
        name={nameOf(member.profile)}
        status={member.disabled ? 'suspended' : member.pending ? 'pending' : 'active'}
      />
      <div className="desk-stack">
        <div className="desk-grid">{contact}</div>
        <VehicleSummary driver={driver} />
      </div>
      <DriverLocation driver={driver} />
    </div>
  )
  return (
    <RecordProfile
      tabs={[
        { name: 'Public Profile', content: profile },
        { name: 'Details', content: <div className="desk-grid">{access}</div> },
      ]}
    />
  )
}
