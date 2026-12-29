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
  restore: 'M4 4v6h6M4 10a8.5 8.5 0 1 1 1 7M12 8v5H9',
  swap: 'M7 3v18m-4-4 4 4 4-4M17 21V3m-4 4 4-4 4 4',
  wheel: 'M1.5 12a10.5 10.5 0 1 1 21 0 10.5 10.5 0 1 1-21 0M2 10h20M3 11q7 1 8 11m10-11q-7 1-8 11M10 12l2 2 2-2',
  bell: 'M3 17c4-3 2-7 4-11a6 6 0 0 1 10 0c2 4 0 8 4 11H3ZM12 2v2m-2 16q2 3 4 0',
  phone: 'M3 3h4l2 5-3 2q2 5 8 8l2-3 5 2v4C12 22 2 12 3 3Z',
  gear: 'M10 2h4l.5 3 2 .9L19 4l2 3-2 2 .8 2 3 .5v3l-3 .5-.9 2 1.6 2.1-2.5 2.3-2.2-1.7-2 .8-.6 2.5H10l-.6-2.8-2-.8-2.1 1.5L3 18.6l1.7-2.4-.8-2L1.5 14v-3l2.8-.6.8-2L3.5 6l2.3-2.1L8 5.5l1.7-.7L10 2Zm-1.6 10.5a3.9 3.9 0 1 0 7.8 0 3.9 3.9 0 1 0-7.8 0',
  close: 'M3 12a9 9 0 1 1 18 0 9 9 0 1 1-18 0M6 18 18 6',
  check: 'm3 12 6 6L21 5',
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
      fill={['filter', 'gear', 'bell', 'phone'].includes(name) ? 'currentColor' : 'none'}
      fillRule="evenodd"
      stroke="currentColor"
      strokeWidth={name === 'gear' ? 1 : ['restore', 'swap', 'close', 'wheel'].includes(name) ? 3 : ['down', 'search', 'check'].includes(name) ? 3.6 : 2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  )
}
