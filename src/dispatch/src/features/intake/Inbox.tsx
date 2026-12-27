import { useState } from 'react'
import { match, when } from '../../core/models/display.ts'
import { navigate } from '../../core/models/navigation.ts'
import type { Incoming } from '../../core/repositories/operations.ts'
import { useData, useDesk } from '../../core/ui/desk.tsx'
import { Table, SearchBox, type Column } from '../../core/ui/Table.tsx'
import { Confirm, State, LoadError } from '../../core/ui/Status.tsx'
import { Toggle } from '../../core/ui/Forms.tsx'

export function Inbox() {
  const { operations, open, book, board, references } = useDesk()
  const [query, search] = useState('')
  const [all, history] = useState(false)
  const [decline, ask] = useState<Incoming>()
  const { value, error } = useData(operations.inbox)
  const rows = (value ?? []).filter(
    ({ booking: b, decision, id, rideId, booker }) =>
      (decision === 'pending' || all) &&
      match(
        query,
        id,
        rideId,
        booker?.organization,
        booker?.name,
        booker?.email,
        b.guest.firstName,
        b.guest.lastName,
        b.guest.phone,
        b.service,
        b.pickup,
        b.destination,
      ),
  )
  const review = (row: Incoming) => {
    if (row.rideId) open(row.rideId)
    else if (row.decision === 'pending' && board)
      book({ intakeId: row.id, booking: row.booking, driverId: '' })
  }
  const columns: Column<Incoming>[] = [
    { label: 'Status', value: (r) => r.decision, show: (r) => <State value={r.decision} /> },
    { label: 'Requested pickup', value: (r) => r.booking.pickupLocal.replace('T', ' ') },
    { label: 'Passenger', value: (r) => r.booking.guest.firstName + ' ' + r.booking.guest.lastName },
    { label: 'Phone', value: (r) => r.booking.guest.phone },
    { label: 'Organization', value: (r) => r.booker?.organization },
    { label: 'Concierge', value: (r) => (r.booker ? r.booker.name + ' · ' + r.booker.email : '') },
    {
      label: 'Account check',
      value: (r) => {
        const who = r.booker
        if (!who) return ''
        const listed = references?.accounts.find(
          (a) =>
            a.data.name.toLowerCase() === who.organization.toLowerCase() &&
            a.data.concierges?.some((c) => c.email?.toLowerCase() === who.email.toLowerCase()),
        )
        return listed ? 'Listed contact · Verify request' : 'Unverified · Check with account'
      },
    },
    { label: 'Service', value: (r) => r.booking.service },
    { label: 'Pickup', value: (r) => r.booking.pickup },
    { label: 'Destination', value: (r) => r.booking.destination },
    { label: 'From', value: (r) => r.channel },
    { label: 'Received', value: (r) => r.requestedAt, show: (r) => when(r.requestedAt) },
    {
      label: 'Decision',
      value: (r) => r.rideId || r.reviewedBy,
      show: (r) =>
        r.decision === 'pending' ? (
          <div className="desk-choices">
            <button className="desk-link" disabled={!board} onClick={() => review(r)}>
              Review booking
            </button>
            <button className="desk-link" onClick={() => ask(r)}>
              Decline
            </button>
          </div>
        ) : r.rideId ? (
          <button className="desk-link" onClick={() => review(r)}>
            {r.rideId}
          </button>
        ) : (
          r.reviewedBy
        ),
    },
    { label: 'Request reference', value: (r) => r.id },
  ]
  return (
    <>
      <div className="desk-toolbar">
        <SearchBox label="Search requests" value={query} change={search} />
        <Toggle label="Include decisions from the last 30 days" value={all} change={history} />
        <div className="desk-spacer" />
        {!references?.settings.dispatchOnly && (
          <button className="desk-link" onClick={() => navigate('settings/integrations')}>
            Booking widgets
          </button>
        )}
      </div>
      <LoadError error={error} />
      <Table
        rows={rows}
        label="Booking requests"
        columns={columns}
        empty={value ? 'No matching requests.' : 'Loading requests…'}
      />
      {decline && (
        <Confirm
          title="Decline this request?"
          action="Decline request"
          close={() => ask(undefined)}
          notice="Request declined."
          save={(key) => operations.decline(key, decline.id)}
        >
          <p>
            {decline.booking.pickupLocal.replace('T', ' ')} · {decline.booking.pickup}
          </p>
          <p>No ride will be created. Contact the passenger separately.</p>
        </Confirm>
      )}
    </>
  )
}
