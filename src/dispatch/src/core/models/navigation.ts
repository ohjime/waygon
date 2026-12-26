import type { Filter } from './rides.ts'

export const menus = [
  {
    icon: 'pin',
    name: 'Rides',
    pages: [
      ['rides/all', 'All'],
      ['rides/unassigned', 'Unassigned'],
      ['rides/assigned', 'Assigned'],
      ['rides/in-progress', 'In Progress'],
      ['rides/canceled', 'Canceled'],
      ['rides/uploads', 'Uploads'],
      ['rides/deleted', 'Restore Rides'],
    ],
  },
  {
    icon: 'inbox',
    name: 'Billing',
    pages: [
      ['billing/unsettled', 'Unsettled'],
      ['billing/settled', 'Settled'],
      ['billing/invoices', 'Invoices'],
      ['billing/disputes', 'Disputes'],
    ],
  },
  { icon: 'map', name: 'Map', pages: [['map', 'Map']] },
  { icon: 'user', name: 'Customers', pages: [['customers', 'Customers']] },
  { icon: 'case', name: 'Accounts', pages: [['corporate', 'Accounts']] },
  { icon: 'globe', name: 'Affiliates', pages: [['affiliate', 'Affiliates']] },
  { icon: 'wheel', name: 'Drivers', pages: [['drivers', 'Drivers']] },
  { icon: 'car', name: 'Vehicles', pages: [['vehicles', 'Vehicles']] },
  { icon: 'bars', name: 'Reports', pages: [['reports', 'Reports']] },
  {
    icon: 'coins',
    name: 'Pricing',
    pages: [
      ['pricing/serviceLevels', 'Service Levels'],
      ['pricing/coupons', 'Coupon Codes'],
      ['pricing/zones', 'Zones'],
      ['pricing/rateGroups', 'Rate Groups'],
    ],
  },
  {
    icon: 'gear',
    name: 'Settings',
    pages: [
      ['settings/company', 'Company Details'],
      ['settings/billing/cards', 'Billing Settings'],
      ['settings/notifications', 'Notifications'],
      ['settings/permissions', 'Permissions'],
      ['settings/integrations', 'Integrations'],
      ['settings/administrators', 'Administrators'],
      ['settings/dispatchers', 'Dispatchers'],
      ['settings/banking', 'Banking'],
    ],
  },
] as const

export type Page = (typeof menus)[number]['pages'][number][0]
export const ridesPages: Partial<Record<Page, Filter>> = {
  'rides/all': 'all',
  'rides/unassigned': 'unassigned',
  'rides/assigned': 'assigned',
  'rides/in-progress': 'active',
  'rides/canceled': 'canceled',
  'rides/deleted': 'deleted',
}

export function pageFromHash(hash: string): { page: Page; id?: string } {
  const path = hash.replace(/^#\/?/, '').replace(/\/$/, '')
  const detail = /^pricing\/(serviceLevels|rateGroups)\/([a-z0-9-]{1,64})(?:\/rates)?$/.exec(path)
  if (detail)
    return {
      page: detail[1] === 'serviceLevels' ? 'pricing/serviceLevels' : 'pricing/rateGroups',
      id: detail[2],
    }
  for (const { pages } of menus) for (const [page] of pages) if (page === path) return { page }
  return { page: 'rides/all' }
}
export function navigate(page: Page, id?: string) {
  const path = id ? page + '/' + id + (page === 'pricing/rateGroups' ? '/rates' : '') : page
  if (location.hash !== '#/' + path) location.hash = '/' + path
}
