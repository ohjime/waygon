import { useState } from 'react'
import { edmonton } from '../../core/models/map.ts'
import type { Point, Stop } from '../../core/models/rides.ts'
import { useDesk } from '../../core/ui/desk.tsx'
import { Field, Numeric, Toggle } from '../../core/ui/Forms.tsx'
import { PlaceInput } from '../../core/ui/PlaceInput.tsx'
import { StreetMap } from '../../core/ui/StreetMap.tsx'
import { ZoneMap } from './ZoneMap.tsx'
import type { Edit, Detail } from './RatesEditor.tsx'

export function ServiceFields({ data: d, change }: Edit) {
  return (
    <>
      <Numeric
        label="Passenger capacity"
        min={1}
        max={50}
        value={d.capacity}
        set={(capacity) => change({ capacity })}
      />
      <Field label="Default payment">
        <select
          value={d.defaultPayment}
          onChange={(e) => change({ defaultPayment: e.target.value as Detail['defaultPayment'] })}
        >
          <option>External</option>
          <option>Cash</option>
          {d.corporate && <option>Invoice</option>}
        </select>
      </Field>
      <Toggle
        label="Corporate account required"
        value={!!d.corporate}
        change={(corporate) =>
          change({
            corporate,
            defaultPayment: !corporate && d.defaultPayment === 'Invoice' ? 'External' : d.defaultPayment,
          })
        }
      />
      {!d.corporate && (
        <>
          <Toggle
            label="Allow invoices with an eligible account"
            value={!!d.accountInvoices}
            change={(accountInvoices) => change({ accountInvoices })}
          />
          <Toggle
            label="Hide from online booking requests"
            value={!!d.dispatchOnly}
            change={(dispatchOnly) => change({ dispatchOnly })}
          />
        </>
      )}
      <Toggle
        label="Require a destination"
        value={!!d.destinationRequired}
        change={(destinationRequired) => change({ destinationRequired })}
      />
      <Toggle label="Allow round trips" value={!!d.roundTrip} change={(roundTrip) => change({ roundTrip })} />
      {!d.corporate && (
        <>
          <h3 className="wide">Online booking requests</h3>
          <Field label="Prescheduling Interval">
            <select
              value={d.onDemandOnly ? 'now' : String(d.leadMinutes ?? 0)}
              onChange={(e) =>
                change(
                  e.target.value === 'now'
                    ? { onDemandOnly: true, leadMinutes: 0, advanceDays: 0 }
                    : { onDemandOnly: false, leadMinutes: Number(e.target.value) },
                )
              }
            >
              <option value="now">On demand only</option>
              <option value="0">On demand and scheduled</option>
              {[
                ...new Set([
                  10,
                  15,
                  20,
                  25,
                  30,
                  45,
                  60,
                  120,
                  360,
                  720,
                  1440,
                  2880,
                  10080,
                  20160,
                  43200,
                  ...(d.leadMinutes ? [d.leadMinutes] : []),
                ]),
              ].map((n) => (
                <option key={n} value={n}>
                  {n % 1440 === 0
                    ? n / 1440 + ' day(s)'
                    : n % 60 === 0
                      ? n / 60 + ' hour(s)'
                      : n + ' minutes'}
                </option>
              ))}
            </select>
          </Field>
          {!d.onDemandOnly && (
            <Numeric
              label="Maximum advance (days)"
              value={d.advanceDays ?? 0}
              max={730}
              set={(advanceDays) => change({ advanceDays })}
              hint="Zero removes this limit"
            />
          )}
        </>
      )}
    </>
  )
}

export function ZoneFields({ data: d, change }: Edit) {
  const { localMaps } = useDesk()
  const center = d.center ?? edmonton
  const [place, find] = useState<Stop>({ address: '' })
  const round = (n: number) => Math.round(n * 1e6) / 1e6
  const choose = (p: Point) =>
    change({ center: { latitude: round(p.latitude), longitude: round(p.longitude) } })
  const radius = d.radiusMeters ?? 1000
  return (
    <>
      <Numeric
        label="Radius (km)"
        value={radius}
        min={1}
        max={500000}
        scale={1000}
        set={(radiusMeters) => change({ radiusMeters })}
      />
      {localMaps && (
        <PlaceInput
          label="Find a centre"
          stop={place}
          change={(s) => {
            find(s)
            if (s.point) choose(s.point)
          }}
        />
      )}
      <div className="wide pricing-map">
        {localMaps ? (
          <StreetMap
            label="Zone boundaries"
            reset={JSON.stringify([center, radius])}
            pins={[{ key: 'zone', point: center, title: d.name || 'Centre', text: '+' }]}
            ring={{ center, meters: radius }}
            onMapClick={choose}
            caption="Click to move the centre"
          />
        ) : (
          <ZoneMap
            zones={[{ ...d, center, radiusMeters: radius, regions: [] }]}
            reset={JSON.stringify([center, radius])}
            moveCenter={choose}
            compact
          />
        )}
      </div>
      <Numeric
        label="Latitude"
        value={Math.round(center.latitude * 1e6)}
        scale={1e6}
        min={-90e6}
        max={90e6}
        set={(v) => choose({ ...center, latitude: v / 1e6 })}
      />
      <Numeric
        label="Longitude"
        value={Math.round(center.longitude * 1e6)}
        scale={1e6}
        min={-180e6}
        max={180e6}
        set={(v) => choose({ ...center, longitude: v / 1e6 })}
      />
      <small className="wide desk-muted">
        Pricing uses straight-line distance to the centre. Both booking pins and the zone must be saved to
        apply a two-zone rule.
      </small>
    </>
  )
}

export function Conditions({ data: d, change, group }: Edit & { group: boolean }) {
  const { references } = useDesk()
  const zones = references?.rules.filter((r) => r.kind === 'zone' && !r.archived)
  const pick = (
    label: string,
    key: 'serviceId' | 'accountId' | 'pickupZone' | 'destinationZone',
    list: { id: string; data: { name: string } }[] | undefined,
    all: string,
    required = false,
  ) => (
    <Field label={label}>
      <select
        value={d[key] ?? ''}
        required={required}
        onChange={(e) => change({ [key]: e.target.value || undefined })}
      >
        <option value="">{all}</option>
        {d[key] && !list?.some((r) => r.id === d[key]) && (
          <option disabled value={d[key]}>
            Unavailable
          </option>
        )}
        {list?.map((r) => (
          <option key={r.id} value={r.id}>
            {r.data.name}
          </option>
        ))}
      </select>
    </Field>
  )
  return (
    <>
      <h3 className="wide">Applies to</h3>
      {pick(
        'Service level',
        'serviceId',
        references?.services,
        group ? 'Choose a service' : 'Any service',
        group,
      )}
      {pick('Account', 'accountId', references?.accounts, 'Any account')}
      {pick('Pickup zone', 'pickupZone', zones, 'Anywhere')}
      {pick('Destination zone', 'destinationZone', zones, 'Anywhere')}
      {group && (
        <>
          <Numeric
            label="Priority"
            max={999}
            value={d.priority ?? 0}
            set={(priority) => change({ priority })}
          />
          <p>
            The highest matching priority wins. Ties use alphabetical order. Group rates replace service rates
            and both sets of surcharges apply.
          </p>
        </>
      )}
    </>
  )
}
