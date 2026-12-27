import { useDraftGuard } from '../../core/ui/guard.ts'
import { useState } from 'react'
import { menus } from '../../core/models/navigation.ts'
import { clock, minutes } from '../../core/models/display.ts'
import type { Settings } from '../../core/repositories/operations.ts'
import { CompanyImage } from './CompanyImage.tsx'
import { Field, Input, Note, Numeric, PageHead, Toggle } from '../../core/ui/Forms.tsx'
import { Problem, useDesk, useWrite } from '../../core/ui/desk.tsx'
import { Integrations } from './Integrations.tsx'
import { DriverPermissions } from './DriverPermissions.tsx'
import { BillingSettings } from './BillingSettings.tsx'
import './settings.css'

export function SettingsPage() {
  const { references, page, operations, reload } = useDesk()
  const [saved, remember] = useState<Settings>()
  const remote = references?.settings
  const current = saved && (!remote || saved.version > remote.version) ? saved : remote
  const [draft, edit] = useState<Settings>()
  const [reset, advance] = useState(0)
  const task = useWrite()
  useDraftGuard(!!draft)
  const value = draft ?? current
  if (!value) return <div className="desk-empty">Loading settings…</div>
  const title = menus.flatMap((m) => [...m.pages]).find((r) => r[0] === page)?.[1]
  const stale = !!draft && current?.version !== draft.version
  const change = (patch: Partial<Settings>) =>
    edit((previous) => ({
      ...(previous ?? value),
      ...patch,
      ...(patch.branding && { branding: { ...(previous ?? value).branding, ...patch.branding } }),
    }))
  function undo() {
    edit(undefined)
    task.clear()
    advance((n) => n + 1)
  }
  function save() {
    if (!draft || stale || task.locked) return
    void task.save(
      (key) => operations.saveSettings(key, draft),
      'Fleet settings saved.',
      (result) => {
        remember({ ...draft, company: draft.company.trim(), version: result.version })
        undo()
      },
    )
  }
  return (
    <>
      <PageHead title={title ?? 'Settings'}>
        <span className="desk-muted">{draft ? 'Unsaved changes' : 'Fleet settings'}</span>
      </PageHead>
      {stale && (
        <div role="alert">
          Someone changed the fleet settings. Review the latest version before editing again.
        </div>
      )}
      <form
        className="desk-panel"
        id="fleet-policy"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <fieldset className="desk-body" key={value.version + '-' + reset} disabled={task.locked || stale}>
          {page === 'settings/company' && <Company v={value} set={change} />}
          {page === 'settings/notifications' && (
            <Notifications v={value.alerts} set={(alerts) => change({ alerts })} />
          )}
          {page === 'settings/permissions' && (
            <DriverPermissions value={value.permissions} set={(permissions) => change({ permissions })} />
          )}
          {page === 'settings/billing/cards' && (
            <BillingSettings value={value.billing} set={(billing) => change({ billing })} />
          )}
          {page === 'settings/integrations' && <Integrations value={value} change={change} />}
        </fieldset>
      </form>
      <Problem
        task={task}
        review={() => {
          undo()
          reload()
        }}
      />
      <footer className="desk-actions">
        <button className="desk-button" type="button" disabled={task.locked || !draft} onClick={undo}>
          Discard changes
        </button>
        <button
          className="desk-primary"
          type="submit"
          form="fleet-policy"
          disabled={task.locked || !draft || stale}
        >
          {task.busy ? 'Saving…' : 'Save changes'}
        </button>
      </footer>
    </>
  )
}

