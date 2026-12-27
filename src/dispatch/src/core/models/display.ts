export const money = (cents: number) =>
  new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(cents / 100)
export const when = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleString('en-CA', {
        timeZone: 'America/Edmonton',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '—'
export const nameOf = (c: { name: string; lastName?: string }) =>
  [c.name, c.lastName].filter(Boolean).join(' ')
export const clock = (minutes: number) =>
  String(Math.floor(minutes / 60) % 24).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0')
export const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5))
export const today = () =>
  new Date().toLocaleDateString('en-CA', {
    timeZone: 'America/Edmonton',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
export const dayAfter = (date: string, days: number) =>
  new Date(Date.parse(date + 'T12:00:00Z') + days * 86400000).toISOString().slice(0, 10)
export function monthRange(current: string, offset = 0) {
  const start = new Date(current.slice(0, 7) + '-01T12:00:00Z')
  start.setUTCMonth(start.getUTCMonth() + offset)
  const from = start.toISOString().slice(0, 10)
  start.setUTCMonth(start.getUTCMonth() + 1)
  start.setUTCDate(0)
  return { from, to: start.toISOString().slice(0, 10) }
}
export const match = (query: string, ...values: (string | number | undefined)[]) => {
  const all = values.join(' ').toLowerCase()
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((token) => all.includes(token))
}
