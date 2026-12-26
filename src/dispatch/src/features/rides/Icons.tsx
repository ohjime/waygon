// Small monochrome icons keep the compact controls legible without a webfont.
const paths = {
  pin: 'M12 22S5 13 5 9a7 7 0 1 1 14 0c0 4-7 13-7 13ZM9 9a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  card: 'M3 6h18v12H3zM3 10h18M6 15h4',
  map: 'M2 5l7-3 6 3 7-3v17l-7 3-6-3-7 3zM9 2v17M15 5v17',
  user: 'M8 7a4 4 0 1 1 8 0 4 4 0 1 1-8 0M4 21v-3a8 6 0 0 1 16 0v3z',
  case: 'M2 7h20v14H2zM8 7V3h8v4M2 12h20M12 11v3',
  globe: 'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M2 12h20M12 2q-9 10 0 20 9-10 0-20',
  wheel: 'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M3 10q9-4 18 0l-8 4-1 8-1-8z',
  car: 'M3 18v-6l3-7h12l3 7v6zM4 11h16M6 15h2M16 15h2M4 18v2h2v-2M18 18v2h2v-2',
  bars: 'M2 3v17h20M6 17v-5M10 17V7M14 17v-4M18 17V5',
  tag: 'M3 3h9l10 10-9 9L3 12zM7 8a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
  gear: 'M9 5l1-3h4l1 3 3-1 3 3-1 3 2 1v3l-3 1 1 3-3 3-3-1-1 2h-3l-1-3-3 1-3-3 1-3-2-1v-3l3-1-1-3 3-3zM8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0',
  collapse: 'M3 4h18v16H3zM15 4v16M10 9l-3 3 3 3',
  search: 'M3 10a7 7 0 1 0 14 0 7 7 0 1 0-14 0M15 15l6 6',
  calendar: 'M3 5h18v16H3zM3 10h18M8 2v5M16 2v5M7 14h1m3 0h1m3 0h1m-9 3h1m3 0h1',
  filter: 'M2 4h20l-8 9v7l-4-2v-5z',
  customize: 'M2 6h4m4 0h12M6 4h4v4H6zM2 12h11m4 0h5M13 10h4v4h-4zM2 18h6m4 0h10M8 16h4v4H8z',
  down: 'M5 9l7 7 7-7',
  link: 'M12 4H3v17h17V12M12 12l9-9m-6 0h6v6',
  plus: 'M12 5v14M5 12h14',
}

export type IconName = keyof typeof paths

export function Icon({ name, size = 14 }: { name: IconName; size?: number }) {
  const fill = ['pin', 'filter', 'user', 'gear'].includes(name)
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24"
      fill={fill ? 'currentColor' : 'none'} fillRule="evenodd" stroke="currentColor"
      strokeWidth={['plus', 'down', 'search'].includes(name) ? 3.6 : 2} strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  )
}
