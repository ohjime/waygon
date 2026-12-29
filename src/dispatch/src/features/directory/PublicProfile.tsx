import { useEffect, useRef, useState } from 'react'
import { when } from '../../core/models/display.ts'
import { driverPin } from '../../core/models/map.ts'
import type { Driver } from '../../core/models/rides.ts'
import type { Entry } from '../../core/repositories/operations.ts'
import { useDesk } from '../../core/ui/desk.tsx'
import { Input, Field, Toggle } from '../../core/ui/Forms.tsx'
import { DriverLocations } from '../../core/ui/DriverLocations.tsx'
import { scaleImage } from '../../core/ui/scaleImage.ts'
import { State } from '../../core/ui/Status.tsx'
import type { DriverDraft, ChangeDetails } from './DriverProfile.tsx'

type Props = {
  record: DriverDraft
  driver?: Driver
  update: (fields: Partial<DriverDraft>) => void
  details: ChangeDetails
  processing: (busy: boolean) => void
  suspend: () => void
  canSuspend: boolean
}

function Location({ driver }: { driver?: Driver }) {
  const pin = driver && driverPin(driver)
  const sample = driver?.location ?? driver?.lastLocation
  const map = useRef<HTMLDivElement>(null)
  const [ready, show] = useState(false)
  // Let the compositor finish the slide before mounting a second map.
  useEffect(() => {
    let active = true
    const animations = map.current?.closest('dialog')?.getAnimations() ?? []
    void Promise.allSettled(animations.map((a) => a.finished)).then(() => {
      if (active) show(true)
    })
    return () => {
      active = false
    }
  }, [])
  return (
    <section className="driver-location" aria-label="Shift and location">
      <div className="driver-position" ref={map}>
        {pin ? (
          ready ? (
            <DriverLocations pins={[pin]} />
          ) : (
            <span className="desk-muted">Loading map…</span>
          )
        ) : (
          <span className="desk-muted">No GPS shared</span>
        )}
        <State value={!driver?.online ? 'offline' : driver.busy ? 'busy' : 'available'} />
      </div>
      {sample && (
        <small>
          {pin?.vehicle === 'last' ? 'Last known' : 'GPS'} · {when(sample.sampledAt)}
        </small>
      )}
    </section>
  )
}

function Avatar({ record, update, processing, suspend, canSuspend }: Props) {
  const [error, fail] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const [busy, wait] = useState(false)
  async function change(file: File) {
    processing(true)
    wait(true)
    fail('')
    try {
      update({ photo: await scaleImage(file, true) })
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Could not read the photo.')
    } finally {
      processing(false)
      wait(false)
    }
  }
  return (
    <aside className="driver-avatar">
      <button
        type="button"
        className="driver-portrait"
        aria-label="Choose driver photo"
        disabled={busy}
        onClick={() => picker.current?.click()}
      >
        {record.photo ? (
          <img alt="Driver" src={record.photo} />
        ) : (
          <svg viewBox="0 0 120 120" aria-hidden="true" fill="currentColor">
            <circle cx="60" cy="42" r="24" />
            <path d="M13 118v-8c0-22 21-36 47-36s47 14 47 36v8z" />
          </svg>
        )}
      </button>
      <input
        hidden
        aria-label="Driver photo"
        type="file"
        ref={picker}
        accept="image/jpeg,image/png"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void change(file)
        }}
      />
      <button className="desk-link" type="button" disabled={busy} onClick={() => picker.current?.click()}>
        {busy ? 'Reading…' : record.photo ? 'Change Photo' : 'Upload Photo'}
      </button>
      {record.photo && (
        <button type="button" className="desk-link" disabled={busy} onClick={() => update({ photo: '' })}>
          Remove Photo
        </button>
      )}
      {error && <small role="alert">{error}</small>}
      <State value={record.disabled ? 'suspended' : record.pending ? 'pending' : 'active'} />
      <button className="desk-link" type="button" disabled={!canSuspend} onClick={suspend}>
        {record.disabled ? 'Reactivate' : 'Suspend'}
      </button>
    </aside>
  )
}

