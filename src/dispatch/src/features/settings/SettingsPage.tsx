import { useDraftGuard } from '../../core/ui/guard.ts'
import { useState } from 'react'
import { menus } from '../../core/models/navigation.ts'
import { clock, minutes } from '../../core/models/display.ts'
import type { Settings } from '../../core/repositories/operations.ts'
import { Input, Note, Numeric, PageHead, Toggle } from '../../core/ui/Forms.tsx'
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
  const change = (patch: Partial<Settings>) => edit((previous) => ({ ...(previous ?? value), ...patch }))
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
        <Input type="tel" label="Phone" maxLength={32} value={v.phone} set={(phone) => set({ phone })} />
        <Input type="email" label="Email" maxLength={254} value={v.email} set={(email) => set({ email })} />
        <Note label="Address" maxLength={500} value={v.address} set={(address) => set({ address })} />
      </div>
      <h3>Online booking hours</h3>
      <p>
        Edmonton time, every day. Set both fields to midnight for 24-hour service. Dispatch can still book
        outside these hours.
      </p>
      <div className="desk-grid">
        <Input
          label="First pickup"
          type="time"
          value={clock(v.openMinute)}
          required
          set={(s) => s && set({ openMinute: minutes(s) })}
        />
        <Input
          label="Closing time"
          type="time"
          value={clock(v.closeMinute)}
          required
          set={(s) => s && set({ closeMinute: minutes(s) || 1440 })}
        />
      </div>
    </>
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
      <h3>Driver reminders</h3>
      <Numeric
        label="Minutes before pickup"
        min={0}
        max={1440}
        value={v.reminderMinutes}
        set={(reminderMinutes) => set({ ...v, reminderMinutes })}
        hint="Zero turns reminders off. The driver must opt in to notifications on a compatible phone."
      />
      <h3>Passenger messages</h3>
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
      </div>
    </>
  )
}
