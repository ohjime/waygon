import { useState } from 'react'
import type { Booking, Reservation } from '../../core/models/rides.ts'
import { money } from '../../core/models/display.ts'
import { maxStops } from '../../core/models/map.ts'
import { emptyRates } from '../../core/models/rates.ts'
import { serviceFor } from '../../core/models/customer.ts'
import { useDesk } from '../../core/ui/desk.tsx'
import type { BookingPatch } from './format.ts'
import { Contact, Field, Payment } from './Fields.tsx'
import { Pricing, RateType, Surcharges } from './Pricing.tsx'
import { Icon } from './Icons.tsx'
import type { TripRouteData } from './useTripRoute.ts'
import { RoutePins } from './RouteMap.tsx'

type Fields = { booking: Booking; change: (patch: BookingPatch) => void }

export function ReservationContact({ booking, change, locked }: Fields & { locked: boolean }) {
  const { guest } = booking
  const { describe } = useDesk()
  const tel = guest.phone.replace(/[^+0-9]/g, '') + (guest.extension ? ';ext=' + guest.extension : '')
  return (
    <>
      <details
        className="ow-customer"
        data-booking-only
        onInvalidCapture={(e) => {
          e.currentTarget.open = true
        }}
      >
        <summary>
          Customer
          <strong>
            {guest.firstName} {guest.lastName}
          </strong>
        </summary>
        <Contact booking={booking} change={change} handleError={describe} />
      </details>
      {guest.phone && (
        <a className="ow-res-phone" href={'tel:' + tel}>
          <Icon name="phone" size={10} />
          {guest.phone}
          {guest.extension && ' ext. ' + guest.extension}
        </a>
      )}
      <details className="ow-res-agent">
        <summary>
          Booking Agent
          <strong>{booking.bookingAgent || (locked ? 'No agent' : 'Add Agent')}</strong>
        </summary>
        <Field
          label="Agent name"
          value={booking.bookingAgent ?? ''}
          placeholder="Enter the booking agent’s name"
          maxLength={120}
          onChange={(e) => change({ bookingAgent: e.target.value })}
        />
      </details>
    </>
  )
}

export function ReservationPricing({
  ride,
  booking,
  change,
  locked,
  reset,
  addStop,
  route,
}: Fields & {
  route: TripRouteData
  ride: Reservation
  locked: boolean
  reset: () => void
  addStop: () => void
}) {
  const { references } = useDesk()
  const service = serviceFor(booking, references?.services)
  const [pins, showPins] = useState(false)
  const rates =
    booking.rates ??
    (booking.serviceId === ride.booking.serviceId ? ride.fare?.rates : undefined) ??
    service?.data.rates ??
    emptyRates
  return (
    <div className="ow-res-extras">
      <fieldset disabled={locked}>
        <h3>
          Pricing
          <RateType value={rates} set={(rates) => change({ rates, hourly: undefined })} />
          <small>
            {booking.rates && ride.fare?.source !== 'Fixed CSV fare' ? 'Override' : (ride.fare?.source ?? 'Service rates')} · {ride.billing}
          </small>
        </h3>
        {ride.billing !== 'open' && <p>Trip corrections won’t change the recorded fare or billing history.</p>}
        <Pricing
          key={(booking.serviceId ?? '') + rates.mode}
          value={rates}
          set={(rates) => change({ rates, hourly: undefined })}
        >
          <Payment
            booking={booking}
            change={change}
            closed={ride.billing !== 'open'}
            historical={ride.fare?.source === 'Fixed CSV fare' && booking.payment === ride.booking.payment &&
              booking.accountId === ride.booking.accountId && booking.serviceId === ride.booking.serviceId}
          />
        </Pricing>
        <Surcharges booking={booking} change={change} />
        {ride.fare && !ride.fare.pendingEstimate && (
          <p className="ow-quote-total">Booked estimate · {money(ride.fare.charges.total)}</p>
        )}
        {booking.rates && (
          <button
            className="desk-link"
            type="button"
            onClick={() => {
              change({ rates: undefined })
              reset()
            }}
          >
            Reset pricing
          </button>
        )}
      </fieldset>
      <fieldset disabled={locked}>
        <h3>Trip details</h3>
        {service && (!!service.data.requirements?.length || !!service.data.vehicleTypes?.length) && (
          <p className="desk-muted">
            Vehicle · {service.data.vehicleTypes?.join(' or ') || 'Any type'}{' '}
            {service.data.requirements?.join(', ')}
          </p>
        )}
        {!locked && (
          <div className="ow-route-actions">
            <button
              className="desk-link"
              type="button"
              disabled={(booking.stops?.length ?? 0) >= maxStops}
              onClick={addStop}
            >
              {(booking.stops?.length ?? 0) >= maxStops ? '8 stop limit' : '+ Add stop'}
            </button>
            <button className="desk-link" type="button" aria-expanded={pins} onClick={() => showPins(!pins)}>
              {pins ? 'Hide pin editor' : 'Edit route pins'}
            </button>
          </div>
        )}
        {pins && !locked && <RoutePins booking={booking} trip={route} change={change} />}
      </fieldset>
    </div>
  )
}
