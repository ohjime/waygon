// Preserve the Edmonton wall time returned with its offset, even when the
// device has a different time zone or a different time-zone database.
export function pickupLabel(at: string) {
  const date = new Date(at.slice(0, 10) + 'T00:00:00Z')
  const h = Number(at.slice(11, 13))
  return (
    date.toLocaleDateString('en-CA', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }) +
    ' · ' +
    (h % 12 || 12) +
    ':' +
    at.slice(14, 16) +
    (h < 12 ? ' AM' : ' PM')
  )
}