function Vehicles({ record, driver, update }: Props) {
  const { references } = useDesk()
  const vehicles = references?.records.filter((v) => v.kind === 'vehicle' && !v.archived) ?? []
  const links = record.links ?? []
  const assigned = (v: Entry) =>
    links.find((link) => link.id === v.id)?.assigned ?? v.data.driverId === record.id
  const own = vehicles.filter(assigned)
  const available = vehicles.filter(
    (v) => v.data.status === 'active' && !assigned(v) && (!v.data.driverId || v.data.driverId === record.id),
  )
  const selected = vehicles.find((v) => v.id === record.vehicleId)
  const locked = !!driver?.online && !!driver.vehicle
  const label = (v: Entry) => [v.data.name, v.data.plate].filter(Boolean).join(' · ')
  function link(v: Entry, add: boolean, select = false) {
    const next = links.filter((item) => item.id !== v.id)
    if ((v.data.driverId === record.id) !== add) next.push({ id: v.id, version: v.version, assigned: add })
    let vehicleId = record.vehicleId
    if (add && (select || !vehicleId)) vehicleId = v.id
    if (!add && vehicleId === v.id)
      vehicleId = own.find((other) => other.id !== v.id && other.data.status === 'active')?.id ?? ''
    update({ vehicleId, links: next.length ? next : undefined })
  }
  function choose(id: string) {
    const car = available.find((v) => v.id === id)
    if (car) link(car, true, true)
    else update({ vehicleId: id })
  }
  return (
    <section className="driver-vehicles">
      <h3>Vehicle</h3>
      <Field label="Vehicle">
        <select
          value={record.vehicleId}
          disabled={locked || record.disabled}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">No vehicle selected</option>
          {record.vehicleId &&
            !own.some((v) => v.id === record.vehicleId) &&
            !available.some((v) => v.id === record.vehicleId) && (
              <option disabled value={record.vehicleId}>
                {selected ? label(selected) + ' · Shared' : 'Unavailable vehicle'}
              </option>
            )}
          {own.length > 0 && (
            <optgroup label="Assigned vehicles">
              {own.map((v) => (
                <option key={v.id} value={v.id} disabled={v.data.status !== 'active'}>
                  {label(v)}
                </option>
              ))}
            </optgroup>
          )}
          {available.length > 0 && (
            <optgroup label="Assign a vehicle">
              {available.map((v) => (
                <option key={v.id} value={v.id}>
                  {label(v)}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </Field>
      {locked && <small>Take the driver offline to switch vehicles.</small>}
      {available.length > 0 && !record.disabled && (
        <Field label="Add a vehicle">
          <select
            value=""
            onChange={(e) => {
              const v = available.find((v) => v.id === e.target.value)
              if (v) link(v, true)
            }}
          >
            <option value="">Choose an available vehicle</option>
            {available.map((v) => (
              <option key={v.id} value={v.id}>
                {label(v)}
              </option>
            ))}
          </select>
        </Field>
      )}
      {!available.length && !record.disabled && <small>To add or transfer a vehicle, open Vehicles.</small>}
      {selected && (
        <dl className="directory-facts">
          <dt>License Plate</dt>
          <dd>{selected.data.plate || '—'}</dd>
          <dt>Vehicle Number</dt>
          <dd>{selected.data.reference || selected.data.name}</dd>
          <dt>Vehicle Type</dt>
          <dd>{selected.data.vehicleType || '—'}</dd>
          <dt>Vehicle Specifications</dt>
          <dd>{[selected.data.capacity + ' seats', ...(selected.data.features ?? [])].join(' · ')}</dd>
        </dl>
      )}
      <h3>Assigned Vehicles</h3>
      {own.map((v) => (
        <div className="driver-assignment" key={v.id}>
          <span>{label(v)}</span>
          <button
            className="desk-link"
            type="button"
            aria-label={'Remove ' + v.data.name}
            disabled={locked && record.vehicleId === v.id}
            onClick={() => link(v, false)}
          >
            Remove
          </button>
        </div>
      ))}
      {!own.length && <small>No vehicles assigned.</small>}
    </section>
  )
}

export function PublicProfile(props: Props) {
  const { record, update, details, driver } = props
  const { profile: p, details: d } = record
  const contact = (key: keyof typeof p) => (value: string) => update({ profile: { ...p, [key]: value } })
  return (
    <div className="driver-overview">
      <Avatar {...props} />
      <div className="driver-basics">
        <h3>Basic Information</h3>
        <div className="driver-pair">
          <Input label="First Name" value={p.name} required maxLength={120} set={contact('name')} />
          <Input label="Last Name" value={p.lastName} maxLength={80} set={contact('lastName')} />
        </div>
        <Input label="Phone" type="tel" value={p.phone} maxLength={32} set={contact('phone')} />
        <Input label="Email" type="email" value={p.email} maxLength={254} set={contact('email')} />
        <Input label="Identifier" value={p.reference} maxLength={100} set={contact('reference')} />
        <Input label="City" value={d.city} maxLength={100} set={(city) => details({ city })} />
        <div className="driver-pair">
          <Input label="State" value={d.state} maxLength={80} set={(state) => details({ state })} />
          <Input
            label="Zipcode"
            value={d.postalCode}
            maxLength={20}
            set={(postalCode) => details({ postalCode })}
          />
        </div>
        <Toggle
          label="Driver can edit profile from app"
          value={!d.lockProfile}
          change={(canEdit) => details({ lockProfile: !canEdit })}
        />
        <Vehicles {...props} />
      </div>
      <Location driver={driver} />
    </div>
  )
}
