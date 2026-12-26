import { parseCSV } from '../../core/models/csv.ts'
import type { Booking } from '../../core/models/rides.ts'

export const headings = [
  'First name',
  'Last name',
  'Phone',
  'Email',
  'Pickup date',
  'Pickup time',
  'Pickup',
  'Destination',
  'Passengers',
  'Service',
  'Payment',
  'External trip ID',
  'Pickup instructions',
  'Distance km', 'Duration minutes',
]
type Service = {
  id: string
  data: { name: string; capacity?: number; corporate?: boolean; destinationRequired?: boolean;rates?:{mode:string;distance:number;duration:number} }
}
export function readBookings(text: string, services: Service[]): Booking[] {
  const [header, ...rows] = parseCSV(text)
  if (
    !header ||
    ![headings.length,headings.length-2].includes(header.length) ||
    header.some((v, index) => v.toLowerCase() !== headings[index].toLowerCase())
  )
    throw Error('Use the column names and order in the CSV template.')
  if (rows.length === 0 || rows.length > 50) throw Error('Choose a CSV with 1 to 50 bookings.')
  const seen = new Set<string>()
  return rows.map(
    (
      [
        firstName,
        lastName,
        phone,
        email,
        date,
        time,
        pickup,
        destination,
        seats,
        level,
        method,
        externalTripId,
        customerNotes,
        km="",minutes="",
      ],
      index,
    ) => {
      const fail = (message: string) => new Error('Row ' + (index + 2) + ' · ' + message)
      const service = services.find(
        (s) => level.toLowerCase() === s.data.name.toLowerCase() && !s.data.corporate,
      )
      if (!service) throw fail('Use an active non-corporate service level.')
      if (!firstName || !lastName || !pickup || (service.data.destinationRequired && !destination))
        throw fail('Check the passenger and addresses.')
      phone = phone.replace(/^'(?=\+\d)/, '')
      if (!/^\+?[\d(). -]+$/.test(phone) || !/^\d{7,15}$/.test(phone.replace(/\D/g, '')))
        throw fail('Check the phone number.')
      if (
        !/^\d{4}-\d\d-\d\d$/.test(date) ||
        !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0, 10) !== date ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)
      )
        throw fail('Use YYYY-MM-DD and HH:mm, Edmonton time.')
      const passengers = Number(seats)
      if (!/^\d+$/.test(seats) || passengers < 1 || passengers > (service.data.capacity ?? 50))
        throw fail('Check the passenger count against service capacity.')
      const payment = (['External', 'Cash'] as const).find((m) => m.toLowerCase() === method.toLowerCase())
      if (!payment) throw fail('Payment must be Cash or External.')
      if(km&&(!/^\d+(?:\.\d{1,3})?$/.test(km)||Number(km)>9999.999))throw fail('Enter kilometres to at most three decimal places.')
      if(minutes&&(!/^\d+$/.test(minutes)||Number(minutes)>10080))throw fail('Enter whole minutes.')
      const distanceMeters=km?Math.round(Number(km)*1000):undefined
      const durationMinutes=minutes?Number(minutes):undefined
      const rates=service.data.rates
      if(rates?.mode==='custom'&&((rates.distance&&!distanceMeters)||(rates.duration&&!durationMinutes)))
        throw fail('This service needs a distance or duration. Complete the distance and time columns.')
      if (externalTripId && seen.has(externalTripId)) throw fail('Repeated external trip ID in this file.')
      if (externalTripId) seen.add(externalTripId)
      return {
        guest: { firstName, lastName, phone, email: email || undefined },
        pickupLocal: date + 'T' + time,
        pickup,
        destination,
        passengers,
        serviceId: service.id,
        service: service.data.name,
        payment,
        externalTripId,
        customerNotes,distanceMeters,durationMinutes,
      }
    },
  )
}
