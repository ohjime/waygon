import { RideInputs, passengerRange } from '../../core/ui/RideInputs.tsx'
import { useCallback, useState } from 'react'
import type { Operations, RequestForm, Schedule as Hours } from '../../core/repositories/operations.ts'
import { RideError } from '../../core/models/rides.ts'
import { clock } from '../../core/models/display.ts'
import { Problem, useCommand } from '../../core/ui/desk.tsx'
import { useLiveRead } from '../../core/ui/useLiveRead.ts'
import { Field, Input, Note, Numeric } from '../../core/ui/Forms.tsx'
import './schedule.css'

type Props = { channel: 'customer' | 'concierge'; operations: Operations }
function explain(e: unknown) {
  return e instanceof RideError ? e.message : 'We could not reach the booking desk.'
}

// This entry point never asks for a staff session. Operations uses credentials:
// omit for both requests, including when a dispatcher previews an embedded form.
export function Schedule({ channel, operations }: Props) {
  const [revision, refresh] = useState(0)
  const load = useCallback(() => operations.schedule(channel), [operations, channel])
  const { value, error } = useLiveRead(load, revision, explain)
  return (
    <main className="schedule" data-theme={value?.theme ?? 'default'}>
      <section>
        <header>
          {value?.logo ? (
            <img src={value.logo} width={36} height={36} alt="" />
          ) : (
            <span className="schedule-mark" aria-hidden="true">
              W
            </span>
          )}
          <strong>{value?.company ?? 'Waygon'}</strong>
          {value?.phone && <a href={'tel:' + value.phone.replace(/[^\d+]/g, '')}>{value.phone}</a>}
        </header>
        {error ? (
          <div role="alert">
            <h1>Booking unavailable</h1>
            <p>{error}</p>
            <button onClick={() => refresh((n) => n + 1)}>Try again</button>
          </div>
        ) : !value ? (
          <p role="status">Getting service hours…</p>
        ) : !value.services.length ? (
          <p>There are no online services available. Please contact the fleet.</p>
        ) : (
          <Request channel={channel} operations={operations} hours={value} key={revision} />
        )}
      </section>
    </main>
  )
}

function Request({ channel, operations, hours }: Props & { hours: Hours }) {
  const [saved, complete] = useState('')
  const [form, set] = useState<RequestForm>({
    serviceId: hours.services[0].id,
    pickupLocal: '',
    guest: { firstName: '', lastName: '', phone: '' },
    pickup: '',
    destination: '',
    passengers: 1,
  })
  const change = (patch: Partial<RequestForm>) => set((old) => ({ ...old, ...patch }))
  const contact = (field: keyof RequestForm['guest']) => (value: string) =>
    set((old) => ({ ...old, guest: { ...old.guest, [field]: value } }))
  const task = useCommand(explain)
  const service = hours.services.find((row) => row.id === form.serviceId)!
  const concierge = channel === 'concierge'
  if (saved)
    return (
      <div role="status">
        <h1>Request received</h1>
        <p>
          Dispatch will review your request and contact you to confirm availability. Your ride is not booked
          yet.
        </p>
        <p>
          Request reference
          <br />
          <strong>{saved}</strong>
        </p>
        <button onClick={() => location.reload()}>Request another ride</button>
      </div>
    )
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!task.locked)
          void task.submit(
            (key) =>
              operations.request(
                key,
                channel,
                service.onDemandOnly
                  ? { ...form, onDemand: true, pickupLocal: hours.fleetNow.slice(0, 16) }
                  : form,
              ),
            (result) => complete(result.id),
          )
      }}
    >
      <h1>{concierge ? 'Arrange a passenger ride' : 'Request a ride'}</h1>
      <p>
        Pickups from {clock(hours.openMinute)} to{' '}
        {hours.closeMinute === 1440 ? 'midnight' : clock(hours.closeMinute)} in Edmonton time. Dispatch will
        contact you to confirm.
      </p>
      <fieldset disabled={task.locked}>
        {concierge && (
          <>
            <h2>Booking contact</h2>
            <p>
              Use your work details. Dispatch will verify the organization before approving account billing.
            </p>
            {(
              [
                ['organization', 'Organization'],
                ['name', 'Your name'],
                ['email', 'Work email'],
              ] as const
            ).map(([k, label]) => (
              <Input
                key={k}
                label={label}
                required
                type={k === 'email' ? 'email' : 'text'}
                maxLength={k === 'email' ? 254 : 120}
                value={form.booker?.[k]}
                set={(text) =>
                  set((prev) => ({
                    ...prev,
                    booker: { name: '', email: '', organization: '', ...prev.booker, [k]: text },
                  }))
                }
              />
            ))}
            <h2>Ride details</h2>
          </>
        )}
        <Field
          label="Service"
          wide
          hint={[
            'Up to ' + service.capacity + ' passengers',
            service.leadMinutes ? service.leadMinutes + ' minutes’ notice' : '',
            service.advanceDays ? 'Book up to ' + service.advanceDays + ' days ahead' : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        >
          <select
            required
            value={form.serviceId}
            onChange={(e) => change({ serviceId: e.target.value, answers: undefined })}
          >
            {hours.services.map((s) => (
              <option value={s.id} key={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Input
          label="Pickup address"
          value={form.pickup}
          set={(pickup) => change({ pickup })}
          required
          maxLength={300}
          wide
        />
        <Input
          label="Destination"
          value={form.destination}
          set={(destination) => change({ destination })}
          required
          maxLength={300}
          wide
        />
        {service.onDemandOnly ? (
          <p>On-demand pickup · Dispatch will confirm the time.</p>
        ) : (
          <Input
            type="datetime-local"
            label="Pickup date and time"
            value={form.pickupLocal}
            min={hours.fleetNow.slice(0, 16)}
            set={(pickupLocal) => change({ pickupLocal })}
            required
          />
        )}
        <RideInputs
          inputs={service.inputs}
          answers={form.answers}
          change={(answers) => change({ answers })}
        />
        <Numeric
          label="Passengers"
          {...passengerRange(service.inputs, service.capacity)}
          value={form.passengers}
          set={(passengers) => change({ passengers })}
        />
        <h2>{concierge ? 'Passenger contact' : 'Your contact details'}</h2>
        <Input
          label="First name"
          value={form.guest.firstName}
          set={contact('firstName')}
          maxLength={80}
          required
        />
        <Input
          label="Last name"
          value={form.guest.lastName}
          set={contact('lastName')}
          maxLength={80}
          required
        />
        <Input
          type="tel"
          label="Phone"
          value={form.guest.phone}
          set={contact('phone')}
          required={!hours.phoneOptional}
          minLength={7}
          maxLength={32}
        />
        <Input
          type="email"
          label={hours.phoneOptional && !concierge && !form.guest.phone ? 'Email' : 'Email (optional)'}
          required={hours.phoneOptional && !concierge && !form.guest.phone}
          value={form.guest.email}
          set={contact('email')}
          maxLength={254}
        />
        <Note
          label="Pickup instructions (optional)"
          value={form.notes}
          set={(notes) => change({ notes })}
          maxLength={500}
        />
      </fieldset>
      <Problem task={task} />
      <p>Share only the details needed for this ride. Do not include payment information.</p>
      <button type="submit" disabled={task.locked}>
        {task.busy ? 'Requesting…' : 'Send ride request'}
      </button>
    </form>
  )
}
