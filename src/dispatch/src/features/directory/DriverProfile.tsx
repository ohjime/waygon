import { useCallback, useMemo, useState } from 'react'
import { nameOf } from '../../core/models/display.ts'
import type { DriverRecord, DriverDetails, Entry } from '../../core/repositories/operations.ts'
import { useData, useDesk, useWrite } from '../../core/ui/desk.tsx'
import { Editor, Input, Note, Toggle, Field } from '../../core/ui/Forms.tsx'
import { useRowKeys } from '../../core/ui/useRowKeys.ts'
import { Confirm, LoadError } from '../../core/ui/Status.tsx'
import { RecordProfile } from './RecordProfile.tsx'
import { PublicProfile } from './PublicProfile.tsx'
import { Commissions, Ratings, DriverReports } from './DriverReports.tsx'
import './driver.css'

type Link = Pick<Entry, 'id' | 'version'> & { assigned: boolean }
export type DriverDraft = DriverRecord & { links?: Link[] }
export type ChangeDetails = (fields: Partial<DriverDetails>) => void

// Keep a single native dialog mounted while the requested record loads. The
// roster can update location independently without replacing an edit draft.
export function DriverSheet({ id, name, close }: { id: string; name?: string; close: () => void }) {
  const { operations, board, references } = useDesk()
  const load = useCallback(() => operations.driverRecord(id), [operations, id])
  const { value, error, retry } = useData(load, false)
  const original = value?.id === id && value.role === 'driver' ? value : undefined
  const current = board?.drivers.find((d) => d.id === id)
  const [draft, set] = useState<DriverDraft>()
  const [processing, processingPhoto] = useState(false)
  const [confirm, ask] = useState(false)
  const task = useWrite()
  const record = draft ?? original
  const dirty = useMemo(() => {
    if (!draft || !original) return false
    // A changing location mustn't repeatedly serialize an unchanged profile photo.
    return (
      draft.photo !== original.photo ||
      JSON.stringify({ ...draft, photo: undefined }) !== JSON.stringify({ ...original, photo: undefined })
    )
  }, [draft, original])
  const changed = (part: Partial<DriverDraft>) => {
    task.clear()
    set((prev) => (original ? { ...original, ...prev, ...part } : undefined))
  }
  const details: ChangeDetails = (fields) => changed({ details: { ...record?.details, ...fields } })
  const title = original ? nameOf(original.profile) : name || current?.name
  const action = record?.disabled ? 'Reactivate' : 'Suspend'
  const links = draft?.links ?? []
  const vehicles =
    links.length || draft?.vehicleId !== original?.vehicleId
      ? { vehicleId: draft?.vehicleId ?? '', changes: links }
      : undefined
  const ready = !!record && !!references && !!original
  const statusError = error || (value && !original ? 'Driver profile unavailable.' : '')
  return (
    <>
      <Editor
        title={title ? 'Driver: ' + title : 'Driver'}
        sheet="driver"
        task={task}
        close={close}
        dirty={dirty || processing}
        disabled={!ready || !dirty || processing}
        submit={() => {
          if (ready && draft)
            void task.save(
              (key) =>
                operations.saveMember(key, draft, {
                  details: draft.details,
                  photo: draft.photo !== original.photo ? draft.photo : undefined,
                  vehicles,
                }),
              'Driver saved.',
              close,
            )
        }}
      >
        {ready ? (
          <RecordProfile
            tabs={[
              {
                name: 'Public Profile',
                content: (
                  <PublicProfile
                    record={record}
                    driver={current}
                    update={changed}
                    details={details}
                    processing={processingPhoto}
                    suspend={() => ask(true)}
                    canSuspend={!dirty && !processing}
                  />
                ),
              },
              { name: 'Details', content: <InternalDetails record={record} change={details} /> },
              {
                name: 'Commissions',
                content: (
                  <Commissions
                    defaults={references.settings.billing.commission}
                    override={record.details.commission}
                    change={details}
                  />
                ),
              },
              { name: 'Ratings', lazy: true, content: <Ratings id={id} /> },
              { name: 'Reports', lazy: true, content: <DriverReports id={id} /> },
            ]}
          />
        ) : (
          <div className="driver-loading">
            {statusError ? (
              <LoadError error={statusError} retry={retry} />
            ) : (
              <p role="status">Loading driver…</p>
            )}
          </div>
        )}
      </Editor>
      {confirm && original && (
        <Confirm
          title={action + ' Driver?'}
          action={action}
          danger={!original.disabled}
          close={() => ask(false)}
          done={close}
          notice={original.disabled ? 'Access restored.' : 'Driver access suspended.'}
          save={(key) => operations.saveMember(key, { ...original, disabled: !original.disabled })}
        >
          <p>
            {title} {original.disabled ? 'will be able to sign in again.' : 'will lose Waygon access.'} Ride
            history is preserved.
          </p>
        </Confirm>
      )}
    </>
  )
}

