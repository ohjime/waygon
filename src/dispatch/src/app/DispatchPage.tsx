import { useState } from 'react'
import { useDesk } from '../core/ui/desk.tsx'
import { PricingPage } from '../features/pricing/PricingPage.tsx'

import { Directory } from '../features/directory/Directory.tsx'

import { DriverSheet, Members } from '../features/directory/Members.tsx'

import { LiveMap } from '../features/map/LiveMap.tsx'

import { Billing, type Section } from '../features/billing/Billing.tsx'

import { Reports } from '../features/reports/Reports.tsx'

import { Uploads } from '../features/uploads/Uploads.tsx'
import { Inbox } from '../features/intake/Inbox.tsx'

import { SettingsPage } from '../features/settings/SettingsPage.tsx'

function DriverMap() {
  const [driverId, open] = useState('')
  return (
    <>
      <LiveMap openDriver={open} />
      {driverId && <DriverSheet key={driverId} id={driverId} close={() => open('')} />}
    </>
  )
}

export function DispatchPage() {
  const { page, references } = useDesk()
  if (page.startsWith('settings/') && (!references || references.settings.dispatchOnly))
    return (
      <div className="desk-empty">
        {references ? 'Only an administrator can open fleet settings.' : 'Checking access…'}
      </div>
    )
  if (page === 'customers') return <Directory kind="customer" />
  if (page === 'vehicles') return <Directory kind="vehicle" />
  if (page === 'corporate') return <Directory kind="account" />
  if (page === 'drivers' || page === 'settings/administrators' || page === 'settings/dispatchers')
    return <Members key={page} />
  if (page === 'map') return <DriverMap />
  if (page.startsWith('billing/') || page === 'settings/banking')
    return <Billing section={page.split('/')[1] as Section} />
  if (page === 'reports') return <Reports />
  if (page === 'rides/uploads') return <Uploads requests={<Inbox />} />
  if (page.startsWith('settings/')) return <SettingsPage />
  if (page.startsWith('pricing/')) return <PricingPage />
  return null
}
