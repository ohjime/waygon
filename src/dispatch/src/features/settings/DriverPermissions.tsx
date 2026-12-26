import type { Settings } from '../../core/repositories/operations.ts'
import { Numeric, Toggle } from '../../core/ui/Forms.tsx'

type Policy = Settings['permissions']
type Key = Exclude<keyof Policy, 'windowHours' | 'radiusKm'>
export function DriverPermissions({ value: v, set }: { value: Policy; set: (p: Policy) => void }) {
  function allow(key: Key, label: string, hint?: string, disabled = false) {
    return (
      <Toggle
        label={label}
        hint={hint}
        value={v[key]}
        disabled={disabled}
        change={(checked) => {
          const next = { ...v, [key]: checked }
          if (!next.viewJobs) next.acceptJobs = false
          if (!next.viewPricing) {
            next.viewCommission = false
            next.editPricing = false
          }
          set(next)
        }}
      />
    )
  }
  return (
    <>
      <h3>Available jobs</h3>
      <div className="desk-grid">
        {allow('viewJobs', 'Show unassigned rides')}
        {allow('acceptJobs', 'Let drivers claim a job', undefined, !v.viewJobs)}
        {allow(
          'viewDestination',
          'Show destination before claiming',
          'Passenger contact details stay private.',
        )}
      </div>
      <div className="desk-grid">
        <Numeric
          label="Advance window (hours)"
          value={v.windowHours}
          max={720}
          hint="Zero shows all pickup times."
          set={(windowHours) => set({ ...v, windowHours })}
        />
        <Numeric
          label="Pickup radius (km)"
          value={v.radiusKm}
          max={5000}
          hint="Zero disables location filtering. Otherwise, a fresh GPS fix and a pinned pickup are required."
          set={(radiusKm) => set({ ...v, radiusKm })}
        />
      </div>
      <h3>Trips and vehicles</h3>
      <div className="desk-grid">
        {allow('markEnRoute', 'Include the En Route step', 'When off, drivers go straight to Arrived.')}
        {allow('updateDetails', 'Change destination, stops and notes')}
        {allow('reject', 'Return a scheduled ride to Dispatch')}
        {allow('cancel', 'Cancel an assigned ride')}
        {allow('anyVehicle', 'Select any active vehicle')}
        {allow('requireVehicle', 'Require a vehicle to start a shift')}
      </div>
      <p>Changes to vehicle requirements may end shifts without an approved vehicle.</p>
      <h3>Fare and billing</h3>
      <div className="desk-grid">
        {allow('viewPricing', 'View charges')}
        {allow('viewCommission', 'View commission', undefined, !v.viewPricing)}
        {allow('editPricing', 'Adjust fare', undefined, !v.viewPricing)}
        {allow('addSurcharges', 'Add a surcharge or tolls')}
        {allow('addTip', 'Enter a tip')}
      </div>
      <h3>Allow drivers to close</h3>
      <div className="desk-choices">
        {allow('cash', 'Cash')}
        {allow('external', 'External')}
        {allow('invoice', 'Invoice')}
      </div>
      <p>
        Dispatch can close a completed trip when the driver cannot. Closing a trip records the amount due. It
        never triggers a card payment.
      </p>
    </>
  )
}
