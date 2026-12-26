import type { menus } from '../../core/models/navigation.ts'
import navigation from './navigation.svg?no-inline'

type NavigationIcon = (typeof menus)[number]['icon'] | 'plus'

export function SidebarIcon({ name }: { name: NavigationIcon }) {
  return (
    <svg aria-hidden="true" fill="currentColor" width="19" height="19">
      <use href={navigation + '#' + name} />
    </svg>
  )
}

const paths = {
  collapse: 'M3 4h18v16H3zM15 4v16M10 9l-3 3 3 3',
  search: 'M3 10a7 7 0 1 0 14 0 7 7 0 1 0-14 0M15 15l6 6',
  calendar: 'M3 5h18v16H3zM3 10h18M8 2v5M16 2v5M7 14h1m3 0h1m3 0h1m-9 3h1m3 0h1',
  filter: 'M2 4h20l-8 9v7l-4-2v-5z',
  customize: 'M2 6h4m4 0h12M6 4h4v4H6zM2 12h11m4 0h5M13 10h4v4h-4zM2 18h6m4 0h10M8 16h4v4H8z',
  down: 'M5 9l7 7 7-7',
}

export function Icon({ name, size = 14 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={name === 'filter' ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={['down', 'search'].includes(name) ? 3.6 : 2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  )
}