function Company({ v, set }: { v: Settings; set: (patch: Partial<Settings>) => void }) {
  return (
    <>
      <h3>Company information</h3>
      <div className="desk-grid">
        <Input
          wide
          label="Company name"
          required
          value={v.company}
          maxLength={120}
          set={(company) => set({ company })}
        />
        <Input
          wide
          label="Company legal name"
          maxLength={160}
          value={v.legalName}
          set={(legalName) => set({ legalName })}
          hint="Used for new invoices. Leave blank to use the company name."
        />
        <Input type="tel" label="Phone" maxLength={32} value={v.phone} set={(phone) => set({ phone })} />
        <Input
          type="email"
          label="Support email"
          maxLength={254}
          value={v.email}
          set={(email) => set({ email })}
        />
        <Note label="Address" maxLength={500} value={v.address} set={(address) => set({ address })} />
        <Field label="Time zone for reports" hint="Ride times and driver shifts stay in Edmonton time.">
          <select
            value={v.reportZone ?? 'America/Edmonton'}
            onChange={(e) => set({ reportZone: e.target.value })}
          >
            {[
              'America/Vancouver',
              'America/Edmonton',
              'America/Regina',
              'America/Winnipeg',
              'America/Toronto',
              'America/Halifax',
              'America/St_Johns',
              'UTC',
            ].map((zone) => (
              <option key={zone} value={zone}>
                {zone.replace('America/', '').replace('_', ' ')}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Distance units" hint="Set a different billing unit on an individual service level.">
          <input readOnly value="Kilometres" />
        </Field>
        {v.brandVersion && !v.branding ? (
          <p role="alert">Images could not load. Refresh before editing them.</p>
        ) : (
          (['logo', 'banner'] as const).map((kind) => (
            <CompanyImage
              key={kind}
              kind={kind}
              value={v.branding?.[kind]}
              set={(image) => set({ branding: { [kind]: image } })}
            />
          ))
        )}
      </div>
      <h3>Booking rules</h3>
      <Toggle
        label="Customer phone numbers are required"
        value={!v.phoneOptional}
        change={(required) => set({ phoneOptional: !required })}
      />
      <h3>Online booking hours</h3>
      <p>
        Customers and concierges can request pickups from opening time until just before closing, every day in
        Edmonton time. Dispatchers can always book outside these hours. Set both times to midnight for 24-hour
        service.
      </p>
      <div className="desk-grid">
        <Input
          label="Open time"
          type="time"
          value={clock(v.openMinute)}
          required
          set={(s) => s && set({ openMinute: minutes(s) })}
        />
        <Input
          label="Close time"
          type="time"
          value={clock(v.closeMinute)}
          required
          set={(s) => s && set({ closeMinute: minutes(s) || 1440 })}
        />
      </div>
    </>
  )
}
function ReminderTimes({
  title,
  value = [],
  change,
}: {
  title: string
  value?: number[]
  change: (times: number[]) => void
}) {
  return (
    <div role="group" aria-label={title}>
      <p>{title} before pickup</p>
      <div className="desk-choices">
        {[1440, 480, 120, 30].map((minutes) => (
          <Toggle
            key={minutes}
            label={minutes === 30 ? '30 minutes' : minutes / 60 + ' hours'}
            value={value.includes(minutes)}
            change={(enabled) => change(enabled ? [...value, minutes] : value.filter((v) => v !== minutes))}
          />
        ))}
      </div>
    </div>
  )
}
function Notifications({ v, set }: { v: Settings['alerts']; set: (next: Settings['alerts']) => void }) {
  return (
    <>
      <h3>Dispatch alerts</h3>
      <div className="desk-grid">
        <Toggle
          label="Overdue driver receipts"
          value={v.overdue}
          change={(overdue) => set({ ...v, overdue })}
        />
        <Toggle
          label="Unassigned rides"
          value={v.unassigned}
          change={(unassigned) => set({ ...v, unassigned })}
        />
        <Toggle
          label="Incoming driver messages"
          value={v.messages}
          change={(messages) => set({ ...v, messages })}
        />
        <Toggle
          label="Play a sound"
          hint="For new alerts while Dispatch is open"
          value={v.audio}
          change={(audio) => set({ ...v, audio })}
        />
      </div>
      <div className="desk-grid">
        <Toggle
          label="Highlight pending booking requests"
          value={!!v.highlightRequests}
          change={(highlightRequests) => set({ ...v, highlightRequests })}
          hint="The alert stays visible until the request is reviewed."
        />
        <Toggle
          label="Sound for new booking requests"
          value={!!v.requestSound}
          change={(requestSound) => set({ ...v, requestSound })}
        />
      </div>
      <h3>Dispatch email</h3>
      <p>
        Email rules take effect only after the owner enables the email provider. Booking alerts contain a
        reservation number and pickup time. No driver is assigned automatically.
      </p>
      <div className="desk-grid">
        <Input
          label="Dispatch recipients"
          wide
          value={v.dispatchEmails}
          maxLength={2400}
          set={(dispatchEmails) => set({ ...v, dispatchEmails })}
          hint="Up to ten staff email addresses separated by commas."
        />
        <Toggle
          label="Email Dispatch for every new booking"
          value={!!v.emailBooking}
          change={(emailBooking) => set({ ...v, emailBooking })}
        />
        <Toggle
          label="Email Dispatch for new unassigned bookings"
          value={!!v.emailUnassigned}
          change={(emailUnassigned) => set({ ...v, emailUnassigned })}
          hint="A booking triggers one email per recipient even if both rules match."
        />
      </div>
      <h3>Driver notifications</h3>
      <p>
        Drivers must opt in to email alerts in My profile. Assignment receipts and changes stay in the Driver
        app.
      </p>
      <Toggle
        label="Email the driver when assigned"
        value={!!v.emailDriver}
        change={(emailDriver) => set({ ...v, emailDriver })}
      />
      <ReminderTimes
        title="Driver email reminders"
        value={v.driverEmailReminders}
        change={(driverEmailReminders) => set({ ...v, driverEmailReminders })}
      />
      <h3>Driver push reminders</h3>
      <Numeric
        label="Minutes before pickup"
        min={0}
        max={1440}
        value={v.reminderMinutes}
        set={(reminderMinutes) => set({ ...v, reminderMinutes })}
        hint="Zero turns reminders off. The driver must opt in to notifications on a compatible phone."
      />
      <h3>Passenger messages</h3>
      <div className="desk-grid">
        <Toggle
          label="Email confirmation on creation"
          value={!!v.emailPassenger}
          change={(emailPassenger) => set({ ...v, emailPassenger })}
          hint="Requires passenger consent on this booking."
        />
        <Toggle
          label="Show estimate in confirmation emails"
          value={!!v.includeEstimate}
          change={(includeEstimate) => set({ ...v, includeEstimate })}
        />
      </div>
      <ReminderTimes
        title="Passenger email reminders"
        value={v.passengerEmailReminders}
        change={(passengerEmailReminders) => set({ ...v, passengerEmailReminders })}
      />
      <p>
        Only send reminders for scheduled rides with passenger consent. You can still preview individual
        confirmations and receipts in Dispatch.
      </p>
      <p>
        Use {'{id}'} for the reservation number and {'{pickup}'} for the pickup date and time. Check the
        recipient and consent before sending from a reservation.
      </p>
      <div className="desk-grid">
        <Note
          label="Confirmation"
          maxLength={500}
          value={v.confirmation}
          set={(confirmation) => set({ ...v, confirmation })}
        />
        <Input
          label="Receipt title"
          wide
          maxLength={160}
          value={v.receiptLabel}
          set={(receiptLabel) => set({ ...v, receiptLabel })}
        />
        <Note
          label="Email footer"
          value={v.emailFooter}
          maxLength={500}
          set={(emailFooter) => set({ ...v, emailFooter })}
        />
      </div>
    </>
  )
}