function InternalDetails({ record, change }: { record: DriverDraft; change: ChangeDetails }) {
  const d = record.details
  const docs = d.documents ?? []
  const keys = useRowKeys(docs)
  const specs = [
    ['cdl', 'CDL'],
    ['smoking', 'Smoking'],
    ['pets', 'Pets'],
    ['packages', 'Packages'],
  ] as const
  return (
    <div className="driver-details">
      <section>
        <h3>Internal Notes</h3>
        <Input label="Driver Number" value={d.number} maxLength={64} set={(number) => change({ number })} />
        <Field label="Employment Type">
          <select
            value={d.employment ?? ''}
            onChange={(e) =>
              change({ employment: (e.target.value || undefined) as DriverDetails['employment'] })
            }
          >
            <option value="">Select employment type</option>
            <option>Employee</option>
            <option>Contractor</option>
          </select>
        </Field>
        <Toggle label="Full Time" value={!!d.fullTime} change={(fullTime) => change({ fullTime })} />
        <Input label="Hire Date" type="date" value={d.hired} set={(hired) => change({ hired })} />
        <Input
          label="Supervisor"
          value={d.supervisor}
          maxLength={120}
          set={(supervisor) => change({ supervisor })}
        />
        <Note label="Internal Notes" value={d.notes} maxLength={2000} set={(notes) => change({ notes })} />
        <h3>Sign-in and Access</h3>
        <Field label="Keycloak username">
          <input readOnly value={record.username} />
        </Field>
        {record.pending && <small>Pending first sign-in.</small>}
      </section>
      <section>
        <h3>Specifications</h3>
        <div className="desk-choices">
          {specs.map(([key, label]) => (
            <Toggle key={key} label={label} value={!!d[key]} change={(value) => change({ [key]: value })} />
          ))}
        </div>
        <h3>Documents</h3>
        {docs.map((doc, i) => {
          const set = (fields: Partial<typeof doc>) =>
            change({ documents: docs.map((v, j) => (i === j ? { ...v, ...fields } : v)) })
          return (
            <fieldset key={keys[i]} className="driver-document">
              <legend>Document {i + 1}</legend>
              <Input
                required
                label="Document Type"
                value={doc.type}
                maxLength={60}
                set={(type) => set({ type })}
              />
              <Input label="ID Number" value={doc.number} maxLength={80} set={(number) => set({ number })} />
              <Input
                label="Expiration Date"
                type="date"
                value={doc.expires}
                set={(expires) => set({ expires })}
              />
              <button
                className="desk-link"
                type="button"
                onClick={() => change({ documents: docs.filter((_, j) => j !== i) })}
              >
                Remove document
              </button>
            </fieldset>
          )
        })}
        <button
          className="desk-link"
          type="button"
          disabled={docs.length >= 30}
          onClick={() => change({ documents: [...docs, { type: '' }] })}
        >
          + Add Document
        </button>
      </section>
    </div>
  )
}
