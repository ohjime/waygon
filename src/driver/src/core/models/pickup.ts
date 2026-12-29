// Keep the Edmonton wall time sent by Go, even on a phone in another zone.
export function pickupTime(at: string) {
  const h = Number(at.slice(11, 13))
  return (h % 12 || 12) + ':' + at.slice(14, 16) + (h < 12 ? ' AM' : ' PM')
}

export function pickupDay(at: string, year = false) {
  return new Date(at.slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-CA', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(year && { year: 'numeric' }),
  })
}

export function pickupLabel(at: string, year = false) {
  return pickupDay(at, year) + ' · ' + pickupTime(at)
}

// The cutoff for unassigned work is local midnight in the fleet's zone.
// Never convert an offset-bearing pickup back into the phone's local time.
const fleet = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Edmonton',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

export function edmontonTime(now: number) {
  const parts = Object.fromEntries(fleet.formatToParts(now).map((p) => [p.type, p.value]))
  return { date: parts.year + '-' + parts.month + '-' + parts.day, hour: +parts.hour, minute: +parts.minute }
}

export function countdown(at: string, now: number) {
  const minutes = Math.round((Date.parse(at) - now) / 60_000)
  if (minutes < -1) return 'Past due'
  if (minutes <= 1) return 'Due now'
  if (minutes < 60) return 'In ' + minutes + ' min'
  if (minutes < 1440) return 'In ' + Math.floor(minutes / 60) + ' hr'
  return 'In ' + Math.floor(minutes / 1440) + ' d'
}
